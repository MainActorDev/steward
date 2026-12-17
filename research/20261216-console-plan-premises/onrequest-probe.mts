// Probe (r2, review R13): in Fastify 5 (the repo's locked version), does an onRequest hook answer
// before the body is read and parsed? Baseline: key check in onRequest on the /v1 scope.
// Mutation `prehandler`: the same check in preHandler (runs after parsing).
// Run from the steward worktree root: node --import tsx <this file> [prehandler]
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/package.json');
const Fastify = require('fastify');
const MUT = process.argv[2] ?? 'none';
const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`); };

let parsed = 0;
const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req: any, body: string, done: any) => {
  parsed++; try { done(null, JSON.parse(body)); } catch (err: any) { err.statusCode = 400; done(err); }
});
app.setErrorHandler((err: any, _req: any, reply: any) => reply.code(err.statusCode ?? 500).send({ code: err.code ?? 'ERR', status: err.statusCode }));
await app.register(async (v1: any) => {
  const auth = async (req: any, reply: any) => {
    if (req.headers.authorization !== 'Bearer stw_good') return reply.code(401).send({ code: 'KEY_INVALID' });
    const enc = req.headers['content-encoding'];
    if (enc && enc !== 'identity') return reply.code(415).send({ code: 'UNSUPPORTED_MEDIA_TYPE' });
  };
  v1.addHook(MUT === 'prehandler' ? 'preHandler' : 'onRequest', auth);
  v1.post('/events', async (req: any) => ({ n: req.body.events.length }));
}, { prefix: '/v1' });
await app.ready();

const malformed = '{"events": [' + 'x'.repeat(900 * 1024); // ~0.9 MiB, not JSON
const big = '{"events":[' + Array.from({ length: 4000 }, () => '"' + 'y'.repeat(300) + '"').join(',') + ']}'; // ~1.2 MiB
parsed = 0;
const r1 = await app.inject({ method: 'POST', url: '/v1/events', payload: malformed, headers: { 'content-type': 'application/json', authorization: 'Bearer nope' } });
check('bad key + malformed 0.9 MiB body → 401 KEY_INVALID, body never parsed', r1.statusCode === 401 && parsed === 0, `${r1.statusCode} ${r1.body} parsed=${parsed}`);
parsed = 0;
const r2 = await app.inject({ method: 'POST', url: '/v1/events', payload: big, headers: { 'content-type': 'application/json', authorization: 'Bearer nope' } });
check('bad key + 1.2 MiB body → 401 (not 413)', r2.statusCode === 401, `${r2.statusCode} ${r2.body}`);
parsed = 0;
const r3 = await app.inject({ method: 'POST', url: '/v1/events', payload: '{"events":[1]}', headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', authorization: 'Bearer stw_good' } });
check('good key + Content-Encoding gzip → 415, body never parsed', r3.statusCode === 415 && parsed === 0, `${r3.statusCode} ${r3.body} parsed=${parsed}`);
const r4 = await app.inject({ method: 'POST', url: '/v1/events', payload: '{"events":[1,2]}', headers: { 'content-type': 'application/json', authorization: 'Bearer stw_good' } });
check('good key + small JSON → 200', r4.statusCode === 200, `${r4.statusCode} ${r4.body}`);
await app.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`fastify ${app.version}; mutation = ${MUT}`);
console.log(`RESULT ${failed === 0 ? 'GREEN' : 'RED'} (${results.length - failed}/${results.length} pass)`);
process.exitCode = failed === 0 ? 0 : 1;
