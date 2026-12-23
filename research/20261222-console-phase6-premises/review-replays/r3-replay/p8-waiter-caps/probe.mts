// p8 (r3; review V3, V7): the planned waiter registry's caps, one waiter per approval id, and shutdown, on the real
// Fastify 5. No database: the registry is in-memory by design (D3/D4); the point is who gets a slot and how fast
// `app.close()` returns. The project comes from a header here (the key in 6.2). Parked polls wait `WAIT_MS`.
//  1 per-project cap 50 (r3): project A opens 60 polls → 50 park, 10 get 503; project B's 10 then all park.
//  1b break, no per-project cap: A opens 200 → all park; B's 10 → 503 (global cap 200).
//  2 one waiter per id: a second poll for a parked id answers the first `superseded` at once and takes its slot.
//  3 shutdown (r3): 50 parked polls; `preClose` answers each 503 SHUTTING_DOWN → `app.close()` time.
//  3b break, no preClose: `app.close()` waits for the parked polls.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(fileURLToPath(new URL('../../../../../console/server/package.json', import.meta.url)));
const Fastify = require('fastify');
const WAIT_MS = 6000;

function build(o: { perProject: number | null; preClose: boolean }) {
  const app = Fastify();
  const parked = new Map<string, { project: string; answer: (code: number, body: unknown) => void }>();
  const perProject = new Map<string, number>();
  let open = 0;
  app.get('/v1/approvals/:id', (req: any, reply: any) => {
    const id = req.params.id; const project = req.headers['x-project'];
    const prev = parked.get(id);
    if (prev) prev.answer(200, { id, state: 'pending', superseded: true }); // frees its slot synchronously
    if (open >= 200) return reply.code(503).header('retry-after', '2').send({ code: 'APPROVAL_WAITS_FULL', scope: 'instance' });
    if (o.perProject !== null && (perProject.get(project) ?? 0) >= o.perProject) return reply.code(503).header('retry-after', '2').send({ code: 'APPROVAL_WAITS_FULL', scope: 'project' });
    open++; perProject.set(project, (perProject.get(project) ?? 0) + 1);
    let done = false;
    const answer = (code: number, body: unknown) => {
      if (done) return; done = true; clearTimeout(t); open--; perProject.set(project, perProject.get(project)! - 1);
      if (parked.get(id)?.answer === answer) parked.delete(id);
      reply.code(code).send(body);
    };
    const t = setTimeout(() => answer(200, { id, state: 'pending' }), WAIT_MS);
    req.raw.on('close', () => { if (!done) { done = true; clearTimeout(t); open--; perProject.set(project, perProject.get(project)! - 1); if (parked.get(id)?.answer === answer) parked.delete(id); } });
    parked.set(id, { project, answer });
    return reply; // answered later
  });
  if (o.preClose) app.addHook('preClose', async () => { for (const w of [...parked.values()]) w.answer(503, { code: 'SHUTTING_DOWN', retryAfterS: 2 }); });
  return { app, state: () => ({ open, perProject: Object.fromEntries(perProject), parked: parked.size }) };
}

const tally = (rs: { status: number; body: any }[]) => rs.reduce((m: Record<string, number>, r) => { const k = `${r.status}:${r.body?.code ?? r.body?.state}${r.body?.scope ? '/' + r.body.scope : ''}${r.body?.superseded ? '/superseded' : ''}`; m[k] = (m[k] ?? 0) + 1; return m; }, {});
async function openPolls(base: string, project: string, n: number, prefix: string) {
  const started: Promise<{ status: number; body: any; at: number }>[] = [];
  for (let i = 0; i < n; i++) {
    if (i % 20 === 0 && i > 0) await new Promise((r) => setTimeout(r, 25)); // paced (macOS accept backlog, see p2)
    started.push(fetch(`${base}/v1/approvals/${prefix}-${i}`, { headers: { 'x-project': project } }).then(async (r) => ({ status: r.status, body: await r.json(), at: Date.now() })));
  }
  return started;
}
const settledWithin = async (ps: Promise<any>[], ms: number) => { const out: any[] = []; await Promise.race([Promise.all(ps.map((p) => p.then((v) => out.push(v)))), new Promise((r) => setTimeout(r, ms))]); return out; };
const out: Record<string, unknown> = {};

for (const [name, perProject] of [['1_per_project_cap_50', 50], ['1b_break_no_per_project_cap', null]] as const) {
  const { app, state } = build({ perProject, preClose: true }); await app.listen({ port: 0, host: '127.0.0.1' }); const base = `http://127.0.0.1:${app.server.address().port}`;
  const a = await openPolls(base, 'A', perProject === null ? 200 : 60, 'a'); await new Promise((r) => setTimeout(r, 500));
  const aEarly = await settledWithin(a, 10);
  const b = await openPolls(base, 'B', 10, 'b'); await new Promise((r) => setTimeout(r, 500));
  const bEarly = await settledWithin(b, 10);
  out[name] = { perProjectCap: perProject, projectA_answeredAtOnce: tally(aEarly), projectB_answeredAtOnce: tally(bEarly), projectB_parked: 10 - bEarly.length, registry: state() };
  await app.close(); await Promise.allSettled([...a, ...b]);
}
{ // 2 one waiter per id
  const { app, state } = build({ perProject: 50, preClose: true }); await app.listen({ port: 0, host: '127.0.0.1' }); const base = `http://127.0.0.1:${app.server.address().port}`;
  const t0 = Date.now();
  const first = fetch(`${base}/v1/approvals/x`, { headers: { 'x-project': 'A' } }).then(async (r) => ({ status: r.status, body: await r.json(), ms: Date.now() - t0 }));
  await new Promise((r) => setTimeout(r, 300)); const before = state();
  const t1 = Date.now();
  const second = fetch(`${base}/v1/approvals/x`, { headers: { 'x-project': 'A' } }).then(async (r) => ({ status: r.status, body: await r.json(), ms: Date.now() - t1 }));
  const f = await first; await new Promise((r) => setTimeout(r, 100));
  out['2_one_waiter_per_id'] = { stateWithFirstParked: before, firstAnswer: f.body, firstAnsweredMsAfterSecondSent: f.ms - 300, stateAfterSecond: state() };
  await app.close(); await second;
}
for (const [name, preClose] of [['3_shutdown_preClose', true], ['3b_break_no_preClose', false]] as const) {
  const { app } = build({ perProject: 50, preClose }); await app.listen({ port: 0, host: '127.0.0.1' }); const base = `http://127.0.0.1:${app.server.address().port}`;
  const ps = await openPolls(base, 'A', 50, 's'); await new Promise((r) => setTimeout(r, 500));
  const t0 = Date.now(); await app.close(); const closeMs = Date.now() - t0;
  out[name] = { parked: 50, closeMs, answers: tally(await Promise.all(ps)) };
}
console.log(JSON.stringify(out, null, 1));
