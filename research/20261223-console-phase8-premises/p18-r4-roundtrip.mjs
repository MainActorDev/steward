// p18 — draft-0009-r4.sql / .down.sql round trip on the real schema, as the owner role: (1) up applies; a suite insert
// naming no ETag gets the column default (W18) and no NOT NULL failure; (2) down restores the 0008 schema exactly
// (`pg_dump --schema-only` of 0008-up vs 0008-up + r4 up + r4 down, schema_migrations rows aside); (3) the default
// runs list predicate uses spans_runs_prod. Credentials reach pg_dump as PG* env, never argv (W19's rule).
// Node 24.24 and 24.12.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = fileURLToPath(new URL('../../', import.meta.url));
const pg = createRequire(join(REPO, 'console/server/package.json'))('pg');
const out = (...a) => console.log(...a);
out(`node ${process.version}`);
const admin = new pg.Client({ connectionString: process.env.STEWARD_TEST_PG }); await admin.connect();
const tag = `${process.version.replace(/\W/g, '')}_${Date.now().toString(36)}`;
const MIG = join(REPO, 'console/server/migrations');
const base = new URL(process.env.STEWARD_TEST_PG);
async function fresh(name) {
  await admin.query(`CREATE DATABASE ${name} OWNER p8_owner`);
  const u = new URL(base); u.username = 'p8_owner'; u.pathname = '/' + name;
  const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
  await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (id integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
  for (const f of readdirSync(MIG).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()) { await c.query(readFileSync(join(MIG, f), 'utf8')); await c.query('INSERT INTO schema_migrations (id, name) VALUES ($1, $2)', [Number(f.slice(0, 4)), f.replace(/\.sql$/, '')]); }
  return c;
}
const schema = (name) => execFileSync(process.env.PG_DUMP ?? 'pg_dump', ['--schema-only', '--no-owner'], { env: { ...process.env, PGHOST: base.hostname, PGPORT: base.port, PGUSER: 'p8_owner', PGDATABASE: name } }).toString().split('\n').filter((l) => !l.startsWith('--') && !/^\\(un)?restrict /.test(l)).join('\n');
const a = await fresh(`p8_p18a_${tag}`); await a.end();
const bName = `p8_p18b_${tag}`; const b = await fresh(bName);
await b.query(readFileSync(join(HERE, 'draft-0009-r4.sql'), 'utf8'));
await b.query(`INSERT INTO schema_migrations (id, name) VALUES (9, '0009_evals')`);
out('(1) 0001–0008 + draft-0009-r4.sql applied as p8_owner: ok');
await b.query(`INSERT INTO projects (id, name) VALUES ('pa', 'pa')`);
const ins = await b.query(`INSERT INTO eval_suites (project_id, suite) VALUES ('pa', 'smoke') RETURNING gate_etag`).then((r) => `ok, gate_etag ${r.rows[0].gate_etag}`, (e) => `${e.code} ${e.message}`);
out(`    suite insert naming no ETag → ${ins}`);
const pl = (await b.query(`EXPLAIN SELECT s.span_id FROM spans s WHERE s.project_id = 'pa' AND s.kind = 'run' AND (s.session_id IS NULL OR s.session_id NOT LIKE 'eval:%') ORDER BY s.started_at DESC, s.span_id DESC LIMIT 51`)).rows.map((r) => r['QUERY PLAN']).join(' ');
out(`(3) default runs-list predicate plan names spans_runs_prod: ${/spans_runs_prod/.test(pl)}`);
await b.query(`DELETE FROM eval_suites`);
await b.query('BEGIN');
await b.query(readFileSync(join(HERE, 'draft-0009-r4.down.sql'), 'utf8'));
await b.query('COMMIT');
await b.end();
const sa = schema(`p8_p18a_${tag}`), sb = schema(bName);
const la = new Set(sa.split('\n')), lb = new Set(sb.split('\n'));
const onlyA = [...la].filter((l) => !lb.has(l) && l.trim()), onlyB = [...lb].filter((l) => !la.has(l) && l.trim());
out(`(2) schema 0008 vs 0008 + r4 up + r4 down: ${sa === sb ? 'identical' : `differs: only in 0008 ${JSON.stringify(onlyA.slice(0, 5))}, only after down ${JSON.stringify(onlyB.slice(0, 5))}`} (${sa.split('\n').length} lines)`);
out(`databases p8_p18a_${tag}, ${bName} left for the owner's cleanup`);
await admin.end();
