/** Stage 4.0b (plan phase 4 §10b.2-3, D17): the real SDK `consoleExporter` against the real 0.1.1 route on a port.
 *  One poisoned event at the head of 50 valid ones used to fail the batch with 503 on every retry, forever (reviewer's
 *  r3 replay on 0.1.0); now all 50 are stored within one flush, with 0 retries and 1 rejected. A poisoned free-text
 *  field at the head is stored sanitised with its usage row, nothing rejected. */

import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { consoleExporter, type StewardEvent } from '@mainactordev/steward';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { testConfig } from './helpers/app.ts';
import { seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const P = 'pe';
const hex = (n: number): string => randomBytes(n / 2).toString('hex');
const runStart = (): Record<string, unknown> => ({ v: 1, ts: Date.now(), projectId: P, traceId: hex(32), spanId: hex(16), runId: hex(16), type: 'run.start', name: 'agent.run' });
const modelEnd = (reason: string): Record<string, unknown> => ({
  v: 1, ts: Date.now(), projectId: P, traceId: hex(32), spanId: hex(16), runId: hex(16), type: 'model.end', name: 'model.call', hop: 0,
  requestedModel: 'm', status: 'ok', ms: 2, usage: { input: 3, cacheRead: 0, cacheWrite: 0, output: 4 }, cost: { usd: 0.25, priced: true },
  decisions: [{ hook: 'h', action: 'allow', reason }],
});

describeDb('the real exporter against the real 0.1.1 route: a poisoned event never stalls the stream', () => {
  let db: TestDb;
  let pool: Pool;
  let app: FastifyInstance;
  let url: string;
  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 5 });
    app = buildApp({ config: testConfig(db, { logLevel: 'silent' }), pool });
    await app.listen({ host: '127.0.0.1', port: 0 });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/v1/events`;
  });
  afterAll(async () => { await app.close(); await pool.end(); await db.drop(); });

  const send = async (events: Record<string, unknown>[]) => {
    const { key } = await seedKey(pool, P);
    const exporter = consoleExporter({ url, key, flushMs: 60_000, log: () => undefined });
    for (const e of events) exporter.observe(e as unknown as StewardEvent);
    await exporter.flush();
    const stats = exporter.stats();
    await exporter.close();
    return stats;
  };
  const stored = async (ids: unknown[]): Promise<number> =>
    (await pool.query(`SELECT count(*)::int AS n FROM spans WHERE project_id = $1 AND span_id = ANY($2::text[])`, [P, ids])).rows[0].n;

  it('[a tool.end whose tool holds U+0000, 50 valid] → all 50 stored within one flush, retries 0, rejected 1', async () => {
    const good = Array.from({ length: 50 }, runStart);
    const head = { ...modelEnd('r'), type: 'tool.end', name: 'tool.call', tool: 'read\u0000', argBytes: 1, resultBytes: 1 };
    const s = await send([head, ...good]);
    expect(s).toMatchObject({ queued: 0, batches: 1, retries: 0, rejected: 1, dropped: 0, lastStatus: 200 });
    expect(await stored(good.map((g) => g['spanId']))).toBe(50);
  });

  it('[a model.end whose decisions[0].reason holds a lone surrogate, 50 valid] → 51 stored, its usage row too, nothing rejected', async () => {
    const good = Array.from({ length: 50 }, runStart);
    const head = modelEnd(`blocked: ${'\uD83D\uDE00'.repeat(2).slice(0, 3)}`);
    const s = await send([head, ...good]);
    expect(s).toMatchObject({ queued: 0, batches: 1, retries: 0, rejected: 0, dropped: 0, lastStatus: 200 });
    expect(await stored([head['spanId'], ...good.map((g) => g['spanId'])])).toBe(51);
    const u = (await pool.query(`SELECT input_tokens::int AS i, cost_usd::float8 AS usd FROM usage WHERE project_id = $1 AND span_id = $2`, [P, head['spanId']])).rows;
    expect(u).toEqual([{ i: 3, usd: 0.25 }]);
  });
});
