#!/usr/bin/env node
// HTTP checks for the steward serve image smoke test (serve/smoke.sh; serve plan §12f). Node ≥ 18, no dependencies.
//   SMOKE_BASE=http://127.0.0.1:18787 SMOKE_KEY=<key> node serve/smoke-checks.mjs <check> [args]
//   basic <agent> <answer>     /healthz, /readyz, 401 without a key, GET /v1/agents names <agent>, a `wait` run answers
//                              <answer>, GET /v1/runs/{id} agrees; prints the run id
//   background <agent>         POST /v1/runs mode background → 202; prints the run id
//   run <id> <status>          GET /v1/runs/{id} has <status> (after a restart: the run store is on the volume)
//   ready                      waits up to 60 s for /readyz → 200
// Exit 0 when every check passes; 1 with one FAIL line per failure.
const base = process.env.SMOKE_BASE;
const key = process.env.SMOKE_KEY;
const [check, ...args] = process.argv.slice(2);
if (!base || !key || !check) {
  console.error('usage: SMOKE_BASE=… SMOKE_KEY=… node serve/smoke-checks.mjs basic <agent> <answer> | background <agent> | run <id> <status> | ready');
  process.exit(2);
}
const auth = { authorization: `Bearer ${key}`, 'content-type': 'application/json' };
let failed = 0;
const ok = (cond, what, detail = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${!cond && detail ? ` (${String(detail).slice(0, 300)})` : ''}`);
  if (!cond) failed += 1;
  return cond;
};
const call = async (method, path, { body, headers = auth } = {}) => {
  const r = await fetch(base + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(70_000) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, json, text };
};

if (check === 'ready') {
  let status = 0;
  for (let i = 0; i < 120 && status !== 200; i++) {
    status = await call('GET', '/readyz', { headers: {} }).then((r) => r.status, () => 0);
    if (status !== 200) await new Promise((r) => setTimeout(r, 500));
  }
  ok(status === 200, 'GET /readyz → 200 within 60 s', status);
} else if (check === 'basic') {
  const [agent, answer] = args;
  const h = await call('GET', '/healthz', { headers: {} });
  ok(h.status === 200 && h.json?.ok === true, 'GET /healthz → 200 { ok: true }', h.text);
  const rz = await call('GET', '/readyz', { headers: {} });
  ok(rz.status === 200 && rz.json?.ready === true, 'GET /readyz → 200 { ready: true }', rz.text);
  const anon = await call('GET', '/v1/agents', { headers: {} });
  ok(anon.status === 401, 'GET /v1/agents without a key → 401', anon.status);
  const ag = await call('GET', '/v1/agents');
  ok(ag.status === 200 && ag.json?.agents?.some((a) => a.name === agent), `GET /v1/agents names ${agent}`, ag.text);
  const run = await call('POST', '/v1/runs', { body: { agent, input: 'ping', mode: 'wait' } });
  const r = run.json?.run;
  ok(run.status === 200 && r?.status === 'succeeded' && r?.answer === answer, `POST /v1/runs (wait) → 200 succeeded, answer "${answer}"`, run.text);
  if (r?.id) {
    const g = await call('GET', `/v1/runs/${r.id}`);
    ok(g.status === 200 && g.json?.run?.id === r.id && g.json?.run?.status === 'succeeded', `GET /v1/runs/${r.id} → succeeded`, g.text);
    process.stdout.write(`run-id ${r.id}\n`);
  }
} else if (check === 'background') {
  const [agent] = args;
  const run = await call('POST', '/v1/runs', { body: { agent, input: 'ping', mode: 'background' } });
  const id = run.json?.run?.id;
  ok(run.status === 202 && typeof id === 'string', 'POST /v1/runs (background) → 202 with a run id', run.text);
  if (id) process.stdout.write(`run-id ${id}\n`);
} else if (check === 'run') {
  const [id, status] = args;
  const g = await call('GET', `/v1/runs/${id}`);
  ok(g.status === 200 && g.json?.run?.status === status, `GET /v1/runs/${id} → ${status}`, g.text);
} else {
  console.error(`unknown check ${check}`);
  process.exit(2);
}
process.exit(failed > 0 ? 1 : 0);
