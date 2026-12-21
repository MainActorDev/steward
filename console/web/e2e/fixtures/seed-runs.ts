/** The monitoring seed for the e2e gate (stage 3.3): real events posted through `/v1/events`, shaped like sketch A's
 *  sample data (sketches/console/src/data.js) so the G6 captures compare like for like — the featured refund-agent run
 *  with its failed tool, its retry, two sub-runs, an unpriced model and a denial (data.js:64-99); ~80 runs over two days
 *  with two running now and one abandoned (data.js:101-125); 14 sessions plus runs without one; error codes incl. one
 *  the UI does not know (data.js:137-145); 30 days of model calls over four models, one of them unpriced (data.js:147-172).
 *  Deterministic (a seeded PRNG, times relative to the setup's clock). */

export type Ev = Record<string, unknown> & { ts: number; type: string };

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const PRICES: Record<string, { provider: string; p: [number, number, number, number] | null }> = {
  'gpt-4.1': { provider: 'openai', p: [2, 0.5, 0, 8] },
  'gpt-4.1-mini': { provider: 'openai', p: [0.4, 0.1, 0, 1.6] },
  'claude-sonnet-4-5': { provider: 'anthropic', p: [3, 0.3, 3.75, 15] },
  'qwen2.5-32b-instruct': { provider: 'local-vllm', p: null },
};
const price = (m: string, u: [number, number, number, number]): number | null => {
  const p = PRICES[m]?.p;
  return p ? Math.round(((u[0] * p[0] + u[1] * p[1] + u[2] * p[2] + u[3] * p[3]) / 1e6) * 1e6) / 1e6 : null;
};

export class Rnd {
  private s: number;
  constructor(seed: number) { this.s = seed; }
  next(): number { this.s |= 0; this.s = (this.s + 0x6d2b79f5) | 0; let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  pick<T>(a: readonly T[]): T { return a[Math.floor(this.next() * a.length)]!; }
  hex(n: number): string { return Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(this.next() * 16)]).join(''); }
}

export type Child =
  | { kind: 'model'; s: number; e: number | null; model: string; u: [number, number, number, number]; hop: number; status?: string; errorCode?: string; attempts?: number; finalAnswer?: boolean }
  | { kind: 'tool'; s: number; e: number | null; tool: string; hop: number; argBytes: number; resultBytes: number; status?: string; errorCode?: string; decisions?: { hook: string; action: string; reason: string }[] }
  | { kind: 'run'; spec: RunSpec };

export interface RunSpec {
  s: number; e: number | null; agent: string; status?: string; errorCode?: string; hops: number; children: Child[]; spanId?: string;
}

export interface RunOut { runId: string; traceId: string; events: Ev[] }

/** the events of one run (and its sub-runs), started at `t0` (epoch ms) */
export function runEvents(r: Rnd, projectId: string, t0: number, spec: RunSpec, o: { session?: string; traceId?: string; parent?: string } = {}): RunOut {
  const traceId = o.traceId ?? r.hex(32);
  const out: Ev[] = [];
  const emit = (s: RunSpec, parent: string | undefined): string => {
    const runId = s.spanId ?? r.hex(16);
    const env = (spanId: string): Record<string, unknown> => ({ v: 1, projectId, traceId, spanId, runId, ...(o.session ? { sessionId: o.session } : {}), agent: { id: s.agent } });
    out.push({ ...env(runId), ...(parent ? { parentSpanId: parent } : {}), type: 'run.start', name: 'agent.run', ts: t0 + s.s });
    for (const c of s.children) {
      if (c.kind === 'run') { emit({ ...c.spec }, runId); continue; }
      const id = r.hex(16);
      if (c.kind === 'model') {
        const start = { ...env(id), parentSpanId: runId, name: 'model.call', hop: c.hop, requestedModel: c.model, ...(c.finalAnswer ? { finalAnswer: true } : {}) };
        out.push({ ...start, type: 'model.start', ts: t0 + c.s });
        if (c.e !== null) {
          const cost = price(c.model, c.u);
          out.push({
            ...start, type: 'model.end', ts: t0 + c.e, ms: c.e - c.s, status: c.status ?? 'ok', ...(c.errorCode ? { errorCode: c.errorCode } : {}),
            served: { model: c.model, kind: 'api', provider: PRICES[c.model]!.provider, attempts: c.attempts ?? 1 },
            ...(c.status && c.status !== 'ok' ? {} : { usage: { input: c.u[0], cacheRead: c.u[1], cacheWrite: c.u[2], output: c.u[3] }, cost: { usd: cost, priced: cost !== null } }),
          });
        }
      } else {
        const start = { ...env(id), parentSpanId: runId, name: 'tool.call', hop: c.hop, tool: c.tool, invocationId: `call_${r.hex(6)}`, argBytes: c.argBytes };
        out.push({ ...start, type: 'tool.start', ts: t0 + c.s });
        if (c.e !== null) out.push({ ...start, type: 'tool.end', ts: t0 + c.e, ms: c.e - c.s, status: c.status ?? 'ok', resultBytes: c.resultBytes, ...(c.errorCode ? { errorCode: c.errorCode } : {}), ...(c.decisions ? { decisions: c.decisions } : {}) });
      }
    }
    if (s.e !== null) out.push({ ...env(runId), ...(parent ? { parentSpanId: parent } : {}), type: 'run.end', name: 'agent.run', ts: t0 + s.e, ms: s.e - s.s, status: s.status ?? 'ok', ...(s.errorCode ? { errorCode: s.errorCode } : {}), hops: s.hops, stopReason: s.status === 'error' ? 'error' : 'final_answer' });
    return runId;
  };
  const runId = emit(spec, o.parent);
  return { runId, traceId, events: out.sort((a, b) => a.ts - b.ts) };
}

/** the sketch's featured trace (data.js:73-98), ~25 spans; parallel tool calls start 1 ms apart in the sketch's order
 *  (an SDK sends their starts one after another; the server orders equal starts by span id) */
export function featuredSpec(): RunSpec {
  const u = (a: number, b: number, c: number, d: number): [number, number, number, number] => [a, b, c, d];
  return {
    s: 0, e: 18_420, agent: 'refund-agent', hops: 5, children: [
      { kind: 'model', hop: 1, model: 'gpt-4.1', s: 120, e: 2310, u: u(2840, 0, 0, 212) },
      { kind: 'tool', hop: 1, tool: 'lookup_customer', s: 2350, e: 2610, argBytes: 64, resultBytes: 1_812 },
      { kind: 'tool', hop: 1, tool: 'get_order', s: 2351, e: 2980, argBytes: 41, resultBytes: 3_406 },
      { kind: 'model', hop: 2, model: 'gpt-4.1', s: 3000, e: 5120, u: u(910, 2600, 0, 96) },
      { kind: 'tool', hop: 2, tool: 'fetch_refund_policy', s: 5150, e: 5480, argBytes: 22, resultBytes: 6_210 },
      { kind: 'tool', hop: 2, tool: 'get_payment_method', s: 5151, e: 5390, argBytes: 38, resultBytes: 512 },
      { kind: 'tool', hop: 2, tool: 'issue_refund', s: 5152, e: 8150, argBytes: 118, resultBytes: 214, status: 'error', errorCode: 'TOOL_THREW' },
      { kind: 'model', hop: 3, model: 'gpt-4.1', s: 8200, e: 9900, u: u(1240, 3400, 0, 141), attempts: 2 },
      { kind: 'tool', hop: 3, tool: 'issue_refund', s: 9950, e: 11_400, argBytes: 118, resultBytes: 388 },
      { kind: 'run', spec: { s: 11_450, e: 15_800, agent: 'summarizer', hops: 2, children: [
        { kind: 'tool', hop: 1, tool: 'fetch_transcript', s: 11_470, e: 11_540, argBytes: 30, resultBytes: 24_880 },
        { kind: 'model', hop: 1, model: 'claude-sonnet-4-5', s: 11_560, e: 13_300, u: u(6420, 0, 6100, 380) },
        { kind: 'tool', hop: 1, tool: 'search_kb', s: 13_320, e: 13_700, argBytes: 57, resultBytes: 4_130 },
        { kind: 'tool', hop: 1, tool: 'search_kb', s: 13_321, e: 14_010, argBytes: 61, resultBytes: 3_872 },
        { kind: 'model', hop: 2, model: 'claude-sonnet-4-5', s: 14_050, e: 15_750, u: u(1310, 6100, 0, 512), finalAnswer: true },
      ] } },
      { kind: 'run', spec: { s: 15_850, e: 16_600, agent: 'sentiment-check', hops: 1, children: [
        { kind: 'model', hop: 1, model: 'qwen2.5-32b-instruct', s: 15_870, e: 16_580, u: u(1820, 0, 0, 24), finalAnswer: true },
      ] } },
      { kind: 'model', hop: 4, model: 'gpt-4.1', s: 16_620, e: 17_100, u: u(1500, 4200, 0, 188) },
      { kind: 'tool', hop: 4, tool: 'send_email', s: 17_120, e: 17_130, argBytes: 1_904, resultBytes: 64, status: 'denied', errorCode: 'HOOK_DENIED', decisions: [{ hook: 'outbound-mail-guard', action: 'deny', reason: 'customer opted out of email' }] },
      { kind: 'tool', hop: 4, tool: 'add_ticket_note', s: 17_121, e: 17_400, argBytes: 870, resultBytes: 96 },
      { kind: 'tool', hop: 4, tool: 'update_ticket_status', s: 17_122, e: 17_350, argBytes: 48, resultBytes: 80 },
      { kind: 'model', hop: 5, model: 'gpt-4.1-mini', s: 17_600, e: 18_380, u: u(2210, 1600, 0, 301), finalAnswer: true },
    ],
  };
}

const AGENTS = ['triage', 'refund-agent', 'summarizer', 'order-status', 'escalation-router-with-extended-policy-checks-v2'];
const TOOLS = ['lookup_customer', 'get_order', 'search_orders', 'fetch_refund_policy', 'search_kb', 'add_ticket_note'];

type Fail = { kind: 'model' | 'tool'; code: string; tool?: string; runOk?: boolean } | null;

/** a finished run of `mc` model and `tc` tool calls over `dur` ms, about `tokens` tokens; `fail` makes one span fail */
function simple(r: Rnd, agent: string, dur: number, mc: number, tc: number, tokens: number, model: string, fail: Fail, aborted: boolean): RunSpec {
  const children: Child[] = [];
  const n = mc + tc;
  const step = dur / (n + 1);
  let mi = 0; let ti = 0;
  for (let k = 0; k < n; k++) {
    const s = Math.round(step * k + 40); const e = Math.round(s + step * 0.8);
    const useModel = (mi < mc && (k % 2 === 0 || ti >= tc));
    if (useModel) {
      const per = Math.max(50, Math.round(tokens / mc));
      children.push({ kind: 'model', hop: mi + 1, model, s, e, u: [Math.round(per * 0.55), Math.round(per * 0.3), 0, Math.round(per * 0.15)] });
      mi++;
    } else {
      children.push({ kind: 'tool', hop: ti + 1, tool: r.pick(TOOLS), s, e, argBytes: 20 + Math.floor(r.next() * 400), resultBytes: 64 + Math.floor(r.next() * 8000) });
      ti++;
    }
  }
  if (fail) {
    const last = [...children].reverse().find((c) => c.kind === fail.kind) as Extract<Child, { kind: 'model' | 'tool' }> | undefined;
    if (last) { last.status = 'error'; last.errorCode = fail.code; if (last.kind === 'tool' && fail.tool) last.tool = fail.tool; }
  }
  const failed = !!fail && !fail.runOk;
  return { s: 0, e: dur, agent, hops: Math.max(1, mc), children, ...(failed ? { status: 'error', errorCode: fail!.code } : aborted ? { status: 'aborted', errorCode: 'ABORTED' } : {}) };
}

export interface MonitoringSeed {
  runs: RunOut[];
  featured: RunOut; running: RunOut[]; abandoned: RunOut; history: RunOut[];
  /** events of a type or version this Console does not know (System → Unknown events) */
  unknown: Record<string, unknown>[];
}

/** the whole monitoring seed of one project at `now` */
export function monitoringSeed(projectId: string, now: number): MonitoringSeed {
  const r = new Rnd(20261218);
  const SESSIONS = Array.from({ length: 14 }, (_, i) => (i === 3 ? 'workflow_nightly-reconciliation_2026-12-18_0300_eu-west-1_batch-007' : `conv_${r.hex(20)}`));
  SESSIONS[0] = 'conv_8f2a41d0c39e4b7aa1f3';
  const runs: RunOut[] = [];
  let featured: RunOut | null = null;
  let abandoned: RunOut | null = null;
  const running: RunOut[] = [];
  for (let i = 0; i < 80; i++) {
    const started = now - (i < 2 ? (i + 1) * 47_000 : 4 * MIN + i * 31 * MIN + Math.floor(r.next() * 20 * MIN));
    const agent = i % 9 === 4 ? AGENTS[4]! : r.pick(AGENTS.slice(0, 4));
    const session = r.next() < 0.11 ? undefined : r.pick(SESSIONS);
    const mc = 1 + Math.floor(r.next() * 9); const tc = Math.floor(r.next() * 14);
    const tokens = Math.floor(1500 + r.next() * 60_000);
    const dur = Math.floor(2_000 + r.next() * 50_000);
    let model = r.pick(['gpt-4.1', 'gpt-4.1', 'gpt-4.1-mini', 'claude-sonnet-4-5']);
    const x = r.next();
    let fail: Fail = null; let aborted = false;
    if (x < 0.07) { const code = r.pick(['TOOL_THREW', 'PROVIDER_TIMEOUT', 'TOOL_ARGS_INVALID']); fail = code === 'PROVIDER_TIMEOUT' ? { kind: 'model', code } : { kind: 'tool', code, tool: code === 'TOOL_THREW' ? 'issue_refund' : 'get_order' }; } else if (x < 0.09) aborted = true;
    // the Errors page's sample runs (data.js:140-144): a span failed, the agent carried on (the run's status is the
    // sketch's random one, data.js:114)
    if (i === 8) fail = { kind: 'tool', code: 'X_INVENTORY_UPSTREAM_SCHEMA_CHANGED', tool: 'warehouse_lookup_with_regional_inventory_and_backorder_projection', runOk: true };
    if (i === 12) fail = { kind: 'model', code: 'PROVIDER_TIMEOUT', runOk: true };
    if (i === 20) fail = { kind: 'tool', code: 'TOOL_ARGS_INVALID', tool: 'get_order', runOk: true };
    if (i === 30) fail = { kind: 'model', code: 'PROVIDER_FAILED', runOk: true };
    // the provider errors sit on the sketch's models (data.js:140, 143)
    if (fail?.code === 'PROVIDER_TIMEOUT') model = 'gpt-4.1';
    if (fail?.code === 'PROVIDER_FAILED') model = 'claude-sonnet-4-5';
    if (i === 0) {
      // running: triage in a tool call (data.js:121)
      const spec: RunSpec = { s: 0, e: null, agent: 'triage', hops: 3, children: [
        { kind: 'model', hop: 1, model: 'gpt-4.1', s: 200, e: 3200, u: [2100, 0, 0, 180] }, { kind: 'tool', hop: 1, tool: 'lookup_customer', s: 3300, e: 3600, argBytes: 40, resultBytes: 900 },
        { kind: 'tool', hop: 1, tool: 'get_order', s: 3300, e: 4100, argBytes: 40, resultBytes: 3100 }, { kind: 'model', hop: 2, model: 'gpt-4.1', s: 4200, e: 7600, u: [3000, 2000, 0, 132] },
        { kind: 'tool', hop: 2, tool: 'fetch_refund_policy', s: 7700, e: 8100, argBytes: 22, resultBytes: 6210 }, { kind: 'tool', hop: 2, tool: 'add_ticket_note', s: 7700, e: 8000, argBytes: 300, resultBytes: 96 },
        { kind: 'model', hop: 3, model: 'gpt-4.1', s: 8200, e: 30_000, u: [1500, 0, 0, 0] }, { kind: 'tool', hop: 3, tool: 'search_orders', s: 30_100, e: null, argBytes: 61, resultBytes: 0 },
      ] };
      const out = runEvents(r, projectId, started, spec, { session: SESSIONS[1]! });
      running.push(out); runs.push(out); continue;
    }
    if (i === 1) {
      const spec: RunSpec = { s: 0, e: null, agent: 'refund-agent', hops: 1, children: [{ kind: 'model', hop: 1, model: 'claude-sonnet-4-5', s: 300, e: null, u: [0, 0, 0, 0] }] };
      const out = runEvents(r, projectId, started, spec, { session: SESSIONS[2]! });
      running.push(out); runs.push(out); continue;
    }
    if (i === 5) {
      featured = runEvents(r, projectId, now - 47 * MIN, featuredSpec(), { session: SESSIONS[0]! });
      runs.push(featured); continue;
    }
    if (i === 40) {
      // abandoned: started 26 h ago, never ended (its received_at is aged by the setup: the writer stamps "now")
      const spec: RunSpec = { s: 0, e: null, agent: 'order-status', hops: 2, children: [
        { kind: 'model', hop: 1, model: 'gpt-4.1-mini', s: 300, e: 2400, u: [1800, 0, 0, 120] }, { kind: 'tool', hop: 1, tool: 'get_order', s: 2500, e: 3100, argBytes: 40, resultBytes: 2200 },
        { kind: 'model', hop: 2, model: 'gpt-4.1-mini', s: 3200, e: 5100, u: [2400, 0, 0, 160] }, { kind: 'tool', hop: 2, tool: 'search_orders', s: 5200, e: null, argBytes: 50, resultBytes: 0 },
      ] };
      abandoned = runEvents(r, projectId, now - 26 * HOUR - 7 * MIN, spec, session ? { session } : {});
      runs.push(abandoned); continue;
    }
    // a denial now and then (data.js:139: send_email by an interceptor)
    const spec = simple(r, agent, dur, mc, tc, tokens, model, fail, aborted);
    if (i % 11 === 3 && !fail) spec.children.push({ kind: 'tool', hop: spec.hops, tool: 'send_email', s: dur - 30, e: dur - 20, argBytes: 1_904, resultBytes: 64, status: 'denied', errorCode: 'HOOK_DENIED', decisions: [{ hook: 'outbound-mail-guard', action: 'deny', reason: 'customer opted out of email' }] });
    // issue_refund fails often for refund-agent, the most frequent group (data.js:138)
    if (agent === 'refund-agent' && i % 2 === 1 && !fail) spec.children.push({ kind: 'tool', hop: spec.hops, tool: 'issue_refund', s: dur - 60, e: dur - 40, argBytes: 118, resultBytes: 214, status: 'error', errorCode: 'TOOL_THREW' });
    runs.push(runEvents(r, projectId, started, spec, session ? { session } : {}));
  }
  // 60 days of model calls (data.js:147-161; the KPIs compare with the previous 30 d): one run a day per model family, fewer on weekends; one model unpriced
  const history: RunOut[] = [];
  for (let d = 59; d >= 2; d--) {
    const day = new Date(now - d * DAY); day.setUTCHours(12, 0, 0, 0);
    // two quiet days in every seven, counted back from today (not the real weekday): the chart has the same shape on
    // every day the suite runs, so the G5 usage baselines hold (they broke one day after they were made)
    const weekend = d % 7 === 5 || d % 7 === 6;
    const k = weekend ? 0.35 : 1;
    const u = (base: number): [number, number, number, number] => { const t = Math.round(base * k * (0.6 + r.next() * 0.9)); return [Math.round(t * 0.52), Math.round(t * 0.33), 0, Math.round(t * 0.15)]; };
    const spec: RunSpec = { s: 0, e: 60_000, agent: r.pick(AGENTS.slice(0, 4)), hops: 4, children: [
      { kind: 'model', hop: 1, model: 'gpt-4.1', s: 100, e: 9_000, u: u(500_000) },
      { kind: 'model', hop: 2, model: 'gpt-4.1-mini', s: 9_100, e: 18_000, u: u(300_000) },
      { kind: 'model', hop: 3, model: 'claude-sonnet-4-5', s: 18_100, e: 30_000, u: u(60_000) },
      { kind: 'run', spec: { s: 30_100, e: 40_000, agent: 'sentiment-check', hops: 1, children: [{ kind: 'model', hop: 1, model: 'qwen2.5-32b-instruct', s: 30_200, e: 39_000, u: u(200_000) }] } },
    ] };
    history.push(runEvents(r, projectId, day.getTime(), spec, { session: r.pick(SESSIONS) }));
    // the previous 30 days also had the everyday runs the last two days show (so "vs previous 30 d" reads like the
    // sketch's +8 %, not +300 %)
    if (d >= 31) for (let k = 0; k < 2; k++) history.push(runEvents(r, projectId, day.getTime() + (k + 1) * HOUR, simple(r, r.pick(AGENTS.slice(0, 4)), 20_000, 6, 3, 20_000, r.pick(['gpt-4.1', 'gpt-4.1-mini']), null, false), {}));
  }
  const base = { projectId, traceId: r.hex(32), spanId: r.hex(16), runId: r.hex(16), name: 'x' };
  const unknown = [
    ...Array.from({ length: 3 }, (_, i) => ({ ...base, v: 1, type: 'eval.score', ts: now - (8 + i) * MIN })),
    ...Array.from({ length: 2 }, (_, i) => ({ ...base, v: 2, type: 'run.end', ts: now - (6 * 60 + i) * MIN })),
  ];
  return { runs, featured: featured!, running, abandoned: abandoned!, history, unknown };
}
