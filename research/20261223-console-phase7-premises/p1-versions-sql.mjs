// p1: draft migration 0008 on the real schema (0001-0007), run as a NON-superuser role that owns the tables
// (the Console's documented role: LOGIN CREATEDB NOSUPERUSER; it runs its own migrations, so it owns them).
// Proves: immutability of agent_versions (trigger vs REVOKE), project delete cascade, created_by FK trap,
// version numbering under 20 concurrent creates (counter row vs max()+1), conditional alias moves.
// Env: STEWARD_REPO (repo root), PGPORT (55432). Usage: node p1-versions-sql.mjs
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const repo = process.env.STEWARD_REPO;
const require = createRequire(join(repo, 'console/server/package.json'));
const pg = require('pg');
const port = Number(process.env.PGPORT ?? 55432);
const tag = `${process.version.replace(/\W/g, '')}_${Date.now().toString(36)}`;
const db = `p7_ver_${tag}`;
const role = `p7_role_${tag}`;
const su = new pg.Client({ host: '127.0.0.1', port, user: 'postgres', database: 'postgres' });
await su.connect();
await su.query(`CREATE ROLE ${role} LOGIN CREATEDB NOSUPERUSER PASSWORD 'p7'`);
await su.query(`CREATE DATABASE ${db} OWNER ${role}`);
await su.end();
console.log(`database ${db}, role ${role} (non-superuser, owns the tables)`);
const cfg = { host: '127.0.0.1', port, user: role, password: 'p7', database: db };
const c = new pg.Client(cfg); await c.connect();
const migDir = join(repo, 'console/server/migrations');
for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql')).sort()) await c.query(readFileSync(join(migDir, f), 'utf8'));
console.log('applied released migrations 0001-0007');

const DRAFT_0008 = `
CREATE TABLE agents (
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_id text NOT NULL CHECK (agent_id ~ '^[a-z0-9][a-z0-9._-]{0,127}$'),
  next_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, agent_id));
CREATE TABLE agent_versions (
  project_id text NOT NULL, agent_id text NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  config jsonb NOT NULL, config_sha256 text NOT NULL CHECK (config_sha256 ~ '^[0-9a-f]{64}$'),
  config_bytes integer NOT NULL CHECK (config_bytes <= 65536),
  note text CHECK (length(note) <= 500),
  created_by_user_id uuid NULL,            -- no FK on purpose: ON DELETE SET NULL would UPDATE an immutable row
  created_by_label text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, agent_id, version),
  FOREIGN KEY (project_id, agent_id) REFERENCES agents ON DELETE CASCADE);
CREATE FUNCTION agent_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'agent_versions rows are immutable' USING ERRCODE = 'P0001'; END $$;
CREATE TRIGGER agent_versions_no_update BEFORE UPDATE ON agent_versions
  FOR EACH ROW EXECUTE FUNCTION agent_versions_immutable();
CREATE TABLE agent_aliases (
  project_id text NOT NULL, agent_id text NOT NULL,
  alias text NOT NULL CHECK (alias ~ '^[a-z][a-z0-9-]{0,31}$'),
  version integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by_label text NOT NULL,
  PRIMARY KEY (project_id, agent_id, alias),
  FOREIGN KEY (project_id, agent_id) REFERENCES agents ON DELETE CASCADE,
  FOREIGN KEY (project_id, agent_id, version) REFERENCES agent_versions);
CREATE TABLE agent_alias_moves (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id text NOT NULL, agent_id text NOT NULL, alias text NOT NULL,
  from_version integer NULL, to_version integer NOT NULL, by_label text NOT NULL, at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id, agent_id) REFERENCES agents ON DELETE CASCADE);
CREATE INDEX agent_alias_moves_by_alias ON agent_alias_moves (project_id, agent_id, alias, at DESC, id DESC);
`;
await c.query(DRAFT_0008);
console.log('applied draft 0008');
await c.query(`INSERT INTO projects (id, name) VALUES ('pa', 'A'), ('pb', 'B')`);

const sha = (s) => require('node:crypto').createHash('sha256').update(s).digest('hex');
async function createVersion(client, project, agent, config, label = 'admin') {
  // the plan's form: agent row upsert, then the counter bump (row lock) and the insert, one transaction
  const text = JSON.stringify(config);
  await client.query('BEGIN');
  try {
    await client.query(`INSERT INTO agents (project_id, agent_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [project, agent]);
    const { rows: [r] } = await client.query(`UPDATE agents SET next_version = next_version + 1 WHERE project_id = $1 AND agent_id = $2 RETURNING next_version - 1 AS v`, [project, agent]);
    await client.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [project, agent, r.v, text, sha(text), Buffer.byteLength(text), label]);
    await client.query('COMMIT');
    return r.v;
  } catch (e) { await client.query('ROLLBACK'); throw e; }
}
async function createVersionMaxPlusOne(client, project, agent, config) {
  const text = JSON.stringify(config);
  await client.query('BEGIN');
  try {
    await client.query(`INSERT INTO agents (project_id, agent_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [project, agent]);
    const { rows: [r] } = await client.query(`SELECT coalesce(max(version), 0) + 1 AS v FROM agent_versions WHERE project_id = $1 AND agent_id = $2`, [project, agent]);
    await client.query(`INSERT INTO agent_versions (project_id, agent_id, version, config, config_sha256, config_bytes, created_by_label) VALUES ($1,$2,$3,$4,$5,$6,'x')`,
      [project, agent, r.v, text, sha(text), Buffer.byteLength(text)]);
    await client.query('COMMIT');
    return r.v;
  } catch (e) { await client.query('ROLLBACK'); throw e; }
}
const pool = new pg.Pool({ ...cfg, max: 25 });

// 1. 20 concurrent creates on a NEW agent, 5 rounds
for (let round = 1; round <= 5; round++) {
  const agent = `conc-${round}`;
  const res = await Promise.allSettled(Array.from({ length: 20 }, async (_, i) => { const cl = await pool.connect(); try { return await createVersion(cl, 'pa', agent, { systemPrompt: `p${i}`, model: 'm' }); } finally { cl.release(); } }));
  const ok = res.filter((x) => x.status === 'fulfilled').map((x) => x.value).sort((a, b) => a - b);
  const bad = res.filter((x) => x.status === 'rejected').map((x) => x.reason.code);
  console.log(`1 counter form, round ${round}: ${ok.length} created, versions ${ok[0]}..${ok.at(-1)}, gaps/dupes ${ok.some((v, i) => v !== i + 1) ? 'YES' : 'none'}, errors ${JSON.stringify(bad)}`);
}
// 1b. break: max()+1
for (let round = 1; round <= 3; round++) {
  const agent = `maxp1-${round}`;
  const res = await Promise.allSettled(Array.from({ length: 20 }, async (_, i) => { const cl = await pool.connect(); try { return await createVersionMaxPlusOne(cl, 'pa', agent, { systemPrompt: `p${i}` }); } finally { cl.release(); } }));
  const ok = res.filter((x) => x.status === 'fulfilled').length;
  const codes = {}; for (const x of res) if (x.status === 'rejected') codes[x.reason.code] = (codes[x.reason.code] ?? 0) + 1;
  console.log(`1b break max()+1, round ${round}: ${ok}/20 created, failures by SQLSTATE ${JSON.stringify(codes)}`);
}
// 1c. a failed insert after the bump leaves no gap (rollback reverts the counter)
await createVersion(c, 'pa', 'gap', { a: 1 });
try { await createVersion(c, 'pa', 'gap', { a: 'x'.repeat(70000) }); } catch (e) { console.log(`1c oversize insert refused: ${e.code} (${e.constraint ?? ''})`); }
const v3 = await createVersion(c, 'pa', 'gap', { a: 2 });
console.log(`1c next version after a refused create: ${v3} (expected 2)`);

// 2. immutability as the owning non-superuser role
for (const [label, sql] of [
  ['UPDATE config', `UPDATE agent_versions SET config = '{"x":1}' WHERE project_id = 'pa' AND agent_id = 'gap' AND version = 1`],
  ['UPDATE note', `UPDATE agent_versions SET note = 'n' WHERE project_id = 'pa' AND agent_id = 'gap' AND version = 1`],
  ['SET session_replication_role = replica', `SET session_replication_role = replica`],
]) { try { const r = await c.query(sql); console.log(`2 ${label}: ALLOWED (${r.rowCount ?? ''})`); } catch (e) { console.log(`2 ${label}: refused ${e.code} ${e.message}`); } }
// 2b. REVOKE alone (no trigger) against the owner
await c.query(`CREATE TABLE rv (a int); INSERT INTO rv VALUES (1); REVOKE UPDATE ON rv FROM ${role}`);
try { await c.query(`UPDATE rv SET a = 2`); console.log('2b REVOKE UPDATE from the owner: UPDATE still ALLOWED'); } catch (e) { console.log(`2b REVOKE UPDATE from the owner: refused ${e.code}`); }
await c.query(`GRANT UPDATE ON rv TO ${role}`);
try { await c.query(`UPDATE rv SET a = 3`); console.log('2b owner re-grants itself: UPDATE ALLOWED again'); } catch (e) { console.log(`2b after re-grant: refused ${e.code}`); }
// 2c. the owner can disable the trigger (so the trigger guards against code bugs, not a hostile owner)
try { await c.query(`ALTER TABLE agent_versions DISABLE TRIGGER agent_versions_no_update`); console.log('2c owner can DISABLE TRIGGER: yes (re-enabled)'); await c.query(`ALTER TABLE agent_versions ENABLE TRIGGER agent_versions_no_update`); } catch (e) { console.log(`2c DISABLE TRIGGER refused ${e.code}`); }
// 2d. the FK trap: created_by with ON DELETE SET NULL would UPDATE the row on user delete
await c.query(`CREATE TABLE trap (id int PRIMARY KEY, u uuid REFERENCES users(id) ON DELETE SET NULL)`);
await c.query(`CREATE TRIGGER trap_no_update BEFORE UPDATE ON trap FOR EACH ROW EXECUTE FUNCTION agent_versions_immutable()`);
const { rows: [u] } = await c.query(`INSERT INTO users (email, name, role) VALUES ('t@example.org', 'T', 'admin') RETURNING id`);
await c.query(`INSERT INTO trap VALUES (1, $1)`, [u.id]);
try { await c.query(`DELETE FROM users WHERE id = $1`, [u.id]); console.log('2d user delete with SET NULL FK: allowed'); } catch (e) { console.log(`2d user delete with SET NULL FK on an immutable table: refused ${e.code} (${e.message}) -> no FK on created_by`); }

// 3. aliases: conditional moves (expected current version), 20 concurrent admins
await c.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, updated_by_label) VALUES ('pa', 'conc-1', 'prod', 1, 'seed')`);
async function moveAlias(cl, to, expected, label) {
  await cl.query('BEGIN');
  try {
    const { rows } = await cl.query(`UPDATE agent_aliases SET version = $1, updated_at = clock_timestamp(), updated_by_label = $3
      WHERE project_id = 'pa' AND agent_id = 'conc-1' AND alias = 'prod' AND version = $2 RETURNING version`, [to, expected, label]);
    if (rows.length === 0) {
      const { rows: [cur] } = await cl.query(`SELECT version FROM agent_aliases WHERE project_id = 'pa' AND agent_id = 'conc-1' AND alias = 'prod'`);
      await cl.query('ROLLBACK');
      return cur.version === to ? 'same-target-200' : `409-ALIAS_MOVED(now ${cur.version})`;
    }
    await cl.query(`INSERT INTO agent_alias_moves (project_id, agent_id, alias, from_version, to_version, by_label) VALUES ('pa','conc-1','prod',$1,$2,$3)`, [expected, to, label]);
    await cl.query('COMMIT');
    return 'moved';
  } catch (e) { await cl.query('ROLLBACK'); throw e; }
}
const moves = await Promise.all(Array.from({ length: 20 }, async (_, i) => { const cl = await pool.connect(); try { return await moveAlias(cl, 2 + (i % 10), 1, `admin${i}`); } finally { cl.release(); } }));
const tally = {}; for (const m of moves) { const k = m.startsWith('409') ? '409-ALIAS_MOVED' : m; tally[k] = (tally[k] ?? 0) + 1; }
const { rows: [hist] } = await c.query(`SELECT count(*)::int AS n FROM agent_alias_moves`);
console.log(`3 20 concurrent moves expecting v1 (targets v2..v11): ${JSON.stringify(tally)}; history rows ${hist.n}`);
// 3b. break: unconditional move (last writer wins, every admin "succeeds")
let wins = 0;
await Promise.all(Array.from({ length: 20 }, async (_, i) => { const cl = await pool.connect(); try { const r = await cl.query(`UPDATE agent_aliases SET version = $1, updated_by_label = 'b' WHERE project_id = 'pa' AND agent_id = 'conc-1' AND alias = 'prod'`, [2 + (i % 10)]); wins += r.rowCount; } finally { cl.release(); } }));
console.log(`3b break, unconditional UPDATE: ${wins}/20 report success (each admin is told they moved it)`);
// 3c. alias pointing at a version of another agent / a missing version
try { await c.query(`UPDATE agent_aliases SET version = 99 WHERE project_id = 'pa' AND agent_id = 'conc-1' AND alias = 'prod'`); console.log('3c alias to a missing version: ALLOWED'); } catch (e) { console.log(`3c alias to a missing version: refused ${e.code}`); }
// 3d. a version that an alias points at cannot be deleted on its own
try { await c.query(`DELETE FROM agent_versions WHERE project_id = 'pa' AND agent_id = 'conc-1'`); console.log('3d delete versions under an alias: ALLOWED'); } catch (e) { console.log(`3d delete versions under an alias: refused ${e.code}`); }

// 3e. first move of a NEW alias: 20 admins at once with expectedVersion null (INSERT ... ON CONFLICT DO NOTHING)
const firsts = await Promise.all(Array.from({ length: 20 }, async (_, i) => { const cl = await pool.connect(); try {
  await cl.query('BEGIN');
  const r = await cl.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, updated_by_label) VALUES ('pa','conc-2','staging',$1,$2) ON CONFLICT DO NOTHING RETURNING version`, [1 + (i % 5), `admin${i}`]);
  if (r.rowCount === 1) { await cl.query(`INSERT INTO agent_alias_moves (project_id, agent_id, alias, from_version, to_version, by_label) VALUES ('pa','conc-2','staging',NULL,$1,$2)`, [1 + (i % 5), `admin${i}`]); await cl.query('COMMIT'); return 'created'; }
  const { rows: [cur] } = await cl.query(`SELECT version FROM agent_aliases WHERE project_id='pa' AND agent_id='conc-2' AND alias='staging'`);
  await cl.query('ROLLBACK'); return cur.version === 1 + (i % 5) ? 'same-target-200' : '409-ALIAS_MOVED';
} finally { cl.release(); } }));
const t3e = {}; for (const m of firsts) t3e[m] = (t3e[m] ?? 0) + 1;
const { rows: [h3e] } = await c.query(`SELECT count(*)::int AS n FROM agent_alias_moves WHERE agent_id = 'conc-2'`);
console.log(`3e 20 concurrent first moves of a new alias: ${JSON.stringify(t3e)}; history rows ${h3e.n}`);

// 4. project delete cascades through agents -> versions, aliases, moves (FK alias->version is NO ACTION, checked at statement end)
await createVersion(c, 'pb', 'bot', { systemPrompt: 'b' });
await c.query(`INSERT INTO agent_aliases (project_id, agent_id, alias, version, updated_by_label) VALUES ('pb','bot','prod',1,'s')`);
await c.query(`INSERT INTO agent_alias_moves (project_id, agent_id, alias, to_version, by_label) VALUES ('pb','bot','prod',1,'s')`);
try {
  await c.query(`DELETE FROM projects WHERE id = 'pb'`);
  const { rows: [n] } = await c.query(`SELECT (SELECT count(*) FROM agents WHERE project_id='pb') + (SELECT count(*) FROM agent_versions WHERE project_id='pb') + (SELECT count(*) FROM agent_aliases WHERE project_id='pb') + (SELECT count(*) FROM agent_alias_moves WHERE project_id='pb') AS left`);
  console.log(`4 project delete cascades: ok, rows left ${n.left}`);
} catch (e) { console.log(`4 project delete: refused ${e.code} ${e.message}`); }

// 5. the 304 read: alias -> version + sha only (no config fetch), plan shape
const { rows: plan } = await c.query(`EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) SELECT a.version, v.config_sha256 FROM agent_aliases a JOIN agent_versions v USING (project_id, agent_id, version) WHERE a.project_id = 'pa' AND a.agent_id = 'conc-1' AND a.alias = 'prod'`);
console.log('5 ETag read plan:\n  ' + plan.map((r) => r['QUERY PLAN']).join('\n  '));
await pool.end(); await c.end();
