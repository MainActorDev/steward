/* Sample data for the Steward Console sketch round. Field names follow console/server (users, projects, keys, audit)
 * and the spans / usage / job_runs tables (runs, trace, sessions, errors, usage, system). Everything here is invented;
 * the clock is fixed so every screenshot shows the same numbers. Running runs tick from page load. */
(function () {
  'use strict';
  const NOW = Date.parse('2026-12-18T09:40:00Z');
  const LOADED = Date.now();
  const nowMs = () => NOW + (Date.now() - LOADED);
  let seed = 20261218;
  const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(rnd() * 16)]).join('');
  const iso = (ms) => new Date(ms).toISOString();
  const MIN = 60_000, HOUR = 3_600_000, DAY = 86_400_000;

  // ---------------------------------------------------------------- prices (USD per 1M tokens); null = unpriced
  const PRICES = {
    'gpt-4.1': { provider: 'openai', input: 2, cacheRead: 0.5, cacheWrite: 0, output: 8 },
    'gpt-4.1-mini': { provider: 'openai', input: 0.4, cacheRead: 0.1, cacheWrite: 0, output: 1.6 },
    'claude-sonnet-4-5': { provider: 'anthropic', input: 3, cacheRead: 0.3, cacheWrite: 3.75, output: 15 },
    'qwen2.5-32b-instruct': { provider: 'local-vllm', input: null },
  };
  const price = (model, u) => {
    const p = PRICES[model];
    if (!p || p.input === null) return null;
    return (u.input * p.input + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite + u.output * p.output) / 1e6;
  };

  // ---------------------------------------------------------------- projects, keys, users
  const projects = [
    { id: 'support-bot', name: 'Support assistant', retentionSpansDays: 365, retentionUsageDays: null, createdAt: '2026-11-02T08:12:00Z', updatedAt: '2026-12-01T10:00:00Z' },
    { id: 'code-review', name: 'Code review bot', retentionSpansDays: 180, retentionUsageDays: null, createdAt: '2026-11-09T14:30:00Z', updatedAt: '2026-11-09T14:30:00Z' },
    { id: 'docs-search', name: 'Docs search', retentionSpansDays: 365, retentionUsageDays: 730, createdAt: '2026-11-20T09:05:00Z', updatedAt: '2026-11-20T09:05:00Z' },
    { id: 'nightly-evals', name: 'Nightly evals', retentionSpansDays: 90, retentionUsageDays: null, createdAt: '2026-12-03T16:45:00Z', updatedAt: '2026-12-03T16:45:00Z' },
    { id: 'kb-assistant-staging-eu-west', name: 'Knowledge-base assistant (staging, EU west, experimental retrieval pipeline)', retentionSpansDays: 30, retentionUsageDays: 365, createdAt: '2026-12-10T11:20:00Z', updatedAt: '2026-12-10T11:20:00Z' },
  ];
  const projectStats = {
    'support-bot': { runs24h: 96, errors24h: 7, running: 2, costMtd: 41.2817, unpricedMtd: 18, lastEvent: NOW - 4_000 },
    'code-review': { runs24h: 31, errors24h: 1, running: 0, costMtd: 12.0441, unpricedMtd: 0, lastEvent: NOW - 26 * MIN },
    'docs-search': { runs24h: 212, errors24h: 0, running: 1, costMtd: 3.5502, unpricedMtd: 0, lastEvent: NOW - 40_000 },
    'nightly-evals': { runs24h: 48, errors24h: 5, running: 0, costMtd: 8.7713, unpricedMtd: 48, lastEvent: NOW - 6 * HOUR },
    'kb-assistant-staging-eu-west': { runs24h: 0, errors24h: 0, running: 0, costMtd: null, unpricedMtd: 0, lastEvent: null },
  };
  const keys = {
    'support-bot': [
      { id: '3f9a1c07d2e4b856', projectId: 'support-bot', label: 'production', scope: 'ingest', createdBy: 'Ana Lima <ana@example.org>', createdAt: '2026-11-02T08:20:00Z', lastUsedAt: iso(NOW - 4_000), revokedAt: null, health: { dropped: 0, rejected: 2, skewMs: 1200, sdkVersion: '0.9.3' } },
      { id: 'a1b2c3d4e5f60718', projectId: 'support-bot', label: 'staging', scope: 'ingest', createdBy: 'Ben Okafor <ben@example.org>', createdAt: '2026-11-15T13:02:00Z', lastUsedAt: iso(NOW - 3 * HOUR), revokedAt: null, health: { dropped: 214, rejected: 0, skewMs: 431_000, sdkVersion: '0.9.1' } },
      { id: '0e7d6c5b4a392817', projectId: 'support-bot', label: 'laptop test (Ana)', scope: 'ingest', createdBy: 'Ana Lima <ana@example.org>', createdAt: '2026-11-03T09:00:00Z', lastUsedAt: '2026-11-04T17:44:00Z', revokedAt: '2026-11-05T08:00:00Z', health: { dropped: 0, rejected: 0, skewMs: null, sdkVersion: '0.9.0' } },
    ],
    'code-review': [{ id: '77c0ffee12ab34cd', projectId: 'code-review', label: 'ci runner', scope: 'ingest', createdBy: 'Ben Okafor <ben@example.org>', createdAt: '2026-11-09T14:40:00Z', lastUsedAt: iso(NOW - 26 * MIN), revokedAt: null, health: { dropped: 0, rejected: 0, skewMs: 300, sdkVersion: '0.9.3' } }],
    'docs-search': [{ id: '5d4c3b2a1f0e9d8c', projectId: 'docs-search', label: 'production', scope: 'ingest', createdBy: 'Ana Lima <ana@example.org>', createdAt: '2026-11-20T09:10:00Z', lastUsedAt: iso(NOW - 40_000), revokedAt: null, health: { dropped: 0, rejected: 0, skewMs: 90, sdkVersion: '0.9.3' } }],
    'nightly-evals': [{ id: 'b0a9f8e7d6c5b4a3', projectId: 'nightly-evals', label: 'github actions', scope: 'ingest', createdBy: 'Chen Wei <chen@example.org>', createdAt: '2026-12-03T16:50:00Z', lastUsedAt: iso(NOW - 6 * HOUR), revokedAt: null, health: { dropped: 0, rejected: 37, skewMs: 0, sdkVersion: '0.9.3' } }],
    'kb-assistant-staging-eu-west': [],
  };
  const users = [
    { id: 'u-01', email: 'ana@example.org', name: 'Ana Lima', role: 'admin', disabled: false, active: true, createdAt: '2026-11-02T08:00:00Z' },
    { id: 'u-02', email: 'ben@example.org', name: 'Ben Okafor', role: 'admin', disabled: false, active: true, createdAt: '2026-11-02T09:10:00Z' },
    { id: 'u-03', email: 'chen@example.org', name: 'Chen Wei', role: 'member', disabled: false, active: true, createdAt: '2026-11-12T10:00:00Z' },
    { id: 'u-04', email: 'dana@example.org', name: 'Dana Novak', role: 'member', disabled: false, active: false, createdAt: '2026-12-17T15:30:00Z' },
    { id: 'u-05', email: 'eli@example.org', name: 'Eli Park', role: 'member', disabled: true, active: true, createdAt: '2026-11-18T12:00:00Z' },
    { id: 'u-06', email: 'maximiliana.vandenberghe-oyelaran@research-partners.example.org', name: 'Maximiliana Vandenberghe-Oyelaran', role: 'member', disabled: false, active: true, createdAt: '2026-12-02T08:45:00Z' },
  ];

  // ---------------------------------------------------------------- the featured trace (~25 spans)
  const TRACE = hex(32);
  const T0 = NOW - 47 * MIN;
  const sid = () => hex(16);
  const ROOT = sid();
  const spans = [];
  const add = (o) => { const s = { span_id: o.span_id || sid(), trace_id: TRACE, run_id: o.run_id || ROOT, session_id: 'conv_8f2a41d0c39e4b7aa1f3', agent_id: o.agent_id || 'refund-agent', status: 'ok', error_code: null, attrs: {}, ...o }; s.started_at = iso(T0 + o.s); s.ended_at = o.e == null ? null : iso(T0 + o.e); s.received_at = iso(T0 + (o.e ?? o.s) + 800); spans.push(s); return s; };
  const model = (parent, hop, m, s, e, u, extra = {}) => add({ parent_span_id: parent.span_id, run_id: parent.run_id || parent.span_id, agent_id: parent.agent_id, kind: 'model', name: 'model.call', s, e, usage: { provider: PRICES[m].provider, model_id: m, model: m, input_tokens: u[0], cache_read_tokens: u[1], cache_write_tokens: u[2], output_tokens: u[3], cost_usd: price(m, { input: u[0], cacheRead: u[1], cacheWrite: u[2], output: u[3] }), priced: price(m, { input: u[0], cacheRead: u[1], cacheWrite: u[2], output: u[3] }) !== null }, attrs: { hop, requestedModel: m, served: { model: m, provider: PRICES[m].provider, attempts: 1 }, ...extra } });
  const tool = (parent, hop, t, s, e, ab, rb, extra = {}, more = {}) => add({ parent_span_id: parent.span_id, run_id: parent.run_id || parent.span_id, agent_id: parent.agent_id, kind: 'tool', name: 'tool.call', s, e, ...more, attrs: { hop, tool: t, invocationId: 'call_' + hex(6), argBytes: ab, resultBytes: rb, ...extra } });
  const root = add({ span_id: ROOT, parent_span_id: null, kind: 'run', name: 'agent.run', s: 0, e: 18_420, attrs: { hops: 5, stopReason: 'final_answer' } });
  root.run_id = ROOT;
  model(root, 1, 'gpt-4.1', 120, 2310, [2840, 0, 0, 212]);
  tool(root, 1, 'lookup_customer', 2350, 2610, 64, 1_812);
  tool(root, 1, 'get_order', 2350, 2980, 41, 3_406);
  model(root, 2, 'gpt-4.1', 3000, 5120, [910, 2600, 0, 96]);
  tool(root, 2, 'fetch_refund_policy', 5150, 5480, 22, 6_210);
  tool(root, 2, 'get_payment_method', 5150, 5390, 38, 512);
  tool(root, 2, 'issue_refund', 5150, 8150, 118, 214, {}, { status: 'error', error_code: 'TOOL_THREW', errorDetail: 'payments API answered 502 Bad Gateway after 3000 ms (POST /v2/refunds)' });
  model(root, 3, 'gpt-4.1', 8200, 9900, [1240, 3400, 0, 141], { served: { model: 'gpt-4.1', provider: 'openai', attempts: 2 } });
  tool(root, 3, 'issue_refund', 9950, 11_400, 118, 388, { retryOf: 'issue_refund' });
  const sum = add({ parent_span_id: ROOT, kind: 'run', name: 'agent.run', agent_id: 'summarizer', s: 11_450, e: 15_800, attrs: { hops: 2, stopReason: 'final_answer' } });
  sum.run_id = sum.span_id;
  tool(sum, 1, 'fetch_transcript', 11_470, 11_540, 30, 210_311);
  model(sum, 1, 'claude-sonnet-4-5', 11_560, 13_300, [6420, 0, 6100, 380]);
  tool(sum, 1, 'search_kb', 13_320, 13_700, 57, 4_130);
  tool(sum, 1, 'search_kb', 13_320, 14_010, 61, 3_872);
  model(sum, 2, 'claude-sonnet-4-5', 14_050, 15_750, [1310, 6100, 0, 512], { finalAnswer: true });
  const sen = add({ parent_span_id: ROOT, kind: 'run', name: 'agent.run', agent_id: 'sentiment-check', s: 15_850, e: 16_600, attrs: { hops: 1, stopReason: 'final_answer' } });
  sen.run_id = sen.span_id;
  model(sen, 1, 'qwen2.5-32b-instruct', 15_870, 16_580, [1820, 0, 0, 24], { finalAnswer: true });
  model(root, 4, 'gpt-4.1', 16_620, 17_100, [1500, 4200, 0, 188]);
  tool(root, 4, 'send_email', 17_120, 17_130, 1_904, 64, { decisions: [{ hook: 'outbound-mail-guard', action: 'deny', reason: 'customer opted out of email' }] }, { status: 'denied', error_code: 'HOOK_DENIED' });
  tool(root, 4, 'add_ticket_note', 17_120, 17_400, 870, 96);
  tool(root, 4, 'update_ticket_status', 17_120, 17_350, 48, 80);
  model(root, 5, 'gpt-4.1-mini', 17_600, 18_380, [2210, 1600, 0, 301], { finalAnswer: true });
  const FEATURED = ROOT;

  // ---------------------------------------------------------------- runs list (80 runs over ~2 days)
  const AGENTS = ['triage', 'refund-agent', 'summarizer', 'order-status', 'escalation-router-with-extended-policy-checks-v2'];
  const SESSIONS = Array.from({ length: 14 }, (_, i) => (i === 3 ? 'workflow_nightly-reconciliation_2026-12-18_0300_eu-west-1_batch-007' : 'conv_' + hex(20)));
  const runs = [];
  const featuredCost = spans.filter((s) => s.usage).reduce((a, s) => a + (s.usage.cost_usd || 0), 0);
  const featuredTok = spans.filter((s) => s.usage).reduce((a, s) => a + s.usage.input_tokens + s.usage.cache_read_tokens + s.usage.cache_write_tokens + s.usage.output_tokens, 0);
  for (let i = 0; i < 80; i++) {
    const started = NOW - (i < 2 ? (i + 1) * 47_000 : 4 * MIN + i * 31 * MIN + Math.floor(rnd() * 20 * MIN));
    const agent = i % 9 === 4 ? AGENTS[4] : pick(AGENTS.slice(0, 4));
    const mc = 1 + Math.floor(rnd() * 9), tc = Math.floor(rnd() * 14);
    const tokens = Math.floor(1500 + rnd() * 60_000);
    let status = 'ok', code = null;
    const r = rnd();
    if (r < 0.07) { status = 'error'; code = pick(['TOOL_THREW', 'PROVIDER_TIMEOUT', 'TOOL_ARGS_INVALID']); } else if (r < 0.09) { status = 'aborted'; code = 'ABORTED'; }
    const dur = Math.floor(2_000 + rnd() * 50_000);
    const unpriced = rnd() < 0.12 ? 1 + Math.floor(rnd() * 3) : 0;
    const allUnpriced = i === 23;
    runs.push({ run_id: sid(), trace_id: hex(32), agent_id: agent, session_id: pick(SESSIONS), status, error_code: code, started_at: iso(started), ended_at: iso(started + dur), received_at: iso(started + dur + 600), model_calls: mc, tool_calls: tc, tokens, cost_usd: allUnpriced ? null : Math.round((tokens * (1.2 + rnd() * 4)) / 1e6 * 1e4) / 1e4, unpriced_calls: allUnpriced ? mc : unpriced, hops: mc });
  }
  // running now (no end), abandoned (no end, > 24 h), and the featured run
  runs[0] = { ...runs[0], status: 'running', error_code: null, ended_at: null, agent_id: 'triage', model_calls: 3, tool_calls: 5, hops: 3, current: 'tool.call search_orders', tokens: 9_412, cost_usd: 0.0211, unpriced_calls: 0 };
  runs[1] = { ...runs[1], status: 'running', error_code: null, ended_at: null, agent_id: 'refund-agent', model_calls: 1, tool_calls: 0, hops: 1, current: 'model.call claude-sonnet-4-5', tokens: 2_204, cost_usd: 0.0074, unpriced_calls: 0 };
  runs[5] = { ...runs[5], run_id: FEATURED, trace_id: TRACE, agent_id: 'refund-agent', session_id: 'conv_8f2a41d0c39e4b7aa1f3', status: 'ok', error_code: null, started_at: iso(T0), ended_at: iso(T0 + 18_420), model_calls: 8, tool_calls: 12, hops: 5, tokens: featuredTok, cost_usd: Math.round(featuredCost * 1e4) / 1e4, unpriced_calls: 1, featured: true };
  runs[40] = { ...runs[40], status: 'abandoned', error_code: null, ended_at: null, agent_id: 'order-status', started_at: iso(NOW - 26 * HOUR - 7 * MIN), received_at: iso(NOW - 26 * HOUR - 5 * MIN), model_calls: 2, tool_calls: 3, hops: 2 };
  runs.sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));

  // ---------------------------------------------------------------- sessions
  const sessions = SESSIONS.map((id) => {
    const rs = runs.filter((r) => r.session_id === id);
    if (!rs.length) return null;
    const priced = rs.filter((r) => r.cost_usd !== null);
    return { session_id: id, runs: rs.length, first_started_at: rs[rs.length - 1].started_at, last_started_at: rs[0].started_at, agents: [...new Set(rs.map((r) => r.agent_id))], errors: rs.filter((r) => r.status === 'error').length, tokens: rs.reduce((a, r) => a + r.tokens, 0), cost_usd: priced.reduce((a, r) => a + r.cost_usd, 0), unpriced: rs.reduce((a, r) => a + r.unpriced_calls, 0) };
  }).filter(Boolean).sort((a, b) => Date.parse(b.last_started_at) - Date.parse(a.last_started_at));
  const runsWithoutSession = 9;

  // ---------------------------------------------------------------- errors (grouped failed spans, 24 h)
  const errors = [
    { kind: 'tool', name: 'issue_refund', error_code: 'TOOL_THREW', meaning: 'the tool raised an exception', count: 17, runs: 14, first_seen: iso(NOW - 23 * HOUR), last_seen: iso(T0 + 8150), sample_run_id: FEATURED, sample_span: 'issue_refund' },
    { kind: 'tool', name: 'send_email', error_code: 'HOOK_DENIED', meaning: 'an interceptor denied the call', count: 9, runs: 9, first_seen: iso(NOW - 20 * HOUR), last_seen: iso(T0 + 17_130), sample_run_id: FEATURED, sample_span: 'send_email' },
    { kind: 'model', name: 'gpt-4.1', error_code: 'PROVIDER_TIMEOUT', meaning: 'the provider did not answer in time', count: 6, runs: 5, first_seen: iso(NOW - 9 * HOUR), last_seen: iso(NOW - 2 * HOUR), sample_run_id: runs[12].run_id },
    { kind: 'tool', name: 'get_order', error_code: 'TOOL_ARGS_INVALID', meaning: 'the model sent arguments that failed the tool schema', count: 3, runs: 3, first_seen: iso(NOW - 15 * HOUR), last_seen: iso(NOW - 5 * HOUR), sample_run_id: runs[20].run_id },
    { kind: 'run', name: 'agent.run', error_code: 'ABANDONED', meaning: 'no end received 24 h after the last event', count: 1, runs: 1, first_seen: iso(NOW - 26 * HOUR), last_seen: iso(NOW - 26 * HOUR), sample_run_id: runs.find((r) => r.status === 'abandoned').run_id, derived: true },
    { kind: 'model', name: 'claude-sonnet-4-5', error_code: 'PROVIDER_FAILED', meaning: 'the provider answered with an error', count: 2, runs: 2, first_seen: iso(NOW - 11 * HOUR), last_seen: iso(NOW - 10 * HOUR), sample_run_id: runs[30].run_id },
    { kind: 'tool', name: 'warehouse_lookup_with_regional_inventory_and_backorder_projection', error_code: 'X_INVENTORY_UPSTREAM_SCHEMA_CHANGED', meaning: null, count: 1, runs: 1, first_seen: iso(NOW - 3 * HOUR), last_seen: iso(NOW - 3 * HOUR), sample_run_id: runs[8].run_id },
  ];

  // ---------------------------------------------------------------- usage (30 days)
  const MODELS = ['gpt-4.1', 'gpt-4.1-mini', 'claude-sonnet-4-5', 'qwen2.5-32b-instruct'];
  const days = [];
  for (let d = 29; d >= 0; d--) {
    const day = new Date(NOW - d * DAY); day.setUTCHours(0, 0, 0, 0);
    const weekend = [0, 6].includes(day.getUTCDay());
    const byModel = {};
    for (const m of MODELS) {
      const base = { 'gpt-4.1': 1.1, 'gpt-4.1-mini': 0.12, 'claude-sonnet-4-5': 0.45, 'qwen2.5-32b-instruct': 0 }[m];
      const calls = Math.floor((weekend ? 25 : 70) * (0.6 + rnd() * 0.8) * (m === 'gpt-4.1-mini' ? 2 : 1));
      const tokens = calls * Math.floor(2500 + rnd() * 2500);
      byModel[m] = { calls, tokens, cost_usd: m === 'qwen2.5-32b-instruct' ? null : Math.round(base * (weekend ? 0.35 : 1) * (0.6 + rnd() * 0.9) * 1e4) / 1e4 };
    }
    days.push({ day: day.toISOString().slice(0, 10), byModel });
  }
  const usageByModel = MODELS.map((m) => {
    const calls = days.reduce((a, d) => a + d.byModel[m].calls, 0); const tokens = days.reduce((a, d) => a + d.byModel[m].tokens, 0);
    const cost = m === 'qwen2.5-32b-instruct' ? null : days.reduce((a, d) => a + d.byModel[m].cost_usd, 0);
    return { model: m, provider: PRICES[m].provider, calls, input_tokens: Math.round(tokens * 0.52), cache_read_tokens: Math.round(tokens * 0.33), cache_write_tokens: m === 'claude-sonnet-4-5' ? Math.round(tokens * 0.06) : 0, output_tokens: Math.round(tokens * (m === 'claude-sonnet-4-5' ? 0.09 : 0.15)), tokens, cost_usd: cost, unpriced_calls: cost === null ? calls : 0 };
  });
  const totalCost = usageByModel.reduce((a, m) => a + (m.cost_usd || 0), 0);
  const usageByAgent = [
    ['refund-agent', 0.41], ['triage', 0.27], ['summarizer', 0.18], ['order-status', 0.09], ['escalation-router-with-extended-policy-checks-v2', 0.05],
  ].map(([a, f]) => ({ agent_id: a, calls: Math.round(usageByModel.reduce((x, m) => x + m.calls, 0) * f), tokens: Math.round(usageByModel.reduce((x, m) => x + m.tokens, 0) * f), cost_usd: Math.round(totalCost * f * 1e4) / 1e4, unpriced_calls: a === 'summarizer' ? usageByModel[3].calls : 0 }));
  usageByAgent.push({ agent_id: 'sentiment-check', calls: usageByModel[3].calls, tokens: usageByModel[3].tokens, cost_usd: null, unpriced_calls: usageByModel[3].calls });
  const usage = { days, byModel: usageByModel, byAgent: usageByAgent, models: MODELS, prev: { cost: totalCost * 0.86, tokens: usageByModel.reduce((a, m) => a + m.tokens, 0) * 0.91, calls: usageByModel.reduce((a, m) => a + m.calls, 0) * 0.93, unpriced: usageByModel[3].calls * 1.4 } };

  // ---------------------------------------------------------------- audit log (newest first)
  const audit = [
    { id: '412', at: iso(NOW - 12 * MIN), actorLabel: 'Ana Lima <ana@example.org>', action: 'invite_issued', targetType: 'user', targetId: 'u-04', detail: { expiresAt: iso(NOW + 23 * HOUR) } },
    { id: '411', at: iso(NOW - 13 * MIN), actorLabel: 'Ana Lima <ana@example.org>', action: 'user_created', targetType: 'user', targetId: 'u-04', detail: { email: 'dana@example.org', name: 'Dana Novak', role: 'member' } },
    { id: '410', at: iso(NOW - 2 * HOUR), actorLabel: 'Ben Okafor <ben@example.org>', action: 'role_changed', targetType: 'user', targetId: 'u-03', detail: { from: 'admin', to: 'member' } },
    { id: '409', at: iso(NOW - 5 * HOUR), actorLabel: 'cli', action: 'password_reset_issued', targetType: 'user', targetId: 'u-02', detail: { expiresAt: iso(NOW - 4 * HOUR) } },
    { id: '408', at: iso(NOW - 26 * HOUR), actorLabel: 'Ana Lima <ana@example.org>', action: 'project_updated', targetType: 'project', targetId: 'support-bot', detail: { changes: { retentionSpansDays: { from: 180, to: 365 } } } },
    { id: '407', at: '2026-12-10T11:20:00Z', actorLabel: 'Ben Okafor <ben@example.org>', action: 'project_created', targetType: 'project', targetId: 'kb-assistant-staging-eu-west', detail: { name: 'Knowledge-base assistant (staging, EU west, experimental retrieval pipeline)', retentionSpansDays: 30, retentionUsageDays: 365 } },
    { id: '406', at: '2026-12-03T16:50:00Z', actorLabel: 'Chen Wei <chen@example.org>', action: 'key_created', targetType: 'key', targetId: 'b0a9f8e7d6c5b4a3', detail: { projectId: 'nightly-evals', label: 'github actions' } },
    { id: '405', at: '2026-11-18T12:30:00Z', actorLabel: 'Ana Lima <ana@example.org>', action: 'user_disabled', targetType: 'user', targetId: 'u-05', detail: { sessionsDeleted: 2 } },
    { id: '404', at: '2026-11-05T08:00:00Z', actorLabel: 'Ana Lima <ana@example.org>', action: 'key_revoked', targetType: 'key', targetId: '0e7d6c5b4a392817', detail: { projectId: 'support-bot', label: 'laptop test (Ana)' } },
    { id: '403', at: '2026-11-04T10:00:00Z', actorLabel: 'local (logins off)', action: 'project_deleted', targetType: 'project', targetId: 'scratch', detail: { name: 'Scratch', keys: [{ id: '9a8b7c6d5e4f3a2b', label: 'tmp' }], rows: { spans: 1204, usage: 388, project_keys: 1 } } },
    { id: '402', at: '2026-11-02T09:10:00Z', actorLabel: 'Ana Lima <ana@example.org>', action: 'user_created', targetType: 'user', targetId: 'u-02', detail: { email: 'ben@example.org', name: 'Ben Okafor', role: 'admin' } },
    { id: '401', at: '2026-11-02T08:00:00Z', actorLabel: 'Ana Lima <ana@example.org>', action: 'setup_claimed', targetType: 'user', targetId: 'u-01', detail: {} },
  ];

  // ---------------------------------------------------------------- system
  const jobRun = (job, agoMs, result, durationMs, details) => ({ job, started_at: iso(NOW - agoMs), ended_at: result === 'running' ? null : iso(NOW - agoMs + durationMs), result, duration_ms: result === 'running' ? null : durationMs, details });
  const system = {
    ingest: { eventsPerMin: 38, errorRate: 0.004, p95AckMs: 41, pool: { used: 3, max: 20 }, sse: { open: 4, max: 200 }, longPolls: { open: 0, max: 200 } },
    storage: { dbBytes: 1_934_000_000, backupFreeBytes: 61_200_000_000, backupBudgetBytes: 80_000_000_000, diskUsedPct: 0.41 },
    jobs: [
      { job: 'backup', schedule: 'daily 03:00 UTC', next: iso(Date.parse('2026-12-19T03:00:00Z')), last: jobRun('backup', 6 * HOUR + 40 * MIN, 'ok', 48_200, { file: 'steward-console.20261218.dump', bytes: 412_000_000, pruned: 1, freeBytes: 61_200_000_000 }), lastOk: iso(NOW - 6 * HOUR - 40 * MIN) },
      { job: 'restore_check', schedule: 'weekly, Sunday 04:00 UTC', next: iso(Date.parse('2026-12-20T04:00:00Z')), last: jobRun('restore_check', 4 * DAY + 5 * HOUR + 40 * MIN, 'ok', 212_000, { file: 'steward-console.20261213.dump', database: 'steward_restore_check_20261214040000', counts: { spans: 318_220, usage: 97_402 }, staleDropped: 0 }), lastOk: iso(NOW - 4 * DAY - 5 * HOUR - 40 * MIN) },
      { job: 'retention', schedule: 'hourly at :17', next: iso(Date.parse('2026-12-18T10:17:00Z')), last: jobRun('retention', 23 * MIN, 'ok', 1_840, { deleted: { spans: 412, login_events: 3, ingest_rejections: 0, unknown_events: 0 }, batches: 1 }), lastOk: iso(NOW - 23 * MIN) },
    ],
    degradedJobs: [
      { job: 'backup', schedule: 'daily 03:00 UTC', next: iso(Date.parse('2026-12-19T03:00:00Z')), last: jobRun('backup', 6 * HOUR + 40 * MIN, 'failed', 3_100, { file: 'steward-console.20261218.dump.part', error: 'pg_dump: error: could not write to output file: No space left on device', freeBytes: 410_000_000 }), lastOk: iso(NOW - 30 * HOUR - 40 * MIN) },
      { job: 'restore_check', schedule: 'weekly, Sunday 04:00 UTC', next: iso(Date.parse('2026-12-20T04:00:00Z')), last: jobRun('restore_check', 4 * DAY + 5 * HOUR + 40 * MIN, 'failed', 190_000, { file: 'steward-console.20261213.dump', database: 'steward_restore_check_20261214040000', recorded: { spans: 318_220 }, counts: { spans: 318_219 }, differ: ['spans'], error: "restored counts differ from the dump's: spans" }), lastOk: iso(NOW - 11 * DAY) },
      { job: 'retention', schedule: 'hourly at :17', next: iso(Date.parse('2026-12-18T10:17:00Z')), last: jobRun('retention', 23 * MIN, 'failed', 60_000, { error: 'canceling statement due to statement timeout' }), lastOk: iso(NOW - 3 * HOUR - 23 * MIN) },
    ],
    unknownEvents: [{ type: 'content', v: 1, count: 1_204, last: iso(NOW - 8 * MIN), projectId: 'support-bot' }, { type: 'run.end', v: 2, count: 37, last: iso(NOW - 6 * HOUR), projectId: 'nightly-evals' }],
  };

  window.SK = { NOW, nowMs, MIN, HOUR, DAY, projects, projectStats, keys, users, spans, TRACE, FEATURED, runs, sessions, runsWithoutSession, errors, usage, audit, system, PRICES, publicUrl: 'https://console.example.org' };
})();
