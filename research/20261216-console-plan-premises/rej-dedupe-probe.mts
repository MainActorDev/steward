// Probe (r3, re-review N1 + N6): rejected and unknown items under the planned write.
// Planned: in memory, de-duplicate rejected and unknown items by item_sha256 and sort both arrays by it
// (as spans are de-duplicated and sorted by span_id, E3); ingest_rejections: one INSERT ... ON CONFLICT DO UPDATE
// SET last_seen_at = now() RETURNING (xmax = 0) AS inserted; project_keys.rejected_total += rows with
// inserted = true, in the same transaction; unknown_events ON CONFLICT DO NOTHING.
// Checks: same rejected item twice in one batch; same unknown item twice; 3 resends; retention of old rows
// leaves the total; 30 rounds of two concurrent opposite-order batches on two connections → 0 deadlocks.
// Mutations: no-dedupe (21000) | unsorted (deadlocks) | total-per-request (total += rejected items per request)
//            | upsert-counts-all (total += rowCount, which includes conflicting rows)
// Run from the steward worktree root: node --import tsx <this file> <pgport> [mutation]
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
const require = createRequire(process.cwd() + '/package.json');
const pg = require('pg');
const [PORT, MUT = 'none'] = [Number(process.argv[2]), process.argv[3]];
const cfg = (database: string) => ({ host: '127.0.0.1', port: PORT, user: 'postgres', password: process.env.PROBE_SU_PASSWORD, database });
const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`); };
const admin = new pg.Client(cfg('postgres')); await admin.connect();
await admin.query('DROP DATABASE IF EXISTS rej_probe'); await admin.query('CREATE DATABASE rej_probe');
const c1 = new pg.Client(cfg('rej_probe')); await c1.connect();
const c2 = new pg.Client(cfg('rej_probe')); await c2.connect();
await c1.query(`CREATE TABLE project_keys(id text PRIMARY KEY, project_id text NOT NULL, rejected_total bigint NOT NULL DEFAULT 0);
  INSERT INTO project_keys VALUES ('k1', 'pa', 0);
  CREATE TABLE ingest_rejections(key_id text NOT NULL, item_sha256 bytea NOT NULL, project_id text NOT NULL, code text NOT NULL,
    first_seen_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (key_id, item_sha256));
  CREATE TABLE unknown_events(id bigserial PRIMARY KEY, project_id text NOT NULL, item_sha256 bytea NOT NULL, key_id text NOT NULL,
    type text, raw jsonb NOT NULL, received_at timestamptz NOT NULL DEFAULT now(), UNIQUE (project_id, item_sha256));`);
const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest();
type It = { h: Buffer; raw: unknown };
const prep = (xs: unknown[]): It[] => {
  let items = xs.map((raw) => ({ h: sha(raw), raw }));
  if (MUT !== 'no-dedupe') { const m = new Map<string, It>(); for (const i of items) if (!m.has(i.h.toString('hex'))) m.set(i.h.toString('hex'), i); items = [...m.values()]; }
  if (MUT !== 'unsorted') items.sort((a, b) => Buffer.compare(a.h, b.h));
  return items;
};
async function post(c: any, rejectedRaw: unknown[], unknownRaw: unknown[]) {
  const rej = prep(rejectedRaw); const unk = prep(unknownRaw);
  await c.query('BEGIN');
  try {
    if (rej.length) {
      // one statement: upsert last_seen_at and report per row whether it was newly inserted (xmax = 0)
      const r = await c.query(`INSERT INTO ingest_rejections(key_id, item_sha256, project_id, code) SELECT 'k1', h, 'pa', 'INVALID_EVENT' FROM unnest($1::bytea[]) h
        ON CONFLICT (key_id, item_sha256) DO UPDATE SET last_seen_at = now() RETURNING (xmax = 0) AS inserted`, [rej.map((i) => i.h)]);
      const inserted = MUT === 'upsert-counts-all' ? r.rowCount : r.rows.filter((x: any) => x.inserted).length;
      const add = MUT === 'total-per-request' ? rejectedRaw.length : inserted;
      if (add) await c.query(`UPDATE project_keys SET rejected_total = rejected_total + $1 WHERE id = 'k1'`, [add]);
    }
    if (unk.length) await c.query(`INSERT INTO unknown_events(project_id, item_sha256, key_id, type, raw) SELECT 'pa', h, 'k1', 'content', r FROM unnest($1::bytea[], $2::jsonb[]) AS x(h, r)
        ON CONFLICT (project_id, item_sha256) DO NOTHING`, [unk.map((i) => i.h), unk.map((i) => JSON.stringify(i.raw))]);
    await c.query('COMMIT');
    return { ok: true as const };
  } catch (err: any) { await c.query('ROLLBACK'); return { ok: false as const, code: err.code as string }; }
}
const total = async () => Number((await c1.query(`SELECT rejected_total FROM project_keys WHERE id = 'k1'`)).rows[0].rejected_total);
const count = async (t: string) => (await c1.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;

// N1a: the same PROJECT_MISMATCH item twice in one batch (a resent event from an app with the wrong projectId)
const dupRej = { type: 'run.end', projectId: 'other', spanId: 'aaaaaaaaaaaaaaaa' };
const a = await post(c1, [dupRej, dupRej], []);
check('N1a same rejected item twice in one batch → stored, one row', a.ok && (await count('ingest_rejections')) === 1, a.ok ? `rows ${await count('ingest_rejections')}` : `error ${a.code}`);
// N1a': the same unknown item twice
const dupUnk = { type: 'content', seq: 7 };
const b = await post(c1, [], [dupUnk, dupUnk]);
check('N1a\' same unknown item twice in one batch → one row', b.ok && (await count('unknown_events')) === 1, b.ok ? `rows ${await count('unknown_events')}` : `error ${b.code}`);
// N6: resends keep the total at the number of distinct rejected items
await post(c1, [dupRej], []); await post(c1, [dupRej], []);
check('N6 the same rejected item over 4 posts → rejected_total 1', (await total()) === 1, `total ${await total()}`);
await c1.query(`UPDATE ingest_rejections SET first_seen_at = now() - interval '40 days', last_seen_at = now() - interval '40 days'`);
await c1.query(`DELETE FROM ingest_rejections WHERE last_seen_at < now() - interval '30 days'`); // the retention job
check('N6 retention deletes old rows; rejected_total unchanged', (await count('ingest_rejections')) === 0 && (await total()) === 1, `rows ${await count('ingest_rejections')} total ${await total()}`);
// N1b: 30 rounds of two concurrent batches holding the same 40 rejected + 40 unknown items in opposite order
let deadlocks = 0; let other = 0;
for (let r = 0; r < 30; r++) {
  const rj = Array.from({ length: 40 }, (_, i) => ({ round: r, bad: i }));
  const uk = Array.from({ length: 40 }, (_, i) => ({ round: r, type: 'content', seq: i }));
  const rs = await Promise.all([post(c1, rj, uk), post(c2, [...rj].reverse(), [...uk].reverse())]);
  for (const x of rs) if (!x.ok) { if (x.code === '40P01') deadlocks++; else other++; }
}
const expectTotal = 1 + 30 * 40;
check('N1b concurrent opposite-order batches: 0 deadlocks', deadlocks === 0 && other === 0, `deadlocks ${deadlocks} other ${other}`);
check('N6 after the concurrent rounds: total = distinct rejected items stored', (await total()) === 1 + (await c1.query(`SELECT count(*)::int AS n FROM ingest_rejections`)).rows[0].n && (await total()) === expectTotal, `total ${await total()} expected ${expectTotal}`);
await c1.end(); await c2.end(); await admin.query('DROP DATABASE rej_probe'); await admin.end();
const failed = results.filter((r) => !r.ok).length;
console.log(`mutation = ${MUT}`);
console.log(`RESULT ${failed === 0 ? 'GREEN' : 'RED'} (${results.length - failed}/${results.length} pass)`);
process.exitCode = failed === 0 ? 0 : 1;
