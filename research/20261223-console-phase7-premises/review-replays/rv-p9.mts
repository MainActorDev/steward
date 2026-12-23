// rv-p9: two claims the plan leaves unprobed, plus edge checks.
//  (a) D9: "a malformed path part gets 404 from the route schema" — Fastify 5 (the released Console's copy) with a
//      params schema pattern, errors mapped through the released toProblem (app.ts).
//  (b) D2: the released findBuiltins over config strings: raw strings, values glued to real newlines, a JSON text
//      with escapes, a param KEY holding a key, a tool name; timing on a 32 KiB adversarial prompt.
// Env: REL040 (released worktree). Run: cd $REL040/console/server && node --import tsx rv-p9.mts
import Fastify from 'fastify';
const rel = process.env.REL040!.replace(/\/?$/, '/');
const { toProblem } = await import(rel + 'console/server/src/app.ts');
const { findBuiltins } = await import(rel + 'src/console/redact.ts');

const app = Fastify();
app.setErrorHandler((err, _req, reply) => { const p = toProblem(err); void reply.code(p.status).type('application/problem+json').send({ status: p.status, code: p.code, detail: p.message }); });
app.get('/v1/agents/:agentId/aliases/:alias', {
  schema: { params: { type: 'object', properties: { agentId: { type: 'string', pattern: '^[a-z0-9][a-z0-9._-]{0,127}$' }, alias: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,31}$' } }, required: ['agentId', 'alias'] } },
}, async () => ({ ok: true }));
await app.ready();
for (const url of ['/v1/agents/support-bot/aliases/prod', '/v1/agents/Support_Bot/aliases/prod', '/v1/agents/support-bot/aliases/PROD', '/v1/agents/%00x/aliases/prod', `/v1/agents/${'a'.repeat(200)}/aliases/prod`]) {
  const r = await app.inject({ method: 'GET', url });
  console.log(`a ${url.slice(0, 40)} → ${r.statusCode} ${r.body.slice(0, 200)}`);
}
await app.close();

const k = (...p: string[]) => p.join('');
const sk = k('sk-', 'proj-', 'A1b2C3d4E5f6G7h8I9j0K1L2');
const gh = k('gh', 'p_', 'A'.repeat(36));
const cases: Record<string, string> = {
  promptPlain: `You are a bot. Use ${sk} for calls.`,
  promptAfterNewline: `Line one\n${sk}\nLine two`,
  promptJsonEscaped: JSON.stringify({ note: `x\n${sk}` }),
  promptQuotedEscaped: `config: {\\"api_key\\": \\"${'Zq9'.repeat(4)}\\"}`,
  promptEnvLine: `Settings:\nOPENAI_API_KEY=${'x7'.repeat(10)}\n`,
  promptEnvLineIndented: `Settings:\n  OPENAI_API_KEY=${'x7'.repeat(10)}\n`,
  promptExampleText: 'Never print keys; OpenAI keys start with sk- and are long.',
  toolName: gh,
  paramKeyAsKey: sk,
  paramValue: `Bearer ${'abcdefghij'.repeat(3)}`,
};
for (const [name, s] of Object.entries(cases)) console.log(`b ${name}: ${JSON.stringify(findBuiltins(s).map((m: { cls: string }) => m.cls))}`);
// timing: 32 KiB of near-misses for every class
const adv = ('sk-' + 'a'.repeat(15) + ' ' + 'eyJ' + 'b'.repeat(7) + '. ' + '4111 1111 1111 111 ' + 'password: "abc ').repeat(800).slice(0, 32768);
let t = performance.now(); findBuiltins(adv); const t1 = performance.now() - t;
const adv2 = ('\\n' + 'x'.repeat(30)).repeat(1100).slice(0, 32768);
t = performance.now(); findBuiltins(adv2); const t2 = performance.now() - t;
console.log(`b timing 32 KiB near-miss: ${t1.toFixed(1)} ms; 32 KiB with escapes: ${t2.toFixed(1)} ms`);
