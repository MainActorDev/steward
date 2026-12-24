// p13: on the RELEASED 0.6.0 server (source at console-v0.6.0), a key row of scope 'serve' (planted with the draft-0010
// CHECK applied by hand, which 0.6.0 does not look at) is refused by every released key route: /v1/events, /v1/budget,
// /v1/evals, /v1/approvals. Shows the scope check 9.3 relies on is already in the released hook (key-auth.ts).
// Usage: STEWARD_REPO=<checkout> PGURL=… BASE=http://127.0.0.1:<port> node p13-serve-key-refused.mjs
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
const require = createRequire(`${process.env.STEWARD_REPO}/console/server/package.json`);
const { Client } = require('pg');
const c = new Client({ connectionString: process.env.PGURL }); await c.connect();
await c.query(`ALTER TABLE project_keys DROP CONSTRAINT project_keys_scope_check`);
await c.query(`ALTER TABLE project_keys ADD CONSTRAINT project_keys_scope_check CHECK (scope IN ('ingest', 'evals', 'serve'))`);
const id = randomBytes(8).toString('hex'); const secret = randomBytes(32).toString('base64url');
await c.query(`INSERT INTO project_keys (id, project_id, secret_sha256, label, scope, created_by_label) VALUES ($1, 'p9-live', $2, 'p13', 'serve', 'p13')`, [id, createHash('sha256').update(secret).digest()]);
const auth = { authorization: `Bearer stw_${id}_${secret}`, 'content-type': 'application/json' };
const B = process.env.BASE;
for (const [m, p, body] of [['POST', '/v1/events', '{"events":[]}'], ['GET', '/v1/budget'], ['POST', '/v1/evals', '{}'], ['POST', '/v1/approvals', '{}'], ['GET', '/v1/agents/a/aliases/prod']]) {
  const r = await fetch(B + p, { method: m, headers: auth, ...(body ? { body } : {}) });
  const t = await r.text(); console.log(`${m} ${p} with a serve key: ${r.status} ${JSON.parse(t).code} "${JSON.parse(t).detail}"`);
}
await c.query(`DELETE FROM project_keys WHERE label = 'p13'`);
await c.query(`ALTER TABLE project_keys DROP CONSTRAINT project_keys_scope_check`);
await c.query(`ALTER TABLE project_keys ADD CONSTRAINT project_keys_scope_check CHECK (scope IN ('ingest', 'evals'))`);
await c.end();
