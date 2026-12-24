// p9 — a case id (D1: 1–128 code points, any printable character) as a path part vs the RELEASED router options
// (`routerOptions.maxParamLength: 128` + `frameworkErrors`, imported from console/server/src/http/framework-errors.ts)
// on the released Fastify. Is the limit counted on the percent-encoded segment? Does '/' (%2F) split the route?
// And the alternative: the case id as a query parameter. Run with tsx, Node 24.24 and 24.12.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const SERVER = join(REPO, 'console/server');
const Fastify = createRequire(join(SERVER, 'package.json'))('fastify');
const fw = await import(join(SERVER, 'src/http/framework-errors.ts'));
const out = (...a) => console.log(...a);
out(`node ${process.version}; fastify ${createRequire(join(SERVER, 'package.json'))('fastify/package.json').version}; MAX_PARAM_LENGTH ${fw.MAX_PARAM_LENGTH}`);
const app = Fastify({ routerOptions: { maxParamLength: fw.MAX_PARAM_LENGTH }, frameworkErrors: fw.frameworkErrors });
app.get('/api/projects/:id/evals/:suite/cases/:caseId', async (req) => ({ via: 'path', caseId: req.params.caseId }));
app.get('/api/projects/:id/evals/:suite/case', async (req) => ({ via: 'query', caseId: req.query.id }));
await app.ready();
const ids = {
  '128 ASCII letters': 'a'.repeat(128),
  '42 ASCII + spaces (128 chars, 3 B each encoded for spaces)': ('ab ').repeat(42) + 'ab',
  '43 spaces-heavy chars (encoded 129)': 'a'.repeat(86) + ' '.repeat(43).slice(0, 15),
  '10 emoji (4 B UTF-8 → 12 encoded chars each = 120)': '\u{1F600}'.repeat(10),
  '11 emoji (132 encoded chars)': '\u{1F600}'.repeat(11),
  '128 emoji (D1 max, 1,536 encoded chars)': '\u{1F600}'.repeat(128),
  "id with '/' (a/b)": 'a/b',
  "id with '?' and '#'": 'what? #1',
};
out('\npath part `cases/:caseId` (encodeURIComponent):');
for (const [k, v] of Object.entries(ids)) {
  const enc = encodeURIComponent(v);
  const r = await app.inject({ method: 'GET', url: `/api/projects/p1/evals/smoke/cases/${enc}` });
  const body = r.json();
  out(`  ${k}: ${[...v].length} code points, ${enc.length} encoded → ${r.statusCode} ${body.code ?? ''}${body.caseId !== undefined ? ` round-trip ${body.caseId === v}` : ''}`);
}
out('\nquery parameter `case?id=` (URLSearchParams):');
for (const [k, v] of Object.entries(ids)) {
  const r = await app.inject({ method: 'GET', url: `/api/projects/p1/evals/smoke/case?${new URLSearchParams({ id: v })}` });
  const body = r.json();
  out(`  ${k}: → ${r.statusCode} round-trip ${body.caseId === v}`);
}
await app.close();
