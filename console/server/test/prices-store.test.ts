/** The model price store (phase-9 plan §6.5, D7; stage 9.2): keyset pages in byte order, numbers round-trip exactly
 *  through `numeric` (incl. sub-cent prices and the 1,000,000 bound), absent cache prices stay absent, `setPrice`
 *  returns the previous price for the audit row, `pricesFor` reads only the named models, an import preview counts
 *  added / changed / unchanged and an apply writes only those (other rows stay), and nothing touches `usage`
 *  (no backfill). */

import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { applyImport, countPrices, deletePrice, getPrice, listPrices, previewImport, pricesFor, setPrice } from '../src/prices/store.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const BY = { userId: null, label: 'Ana' };

describeDb('model price store', () => {
  let db: TestDb;
  let pool: Pool;
  beforeAll(async () => { db = await createTestDb(); pool = createPool(db.url, { max: 2 }); }, 60_000);
  afterAll(async () => { await pool.end(); await db.drop(); });
  beforeEach(async () => { await pool.query('TRUNCATE model_prices'); });

  it('set → get round-trips exact numbers; absent cache prices stay absent; set returns the previous price', async () => {
    const p = { inputPerMTok: 0.075, outputPerMTok: 1_000_000, cacheReadPerMTok: 1e-7, cacheWritePerMTok: 0 };
    expect(await setPrice(pool, 'gpt-x', { inputPerMTok: 2.5, outputPerMTok: 10 }, BY)).toEqual({ from: null, to: { inputPerMTok: 2.5, outputPerMTok: 10 } });
    expect(await getPrice(pool, 'gpt-x')).toMatchObject({ model: 'gpt-x', inputPerMTok: 2.5, outputPerMTok: 10, updatedByLabel: 'Ana' });
    expect(Object.keys((await getPrice(pool, 'gpt-x'))!)).not.toContain('cacheReadPerMTok');
    expect((await setPrice(pool, 'gpt-x', p, BY)).from).toEqual({ inputPerMTok: 2.5, outputPerMTok: 10 });
    expect(await getPrice(pool, 'gpt-x')).toMatchObject(p);
    expect(await deletePrice(pool, 'gpt-x')).toEqual(p);
    expect(await deletePrice(pool, 'gpt-x')).toBeNull();
    expect(await getPrice(pool, 'missing')).toBeNull();
  });

  it('lists keyset pages in byte order (upper case before lower, unicode last)', async () => {
    for (const m of ['b', 'a', 'B', 'é', 'a/b', 'c']) await setPrice(pool, m, { inputPerMTok: 1, outputPerMTok: 1 }, BY);
    const seen: string[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await listPrices(pool, { limit: 2, ...(after !== undefined ? { after } : {}) });
      seen.push(...page.items.map((i) => i.model));
      if (page.next === null) break;
      after = page.next;
    }
    expect(seen).toEqual(['B', 'a', 'a/b', 'b', 'c', 'é']);
    expect(await countPrices(pool)).toBe(6);
  });

  it('pricesFor reads only the named models; unknown names are absent (cost NULL later, never 0)', async () => {
    await setPrice(pool, 'gpt-x', { inputPerMTok: 2, outputPerMTok: 8 }, BY);
    await setPrice(pool, 'other', { inputPerMTok: 1, outputPerMTok: 1 }, BY);
    const m = await pricesFor(pool, ['gpt-x', 'gpt-x', 'nope']);
    expect([...m.keys()]).toEqual(['gpt-x']);
    expect(m.get('gpt-x')).toEqual({ inputPerMTok: 2, outputPerMTok: 8 });
    expect((await pricesFor(pool, [])).size).toBe(0);
  });

  it('import: preview counts added/changed/unchanged; apply writes only those and leaves unlisted rows; never touches usage', async () => {
    await setPrice(pool, 'keep', { inputPerMTok: 1, outputPerMTok: 2 }, BY);
    await setPrice(pool, 'same', { inputPerMTok: 3, outputPerMTok: 4 }, BY);
    await setPrice(pool, 'chg', { inputPerMTok: 5, outputPerMTok: 6 }, BY);
    await pool.query(`INSERT INTO projects (id, name) VALUES ('p', 'P') ON CONFLICT DO NOTHING`);
    await pool.query(`INSERT INTO usage (project_id, span_id, trace_id, run_id, model, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts)
      VALUES ('p', 'a000000000000001', $1, 'a000000000000001', 'chg', 10, 0, 0, 5, NULL, false, now()) ON CONFLICT DO NOTHING`, ['f'.repeat(32)]);
    const table = new Map([
      ['same', { inputPerMTok: 3, outputPerMTok: 4 }],
      ['chg', { inputPerMTok: 5, outputPerMTok: 6, cacheReadPerMTok: 0.5 }],
      ...Array.from({ length: 2_500 }, (_, i) => [`new-${i}`, { inputPerMTok: i / 1e3, outputPerMTok: 1 }] as const),
    ]);
    expect(await previewImport(pool, table)).toMatchObject({ added: 2_500, changed: 1, unchanged: 1 });
    expect(await countPrices(pool)).toBe(3); // a preview writes nothing
    expect(await applyImport(pool, table, BY)).toEqual({ added: 2_500, changed: 1, unchanged: 1 });
    expect(await countPrices(pool)).toBe(2_503);
    expect(await getPrice(pool, 'keep')).toMatchObject({ inputPerMTok: 1, outputPerMTok: 2 });
    expect(await getPrice(pool, 'chg')).toMatchObject({ cacheReadPerMTok: 0.5 });
    expect(await getPrice(pool, 'new-1234')).toMatchObject({ inputPerMTok: 1.234 });
    expect((await pool.query(`SELECT cost_usd, priced FROM usage WHERE model = 'chg'`)).rows).toEqual([{ cost_usd: null, priced: false }]);
    expect(await applyImport(pool, table, BY)).toEqual({ added: 0, changed: 0, unchanged: 2_502 });
  }, 30_000);
});
