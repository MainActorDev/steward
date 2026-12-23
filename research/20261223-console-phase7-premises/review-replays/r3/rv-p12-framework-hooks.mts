// rv-p12: do the app's root hooks run on a `frameworkErrors` answer? (plan r3 §6.3, V3 fix)
// The released app sets `x-request-id` on every answer and `cache-control: no-store` under /api in a root onSend hook
// (app.ts:182-185), and logs via onResponse. Here: Fastify 5.12.9 (the Console's copy), root onRequest/onSend/onResponse
// hooks, routerOptions.maxParamLength 128 and a frameworkErrors that answers a problem body like p10's.
// Also: FST_ERR_ASYNC_CONSTRAINT — what triggers it and what Fastify answers without a mapping.
// Env: STEWARD_REPO. Run from the repo root: node --import tsx rv-p12-framework-hooks.mts
import { join } from 'node:path';
import { createRequire } from 'node:module';
const repo = process.env.STEWARD_REPO!;
const require = createRequire(join(repo, 'console/server/package.json'));
const Fastify = require('fastify');
const seen: string[] = [];
function build(withFrameworkErrors: boolean) {
  const app = Fastify({
    routerOptions: { maxParamLength: 128 },
    ...(withFrameworkErrors ? { frameworkErrors: (err: { code: string }, req: { id: string }, reply: any) => {
      const status = err.code === 'FST_ERR_MAX_PARAM_LENGTH' ? 404 : 400;
      return reply.code(status).type('application/problem+json').send({ type: 'about:blank', status, code: status === 404 ? 'NOT_FOUND' : 'INVALID_REQUEST', requestId: req.id });
    } } : {}),
  });
  app.addHook('onRequest', async (req: any) => { seen.push(`onRequest ${req.url.slice(0, 30)}`); });
  app.addHook('onSend', async (req: any, reply: any) => { reply.header('x-request-id', req.id); if (req.url.startsWith('/api')) reply.header('cache-control', 'no-store'); });
  app.addHook('onResponse', async (req: any) => { seen.push(`onResponse ${req.url.slice(0, 30)}`); });
  app.get('/api/projects/:id/agents', async () => ({ ok: true }));
  app.get('/v1/approvals/:id', async () => ({ ok: true }));
  return app;
}
const app = build(true); await app.ready();
for (const url of [`/api/projects/${'a'.repeat(64)}/agents`, `/api/projects/${'a'.repeat(129)}/agents`, '/api/projects/%zz/agents', `/v1/approvals/${'b'.repeat(129)}`]) {
  seen.length = 0;
  const r = await app.inject({ method: 'GET', url });
  console.log(`a ${url.slice(0, 22)}…(${url.length}) → ${r.statusCode} ct=${String(r.headers['content-type']).split(';')[0]} x-request-id=${r.headers['x-request-id'] ? 'set' : 'MISSING'} cache-control=${r.headers['cache-control'] ?? 'MISSING'} hooks=[${seen.map((s) => s.split(' ')[0]).join(',')}] body=${r.body.slice(0, 90)}`);
}
await app.close();
// async constraint: only reachable when a route uses a custom constraint strategy with an async deriveConstraint
const b = Fastify({ constraints: { tenant: { name: 'tenant', storage: () => { const m = new Map(); return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: unknown) => m.set(k, v) }; }, deriveConstraint: (_req: unknown, _ctx: unknown, done: (e: Error | null, v?: string) => void) => done(new Error('boom')), mustMatchWhenDerived: true, validate: () => true } } });
b.get('/x', { constraints: { tenant: 't' } }, async () => ({ ok: true }));
await b.ready();
const r = await b.inject({ method: 'GET', url: '/x' });
console.log(`b async constraint error without frameworkErrors → ${r.statusCode} ${r.body}`);
await b.close();
