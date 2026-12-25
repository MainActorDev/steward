/** Stage 9.4 reach screens (owner pick variant A + X3; screen contract §21) for G5: each answer stubbed or patched with
 *  the sketch's sample numbers (reach.js:31-53), times relative to the stub's clock. The answers have the 9.4 server's
 *  shapes (read/schemas.ts, prices/routes.ts). */
import type { Page } from '@playwright/test';
import type { Screen } from './screens.ts';

const PID = '/p/support-bot';
const RUN = '4bf92f3577b34da6';
const TRACE = 'a3ce929d0e0e4736' + RUN;
const MIN = 60_000, H = 60 * MIN, DAY = 24 * H;
const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();
type J = Record<string, unknown>;
const json = (b: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
const stub = (re: RegExp, b: () => unknown) => async (p: Page): Promise<void> => { await p.route((u) => re.test(u.pathname), (r) => (r.request().method() === 'GET' ? r.fulfill(json(b())) : r.fallback())); };
const patch = (re: RegExp, f: (j: J) => J) => async (p: Page): Promise<void> => {
  await p.route((u) => re.test(u.pathname), async (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    const res = await r.fetch();
    return r.fulfill({ response: res, json: f(await res.json() as J) });
  });
};
const all = (...fs: ((p: Page) => Promise<void>)[]) => async (p: Page): Promise<void> => { for (const f of fs) await f(p); };
const at = (sel: string) => async (p: Page): Promise<void> => { await p.locator(sel).first().waitFor(); await p.waitForTimeout(300); };
const scrollTo = (sel: string) => async (p: Page): Promise<void> => { await p.locator(sel).first().waitFor(); await p.locator(sel).first().evaluate((e) => e.scrollIntoView({ block: 'start' })); await p.waitForTimeout(300); };

/* ---- S1: the project's OTLP numbers (sketch r-otlp receiving) ---- */
const OTLP = () => ({ enabled: true, endpoint: 'http://localhost:7491/otlp', spansToday: 3_412, rejectedToday: { invalid: 12, mismatch: 6, projectCap: 0, installCap: 0 }, contentDroppedToday: 0, attrsTooDeepToday: 1,
  sanitizedToday: 0, waitingForRoot: { spans: 41, costUsd: 0.0213 }, stewardScopeSeen: false, caps: { spansPerDay: 20_000, spansPerDayTotal: 50_000, spansPerDayFloor: 2_000 }, installToday: 25_412, serviceNames: ['kb-answerer'] });

/* ---- S3/S4: the OTLP run and its trace ---- */
const otlpRun = (id: string, o: J = {}): J => ({ runId: id, traceId: TRACE, parentSpanId: null, name: 'POST /v1/answer', parentRunId: null, status: 'ok', errorCode: null, agentId: null, agentVersion: null, sessionId: null,
  startedAt: ago(4 * MIN), endedAt: ago(4 * MIN - 6_180), receivedAt: ago(4 * MIN - 6_200), durationMs: 6_180, hops: null, source: 'otlp', serviceName: 'kb-answerer', modelCalls: 2, toolCalls: 1, tokens: 5_648,
  costUsd: 0.0016, unpricedCalls: 1, unpricedModel: 'llama-3.3-70b-instruct', current: null, ...o });
const span = (id: string, parent: string | null, kind: string, name: string, s: number, e: number, o: J = {}): J => ({ spanId: id, parentSpanId: parent, runId: RUN, kind, name, status: 'ok', errorCode: null,
  startedAt: ago(4 * MIN - s), endedAt: ago(4 * MIN - e), receivedAt: ago(4 * MIN - e), agentId: null, agentVersion: null, sessionId: null, attrs: { source: 'otlp', 'service.name': 'kb-answerer' }, usage: null, ...o });
const usage = (model: string, i: number, out: number, cost: number | null) => ({ provider: 'groq', modelId: null, model, inputTokens: i, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: out, costUsd: cost, priced: cost !== null });
const TRACE_ANSWER = () => ({ run: otlpRun(RUN), truncated: false, spanTotal: 5, spans: [
  span(RUN, null, 'run', 'POST /v1/answer', 0, 6_180),
  span('b6c7d8e9f0a1c23d', RUN, 'model', 'chat llama-3.3-70b-instruct', 120, 2_260, { usage: usage('llama-3.3-70b-instruct', 1_840, 212, null), attrs: { source: 'otlp', 'service.name': 'kb-answerer', 'gen_ai.operation.name': 'chat' }, otlp: { droppedAttributes: 4, truncatedValues: 0, nestedTooDeep: 0 } }),
  span('c0ffee0123456789', RUN, 'tool', 'execute_tool kb_search', 2_300, 2_900, { attrs: { source: 'otlp', 'gen_ai.tool.name': 'kb_search' } }),
  span('c1d2e3f4a5b60718', RUN, 'span', 'GET kb-search.internal/query', 2_950, 3_950, { status: 'error', errorCode: 'TimeoutError', attrs: { source: 'otlp', 'exception.type': 'TimeoutError', 'http.request.method': 'GET' } }),
  span('d4e5f6a7b8c9d0e1', RUN, 'model', 'chat gpt-4o', 4_000, 6_100, { usage: usage('gpt-4o', 3_210, 386, 0.0016), attrs: { source: 'otlp', 'gen_ai.operation.name': 'chat' } }),
] });

/* ---- S5: the sketch's prices (five imported) and unpriced models ---- */
const ANA = 'Ana Lima <ana@example.org>', BEN = 'Ben Okafor <ben@example.org>';
const P = (model: string, i: number, o: number, cr: number | null, cw: number | null, by: string, at: number, via = 'manual') => ({ model, inputPerMTok: i, outputPerMTok: o, cacheReadPerMTok: cr, cacheWritePerMTok: cw, updatedBy: by, updatedAt: ago(at), updatedVia: via });
const PRICES = () => ({ next: null, total: 8, items: [P('claude-haiku-4-5', 1, 5, 0.1, 1.25, ANA, 9 * DAY), P('claude-sonnet-4-5', 3, 15, 0.3, 3.75, ANA, 9 * DAY), P('gemini-2.5-flash', 0.3, 2.5, 0.075, null, ANA, 9 * DAY, 'import'),
  P('gpt-4.1', 2, 8, 0.5, null, ANA, 9 * DAY, 'import'), P('gpt-4.1-mini', 0.4, 1.6, 0.1, null, ANA, 9 * DAY, 'import'), P('gpt-4o', 3, 10, 1.25, null, BEN, 2 * H),
  P('openai/text-embedding-3-small', 0.02, 0, null, null, ANA, 9 * DAY, 'import'), P('mistral-medium-2508-with-a-very-long-deployment-suffix-eu-west-1', 0.4, 2, null, null, ANA, 9 * DAY, 'import')] });
const UNPRICED = () => ({ total: 2, items: [{ model: 'llama-3.3-70b-instruct', calls: 214, tokens: 418_220, lastSeen: ago(7 * MIN) }, { model: 'qwen3-32b', calls: 37, tokens: 52_900, lastSeen: ago(5 * H) }] });
const pr = (i: number, o: number) => ({ inputPerMTok: i, outputPerMTok: o, cacheReadPerMTok: null, cacheWritePerMTok: null });
const PREVIEW = { added: 12, changed: 3, unchanged: 1_186, skipped: 40, applied: false, changes: [{ model: 'gpt-4o', from: pr(3, 10), to: pr(2.5, 10) }, { model: 'gpt-4.1-mini', from: pr(0.4, 1.6), to: pr(0.4, 1.5) }, { model: 'claude-haiku-4-5', from: pr(1, 5), to: pr(1, 4) }] };
const prices = all(stub(/^\/api\/model-prices$/, PRICES), stub(/^\/api\/model-prices\/unpriced$/, UNPRICED),
  async (p) => { await p.route((u) => u.pathname === '/api/model-prices/import', (r) => r.fulfill(json(PREVIEW))); });
const importPreview = async (p: Page): Promise<void> => {
  await at('[data-table=prices]')(p);
  await p.click('[data-action=import]');
  await p.setInputFiles('[data-file-input]', { name: 'model_prices_and_context_window.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await p.click('[data-action=check]');
  await at('[data-preview]')(p);
};

/* ---- S6: System's OTLP section and project deletes (sketch R.perProject, r-purge-err) ---- */
const sysOtlp = (j: J): J => ({ ...j,
  otlp: { enabled: true, caps: { spansPerDay: 20_000, spansPerDayTotal: 50_000, spansPerDayFloor: 2_000 }, installToday: 25_412,
    projects: [
      { projectId: 'support-bot', name: 'Support assistant', spans: 3_412, rejectedInvalid: 12, rejectedMismatch: 6, rejectedProjectCap: 0, rejectedInstallCap: 0, costFallbacks: 3, attrsTooDeep: 0, contentDropped: 0, sanitized: 0, waitingForRoot: 41, waitingCostUsd: 0.0213 },
      { projectId: 'docs-search', name: 'Docs search', spans: 20_000, rejectedInvalid: 0, rejectedMismatch: 0, rejectedProjectCap: 1_204, rejectedInstallCap: 0, costFallbacks: 0, attrsTooDeep: 0, contentDropped: 0, sanitized: 0, waitingForRoot: 0, waitingCostUsd: 0 },
      { projectId: 'kb-assistant-staging-eu-west', name: 'Knowledge-base assistant (staging, EU west)', spans: 2_000, rejectedInvalid: 0, rejectedMismatch: 0, rejectedProjectCap: 0, rejectedInstallCap: 312, costFallbacks: 0, attrsTooDeep: 0, contentDropped: 0, sanitized: 0, waitingForRoot: 7, waitingCostUsd: 0 },
    ],
    rootSweep: { lastRun: ago(4 * MIN), lastError: null, waiting: null, lastPass: { repointed: 12, stillWaiting: 41 } }, decode: { workers: 2, limitMb: 256, queued: 0, queueFull: 0, outOfMemory: 0 } },
  projectPurge: { waiting: null, projects: [{ projectId: 'nightly-evals-old', name: 'Nightly evals (old)', queuedAt: ago(18 * MIN), rowsLeft: 2_140_000, retrying: true, state: 'deleting', lastError: { at: ago(2 * MIN), code: '40P01' } }] } });

/* ---- S7: the sketch's four 9.4 audit rows on top of the seed's ---- */
const AUD = (): J[] => [
  { id: '900004', at: ago(2 * H), actorLabel: BEN, action: 'model_price_set', targetType: 'model', targetId: 'gpt-4o', detail: { model: 'gpt-4o', from: pr(2.5, 10), to: pr(3, 10) } },
  { id: '900003', at: ago(3 * DAY), actorLabel: ANA, action: 'key_created', targetType: 'key', targetId: 'a3f9e1c07b5d2864', detail: { label: 'serve (staging)', projectId: 'support-bot', scope: 'serve' } },
  { id: '900002', at: ago(4 * DAY), actorLabel: BEN, action: 'model_price_deleted', targetType: 'model', targetId: 'gpt-3.5-turbo', detail: { model: 'gpt-3.5-turbo', from: pr(0.5, 1.5) } },
  { id: '900001', at: ago(9 * DAY), actorLabel: ANA, action: 'model_prices_imported', targetType: 'model_prices', targetId: null, detail: { added: 12, changed: 3, skipped: 40 } },
];

/* ---- S9: the sketch's budget states (soft $40, hard $60) ---- */
const budget = (spent: number, all: number, state: string) => patch(/^\/api\/projects\/support-bot\/budget$/, (j) => ({ ...j, budget: { ...(j['budget'] as J), state, softUsd: 40, hardUsd: 60, spentUsd: spent, allSpentUsd: all } }));

export function reachScreens(): Screen[] {
  const RUNS = /^\/api\/projects\/support-bot\/runs$/;
  return [
    { id: 'rc-project', path: '/admin/projects/support-bot', role: 'admin', before: stub(/^\/api\/projects\/support-bot\/otlp$/, OTLP), after: scrollTo('[data-otlp-section]') },
    { id: 'rc-key-serve', path: '/admin/projects/support-bot', role: 'admin', before: stub(/^\/api\/projects\/support-bot\/otlp$/, OTLP),
      after: async (p) => { await at('[data-action=new-key]')(p); await p.click('[data-action=new-key]'); await p.locator('[data-dialog] input[name=nk-scope][value=serve]').check(); await p.waitForTimeout(300); } },
    { id: 'rc-runs', path: `${PID}/runs`, role: 'admin', before: patch(RUNS, (j) => ({ ...j, runs: [otlpRun(RUN), otlpRun('5e8d2c41f0a7b396', { costUsd: null, unpricedCalls: 2, startedAt: ago(9 * MIN) }), ...((j['runs'] as J[]) ?? [])].slice(0, 50) })), after: at('[data-otlp-tag]') },
    { id: 'rc-trace', path: `${PID}/runs/${RUN}?span=b6c7d8e9f0a1c23d`, role: 'admin', before: stub(new RegExp(`^/api/projects/support-bot/runs/${RUN}/trace$`), TRACE_ANSWER), after: at('[data-callout=unpriced]') },
    { id: 'rc-trace-error', path: `${PID}/runs/${RUN}?span=c1d2e3f4a5b60718`, role: 'admin', before: stub(new RegExp(`^/api/projects/support-bot/runs/${RUN}/trace$`), TRACE_ANSWER), after: at('[data-callout=error]') },
    { id: 'rc-prices', path: '/admin/prices', role: 'admin', before: prices, after: at('[data-table=unpriced]') },
    { id: 'rc-prices-member', path: '/admin/prices', role: 'member', before: prices, after: at('[data-table=unpriced]') },
    { id: 'rc-prices-empty', path: '/admin/prices', role: 'admin', before: all(stub(/^\/api\/model-prices$/, () => ({ items: [], next: null, total: 0 })), stub(/^\/api\/model-prices\/unpriced$/, UNPRICED)), after: at('[data-empty]') },
    { id: 'rc-price-add', path: '/admin/prices?add=llama-3.3-70b-instruct', role: 'admin', before: prices, after: at('[data-dialog] #rc-m') },
    { id: 'rc-price-err', path: '/admin/prices', role: 'admin', before: prices,
      after: async (p) => { await at('[data-price="gpt-4o"]')(p); await p.click('[data-price="gpt-4o"] [data-action=edit]'); await p.fill('#rc-in', '-2.5'); await p.fill('#rc-out', '1e400'); await p.click('[data-save]'); await at('[data-dialog] [role=alert]')(p); } },
    { id: 'rc-price-del', path: '/admin/prices', role: 'admin', before: prices, after: async (p) => { await at('[data-price="gpt-4o"]')(p); await p.click('[data-price="gpt-4o"] [data-action=delete]'); await at('[data-dialog]')(p); } },
    { id: 'rc-import-preview', path: '/admin/prices', role: 'admin', before: prices, after: importPreview },
    { id: 'rc-system-otlp', path: '/admin/system', role: 'admin', before: patch(/^\/api\/system$/, sysOtlp), after: scrollTo('[data-sys-otlp]'), clip: '[data-sys-otlp]' },
    { id: 'rc-system-purge', path: '/admin/system', role: 'admin', before: patch(/^\/api\/system$/, sysOtlp), after: scrollTo('[data-sys-purge]'), clip: '[data-sys-purge]' },
    { id: 'rc-audit', path: '/admin/audit', role: 'admin', before: patch(/^\/api\/audit$/, (j) => ({ ...j, entries: [...AUD(), ...((j['entries'] as J[]) ?? [])].slice(0, 50) })), after: at('[data-table=audit]') },
    { id: 'rc-errors', path: `${PID}/errors`, role: 'admin', before: patch(/^\/api\/projects\/support-bot\/errors$/, (j) => ({ ...j, groups: [{ kind: 'span', name: 'GET kb-search.internal/query', errorCode: 'TimeoutError', count: 7, runs: 6,
      firstSeen: ago(19 * H), lastSeen: ago(7 * MIN), sampleRunId: RUN, sampleSpanId: 'c1d2e3f4a5b60718', derived: false, source: 'otlp' }, ...((j['groups'] as J[]) ?? [])] })), after: at('[data-error="TimeoutError"]') },
    { id: 'rc-budget-mixed', path: `${PID}/budgets`, role: 'admin', before: budget(41.28, 68.68, 'soft'), after: at('[data-budget-split]') },
    { id: 'rc-budget-hard', path: `${PID}/budgets`, role: 'admin', before: budget(60.12, 87.52, 'hard'), after: at('[data-budget-split]') },
    { id: 'rc-budget-otlp', path: `${PID}/budgets`, role: 'admin', before: budget(0, 52.1, 'soft'), after: at('[data-budget-split]') },
  ];
}
