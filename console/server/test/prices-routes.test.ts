/** The price table routes (phase-9 plan §6.5, D7, r3 V13, the owner's ruling on the off-thread parse; stage 9.2).
 *  - PUT: finite 0..1,000,000 (the SDK's `PRICE_PER_MTOK_MAX`), model ≤ 200 code points, no control characters;
 *    audited with numbers only; a price edit never re-prices stored usage (no backfill);
 *  - DELETE: 404 when absent; audited;
 *  - import: preview (`?dryRun=1`) writes nothing; apply writes added + changed only, audited with counts;
 *    `IMPORT_INVALID` / `IMPORT_TOO_MANY` → 400; over 32 MiB → 413; a member is refused before the body is read;
 *    the real-shape LiteLLM fixture imports with its pinned kept count;
 *  - a hostile 32 MiB body of 2.67 M tiny keys is parsed off the main thread: event-loop delay stays under 100 ms. */

import { readFileSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../src/accounts/sessions.ts';
import { call, login, makeApp, seedUser, truncateAll, type TestApp } from './helpers/app.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const FIXTURE = fileURLToPath(new URL('../../../test/fixtures/litellm-sample.json', import.meta.url));
const MIB = 1024 * 1024;

describeDb('/api/model-prices', () => {
  let db: TestDb;
  let t: TestApp;
  let admin: string;
  let member: string;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db); }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => {
    await truncateAll(t.pool);
    await seedUser(t.pool, { email: 'admin@example.com', role: 'admin' });
    await seedUser(t.pool, { email: 'member@example.com', role: 'member' });
    admin = await login(t.app, 'admin@example.com');
    member = await login(t.app, 'member@example.com');
  });
  const audits = async () => (await t.pool.query(`SELECT action, detail FROM audit_log WHERE action LIKE 'model_price%' ORDER BY id`)).rows;
  const importRaw = (cookie: string, body: string | Buffer, q = '') => t.app.inject({
    method: 'POST', url: `/api/model-prices/import${q}`, payload: body,
    headers: { host: 'localhost:7430', 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', cookie: `${SESSION_COOKIE}=${cookie}` },
  });

  it('PUT validates prices and the model name; audits numbers only; a member reads the list', async () => {
    for (const body of [{ inputPerMTok: -1, outputPerMTok: 1 }, { inputPerMTok: 1_000_000.01, outputPerMTok: 1 }, { inputPerMTok: '1', outputPerMTok: 1 }, { inputPerMTok: 1 }, { inputPerMTok: 1, outputPerMTok: 1, cacheReadPerMTok: -0.1 }]) {
      expect((await call(t.app, 'PUT', '/api/model-prices/gpt-x', { cookie: admin, body })).statusCode).toBe(400);
    }
    expect((await call(t.app, 'PUT', `/api/model-prices/${'x'.repeat(201)}`, { cookie: admin, body: { inputPerMTok: 1, outputPerMTok: 1 } })).statusCode).toBeGreaterThanOrEqual(400);
    expect((await call(t.app, 'PUT', `/api/model-prices/${encodeURIComponent('a\u0007b')}`, { cookie: admin, body: { inputPerMTok: 1, outputPerMTok: 1 } })).statusCode).toBe(400);
    const ok = await call(t.app, 'PUT', `/api/model-prices/${encodeURIComponent('openai/gpt-x')}`, { cookie: admin, body: { inputPerMTok: 2.5, outputPerMTok: 1_000_000 } });
    expect([ok.statusCode, JSON.parse(ok.body)]).toEqual([200, { model: 'openai/gpt-x', inputPerMTok: 2.5, outputPerMTok: 1_000_000, cacheReadPerMTok: null, cacheWritePerMTok: null }]);
    await call(t.app, 'PUT', `/api/model-prices/${encodeURIComponent('openai/gpt-x')}`, { cookie: admin, body: { inputPerMTok: 3, outputPerMTok: 12, cacheReadPerMTok: 0.3 } });
    expect(await audits()).toEqual([
      { action: 'model_price_set', detail: { model: 'openai/gpt-x', from: null, to: { inputPerMTok: 2.5, outputPerMTok: 1_000_000, cacheReadPerMTok: null, cacheWritePerMTok: null } } },
      { action: 'model_price_set', detail: { model: 'openai/gpt-x', from: { inputPerMTok: 2.5, outputPerMTok: 1_000_000, cacheReadPerMTok: null, cacheWritePerMTok: null }, to: { inputPerMTok: 3, outputPerMTok: 12, cacheReadPerMTok: 0.3, cacheWritePerMTok: null } } },
    ]);
    // 9.4 (contract §21.8): the audit rows name their target (the sketch's "model gpt-4o", "model_prices")
    expect((await t.pool.query(`SELECT DISTINCT target_type, target_id FROM audit_log WHERE action = 'model_price_set'`)).rows).toEqual([{ target_type: 'model', target_id: 'openai/gpt-x' }]);
    const list = JSON.parse((await call(t.app, 'GET', '/api/model-prices?limit=10&unknown=1', { cookie: member })).body);
    expect(list).toMatchObject({ total: 1, next: null, items: [{ model: 'openai/gpt-x', inputPerMTok: 3, cacheReadPerMTok: 0.3, updatedBy: expect.stringContaining('admin@example.com'), updatedVia: 'manual' }] });
    expect((await call(t.app, 'PUT', '/api/model-prices/gpt-x', { cookie: member, body: { inputPerMTok: 1, outputPerMTok: 1 } })).statusCode).toBe(403);
  });

  it('a price edit never re-prices stored usage (D7: no backfill)', async () => {
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A')`);
    await t.pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      VALUES ('pa', 'a000000000000001', $1, 'a000000000000001', 'gpt-x', 10, 0, 0, 5, NULL, false, now()), ('pa', 'a000000000000002', $1, 'a000000000000002', 'gpt-x', 10, 0, 0, 5, 0.5, true, now())`, ['f'.repeat(32)]);
    await call(t.app, 'PUT', '/api/model-prices/gpt-x', { cookie: admin, body: { inputPerMTok: 9, outputPerMTok: 9 } });
    expect((await t.pool.query(`SELECT cost_usd::text, priced FROM usage ORDER BY span_id`)).rows).toEqual([{ cost_usd: null, priced: false }, { cost_usd: '0.5', priced: true }]);
  });

  it('DELETE: 404 when absent; audited with the old price', async () => {
    expect((await call(t.app, 'DELETE', '/api/model-prices/nope', { cookie: admin })).statusCode).toBe(404);
    await call(t.app, 'PUT', '/api/model-prices/gpt-x', { cookie: admin, body: { inputPerMTok: 1, outputPerMTok: 2 } });
    expect((await call(t.app, 'DELETE', '/api/model-prices/gpt-x', { cookie: admin })).statusCode).toBe(200);
    expect((await audits()).at(-1)).toEqual({ action: 'model_price_deleted', detail: { model: 'gpt-x', from: { inputPerMTok: 1, outputPerMTok: 2, cacheReadPerMTok: null, cacheWritePerMTok: null } } });
    expect((await t.pool.query(`SELECT target_type, target_id FROM audit_log WHERE action = 'model_price_deleted'`)).rows).toEqual([{ target_type: 'model', target_id: 'gpt-x' }]);
  });

  it('import: preview writes nothing; apply writes added + changed only, audited with counts; the real-shape fixture imports', async () => {
    const file = readFileSync(FIXTURE);
    const pre = await importRaw(admin, file, '?dryRun=1');
    expect(pre.statusCode).toBe(200);
    const p = JSON.parse(pre.body) as { added: number; changed: number; unchanged: number; skipped: number; applied: boolean };
    expect(p.added).toBeGreaterThan(0);
    expect(p.skipped).toBeGreaterThan(0);
    expect(p.applied).toBe(false);
    expect(Number((await t.pool.query(`SELECT count(*) AS n FROM model_prices`)).rows[0].n)).toBe(0);
    const ap = JSON.parse((await importRaw(admin, file)).body);
    expect(ap).toEqual({ added: p.added, changed: 0, unchanged: 0, skipped: p.skipped, applied: true });
    expect(Number((await t.pool.query(`SELECT count(*) AS n FROM model_prices`)).rows[0].n)).toBe(p.added);
    expect((await audits()).at(-1)).toEqual({ action: 'model_prices_imported', detail: { added: p.added, changed: 0, skipped: p.skipped } });
    expect((await t.pool.query(`SELECT target_type, target_id FROM audit_log WHERE action = 'model_prices_imported'`)).rows).toEqual([{ target_type: 'model_prices', target_id: null }]);
    const stamp = async () => (await t.pool.query(`SELECT max(updated_at)::text AS m FROM model_prices`)).rows[0].m as string;
    const before = await stamp();
    expect(JSON.parse((await importRaw(admin, file)).body)).toMatchObject({ added: 0, changed: 0, unchanged: p.added });
    expect(await stamp()).toBe(before); // unchanged rows are not written again
    // 9.4 (S5 "Import ({name})"): an import writes updated_via = 'import'; the price form sets it back to 'manual'
    const vias = async () => (JSON.parse((await call(t.app, 'GET', '/api/model-prices?limit=500', { cookie: member })).body) as { items: { model: string; updatedVia: string }[] }).items;
    const first = (await vias())[0]!.model;
    expect(new Set((await vias()).map((x) => x.updatedVia))).toEqual(new Set(['import']));
    await call(t.app, 'PUT', `/api/model-prices/${encodeURIComponent(first)}`, { cookie: admin, body: { inputPerMTok: 7, outputPerMTok: 7 } });
    expect((await vias()).filter((x) => x.updatedVia === 'manual').map((x) => x.model)).toEqual([first]);
  });

  it('import refusals: not JSON / not an object → 400 IMPORT_INVALID; over 30,000 models → 400 IMPORT_TOO_MANY; over 32 MiB → 413; member → 403', async () => {
    for (const bad of ['{', '[]', '"x"']) {
      const r = await importRaw(admin, bad);
      expect([r.statusCode, JSON.parse(r.body).code]).toEqual([400, 'IMPORT_INVALID']);
    }
    const many = `{${Array.from({ length: 30_001 }, (_, i) => `"m${i}":{"input_cost_per_token":0,"output_cost_per_token":0}`).join(',')}}`;
    const r = await importRaw(admin, many);
    expect([r.statusCode, JSON.parse(r.body).code]).toEqual([400, 'IMPORT_TOO_MANY']);
    const big = await importRaw(admin, Buffer.alloc(32 * MIB + 1, 0x20));
    expect(big.statusCode).toBe(413);
    expect((await importRaw(member, '{}')).statusCode).toBe(403);
  });

  it('owner\'s ruling: a hostile 32 MiB body of tiny keys is parsed off the main thread (event-loop delay < 100 ms)', async () => {
    const parts: string[] = [];
    let size = 2;
    for (let i = 0; ; i++) {
      const s = `"m${i}":0`;
      if (size + s.length + 1 > 32 * MIB) break;
      parts.push(s);
      size += s.length + 1;
    }
    const body = Buffer.from(`{${parts.join(',')}}`);
    expect(parts.length).toBeGreaterThan(2_600_000);
    expect(body.length).toBeLessThanOrEqual(32 * MIB);
    const h = monitorEventLoopDelay({ resolution: 10 });
    h.enable();
    const t0 = performance.now();
    const r = await importRaw(admin, body, '?dryRun=1');
    const ms = performance.now() - t0;
    await new Promise((res) => setTimeout(res, 50));
    h.disable();
    const maxDelayMs = h.max / 1e6;
    // logged before asserting (latency-target rule): the safety answer and the measured delay
    process.stdout.write(`import hostile body: ${r.statusCode} in ${ms.toFixed(0)} ms, event-loop delay max ${maxDelayMs.toFixed(1)} ms, p99 ${(h.percentile(99) / 1e6).toFixed(1)} ms\n`);
    expect([r.statusCode, JSON.parse(r.body).code]).toEqual([400, 'IMPORT_TOO_MANY']);
    expect(maxDelayMs).toBeLessThan(100);
  }, 60_000);
});
