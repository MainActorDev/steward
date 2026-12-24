// p11: prototype of D13's introspection on the draft-0010 schema: every "not a usable serve key of this project" case
// answers the same `{ active: false }` through the same steps (one PK lookup + one constant-time compare against the
// row's hash or a dummy hash, then one combined boolean). Measures the time per case (2,000 warm calls each).
// Usage: STEWARD_REPO=<checkout> PGURL=postgres://p9_owner@127.0.0.1:55432/p9_p8 node p11-authorize-timing.mjs
import { createRequire } from 'node:module';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
const require = createRequire(`${process.env.STEWARD_REPO}/console/server/package.json`);
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.PGURL, max: 2 });
const KEY_RE = /^stw_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$/;
const sha = (s) => createHash('sha256').update(s, 'utf8').digest();
const DUMMY = sha('steward-console-no-such-key');
const DUMMY_ID = '0000000000000000';
async function introspect(callerProjectId, raw) {
  const m = typeof raw === 'string' ? KEY_RE.exec(raw) : null;
  // a malformed key still costs one lookup (of an id no key can have) and one compare: one path for every refusal
  const id = m ? m[1] : DUMMY_ID; const secret = m ? m[2] : 'x'.repeat(43);
  const r = await pool.query('SELECT project_id, secret_sha256, scope, revoked_at FROM project_keys WHERE id = $1', [id]);
  const row = r.rows[0];
  const ok = timingSafeEqual(row?.secret_sha256 ?? DUMMY, sha(secret));
  const active = !!m && !!row && ok && row.revoked_at === null && row.scope === 'serve' && row.project_id === callerProjectId;
  return active ? { active: true, projectId: row.project_id, keyId: id } : { active: false };
}
const mk = async (project, scope, revoked) => {
  const id = randomBytes(8).toString('hex'); const secret = randomBytes(32).toString('base64url');
  await pool.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label, revoked_at) VALUES ($1, $2, $3, 'p11', $4, 'p11', $5)`,
    [id, project, sha(secret), scope, revoked ? new Date() : null]);
  return `stw_${id}_${secret}`;
};
await pool.query(`INSERT INTO projects (id, name) VALUES ('p9s', 'p9 s'), ('p9t', 'p9 t') ON CONFLICT DO NOTHING`);
const serve = await mk('p9s', 'serve', false);
const cases = {
  'valid serve key': serve,
  'unknown key id': `stw_${randomBytes(8).toString('hex')}_${randomBytes(32).toString('base64url')}`,
  'known id, wrong secret': serve.slice(0, 21) + randomBytes(32).toString('base64url'),
  'revoked serve key': await mk('p9s', 'serve', true),
  'ingest key as the checked key': await mk('p9s', 'ingest', false),
  'evals key as the checked key': await mk('p9s', 'evals', false),
  'serve key of another project': await mk('p9t', 'serve', false),
  'malformed': 'not-a-key',
};
for (const [name, k] of Object.entries(cases)) for (let i = 0; i < 200; i++) await introspect('p9s', k); // warm
const rows = [];
for (const [name, k] of Object.entries(cases)) {
  const t = [];
  let ans;
  for (let i = 0; i < 2000; i++) { const s = process.hrtime.bigint(); ans = await introspect('p9s', k); t.push(Number(process.hrtime.bigint() - s) / 1000); }
  t.sort((a, b) => a - b);
  rows.push(`${name.padEnd(32)} answer ${JSON.stringify(ans.active ? { active: true } : ans).padEnd(17)} p50 ${t[1000].toFixed(0)} µs  p90 ${t[1800].toFixed(0)} µs`);
}
console.log(rows.join('\n'));
const refusals = new Set();
for (const [name, k] of Object.entries(cases)) if (name !== 'valid serve key') refusals.add(JSON.stringify(await introspect('p9s', k)));
console.log('distinct answer bodies over the 7 refusal cases:', refusals.size, [...refusals].join(' '));
await pool.query(`DELETE FROM project_keys WHERE label = 'p11'`);
console.log('node', process.version);
await pool.end();
