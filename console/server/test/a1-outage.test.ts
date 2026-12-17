/** A1 (Q1): 40 scripted runs → the real `consoleExporter` (injected clock and sleep) → the real app listening on a port →
 *  Postgres, through
 *    - an outage of one simulated hour while ~740 events queue (the owner's peak rate, design §Q1), then a reopen on
 *      the same port;
 *    - a `fetchImpl` that sends every request twice, at once;
 *    - a period answering 401 (the exporter keeps everything) and one answering 413 to bodies over 40,000 B (every full
 *      200-event body is ~70.7 KB and every 100-event half ~35.4 KB, so each full batch splits once).
 *  Afterwards spans and usage equal the rows computed from the memory sink (count and per-row content), with no
 *  duplicate and nothing dropped. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { consoleExporter, type StewardEvent } from '@mainactordev/steward';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { HttpProblem } from '../src/http/problem.ts';
import { testConfig } from './helpers/app.ts';
import { expectedRows, genEvents, noLimit, seedKey, type Ev } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const HOUR = 3_600_000;
const SPLIT_ABOVE = 40_000;

describeDb('A1: exactly once through an outage, duplicates, 401 and 413', () => {
  let db: TestDb;
  let pool: Pool;
  beforeAll(async () => { db = await createTestDb(); pool = createPool(db.url, { max: 10 }); });
  afterAll(async () => { await pool.end(); await db.drop(); });

  it('40 runs: 0 lost, 0 duplicated, dropped 0, splits > 0', async () => {
    const { key } = await seedKey(pool, 'pa');
    let clock = Date.parse('2027-01-04T10:00:00Z');
    const mode = { refuse401: false, split413: false };
    const bodies = { over: 0, accepted: [] as number[] };
    let app: FastifyInstance | null = null;
    let port = 0;

    const open = async (p: number): Promise<void> => {
      const a = buildApp({ config: testConfig(db, { logLevel: 'silent' }), pool, ingestBucket: noLimit(), now: () => new Date(clock) });
      a.addHook('onRequest', async (req) => {
        if (!req.url.startsWith('/v1/')) return;
        if (mode.refuse401) throw new HttpProblem(401, 'KEY_INVALID', 'test: refused period');
        const len = Number(req.headers['content-length'] ?? 0);
        if (mode.split413 && len > SPLIT_ABOVE) { bodies.over++; throw new HttpProblem(413, 'BODY_TOO_LARGE', 'test: small-body period'); }
        bodies.accepted.push(len);
      });
      await a.listen({ host: '127.0.0.1', port: p });
      port = (a.server.address() as AddressInfo).port;
      app = a;
    };
    const close = async (): Promise<void> => { await app?.close(); app = null; };

    // every request twice, at once (a lost ack, a proxy retry): the answer of the first one is used
    let posts = 0;
    const twice: typeof fetch = async (input, init) => {
      posts++;
      const [a, b] = await Promise.allSettled([fetch(input, init), fetch(input, init)]);
      if (b.status === 'fulfilled') await b.value.arrayBuffer().catch(() => undefined);
      if (a.status === 'fulfilled') return a.value;
      if (b.status === 'fulfilled') throw a.reason;
      throw a.reason;
    };

    await open(0);
    const exporter = consoleExporter({
      url: `http://127.0.0.1:${port}/v1/events`, key, fetchImpl: twice, flushMs: 10,
      now: () => clock, random: () => 0.5, log: () => undefined,
      sleep: (ms) => { clock += ms; return new Promise((r) => setTimeout(r, 2)); },
    });
    const observers = [(e: StewardEvent) => exporter.observe(e)];
    const until = async (what: string, ok: () => boolean, ms = 60_000): Promise<void> => {
      const t0 = Date.now();
      while (!ok()) {
        if (Date.now() - t0 > ms) throw new Error(`timed out waiting for: ${what} (${JSON.stringify(exporter.stats())})`);
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    const all: Ev[] = [];

    // 1. normal: 10 runs delivered
    all.push(...await genEvents(10, 6, 'pa', observers));
    await until('phase 1 delivered', () => exporter.stats().queued === 0);

    // 2. the Console is down for a simulated hour while 22 runs (~740 events) queue
    await close();
    const outageStart = clock;
    const queuedBefore = all.length;
    all.push(...await genEvents(22, 6, 'pa', observers));
    const outageEvents = all.length - queuedBefore;
    expect(outageEvents).toBeGreaterThanOrEqual(700);
    expect(outageEvents).toBeLessThanOrEqual(800);
    await until('an hour of failed retries', () => clock - outageStart >= HOUR);
    expect(exporter.stats()).toMatchObject({ queued: outageEvents, dropped: 0 });

    // 3. back on the same port, but refusing the key for a while: the exporter keeps everything
    mode.refuse401 = true;
    await open(port);
    await until('401 seen', () => exporter.stats().authFailing && exporter.stats().lastStatus === 401);
    const retriesAt401 = exporter.stats().retries;
    await until('two 401 retries', () => exporter.stats().retries >= retriesAt401 + 2);
    expect(exporter.stats()).toMatchObject({ queued: outageEvents, dropped: 0 });

    // 4. the key works again, but bodies over 40,000 B get 413: every full batch splits once
    mode.refuse401 = false;
    mode.split413 = true;
    all.push(...await genEvents(4, 6, 'pa', observers));
    await until('queue drained under 413', () => exporter.stats().queued === 0);
    expect(exporter.stats().splits).toBeGreaterThan(0);
    expect(bodies.over).toBeGreaterThan(0);

    // 5. normal again: the last 4 runs
    mode.split413 = false;
    all.push(...await genEvents(4, 6, 'pa', observers));
    await exporter.flush();
    await until('all delivered', () => exporter.stats().queued === 0);
    await exporter.close();
    await close();

    const st = exporter.stats();
    if (process.env['A1_REPORT']) console.log(JSON.stringify({ events: all.length, outageEvents, stats: st, posts, over40000: bodies.over, largestAccepted: Math.max(...bodies.accepted), simulatedMs: clock - Date.parse('2027-01-04T10:00:00Z') }));
    expect(st).toMatchObject({ queued: 0, dropped: 0, rejected: 0, authFailing: false });
    expect(st.splits).toBeGreaterThan(0);
    expect(posts).toBeGreaterThan(0);

    // the store equals the rows computed from the memory sink
    const want = expectedRows(all);
    expect(new Set(all.map((e) => e.runId)).size).toBe(40);
    const spanKey = (r: { span_id: string; kind: string; name: string; status: string; error_code: string | null; ended_at: Date | null }) =>
      `${r.span_id}|${r.kind}|${r.name}|${r.status}|${r.error_code ?? ''}|${r.ended_at?.getTime() ?? ''}`;
    const gotSpans = (await pool.query(`SELECT span_id, kind, name, status, error_code, ended_at FROM spans WHERE project_id = 'pa'`)).rows.map(spanKey).sort();
    const wantSpans = [...want.spans.values()].map((e) => spanKey({
      span_id: e.spanId, kind: e.type.split('.')[0]!, name: e.name as string, status: e.type.endsWith('.start') ? 'open' : (e['status'] as string),
      error_code: (e['errorCode'] as string | undefined) ?? null, ended_at: e.type.endsWith('.start') ? null : new Date(e.ts),
    })).sort();
    expect(gotSpans.length).toBe(wantSpans.length);
    expect(gotSpans).toEqual(wantSpans);
    const usageKey = (r: { span_id: string; i: string | number; cr: string | number; cw: string | number; o: string | number; priced: boolean; cost: string | number | null }) =>
      `${r.span_id}|${r.i}|${r.cr}|${r.cw}|${r.o}|${r.priced}|${r.cost === null ? 'null' : Number(r.cost).toFixed(9)}`;
    const gotUsage = (await pool.query(`SELECT span_id, input_tokens AS i, cache_read_tokens AS cr, cache_write_tokens AS cw, output_tokens AS o, priced, cost_usd AS cost FROM usage WHERE project_id = 'pa'`)).rows.map(usageKey).sort();
    const wantUsage = [...want.usage.values()].map((e) => {
      const u = e['usage'] as { input: number; cacheRead: number; cacheWrite: number; output: number };
      const c = e['cost'] as { usd: number | null; priced: boolean } | undefined;
      return usageKey({ span_id: e.spanId, i: u.input, cr: u.cacheRead, cw: u.cacheWrite, o: u.output, priced: c?.priced === true, cost: c?.priced ? c.usd : null });
    }).sort();
    expect(gotUsage).toEqual(wantUsage);
    expect((await pool.query(`SELECT count(*)::int AS n FROM spans WHERE status = 'open'`)).rows[0].n).toBe(0);
    expect((await pool.query(`SELECT count(*)::int AS n FROM ingest_rejections`)).rows[0].n).toBe(0);
  }, 180_000);
});
