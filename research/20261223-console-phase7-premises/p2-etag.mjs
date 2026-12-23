// p2: strong ETag + If-None-Match on the Console's Fastify 5 (the version in console/server's lockfile).
// Models the planned GET /v1/agents/:agentId/aliases/:alias handler (no DB: a counter stands for the "heavy" work,
// i.e. loading the config jsonb). Checks: 200 with ETag, 304 with no body, If-None-Match list / weak / * forms,
// whether Fastify adds its own ETag or alters ours, and the Console's global onSend shape (no-store only under /api).
// Env: STEWARD_REPO. Usage: node p2-etag.mjs
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const require = createRequire(join(process.env.STEWARD_REPO, 'console/server/package.json'));
const Fastify = require('fastify');
console.log(`fastify ${require('fastify/package.json').version}, node ${process.version}`);
const app = Fastify();
// the Console's global onSend (app.ts): no-store only for /api routes
app.addHook('onSend', async (req, reply) => { if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store'); });
let version = 3; const sha = () => createHash('sha256').update(`config-v${version}`).digest('hex');
let heavyLoads = 0;
// RFC 9110 §13.1.2: If-None-Match uses WEAK comparison; "*" matches any current representation
function matches(inm, etag) {
  if (!inm) return false;
  if (inm.trim() === '*') return true;
  return inm.split(',').map((t) => t.trim().replace(/^W\//, '')).includes(etag);
}
app.register(async (v1) => {
  v1.get('/agents/:agentId/aliases/:alias', async (req, reply) => {
    const etag = `"${sha().slice(0, 32)}"`; // cheap: alias row + version's stored sha (p1 part 5)
    reply.header('etag', etag).header('cache-control', 'private, no-cache');
    if (matches(req.headers['if-none-match'], etag)) return reply.code(304).send();
    heavyLoads++;
    return { agentId: req.params.agentId, alias: req.params.alias, version, config: { systemPrompt: 'x'.repeat(2000), model: 'm' } };
  });
}, { prefix: '/v1' });
await app.ready();
const get = (h = {}) => app.inject({ method: 'GET', url: '/v1/agents/bot/aliases/prod', headers: h });
const show = (label, r) => console.log(`${label}: ${r.statusCode} etag=${r.headers.etag ?? '-'} cache-control=${r.headers['cache-control'] ?? '-'} content-length=${r.headers['content-length'] ?? '-'} content-type=${r.headers['content-type'] ?? '-'} bodyBytes=${r.rawPayload.length} heavyLoads=${heavyLoads}`);
const r1 = await get(); show('A first GET', r1);
const et = r1.headers.etag;
show('B If-None-Match same', await get({ 'if-none-match': et }));
show('C If-None-Match list', await get({ 'if-none-match': `"zzz", ${et}` }));
show('D If-None-Match weak form', await get({ 'if-none-match': `W/${et}` }));
show('E If-None-Match *', await get({ 'if-none-match': '*' }));
show('F If-None-Match other', await get({ 'if-none-match': '"other"' }));
version = 4; show('G alias moved, old ETag', await get({ 'if-none-match': et }));
version = 3; show('H alias moved back to v3, old ETag (same representation)', await get({ 'if-none-match': et }));
await app.close();
// I: does Fastify add an ETag by itself on a route that sets none?
const bare = Fastify(); bare.get('/x', async () => ({ a: 1 })); await bare.ready();
const ri = await bare.inject({ method: 'GET', url: '/x' }); console.log(`I route without our header: etag=${ri.headers.etag ?? '-'} (Fastify core adds none)`); await bare.close();
