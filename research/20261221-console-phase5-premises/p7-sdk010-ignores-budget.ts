// p7: SDK 0.10 (main @ 2207b45) exporter against a Console answering with the planned `budget` block in every ack.
// Claim: the extra field is ignored (stats equal to an ack without it, nothing logged, nothing thrown).
// Run from the repo root: node --import tsx research/20261221-console-phase5-premises/p7-sdk010-ignores-budget.ts
import { consoleExporter } from '../../src/console/exporter.ts';
import { runLoop } from '../../src/loop.ts';
import { MockProvider } from '../../src/provider/mock.ts';
import { createTelemetry } from '../../src/telemetry/hooks.ts';

const logs: string[] = [];
const origWarn = console.warn, origErr = console.error, origLog = console.log;
async function once(withBudget: boolean) {
  const fakeFetch = (async (_u: string, init: { body: string }) => {
    const n = (JSON.parse(init.body) as { events: unknown[] }).events.length;
    const body: Record<string, unknown> = { accepted: n, rejected: [] };
    if (withBudget) body.budget = { state: 'hard', spentUsd: 120.5, softUsd: 50, hardUsd: 100, periodStart: '2026-12-01T00:00:00Z', periodEnd: '2027-01-01T00:00:00Z' };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  const exp = consoleExporter({ url: 'http://console.invalid', key: 'stw_x_y', fetchImpl: fakeFetch, flushMs: 10 });
  const telemetry = createTelemetry({ projectId: 'p', observers: [exp.observe], interceptors: [...exp.interceptors] });
  console.warn = console.error = (...a: unknown[]) => { logs.push(a.map(String).join(' ')); };
  let outcome: string;
  try { const r = await runLoop('sys', 'hi', { provider: new MockProvider([{ kind: 'assistant', content: 'x' }]), tools: [], telemetry }); outcome = `ok: ${String((r as unknown as { finalText?: unknown }).finalText ?? 'resolved')}`; }
  catch (e) { outcome = `threw ${(e as { code?: string }).code}`; }
  await exp.flush(); await exp.close();
  console.warn = origWarn; console.error = origErr;
  const s = exp.stats() as unknown as Record<string, unknown>;
  return { outcome, sent: s.sent, batches: s.batches, rejected: s.rejected, dropped: s.dropped, interceptors: exp.interceptors.length };
}
const a = await once(false), b = await once(true);
origLog('ack without budget:', JSON.stringify(a));
origLog('ack with budget hard:', JSON.stringify(b));
origLog('equal:', JSON.stringify(a) === JSON.stringify(b), '| log lines:', logs.length);
