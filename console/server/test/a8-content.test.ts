/** A8, the Console half (phase-4 plan §12.2 done-when 7, D15, K20): planted secrets go through both layers and are
 *  found nowhere. Three legs on one database:
 *  - the 4.1 content scenario, recorded through the real SDK exporter (`test/contracts/record.ts`, every D4 class in
 *    system prompt, user message, assistant text, tool-call arguments and a tool result, a PEM key across the 64 KiB cut,
 *    r5's window-edge shape, a value only the app's own function knows) and replayed through `POST /v1/events`;
 *  - content items posted straight to the route WITHOUT SDK redaction, holding every D4 class (raw and JSON-escaped),
 *    plus values only a project rule matches (D15: the Console's built-ins and rules clean them);
 *  - the same values in a batch whose project rule times out: refused `REDACTION_FAILED`, never stored unredacted.
 *  Then `content`, `unknown_events`, `ingest_rejections`, `audit_log`, every captured log line, every API response of
 *  the test and a `pg_dump --data-only` of the test database are scanned for every planted value: 0 hits. */

import { execFile } from 'node:child_process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Pool } from 'pg';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { recordContent, FIXTURE_PROJECT } from '../../../test/contracts/record.ts';
import { alnum, plantedValues } from '../../../test/helpers/planted-secrets.ts';
import { call, testConfig } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { id16, item, post, runStart, setContent } from './helpers/content.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

/** the forms a value can take when stored or dumped: raw, JSON-escaped, and its longest random-looking core */
function needles(secret: string): string[] {
  const out = new Set<string>([secret, JSON.stringify(secret).slice(1, -1)]);
  const core = (secret.match(/[A-Za-z0-9+/_]{16,}/g) ?? []).sort((a, b) => b.length - a.length)[0];
  if (core) out.add(core.slice(0, 24));
  return [...out].filter((n) => n.length >= 8);
}

describeDb('A8: planted secrets through both layers (Console half)', () => {
  let db: TestDb;
  let pool: Pool;
  let app: FastifyInstance;
  const lines: string[] = [];
  const responses: string[] = [];
  const planted: string[] = [];
  const keep = (r: LightMyRequestResponse): LightMyRequestResponse => { responses.push(r.body); return r; };

  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 5 });
    app = buildApp({
      config: testConfig(db, { logins: false, logLevel: 'trace', redact: { workers: 2, deadlineMs: 300, budgetMs: 15_000, queueMs: 2_000 } }), pool,
      ingestBucket: noLimit(), logStream: { write: (l: string) => { lines.push(l); } },
    });
    await app.ready();
  });
  afterAll(async () => { await app.close(); await pool.end(); await db.drop(); });

  it('leg 1: the 4.1 content scenario, recorded through the SDK exporter, replayed through the route', async () => {
    const rec = await recordContent();
    planted.push(...rec.planted);
    const { key } = await seedKey(pool, FIXTURE_PROJECT);
    await setContent(pool, FIXTURE_PROJECT, true);
    for (const body of rec.bodies) {
      const r = keep(await app.inject({ method: 'POST', url: '/v1/events', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, payload: body }));
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json().contentRejected).toEqual([]);
    }
    expect((await pool.query(`SELECT count(*)::int AS n FROM content WHERE project_id = $1`, [FIXTURE_PROJECT])).rows[0].n).toBeGreaterThan(10);
  }, 60_000);

  it('leg 2: content posted without SDK redaction (every D4 class, raw and JSON-escaped) and rule-only values', async () => {
    const { key } = await seedKey(pool, 'raw');
    const orders = [`ORDER-${alnum(12).toUpperCase()}`, `ORDER-${alnum(12).toUpperCase()}`];
    planted.push(...orders);
    await setContent(pool, 'raw', true, [{ name: 'order', pattern: 'ORDER-[A-Z0-9]{12}', flags: '' }]);
    const values = plantedValues();
    planted.push(...values.map((v) => v.secret));
    const e = { projectId: 'raw' };
    const items = values.map((v, i) => item(e, id16(100 + i), id16(1), {
      kind: 'tool.args', text: `for ${orders[i % 2]}\n${v.text}`, // the unterminated PEM key runs to the end of the text
      toolCalls: [{ id: `c${i}`, name: 'lookup', arguments: JSON.stringify({ q: v.text, order: orders[i % 2] }) }],
    }));
    const r = keep(await post(app, key, [runStart(e, id16(1))], items));
    expect(r.json().contentRejected).toEqual([]);
    const stored = (await pool.query(`SELECT text, tool_calls::text AS tc, redactions_console FROM content WHERE project_id = 'raw'`)).rows;
    expect(stored).toHaveLength(values.length);
    expect(stored.every((s) => s.redactions_console >= 2)).toBe(true);
    expect(stored.every((s) => s.text.includes('[REDACTED:rule:order]'))).toBe(true);
  });

  it('leg 3: a batch whose project rule times out holds the same values: refused, never stored', async () => {
    const { key } = await seedKey(pool, 'evil');
    await setContent(pool, 'evil', true, [{ name: 'evil', pattern: '(x+)+y', flags: '' }]);
    const e = { projectId: 'evil' };
    const items = plantedValues().map((v, i) => { planted.push(v.secret); return item(e, id16(200 + i), id16(2), { text: `${'x'.repeat(40)}! ${v.text}` }); });
    const r = keep(await post(app, key, [runStart(e, id16(2))], items));
    expect(r.json().contentRejected.every((x: { code: string }) => x.code === 'REDACTION_FAILED')).toBe(true);
    expect((await pool.query(`SELECT count(*)::int AS n FROM content WHERE project_id = 'evil'`)).rows[0].n).toBe(0);
  });

  it('the scan: content, unknown_events, ingest_rejections, audit_log, logs, API responses and pg_dump hold no planted value', async () => {
    // a few reads and deletes, so their answers and audit rows are scanned too
    const span = (await pool.query(`SELECT span_id FROM content WHERE project_id = 'raw' LIMIT 1`)).rows[0].span_id;
    await pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, started_at) VALUES ('raw', $1, $2, $3, 'tool', 't', 'ok', now())`, [span, 'a'.repeat(32), id16(1)]);
    keep(await call(app, 'GET', `/api/projects/raw/spans/${span}/content`));
    keep(await call(app, 'GET', '/api/system'));
    keep(await call(app, 'GET', '/api/projects'));
    keep(await call(app, 'DELETE', `/api/projects/raw/runs/${id16(1)}/content`, { body: { confirm: id16(1) } }));
    expect(planted.length).toBeGreaterThan(60);
    const tables = (await pool.query(`SELECT
        (SELECT coalesce(string_agg(text || coalesce(tool_calls::text, ''), '|'), '') FROM content) AS content,
        (SELECT coalesce(string_agg(raw::text, '|'), '') FROM unknown_events) AS unknown,
        (SELECT coalesce(string_agg(encode(item_sha256, 'hex') || code, '|'), '') FROM ingest_rejections) AS rejections,
        (SELECT coalesce(string_agg(detail::text, '|'), '') FROM audit_log) AS audit`)).rows[0] as Record<string, string>;
    const dump = await new Promise<string>((resolve, reject) => execFile('pg_dump', ['--data-only', '--no-owner', `--dbname=${db.url}`], { maxBuffer: 512 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out))));
    expect(dump).toContain('COPY public.content');
    const haystacks: Record<string, string> = { ...tables, logs: lines.join('\n'), responses: responses.join('\n'), dump };
    const hits: string[] = [];
    for (const secret of planted) for (const n of needles(secret)) for (const [where, text] of Object.entries(haystacks)) if (text.includes(n)) hits.push(`${where}: ${n.slice(0, 12)}…`);
    expect(hits).toEqual([]);
  }, 60_000);
});
