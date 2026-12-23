// p7 (r3; review V1, V14): the planned per-hook signal and the loop's wall signal at their edges, on a COPY of the
// released SDK's `src/` (the repo is not edited). The copy's loop.ts gets the planned 6.1 change behind a mode switch:
//   hook ctx = { ...ctx, deadlineAt, signal: any(caller, AbortSignal.timeout(ms)) } at all three hook sites;
//   unclamped: ms = deadlineAt − now (r2 text), deadlineAt = workAt everywhere;
//   clamped:   ms = max(0, min(floor(deadlineAt − now), 2³¹−1));  finalWall: the final-answer call's hooks get wallAt.
//   clampWall: the loop's own two wall signals clamp to 2³¹−1 (V14).
// Runs: a `finalAnswer` run whose model keeps calling a tool until the work time is used, with the REAL budget guard
// (fake fetch: state ok) plus a probe interceptor recording the hook signal; and a `wallMs = 2³¹` run whose provider
// needs 100 ms (released code: the wall signal fires after ~1 ms).
import { cpSync, mkdtempSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const repo = fileURLToPath(new URL('../../../../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'p7-sdk-'));
cpSync(join(repo, 'src'), join(dir, 'src'), { recursive: true });
symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'));
const lp = join(dir, 'src/loop.ts');
let s = readFileSync(lp, 'utf8');
const must = (a: string, b: string, n = 1) => { const c = s.split(a).length - 1; if (c !== n) throw new Error(`patch anchor ${a} found ${c}×`); s = s.split(a).join(b); };
must('  const workAt = wallAt - reserve;\n', `  const workAt = wallAt - reserve;
  const __m = (globalThis as any).__P7 ?? {};
  const __sig = (ctx: any, fa: boolean) => {
    const deadlineAt = fa && __m.finalWall ? wallAt : workAt;
    let ms = deadlineAt - Date.now();
    if (__m.clamp) ms = Math.max(0, Math.min(Math.floor(ms), 2 ** 31 - 1));
    const t = AbortSignal.timeout(ms);
    return { ...ctx, deadlineAt, signal: deps.signal ? AbortSignal.any([deps.signal, t]) : t };
  };
`);
must("'beforeModelCall', rt.hookCtx(spanId, hop)", "'beforeModelCall', __sig(rt.hookCtx(spanId, hop), finalAnswerCall)");
must("'afterModelCall', rt.hookCtx(spanId, hop)", "'afterModelCall', __sig(rt.hookCtx(spanId, hop), finalAnswerCall)");
must('const ctx = rt.hookCtx(spanId, hop);', 'const ctx = __sig(rt.hookCtx(spanId, hop), false);');
must('AbortSignal.timeout(remainingMs)', '(__m.clampWall ? AbortSignal.timeout(Math.min(remainingMs, 2 ** 31 - 1)) : AbortSignal.timeout(remainingMs))');
must('AbortSignal.timeout(left)', '(__m.clampWall ? AbortSignal.timeout(Math.min(left, 2 ** 31 - 1)) : AbortSignal.timeout(left))');
writeFileSync(lp, s);
const { runLoop } = await import(pathToFileURL(join(dir, 'src/loop.ts')).href);
const { createTelemetry } = await import(pathToFileURL(join(dir, 'src/telemetry/hooks.ts')).href);
const { budgetGuard } = await import(pathToFileURL(join(dir, 'src/console/budget.ts')).href);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// a provider: tool calls while tools are offered, an answer when they are not (the final-answer call); `ms` per call
const provider = (ms: number) => ({ model: 'p7', async complete(_m: unknown, tools: unknown[], o: { signal?: AbortSignal }) {
  await new Promise<void>((res, rej) => { const t = setTimeout(res, ms); o.signal?.addEventListener('abort', () => { clearTimeout(t); rej(o.signal!.reason); }, { once: true }); });
  if (tools.length > 0) return { message: { role: 'assistant', content: null, tool_calls: [{ id: `c${Math.random()}`, type: 'function', function: { name: 'noop', arguments: '{}' } }] }, finishReason: 'tool_calls', usage: { promptTokens: 1, completionTokens: 1 }, served: { model: 'p7', kind: 'mock' } };
  return { message: { role: 'assistant', content: 'final answer' }, finishReason: 'stop', usage: { promptTokens: 1, completionTokens: 1 }, served: { model: 'p7', kind: 'mock' } };
} });
const tools = [{ name: 'noop', description: 'x', parameters: { type: 'object' }, execute: async () => { await sleep(150); return 'ok'; } }];
const budgetBody = { budget: { state: 'ok', spentUsd: 1, softUsd: null, hardUsd: 100, periodStart: '2026-12-01', periodEnd: '2027-01-01' } };

async function finalAnswerRun(label: string, mode: Record<string, boolean>) {
  (globalThis as any).__P7 = mode;
  const seen: { finalCallSignalAbortedAfter5ms?: boolean; hookCalls: number } = { hookCalls: 0 };
  const guard = budgetGuard({ url: 'http://console.invalid/v1/budget', key: 'k', fetchImpl: (async () => new Response(JSON.stringify(budgetBody), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch, now: Date.now, log: () => {}, signal: new AbortController().signal });
  const probe = { name: 'probe', async beforeModelCall(ctx: any, v: any) { seen.hookCalls++; if (v.tools.length === 0) { await sleep(5); seen.finalCallSignalAbortedAfter5ms = ctx.signal.aborted; } return { action: 'allow' as const }; } };
  const tel = createTelemetry({ projectId: 'p7', interceptors: [guard.interceptor, probe] });
  const t0 = Date.now(); let outcome: string;
  try { const r = await runLoop('s', 'u', { provider: provider(100), tools, telemetry: tel, budget: { wallMs: 2_000, maxHops: 50 }, finalAnswer: { prompt: 'answer now', reserveMs: 800 } }); outcome = `ok stopReason=${r.stopReason} answer=${JSON.stringify(r.answer)}`; }
  catch (e: any) { outcome = `${e.code} (${e.message})`; }
  return { case: label, mode, outcome, endedAfterMs: Date.now() - t0, ...seen };
}

async function bigWallRun(label: string, mode: Record<string, boolean>) {
  (globalThis as any).__P7 = mode;
  const warnings: string[] = []; const onW = (w: Error) => warnings.push(w.name); process.on('warning', onW);
  const t0 = Date.now(); let outcome: string;
  try { const r = await runLoop('s', 'u', { provider: provider(100), tools: [], budget: { wallMs: 2 ** 31 } }); outcome = `ok answer=${JSON.stringify(r.answer)}`; }
  catch (e: any) { outcome = `${e.code} cause=${e.cause}`; }
  await sleep(20); process.off('warning', onW);
  return { case: label, mode, outcome, endedAfterMs: Date.now() - t0, warnings };
}

// D and E run first: a 2^31 timer created after other timers in the same process does not always fire early
// (seen once on 24.24 in a run where D came last); first in a fresh process it fires after ~1 ms on both versions.
const d = await bigWallRun('D released wall signal, wallMs = 2^31 (V14 bug)', { clampWall: false });
const e = await bigWallRun('E r3: wall signal clamped to 2^31-1', { clampWall: true });
const out = [
  await finalAnswerRun('A r2 text: unclamped, deadlineAt = workAt at the final call', { clamp: false, finalWall: false }),
  await finalAnswerRun('B clamped only: final call hooks get a pre-aborted signal', { clamp: true, finalWall: false }),
  await finalAnswerRun('C r3: clamped + final call deadlineAt = wallAt', { clamp: true, finalWall: true }),
  d, e,
];
for (const o of out) console.log(JSON.stringify(o));
