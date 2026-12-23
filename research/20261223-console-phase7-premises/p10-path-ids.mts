// p10: path-part checks for GET /v1/agents/:agentId/aliases/:alias (review V3), on the Console's Fastify 5.12.9 with the
// RELEASED error mapping (`toProblem`, `problemBody` from console/server/src/app.ts and http/problem.ts).
//  r3 shape: no params `pattern` in the route schema; the handler checks agentId/alias and answers 404 problems with no
//  SQL (a counter stands for SQL); `routerOptions.maxParamLength: 128`; `frameworkErrors` maps Fastify's own
//  FST_ERR_MAX_PARAM_LENGTH / FST_ERR_BAD_URL to problem bodies with a requestId.
//  Contrast: the r2 shape (params `pattern` + default maxParamLength 100), which the review showed answers 400 / plain 414.
// Env: STEWARD_REPO. Run from the repo root: node --import tsx p10-path-ids.mts
import { join } from 'node:path';
import { createRequire } from 'node:module';
const repo = process.env.STEWARD_REPO!;
const require = createRequire(join(repo, 'console/server/package.json'));
const Fastify = require('fastify');
const { toProblem } = await import(join(repo, 'console/server/src/app.ts'));
const { HttpProblem, problemBody, PROBLEM_CONTENT_TYPE } = await import(join(repo, 'console/server/src/http/problem.ts'));
const AGENT_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const ALIAS = /^[a-z][a-z0-9-]{0,31}$/;
let sql = 0;
function build(r3: boolean) {
  const app = Fastify({
    genReqId: () => 'req-1',
    ...(r3 ? {
      routerOptions: { maxParamLength: 128 },
      frameworkErrors: (err: { code: string }, req: { id: string }, reply: any) => {
        // FST_ERR_MAX_PARAM_LENGTH: a path part over 128 characters names nothing → 404; FST_ERR_BAD_URL → 400
        const p = err.code === 'FST_ERR_MAX_PARAM_LENGTH' ? new HttpProblem(404, 'NOT_FOUND', 'no such resource')
          : new HttpProblem(400, 'INVALID_REQUEST', 'the URL is not valid');
        return reply.code(p.status).type(PROBLEM_CONTENT_TYPE).send(problemBody(p, req.id));
      },
    } : {}),
  });
  app.setErrorHandler((err: unknown, req: { id: string }, reply: any) => { const p = toProblem(err); return reply.code(p.status).headers(p.headers).type(PROBLEM_CONTENT_TYPE).send(problemBody(p, req.id)); });
  app.register(async (v1: any) => {
    const schema = r3 ? {} : { params: { type: 'object', properties: { agentId: { type: 'string', pattern: AGENT_ID.source }, alias: { type: 'string', pattern: ALIAS.source } } } };
    v1.get('/agents/:agentId/aliases/:alias', { schema }, async (req: any) => {
      if (r3) {
        if (!AGENT_ID.test(req.params.agentId)) throw new HttpProblem(404, 'NOT_FOUND', 'no such agent'); // AGENT_NOT_FOUND in 7.2
        if (!ALIAS.test(req.params.alias)) throw new HttpProblem(404, 'NOT_FOUND', 'no such alias');   // ALIAS_NOT_FOUND in 7.2
      }
      sql++;
      return { agentId: req.params.agentId, alias: req.params.alias, idLength: req.params.agentId.length };
    });
  }, { prefix: '/v1' });
  return app;
}
const cases: [string, string][] = [
  ['valid 11-char id', 'support-bot'],
  ['valid 100-char id', 'a'.repeat(100)],
  ['valid 101-char id', 'a'.repeat(101)],
  ['valid 128-char id', 'a'.repeat(128)],
  ['129-char id', 'a'.repeat(129)],
  ['200-char id', 'a'.repeat(200)],
  ['upper case Support_Bot', 'Support_Bot'],
  ['encoded NUL %00x', '%00x'],
  ['bad percent %zz', '%zz'],
  ['encoded slash a%2Fb', 'a%2Fb'],
];
for (const r3 of [false, true]) {
  const app = build(r3); await app.ready();
  console.log(r3 ? '--- r3 shape (handler check, maxParamLength 128, frameworkErrors)' : '--- r2 shape (schema pattern, default maxParamLength 100)');
  for (const [label, id] of cases) {
    const before = sql;
    const r = await app.inject({ method: 'GET', url: `/v1/agents/${id}/aliases/prod` });
    let body: any = r.body; try { body = JSON.parse(r.body); } catch {}
    const shape = typeof body === 'object' ? `code=${body.code ?? body.error}${body.requestId ? ' requestId' : ''}${body.idLength ? ` idLength=${body.idLength}` : ''}` : `text ${String(body).slice(0, 40)}`;
    console.log(`${label}: ${r.statusCode} ${String(r.headers['content-type']).split(';')[0]} ${shape} sqlRan=${sql > before}`);
  }
  const ra = await app.inject({ method: 'GET', url: `/v1/agents/support-bot/aliases/PROD` });
  console.log(`alias PROD: ${ra.statusCode} code=${JSON.parse(ra.body).code} sqlRan=false-if-r3`);
  const rl = await app.inject({ method: 'GET', url: `/v1/agents/support-bot/aliases/${'p'.repeat(33)}` });
  console.log(`alias of 33 chars: ${rl.statusCode} code=${JSON.parse(rl.body).code}`);
  await app.close();
}
