/** A6 (Console half): every recorded fixture of every supported schema version, posted through `POST /v1/events` in
 *  batches of 200, leaves exactly what its `summary.json` says (spans by kind, usage rows, priced and unpriced rows,
 *  total cost as numeric, roots, no orphan parents). A new `contracts/events/v<N>/` folder is picked up by itself.
 *  A fixture's content items (`type: 'content'`, phase 4) travel in the body's own `content` array, as the exporter
 *  sends them. Stage 4.2 (§12.2 done-when 8): with the project's content off every item is refused `CONTENT_OFF` and
 *  nothing is stored; with it on the items are stored as the summary's `content` part says (count per kind, truncated
 *  items, SDK redactions); the spans are the same either way. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeApp, truncateAll, type TestApp } from './helpers/app.ts';
import { batches, noLimit, postEvents, seedKey, ack } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const CONTRACTS = fileURLToPath(new URL('../../../contracts/events/', import.meta.url));
const fixtures = readdirSync(CONTRACTS).filter((d) => /^v\d+$/.test(d)).flatMap((v) =>
  readdirSync(join(CONTRACTS, v)).filter((f) => f.endsWith('.jsonl')).sort().map((f) => ({ name: `${v}/${f.replace(/\.jsonl$/, '')}`, file: join(CONTRACTS, v, f) })));

interface Summary { events: number; spans: number; spansByKind: Record<string, number>; usageRows: number; pricedRows: number; unpricedRows: number; costUsd: number; roots: number; orphans: number }

describeDb('A6: contracts/events fixtures through the route', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, {}, { ingestBucket: noLimit() }); });
  afterAll(async () => { await t.close(); await db.drop(); });

  it('finds the v1 fixtures (six scenarios)', () => {
    expect(fixtures.filter((f) => f.name.startsWith('v1/')).length).toBeGreaterThanOrEqual(6);
  });

  const cases = fixtures.flatMap((fx): { name: string; file: string; mode: 'off' | 'on' | null }[] => (readFileSync(fx.file, 'utf8').includes('"type":"content"')
    ? [{ ...fx, mode: 'off' as const }, { ...fx, mode: 'on' as const }] : [{ ...fx, mode: null }]));

  for (const fx of cases) {
    it(`${fx.name}${fx.mode ? ` (content ${fx.mode})` : ''} → its summary.json`, async () => {
      await truncateAll(t.pool);
      const lines = readFileSync(fx.file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { projectId: string; type: string });
      const events = lines.filter((e) => e.type !== 'content');
      const content = lines.filter((e) => e.type === 'content');
      const want = JSON.parse(readFileSync(fx.file.replace(/\.jsonl$/, '.summary.json'), 'utf8')) as Summary;
      const projectId = events[0]!.projectId;
      const { key } = await seedKey(t.pool, projectId);
      if (fx.mode === 'on') await t.pool.query('UPDATE projects SET content_enabled = true WHERE id = $1', [projectId]);
      for (const [i, b] of batches(events).entries()) {
        const withContent = i === 0 && content.length > 0;
        const r = await postEvents(t.app, key, b, withContent ? { raw: JSON.stringify({ events: b, content }) } : {});
        expect(r.statusCode, r.body).toBe(200);
        const refused = withContent && fx.mode === 'off' ? content.map((_, index) => ({ index, code: 'CONTENT_OFF' })) : [];
        expect(ack(r.json())).toEqual({ accepted: b.length, rejected: [], contentRejected: refused, content: fx.mode === 'on' ? 'on' : 'off' });
      }
      if (fx.mode !== null) {
        const wantContent = (want as unknown as { content: { items: number; byKind: Record<string, number>; truncated: number; redactions: number } }).content;
        const rows = (await t.pool.query('SELECT kind, truncated, redactions_sdk FROM content')).rows as { kind: string; truncated: boolean; redactions_sdk: number }[];
        if (fx.mode === 'off') {
          expect(rows).toEqual([]);
          expect((await t.pool.query(`SELECT count(*)::int AS n FROM ingest_rejections WHERE code = 'CONTENT_OFF'`)).rows[0].n).toBe(new Set(content.map((c) => JSON.stringify(c))).size);
        } else {
          const byKind: Record<string, number> = {};
          for (const r of rows) byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
          expect({ items: rows.length, byKind, truncated: rows.filter((r) => r.truncated).length, redactions: rows.reduce((a, r) => a + r.redactions_sdk, 0) })
            .toEqual({ items: wantContent.items, byKind: wantContent.byKind, truncated: wantContent.truncated, redactions: wantContent.redactions });
        }
      }
      const q = async (sql: string) => (await t.pool.query(sql)).rows[0];
      const byKind = Object.fromEntries((await t.pool.query('SELECT kind, count(*)::int AS n FROM spans GROUP BY kind ORDER BY kind')).rows.map((r) => [r.kind, r.n]));
      const got = {
        events: events.length,
        spans: (await q('SELECT count(*)::int AS n FROM spans')).n,
        spansByKind: byKind,
        usageRows: (await q('SELECT count(*)::int AS n FROM usage')).n,
        pricedRows: (await q('SELECT count(*)::int AS n FROM usage WHERE priced')).n,
        unpricedRows: (await q('SELECT count(*)::int AS n FROM usage WHERE NOT priced AND cost_usd IS NULL')).n,
        costUsd: Number((await q('SELECT round(COALESCE(sum(cost_usd), 0), 9)::text AS c FROM usage')).c),
        roots: (await q('SELECT count(*)::int AS n FROM spans WHERE parent_span_id IS NULL')).n,
        orphans: (await q('SELECT count(*)::int AS n FROM spans s WHERE parent_span_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM spans p WHERE p.project_id = s.project_id AND p.span_id = s.parent_span_id)')).n,
      };
      const { byType: _bt, content: _content, ...rest } = want as Summary & { byType?: unknown; content?: unknown };
      expect(got).toEqual(rest);
      expect((await q('SELECT count(*)::int AS n FROM unknown_events')).n).toBe(0);
      expect((await q(`SELECT count(*)::int AS n FROM spans WHERE status = 'open'`)).n).toBe(0);
    });
  }
});
