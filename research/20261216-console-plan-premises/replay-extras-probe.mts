// Probe (r2, review R15 and the same class found while fixing it): are the per-key rejected-item count
// and the unknown_events rows idempotent when the exporter resends a batch after a lost ack?
// Planned: unknown_events keyed (project_id, item_sha256) ON CONFLICT DO NOTHING; rejections recorded as
// rows in ingest_rejections keyed (key_id, item_sha256) and counted, instead of a counter.
// Mutations: counter (rejected_items += n per request, the r1 prototype) | serial-unknown (bigserial rows, r1)
// Run from the steward worktree root: node --import tsx <this file> <pgport> [mutation]
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
const require = createRequire(process.cwd() + '/package.json');
const pg = require('pg');
const [PORT, MUT = 'none'] = [Number(process.argv[2]), process.argv[3]];
const admin = new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: process.env.PROBE_SU_PASSWORD, database: 'postgres' }); await admin.connect();
await admin.query('DROP DATABASE IF EXISTS replay_extras'); await admin.query('CREATE DATABASE replay_extras');
const c = new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: process.env.PROBE_SU_PASSWORD, database: 'replay_extras' }); await c.connect();
await c.query(`CREATE TABLE project_keys(id text PRIMARY KEY, project_id text NOT NULL, rejected_items bigint NOT NULL DEFAULT 0);
  INSERT INTO project_keys VALUES ('k1', 'pa', 0);
  CREATE TABLE ingest_rejections(key_id text NOT NULL, item_sha256 bytea NOT NULL, project_id text NOT NULL, code text NOT NULL,
    first_seen_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (key_id, item_sha256));
  CREATE TABLE unknown_events(id bigserial, project_id text NOT NULL, item_sha256 bytea NOT NULL, key_id text NOT NULL, type text, v integer, raw jsonb NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now() ${MUT === 'serial-unknown' ? '' : ', PRIMARY KEY (project_id, item_sha256)'});`);
const sha = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest();
async function post(items: any[]) { // the planned write for these two classes only
  const rejected = items.filter((i) => i.bad); const unknown = items.filter((i) => !i.bad && i.type === 'content');
  await c.query('BEGIN');
  if (MUT === 'counter') await c.query(`UPDATE project_keys SET rejected_items = rejected_items + $1 WHERE id = 'k1'`, [rejected.length]);
  else if (rejected.length) await c.query(`INSERT INTO ingest_rejections(key_id, item_sha256, project_id, code) SELECT 'k1', h, 'pa', 'INVALID_EVENT' FROM unnest($1::bytea[]) h
      ON CONFLICT (key_id, item_sha256) DO UPDATE SET last_seen_at = now()`, [rejected.map(sha)]);
  if (unknown.length) await c.query(`INSERT INTO unknown_events(project_id, item_sha256, key_id, type, v, raw) SELECT 'pa', h, 'k1', 'content', 1, r FROM unnest($1::bytea[], $2::jsonb[]) AS x(h, r)
      ${MUT === 'serial-unknown' ? '' : 'ON CONFLICT (project_id, item_sha256) DO NOTHING'}`, [unknown.map(sha), unknown.map((u) => JSON.stringify(u))]);
  await c.query('COMMIT');
}
const batch = [{ type: 'tool.end', spanId: 'zz', bad: true }, { type: 'content', seq: 0 }, { type: 'content', seq: 1 }, { type: 'run.end', spanId: 'a1' }];
await post(batch); await post(batch); await post(batch); // the original and two resends
const rej = MUT === 'counter'
  ? Number((await c.query(`SELECT rejected_items FROM project_keys WHERE id = 'k1'`)).rows[0].rejected_items)
  : (await c.query(`SELECT count(*)::int AS n FROM ingest_rejections WHERE key_id = 'k1'`)).rows[0].n;
const unk = (await c.query(`SELECT count(*)::int AS n FROM unknown_events`)).rows[0].n;
const ok1 = rej === 1, ok2 = unk === 2;
console.log(`${ok1 ? 'PASS' : 'FAIL'} one invalid item sent 3 times counts once — ${rej}`);
console.log(`${ok2 ? 'PASS' : 'FAIL'} two unknown items sent 3 times are stored twice — ${unk}`);
await c.end(); await admin.query('DROP DATABASE replay_extras'); await admin.end();
console.log(`mutation = ${MUT}`);
console.log(`RESULT ${ok1 && ok2 ? 'GREEN' : 'RED'} (${Number(ok1) + Number(ok2)}/2 pass)`);
process.exitCode = ok1 && ok2 ? 0 : 1;
