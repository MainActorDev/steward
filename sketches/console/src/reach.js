/* Phase 9 (stage 9.0) reach (G8) for sketch A, two variants behind the strip's Reach switch (?v9=a|b):
 *   A "Own places": the project page gets its own "Send traces with OpenTelemetry" section (status KPIs on top, setup
 *      below); model prices are an Admin page of their own (sidebar "Model prices"); an OTLP run is marked in the Agent
 *      cell (source name + "OTLP" tag) and the trace page carries an info callout; System gets its own "OpenTelemetry
 *      ingest" section with a per-project table; the budget card draws two meters, one per rule (all spend vs soft,
 *      stoppable spend vs hard).
 *   B "Folded in": "Connect an app" becomes two tabs (Steward SDK | OpenTelemetry) with the status as one line; model
 *      prices are a tab of the Usage page (Spend | Model prices); an OTLP run is marked in the Status cell and the
 *      trace header carries a pill + one muted line; System folds the OTLP numbers into the Ingest section; the budget
 *      card draws one stacked meter (Steward + OpenTelemetry segments) with both limit markers and a two-line legend.
 * Both: S2 key scope serve + one-time secret + revoked row, S5 states and dialogs, S6 purge queue, S7 audit rows, S8 the
 * OTLP error group, S9 states. Extras X1-X5 behind ?x9= (send, override, unpriced, srcfilter, lastchecked), all off by
 * default. Plan §11.1. Sample data only ADDS rows (earlier phases' data is untouched). */
(function () {
  'use strict';
  const D = window.SK, C = window.SKC, B = window.SKB;
  const e = C.esc; const st = () => C.state();
  const ON = () => ['a', 'b'].includes(C.mock().v9); // no ?v9 → every wrapper below passes through (earlier phases unchanged)
  const V = () => (C.mock().v9 === 'b' ? 'b' : 'a');
  const X = (k) => C.mock().x9.split(',').includes(k);
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const ago = (ms) => iso(D.NOW - ms);
  const tag = (t = 'OTLP', title = 'Sent with OpenTelemetry (OTLP)') => `<span class="rc-tag" title="${e(title)}">${e(t)}</span>`;
  const pricesHref = (pid) => (V() === 'b' ? `#/p/${pid || 'support-bot'}/usage?tab=prices` : '#/admin/prices');

  // ------------------------------------------------------------------ sample data (one story; support-bot is mixed)
  // support-bot keeps its Steward app and gains an OpenTelemetry app, service.name "kb-answerer". Today (UTC):
  // 3,412 OTLP spans received, 18 rejected (12 invalid ids, 6 project mismatch), 41 waiting for a root ($0.0213).
  // Month to date: Steward (stoppable) spend $41.28 (the phase-5 figure), OTLP spend $27.40 → all spend $68.68.
  const R = window.SK9 = {
    service: 'kb-answerer', unpricedModel: 'llama-3.3-70b-instruct',
    today: { spans: 3412, rejected: 18, invalid: 12, mismatch: 6, waiting: 41, waitingCost: 0.0213, refusedInstall: 312, capRejected: 1204, fallbacks: 3 },
    perProject: [
      { id: 'support-bot', spans: 3412, rejected: 18, capHits: 0, install: 0, waiting: 41, waitingCost: 0.0213 },
      { id: 'docs-search', spans: 20000, rejected: 1204, capHits: 1, install: 0, waiting: 0, waitingCost: 0 },
      { id: 'kb-assistant-staging-eu-west', spans: 2000, rejected: 312, capHits: 0, install: 312, waiting: 7, waitingCost: 0 },
    ],
    installTotal: 50000, installCap: 50000, perCap: 20000, floor: 2000,
    budget: { soft: 40, hard: 60, steward: 41.28, otlp: 27.4 },
  };
  const OR = '4bf92f3577b34da6', OT = 'a3ce929d0e0e4736' + OR;
  const PRICES = [
    { model: 'claude-haiku-4-5', in: 1, out: 5, cr: 0.1, cw: 1.25, by: 'Ana Lima', at: ago(9 * DAY) },
    { model: 'claude-sonnet-4-5', in: 3, out: 15, cr: 0.3, cw: 3.75, by: 'Ana Lima', at: ago(9 * DAY) },
    { model: 'gemini-2.5-flash', in: 0.3, out: 2.5, cr: 0.075, cw: null, by: 'Import (Ana Lima)', at: ago(9 * DAY) },
    { model: 'gpt-4.1', in: 2, out: 8, cr: 0.5, cw: null, by: 'Import (Ana Lima)', at: ago(9 * DAY) },
    { model: 'gpt-4.1-mini', in: 0.4, out: 1.6, cr: 0.1, cw: null, by: 'Import (Ana Lima)', at: ago(9 * DAY) },
    { model: 'gpt-4o', in: 3, out: 10, cr: 1.25, cw: null, by: 'Ben Okafor', at: ago(2 * HOUR) },
    { model: 'openai/text-embedding-3-small', in: 0.02, out: 0, cr: null, cw: null, by: 'Import (Ana Lima)', at: ago(9 * DAY) },
    { model: 'mistral-medium-2508-with-a-very-long-deployment-suffix-eu-west-1', in: 0.4, out: 2, cr: null, cw: null, by: 'Import (Ana Lima)', at: ago(9 * DAY) },
  ];
  const UNPRICED = [{ model: 'llama-3.3-70b-instruct', calls: 214, tokens: 418_220, last: ago(7 * MIN) }, { model: 'qwen3-32b', calls: 37, tokens: 52_900, last: ago(5 * HOUR) }];

  // ------------------------------------------------------------------ OTLP runs and the featured OTLP trace
  const ORIG_SPANS = D.spans;
  const otlpRuns = (list) => {
    const at = (i) => { const a = list[i - 1] ? Date.parse(list[i - 1].started_at) : D.NOW; const b = list[i] ? Date.parse(list[i].started_at) : a - 10 * MIN; return Math.round((a + b) / 2); };
    const mk = (i, o) => ({ trace_id: OT, agent_id: null, session_id: null, hops: 0, received_at: null, unpriced_calls: 0, otlp: true, source: R.service, ...o, started_at: iso(at(i)), ended_at: iso(at(i) + o.dur) });
    return [
      [1, mk(1, { run_id: OR, status: 'ok', error_code: null, dur: 6_180, model_calls: 2, tool_calls: 1, tokens: 5_648, cost_usd: 0.0016, unpriced_calls: 1 })],
      [4, mk(4, { run_id: '9d0c1e7a5b3f2468', trace_id: 'f0e1d2c3b4a5968778695a4b3c2d1e0f', status: 'error', error_code: 'TimeoutError', dur: 30_020, model_calls: 1, tool_calls: 0, tokens: 2_116, cost_usd: null, unpriced_calls: 1 })],
      [9, mk(9, { run_id: '1a2b3c4d5e6f7081', trace_id: '0f1e2d3c4b5a69788796a5b4c3d2e1f0', status: 'ok', error_code: null, dur: 4_410, model_calls: 1, tool_calls: 0, tokens: 7_930, cost_usd: 0.0031 })],
    ];
  };
  let OSPANS = null; let ORUN = null;
  const buildTrace = (run) => {
    const t0 = Date.parse(run.started_at); const s = (id, parent, kind, name, a, b, extra = {}) => ({ span_id: id, parent_span_id: parent, trace_id: OT, run_id: OR, kind, name, agent_id: null, status: 'ok', error_code: null, started_at: iso(t0 + a), ended_at: iso(t0 + b), attrs: { source: 'otlp', ...(extra.attrs || {}) }, usage: extra.usage || null, ...extra.top });
    OSPANS = [
      s(OR, null, 'run', 'POST /v1/answer', 0, 6_180, { attrs: { 'http.request.method': 'POST', 'http.response.status_code': 200, 'service.name': R.service, dropped: 4 } }),
      s('b7ad6b7169203331', OR, 'span', 'retrieve_context', 90, 1_910),
      s('c1d2e3f4a5b60718', 'b7ad6b7169203331', 'span', 'GET kb-search.internal/query', 150, 1_150, { top: { status: 'error', error_code: 'TimeoutError' }, attrs: { 'http.request.method': 'GET', 'server.address': 'kb-search.internal', 'error.type': 'TimeoutError', 'exception.type': 'TimeoutError', dropped: 3 } }),
      s('d2e3f4a5b6c70819', 'b7ad6b7169203331', 'span', 'GET kb-search.internal/query', 1_200, 1_850, { attrs: { 'http.request.method': 'GET', 'http.response.status_code': 200, 'server.address': 'kb-search.internal' } }),
      s('e3f4a5b6c7d8091a', 'b7ad6b7169203331', 'span', 'SELECT kb_chunks', 1_860, 1_905, { attrs: { 'db.system.name': 'postgresql', dropped: 1 } }),
      s('f4a5b6c7d8e9a01b', OR, 'model', 'chat gpt-4.1-mini', 2_000, 4_100, { usage: { model: 'gpt-4.1-mini', provider: 'openai', input_tokens: 2_096, cache_read_tokens: 1_024, cache_write_tokens: 0, output_tokens: 412, cost_usd: 0.0016, priced: true }, attrs: { 'gen_ai.request.temperature': 0.2, 'gen_ai.response.finish_reasons': '["stop"]', 'gen_ai.provider.name': 'openai' } }),
      s('a5b6c7d8e9f0b12c', OR, 'tool', 'execute_tool lookup_order', 4_150, 4_600, { attrs: { tool: 'lookup_order' } }),
      s('b6c7d8e9f0a1c23d', OR, 'model', `chat ${R.unpricedModel}`, 4_700, 6_100, { usage: { model: R.unpricedModel, provider: 'vllm', input_tokens: 1_880, cache_read_tokens: 0, cache_write_tokens: 0, output_tokens: 236, cost_usd: null, priced: false }, attrs: { 'gen_ai.provider.name': 'vllm', 'server.address': 'llm.internal' } }),
    ];
    return OSPANS;
  };
  const baseFiltered = B.filteredRuns;
  B.filteredRuns = () => {
    const list = baseFiltered(); if (!ON()) return list; const r = C.route(); const f = B.filters ? B.filters() : { status: [], agent: '', q: '' };
    if (r.parts[1] !== 'support-bot' || st() !== 'normal' && !String(st()).startsWith('r-')) return list;
    const src = C.route().query.get('src');
    if (src === 'steward') return list;
    const add = otlpRuns(list).filter(([, x]) => (!f.status.length || f.status.includes(x.status)) && !f.agent && (!f.q || x.run_id.includes(f.q) || R.service.includes(f.q)));
    const out = src === 'otlp' ? [] : list.slice();
    add.slice().reverse().forEach(([i, x]) => (src === 'otlp' ? out.unshift(x) : out.splice(Math.min(i, out.length), 0, x)));
    if (!ORUN) ORUN = add.find(([, x]) => x.run_id === OR)?.[1] || null;
    return out;
  };
  const baseRunById = B.runById;
  B.runById = (id) => {
    if (id === OR) { if (!ORUN) B.filteredRuns(); ORUN = ORUN || { ...otlpRuns(D.runs)[0][1] }; D.spans = buildTrace(ORUN); B._run = ORUN; return ORUN; }
    D.spans = ORIG_SPANS; return baseRunById(id);
  };
  const unpricedTitle = `cost unknown: no price for ${R.unpricedModel}`;
  const baseCells = B.runRowCells;
  B.runRowCells = (r) => {
    let h = baseCells(r); if (!r.otlp || !ON()) return h;
    h = h.replace(/<td class="c-agent">[\s\S]*?<\/td>/, V() === 'a'
      ? `<td class="c-agent"><span class="rc-src"><span class="trunc" title="service.name: ${e(r.source)}">${e(r.source)}</span>${tag()}</span></td>`
      : `<td class="c-agent"><span class="trunc muted" title="service.name: ${e(r.source)} (no agent id)">${e(r.source)}</span></td>`);
    if (V() === 'b') h = h.replace(/<td class="c-status">([\s\S]*?)<\/td>/, (m, inner) => `<td class="c-status"><span class="rc-src">${inner}${tag()}</span></td>`);
    if (r.cost_usd === null) h = h.replace(/<td class="num c-cost">[\s\S]*?<\/td>/, `<td class="num c-cost"><span class="muted" title="${e(unpricedTitle)}">—</span></td>`);
    else if (r.unpriced_calls) h = h.replace(/<span class="unpriced-plus" title="[^"]*"/, `<span class="unpriced-plus" title="${e(unpricedTitle)} (1 call not included)"`);
    return h;
  };
  // X4: source filter on the runs list
  const baseChipsR = B.statusChips;
  if (baseChipsR) B.statusChips = () => { const h = baseChipsR(); if (!ON() || !X('srcfilter')) return h; const v = C.route().query.get('src') || ''; const sel = `<label class="select-wrap rc-extra"><span class="sr">Source</span><select data-change="rc-src" aria-label="Source"><option value="">All sources</option><option value="steward" ${v === 'steward' ? 'selected' : ''}>Steward apps</option><option value="otlp" ${v === 'otlp' ? 'selected' : ''}>OpenTelemetry apps</option></select>${C.icon('down', 14, 'select-chev')}</label>`; const i = h.lastIndexOf('</div>'); return i < 0 ? h + sel : h.slice(0, i) + sel + h.slice(i); };
  C.actions['rc-src'] = (t) => C.go(C.withQuery({ src: t.value || null }));

  // ------------------------------------------------------------------ S4 trace: generic spans, OTLP note, unpriced, caps
  const baseIcon = C.icon;
  C.icon = (n, size = 16, cls = '') => (n === 'span' ? baseIcon('x', size, cls).replace(/<svg([^>]*)>[\s\S]*<\/svg>/, '<svg$1><rect x="4" y="9" width="16" height="6" rx="1.5"/></svg>') : baseIcon(n, size, cls));
  const baseWord = B.spanKindWord;
  B.spanKindWord = (s) => (s.kind === 'span' ? 'span (OpenTelemetry)' : s.kind === 'run' && s.attrs && s.attrs.source === 'otlp' ? 'run (root span)' : baseWord(s));
  const baseLabel = B.spanLabel;
  B.spanLabel = (s) => (s.attrs && s.attrs.source === 'otlp' ? (s.kind === 'model' ? s.usage.model : s.kind === 'tool' ? s.attrs.tool : s.name) : baseLabel(s));
  const baseSpanCost = B.spanCost;
  B.spanCost = (s) => (s.attrs && s.attrs.source === 'otlp' && s.kind === 'model' && !s.usage.priced ? `<span class="muted" title="${e(unpricedTitle)}">—</span>` : baseSpanCost(s));
  const baseStats = B.traceHeaderStats;
  B.traceHeaderStats = (run, rows) => {
    const out = baseStats(run, rows); if (!run.otlp) return out;
    return out.map(([k, v]) => (k === 'Agent' ? ['Source', `<span class="trunc" title="service.name">${e(run.source)}</span>`] : k === 'Duration' ? [k, C.dur(Date.parse(run.ended_at) - Date.parse(run.started_at))] : k === 'Hops' ? ['Spans', st() === 'r-trace-cap' ? '7,412' : String(rows.all.length)] : [k, v]));
  };
  const otlpNote = () => `<div class="callout callout-info rc-note" role="note">${C.icon('info', 16)}<div><strong>Sent with OpenTelemetry</strong><p>From <span class="mono">${e(R.service)}</span>, an app without the Steward SDK: no live view, budget stop or approvals for this run.</p></div></div>`;
  const capNote = () => `<div class="callout callout-warning" role="status">${C.icon('warn', 16)}<div><strong>This trace has 7,412 spans; the first 5,000 are shown.</strong><p>Spans are listed in start order; later spans, their tokens and cost are not in the tree. The run's cost in the runs list counts all of them.</p></div></div>`;
  const baseBanner = B.traceBanner;
  B.traceBanner = () => { const r = B._run; if (!r || !r.otlp || !ON()) return baseBanner(); return (V() === 'a' ? otlpNote() : '') + (st() === 'r-trace-cap' ? capNote() : ''); };
  const kv = (k, v) => `<div class="kv"><dt>${k}</dt><dd>${v}</dd></div>`;
  const baseDetail = B.spanDetail;
  B.spanDetail = (s, opts = {}) => {
    if (!s || !s.attrs || s.attrs.source !== 'otlp') return baseDetail(s, opts);
    const a = s.attrs; const u = s.usage; let body = '';
    if (s.error_code) body += `<div class="callout callout-danger">${C.icon('error', 16)}<div><strong class="mono">${e(s.error_code)}</strong><p><span class="mono">exception.type</span> only: the exception message and stack trace are not stored (they can hold secrets).</p></div></div>`;
    if (u && !u.priced) body += `<div class="callout callout-warning" role="note">${C.icon('warn', 16)}<div><strong>Cost unknown: no price for <span class="mono">${e(u.model)}</span></strong><p>Calls are priced when they arrive. A price added now applies to new spans only.</p>${C.isAdmin() ? `<p><a class="link" href="${pricesHref()}">Add a price for ${e(u.model)}</a></p>` : ''}</div></div>`;
    body += kv('Kind', e(B.spanKindWord(s))) + kv('Name', `<span class="mono">${e(s.name)}</span>`) + kv('Span id', `<span class="mono">${e(s.span_id)}</span>`) + kv('Duration', C.dur(Date.parse(s.ended_at) - Date.parse(s.started_at)));
    if (u) body += kv('Model', `<span class="mono">${e(u.model)}</span> <span class="muted">(${e(u.provider)})</span>`) + kv('Input tokens', `${C.num(u.input_tokens)} uncached · ${C.num(u.cache_read_tokens)} cache read`) + kv('Output tokens', C.num(u.output_tokens)) + kv('Cost', u.priced ? C.costCell(u.cost_usd, 0) : `<span class="muted" title="${e(unpricedTitle)}">—</span>`);
    const keep = Object.entries(a).filter(([k]) => !['source', 'dropped', 'tool'].includes(k));
    if (keep.length) body += `<h3 class="h-sub">Attributes</h3><dl class="kvs">${keep.map(([k, v]) => kv(`<span class="mono">${e(k)}</span>`, `<span class="mono">${e(v)}</span>`)).join('')}</dl>`;
    const dropped = a.dropped || 0; const deep = st() === 'r-deep' && s.span_id === OR ? 1 : 0;
    if (dropped || deep) body += `<p class="muted small rc-dropped">${dropped ? `${dropped} attribute${dropped > 1 ? 's' : ''} dropped (not on the allow-list)` : ''}${dropped && deep ? ' · ' : ''}${deep ? `${deep} attribute dropped: nested too deep (over 32 levels)` : ''}</p>`;
    return `<div class="a-detail-body">${body}</div>`;
  };

  // ------------------------------------------------------------------ S1 project page: "Send traces with OpenTelemetry"
  const hasKeyLink = () => C.isAdmin();
  const envSnippet = () => `<pre class="code"><code>OTEL_EXPORTER_OTLP_ENDPOINT=${e(D.publicUrl)}/otlp
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20&lt;key&gt;
OTEL_METRICS_EXPORTER=none
OTEL_LOGS_EXPORTER=none</code></pre>`;
  const contentLine = (pid) => (st() === 'r-otlp-content-off' ? 'Content is off for this project: prompts sent by OTLP apps are dropped.' : 'Content is on for this project: prompts sent by OTLP apps are kept 30 days, redacted by this Console\u2019s rules only (the app has no Steward SDK).');
  const notGet = '<p class="muted small rc-not">OpenTelemetry apps get no live “running now” view, no hard budget stop, no approvals and no agent versions.</p>';
  const otlpStatus = (s) => {
    const T = R.today;
    if (s === 'r-otlp-empty') return { kind: 'empty' };
    if (s === 'r-otlp-loading') return { kind: 'loading' };
    if (s === 'r-otlp-error') return { kind: 'error' };
    if (s === 'r-otlp-off') return { kind: 'off' };
    return { kind: 'receiving', spans: s === 'r-otlp-cap' ? 20000 : T.spans, rejected: s === 'r-otlp-cap' ? 1204 + T.rejected : s === 'r-otlp-install' ? T.refusedInstall : T.rejected, waiting: T.waiting, waitingCost: T.waitingCost };
  };
  const callouts = (s) => {
    const out = [];
    if (s === 'r-otlp-cap') out.push(['warning', 'Daily span limit reached for this project (20,000).', '1,204 spans were refused today; the app logs one warning per refused batch. Resets at 00:00 UTC. An admin raises the limit with STEWARD_CONSOLE_OTLP_SPANS_PER_DAY.']);
    if (s === 'r-otlp-install') out.push(['warning', `${C.num(R.today.refusedInstall)} spans refused today: install-wide limit.`, `This Console accepts ${C.num(R.installCap)} OpenTelemetry spans a day across all projects; every project keeps its first ${C.num(R.floor)}. Resets at 00:00 UTC.`]);
    if (s === 'r-otlp-steward') out.push(['info', 'This project receives spans from Steward\u2019s own OTLP exporter.', 'Steward apps should use consoleExporter: it gives the live view, budget stop and approvals.']);
    if (s === 'r-otlp-hardhit') out.push(['warning', 'Budget reached by Steward spend; OpenTelemetry apps keep running.', 'Steward apps in this project are stopped at the hard limit ($60.00). kb-answerer sends with OpenTelemetry, so the Console cannot stop it; its spend still counts for alerts.']);
    return out.map(([t, a, b]) => `<div class="callout callout-${t}" role="status">${C.icon(t === 'info' ? 'info' : 'warn', 16)}<div><strong>${e(a)}</strong><p>${e(b)}</p></div></div>`).join('');
  };
  const reasons = (s) => (s === 'r-otlp-cap' ? '1,204 over the daily limit · 12 invalid ids · 6 project mismatch' : s === 'r-otlp-install' ? '312 over the install-wide limit' : '12 invalid ids · 6 project mismatch');
  const keyLine = (pid) => (hasKeyLink() ? `Use a key of scope <span class="mono">ingest</span>: <button class="link rc-linkbtn" data-action="new-key" data-project="${e(pid)}">Create key</button>` : 'Use a key of scope <span class="mono">ingest</span>; an admin creates keys.');
  const sendBtn = () => (X('send') && C.isAdmin() ? `<button class="btn btn-secondary btn-sm rc-extra" data-action="rc-send">Send a test span</button>` : '');
  C.actions['rc-send'] = () => C.toast('Test span sent with key production; it shows in Runs as “console test span”.');
  const otlpBlockA = (p) => {
    const s = st(); const o = otlpStatus(s);
    let top = '';
    if (o.kind === 'loading') top = C.skelBlock(3);
    else if (o.kind === 'error') top = C.problem({ status: 503, code: 'DB_UNAVAILABLE', title: 'OpenTelemetry status is not available', detail: 'the database is unavailable; retry shortly', fix: 'The endpoint keeps accepting spans while this page cannot read them.', retryAfter: 5, requestId: 'req-7c21b0' });
    else if (o.kind === 'off') top = `<div class="callout callout-info rc-off" role="status">${C.icon('info', 16)}<div><strong>The OpenTelemetry endpoint is off on this Console.</strong><p><span class="mono">STEWARD_CONSOLE_OTLP=off</span>: <span class="mono">${e(D.publicUrl)}/otlp</span> answers 404. An admin turns it on in console.env and restarts.</p></div></div>`;
    else if (o.kind === 'empty') top = `<p class="muted">No OpenTelemetry span received yet. Set these variables in the app, then send a request: the counters below start moving within a minute.</p>`;
    else top = `<div class="kpis rc-kpis"><div class="kpi"><span class="kpi-label">Spans today</span><span class="kpi-value">${C.num(o.spans)}</span><span class="kpi-sub muted small">of ${C.num(R.perCap)} a day · UTC</span></div><div class="kpi"><span class="kpi-label">Rejected today</span><span class="kpi-value">${C.num(o.rejected)}</span><span class="kpi-sub muted small rc-reasons" title="${e(reasons(s))}">${e(reasons(s))}</span></div><div class="kpi"><span class="kpi-label">Waiting for a root</span><span class="kpi-value">${C.num(o.waiting)}</span><span class="kpi-sub muted small">cost waiting: ${C.usd(o.waitingCost)} in ${o.waiting} spans</span></div></div>`;
    const setup = o.kind === 'off' || o.kind === 'loading' || o.kind === 'error' ? '' : `<dl class="kvs rc-kvs">${kv('Endpoint', `<span class="mono">${e(D.publicUrl)}/otlp</span> ${C.copyBtn(D.publicUrl + '/otlp', 'Copy endpoint')}`)}${kv('Key', keyLine(p.id))}${kv('Content', e(contentLine(p.id)))}</dl>${envSnippet()}`;
    return `<section class="a-sec rc-sec" aria-labelledby="rc-h"><div class="rc-h"><h2 id="rc-h" class="h-sec">Send traces with OpenTelemetry</h2>${sendBtn()}</div>${callouts(s)}${top}${setup}${o.kind === 'off' ? '' : notGet}</section>`;
  };
  const otlpPaneB = (p) => {
    const s = st(); const o = otlpStatus(s);
    let line = '';
    if (o.kind === 'loading') line = C.skelBlock(1);
    else if (o.kind === 'error') line = C.problem({ status: 503, code: 'DB_UNAVAILABLE', title: 'OpenTelemetry status is not available', detail: 'the database is unavailable; retry shortly', fix: 'The endpoint keeps accepting spans while this page cannot read them.', retryAfter: 5, requestId: 'req-7c21b0' });
    else if (o.kind === 'off') line = `<div class="callout callout-info" role="status">${C.icon('info', 16)}<div><strong>The OpenTelemetry endpoint is off on this Console.</strong><p><span class="mono">STEWARD_CONSOLE_OTLP=off</span>: the endpoint answers 404. An admin turns it on in console.env and restarts.</p></div></div>`;
    else if (o.kind === 'empty') line = `<p class="rc-status">${C.pill('later', 'No spans yet')} <span class="muted small">Counters start moving within a minute of the first request.</span></p>`;
    else line = `<p class="rc-status">${C.pill('ok', 'Receiving')} <span><strong>${C.num(o.spans)}</strong> spans today <span class="muted">of ${C.num(R.perCap)}</span> · <strong>${C.num(o.rejected)}</strong> rejected <span class="muted" title="${e(reasons(s))}">(${e(reasons(s))})</span> · <strong>${o.waiting}</strong> waiting for a root <span class="muted">(${C.usd(o.waitingCost)})</span></span></p>`;
    const setup = ['off', 'loading', 'error'].includes(o.kind) ? '' : `<p class="muted">For apps not built on Steward. ${keyLine(p.id)}</p>${envSnippet()}<p class="muted small">${e(contentLine(p.id))}</p>`;
    return `${callouts(s)}${line}${setup}${o.kind === 'off' ? '' : notGet}${sendBtn() ? `<div class="row-gap">${sendBtn()}</div>` : ''}`;
  };
  // X2 per-project price overrides (project page)
  // the "OTLP endpoint and serve keys · Later · G8" box (content.js's laterProjectBits) goes while ?v9 draws its block
  const baseLater = B.laterProjectBits;
  B.laterProjectBits = () => (ON() ? '' : baseLater());
  const overrideSec = () => (X('override') ? `<section class="a-sec rc-extra"><div class="rc-h"><h2 class="h-sec">Price overrides for this project</h2>${C.isAdmin() ? '<button class="btn btn-secondary btn-sm" data-action="rc-price-add">Add override</button>' : ''}</div><div class="table-wrap"><table class="tbl"><thead><tr><th scope="col">Model</th><th scope="col" class="num">Input</th><th scope="col" class="num">Output</th><th scope="col">Instead of</th></tr></thead><tbody><tr><td class="mono">gpt-4.1-mini</td><td class="num">${C.usd(0.32)}</td><td class="num">${C.usd(1.28)}</td><td class="muted small">${C.usd(0.4)} / ${C.usd(1.6)} install-wide</td></tr></tbody></table></div><p class="muted small">Per 1M tokens. Applies to new spans of this project only.</p></section>` : '');

  // ------------------------------------------------------------------ S2 keys: scope serve
  const SERVE = [
    { id: 'a3f9e1c07b5d2864', label: 'serve (staging)', revoked: null, last: ago(2 * MIN), by: 'Ana Lima', at: ago(3 * DAY) },
    { id: '5e8d2c41f0a7b396', label: 'serve (old)', revoked: ago(1 * DAY), last: ago(26 * HOUR), by: 'Ben Okafor', at: ago(12 * DAY) },
  ];
  const baseKeys = B.keysTable;
  B.keysTable = (p) => {
    let h = baseKeys(p); if (!ON() || !h.includes('<tbody>') || p.id !== 'support-bot') return h;
    const rows = SERVE.map((k) => `<tr class="rc-serve"><td class="c-name"><span class="trunc" title="${e(k.label)}">${e(k.label)}</span></td><td><span class="mono">${k.id}</span></td><td class="mono small">serve</td><td>${k.revoked ? C.pill('revoked', 'Revoked ' + k.revoked.slice(0, 10)) : C.pill('active')}</td><td>${C.rel(k.last)}</td><td>${k.revoked ? '<span class="muted">—</span>' : `<span class="muted small">last checked ${C.rel(k.last)}</span>`}</td><td class="small"><span class="trunc">${e(k.by)}</span> · ${C.rel(k.at)}</td>${C.isAdmin() ? `<td class="c-act">${k.revoked ? '' : `<button class="btn btn-ghost btn-sm t-danger" data-action="revoke-key" data-key="${k.id}" data-label="${e(k.label)}">Revoke</button>`}</td>` : ''}</tr>`).join('');
    const i = h.lastIndexOf('</tbody>'); return h.slice(0, i) + rows + h.slice(i);
  };
  const scopeSet = (sel) => `<fieldset class="radios rc-scope"><legend>Scope</legend>${[['ingest', 'sends telemetry and OTLP'], ['evals', 'posts eval runs only — use in CI'], ['serve', 'for callers of steward serve; cannot send data']].map(([v, l]) => `<label><input type="radio" name="nk-scope" value="${v}" ${v === sel ? 'checked' : ''}><span><span class="mono">${v}</span> <span class="muted small">— ${l}</span></span></label>`).join('')}</fieldset>`;
  const baseNewKey = C.actions['new-key'];
  C.actions['new-key'] = (t) => {
    baseNewKey(t); const f = document.querySelector('#nk'); if (!f || !ON()) return;
    f.querySelectorAll('fieldset.ev-scope').forEach((x) => x.remove());
    f.insertAdjacentHTML('beforeend', scopeSet(st() === 'r-key-serve' ? 'serve' : 'ingest'));
    if (st() === 'r-key-serve') { const l = f.querySelector('#nk-l'); if (l) l.value = 'serve (production)'; }
    const save = document.querySelector('.dlg-foot .btn-primary'); if (save) save.dataset.action = 'rc-nk-save', save.removeAttribute('type');
  };
  const serveOnce = () => { const kid = 'c7e2a90d14b6f358'; const full = `stw_${kid}_Qm3v_T9xLp0aWz7-RkYd2NcE5hUoB8sJfG4iK1tVq6`; return [`<div class="callout callout-warning">${C.icon('warn', 16)}<div><strong>Copy this key now.</strong><p>This is the only time it is shown. Only its hash is stored.</p></div></div><div class="secret"><code class="mono">${full}</code>${C.copyBtn(full, 'Copy key')}</div><p class="muted small">Key id <span class="mono">${kid}</span> · scope <span class="mono">serve</span></p><p>Give this key to a caller of <span class="mono">steward serve</span>. It cannot send data. <span class="mono">steward serve</span> checks it with <span class="mono">POST /v1/serve/authorize</span> using its own ingest key; a revoke reaches it within 60 s.</p>`, '<button class="btn btn-primary" data-action="close-dialog">Done</button>']; };
  C.actions['rc-nk-save'] = () => { const v = document.querySelector('input[name=nk-scope]:checked'); if (v && v.value === 'serve') { const [b, a] = serveOnce(); C.dialog('Serve key created', b, a, { wide: true }); } else C.actions['nk-save']({ dataset: { project: 'support-bot' } }); };

  // ------------------------------------------------------------------ S5 model prices
  const p6 = (v) => (v === null || v === undefined ? '<span class="muted">—</span>' : C.usd(v));
  const pricesBody = (pid) => {
    const s = st(); const admin = C.isAdmin();
    const acts = admin ? `<button class="btn btn-secondary" data-action="rc-import">${C.icon('upload', 14)}Import LiteLLM file</button><button class="btn btn-primary" data-action="rc-price-add">${C.icon('plus', 14)}Add price</button>` : '';
    const note = '<p class="muted small rc-apply">Prices are per 1M tokens, for every project on this Console. Changes apply to new spans only; stored costs keep the price they were given.</p>';
    if (s === 'loading') return { acts, html: `<div class="table-wrap"><table class="tbl" aria-busy="true"><tbody>${C.skelRows(6, 7)}</tbody></table></div>` };
    if (s === 'error') return { acts, html: C.problem(C.DB_BUSY) };
    if (s === 'empty') return { acts, html: C.empty('No prices yet', 'OTLP calls show cost unknown until a price exists. Steward apps send their own cost and are not affected.', admin ? acts : '') + note };
    const rows = PRICES.map((m) => `<tr><td class="c-model"><span class="mono trunc" title="${e(m.model)}">${e(m.model)}</span></td><td class="num">${p6(m.in)}</td><td class="num">${p6(m.out)}</td><td class="num">${p6(m.cr)}</td><td class="num">${p6(m.cw)}</td><td class="c-by"><span class="trunc" title="${e(m.by)}">${e(m.by)}</span></td><td class="c-when">${C.rel(m.at)}</td>${admin ? `<td class="c-act"><button class="btn btn-ghost btn-sm" data-action="rc-price-edit" data-model="${e(m.model)}">Edit</button><button class="btn btn-ghost btn-sm t-danger" data-action="rc-price-del" data-model="${e(m.model)}">Delete</button></td>` : ''}</tr>`).join('');
    const table = `<div class="table-wrap"><table class="tbl tbl-prices"><thead><tr><th scope="col">Model</th><th scope="col" class="num">Input</th><th scope="col" class="num">Output</th><th scope="col" class="num">Cache read</th><th scope="col" class="num">Cache write</th><th scope="col">Updated by</th><th scope="col">When</th>${admin ? '<th scope="col"><span class="sr">Actions</span></th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>`;
    const unp = X('unpriced') ? `<section class="a-sec rc-extra" aria-labelledby="rc-unp"><h2 id="rc-unp" class="h-sec">Unpriced models (30 days)</h2><div class="table-wrap"><table class="tbl tbl-unp"><thead><tr><th scope="col">Model</th><th scope="col" class="num">Calls</th><th scope="col" class="num">Tokens</th><th scope="col">Last seen</th>${admin ? '<th scope="col"><span class="sr">Actions</span></th>' : ''}</tr></thead><tbody>${UNPRICED.map((u) => `<tr><td class="c-model"><span class="mono trunc" title="${e(u.model)}">${e(u.model)}</span></td><td class="num">${C.num(u.calls)}</td><td class="num">${C.tok(u.tokens)}</td><td>${C.rel(u.last)}</td>${admin ? `<td class="c-act"><button class="btn btn-ghost btn-sm" data-action="rc-price-add" data-model="${e(u.model)}">Add price</button></td>` : ''}</tr>`).join('')}</tbody></table></div><p class="muted small">OpenTelemetry model calls with no price, from every project. Their cost stays unknown.</p></section>` : '';
    return { acts, html: note + C.memberNote() + table + `<div class="pager"><span class="muted small">${PRICES.length} models · by name</span></div>` + unp };
  };
  const field = (id, label, val, err, hint) => `<div class="field"><label for="${id}">${label}</label><div class="input-suffix"><input id="${id}" class="num" inputmode="decimal" value="${e(val)}" ${err ? `aria-invalid="true" aria-describedby="${id}-e"` : ''}><span>USD / 1M</span></div>${err ? `<p class="field-msg" id="${id}-e">${C.icon('error', 12)}${e(err)}</p>` : hint ? `<p class="field-hint">${hint}</p>` : ''}</div>`;
  const priceDialog = (model, edit, err) => {
    const m = PRICES.find((x) => x.model === model) || { model: model || '', in: '', out: '', cr: null, cw: null };
    const body = `${err ? `<div class="callout callout-danger" role="alert">${C.icon('error', 16)}<div><strong>Check the highlighted fields.</strong><p>Prices are numbers from 0 to 1,000,000 USD per 1M tokens (400 INVALID_REQUEST).</p></div></div>` : ''}<form id="rc-pf" class="rc-pf"><div class="field"><label for="rc-m">Model</label><input id="rc-m" class="mono" value="${e(m.model)}" ${edit ? 'disabled' : ''}><p class="field-hint">Exact model name the app sends (<span class="mono">gen_ai.response.model</span>), or <span class="mono">provider/model</span>.</p></div><div class="rc-grid">${field('rc-in', 'Input', err ? '-2.5' : m.in, err ? 'Must be 0 or more.' : '')}${field('rc-out', 'Output', err ? '1e400' : m.out, err ? 'Not a finite number.' : '')}${field('rc-cr', 'Cache read (optional)', m.cr ?? '', '', 'Empty: cache reads are priced as input.')}${field('rc-cw', 'Cache write (optional)', m.cw ?? '', '', 'Empty: cache writes are priced as input.')}</div><p class="muted small">Applies to spans received after you save. Stored costs are not changed.</p></form>`;
    C.dialog(edit ? `Edit price: ${m.model}` : 'Add price', body, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-primary" data-action="rc-price-ok">${edit ? 'Save price' : 'Add price'}</button>`, { wide: true });
  };
  C.actions['rc-price-add'] = (t) => priceDialog(t && t.dataset ? t.dataset.model || (st() === 'r-price-add' ? '' : '') : '', false, false);
  C.actions['rc-price-edit'] = (t) => priceDialog(t.dataset.model, true, false);
  C.actions['rc-price-ok'] = () => { C.closeDialog(); C.toast('Price saved. New spans use it.'); };
  C.actions['rc-price-del'] = (t) => C.dialog('Delete price?', `<p>New calls to <span class="mono">${e(t.dataset.model)}</span> from OpenTelemetry apps will show cost unknown. Stored costs are not changed. The audit log keeps the old price.</p>`, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-danger" data-action="rc-price-del-ok">Delete price</button>`);
  C.actions['rc-price-del-ok'] = () => { C.closeDialog(); C.toast('Price deleted'); };
  const importDialog = (s) => {
    const file = s === 'r-imp-pick' ? '' : 'model_prices_and_context_window.json';
    const err = { 'r-imp-notlitellm': ['This is not a LiteLLM price file.', 'Expected a JSON object of models with input_cost_per_token fields (400 IMPORT_INVALID). Download model_prices_and_context_window.json from the LiteLLM repository.'], 'r-imp-toobig': ['The file is over 32 MB.', 'The limit is 32 MB (413 BODY_TOO_LARGE). Remove models you do not use and try again.'], 'r-imp-network': ['The upload did not reach the Console.', 'Check the connection and try again. Nothing was changed.'], 'r-imp-zero': ['The file has 0 usable prices (1,481 skipped).', 'Every model was skipped: names over 200 characters, prices that are not numbers ≥ 0, or reserved names. Nothing was changed.'], 'r-imp-toomany': ['Too many models (max 30,000).', 'The file lists 34,120 models (400 IMPORT_TOO_MANY). Remove models you do not use and try again.'] }[s];
    const preview = s === 'r-imp-preview' ? `<div class="rc-preview" role="status"><h3 class="h-sub">Preview</h3><dl class="rc-counts"><div><dt>Added</dt><dd>12</dd></div><div><dt>Changed</dt><dd>3</dd></div><div><dt>Unchanged</dt><dd>1,186</dd></div><div><dt>Skipped</dt><dd>40</dd></div></dl><div class="table-wrap"><table class="tbl"><thead><tr><th scope="col">Changed model</th><th scope="col" class="num">Input</th><th scope="col" class="num">Output</th></tr></thead><tbody><tr><td class="mono">gpt-4o</td><td class="num">${C.usd(3)} → ${C.usd(2.5)}</td><td class="num">${C.usd(10)}</td></tr><tr><td class="mono">gpt-4.1-mini</td><td class="num">${C.usd(0.4)}</td><td class="num">${C.usd(1.6)} → ${C.usd(1.5)}</td></tr><tr><td class="mono">claude-haiku-4-5</td><td class="num">${C.usd(1)}</td><td class="num">${C.usd(5)} → ${C.usd(4)}</td></tr></tbody></table></div><p class="muted small">Only the added and changed models are written. Models not in the file keep their price. Skipped: 40 names or prices the Console refuses.</p></div>` : '';
    const body = `<p class="muted">LiteLLM’s <span class="mono">model_prices_and_context_window.json</span>, up to 32 MB. You see what changes before anything is written.</p>${file ? `<div class="field"><label for="rc-file-x">Price file</label><div class="rc-file"><span class="mono trunc" title="${file}">${file}</span><span class="muted small">${s === 'r-imp-toobig' ? '41.2 MB' : '6.6 MB'}</span><button id="rc-file-x" class="btn btn-ghost btn-sm" data-action="rc-import">Choose another file</button></div></div>` : '<div class="field"><label for="rc-file">Price file</label><input id="rc-file" type="file" accept="application/json,.json"></div>'}${err ? `<div class="callout callout-danger" role="alert">${C.icon('error', 16)}<div><strong>${e(err[0])}</strong><p>${e(err[1])}</p></div></div>` : ''}${preview}`;
    const primary = s === 'r-imp-preview' ? '<button class="btn btn-primary" data-action="rc-imp-apply">Apply 15 prices</button>' : `<button class="btn btn-primary" data-action="rc-imp-check" ${file && !err ? '' : 'disabled'}>Check file</button>`;
    C.dialog('Import prices', body, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button>${primary}`, { wide: true });
  };
  C.actions['rc-import'] = () => importDialog('r-imp-pick');
  C.actions['rc-imp-check'] = () => importDialog('r-imp-preview');
  C.actions['rc-imp-apply'] = () => { C.closeDialog(); C.toast('Imported prices: 12 added, 3 changed, 40 skipped'); };

  // ------------------------------------------------------------------ S6 System
  const sysOtlp = () => {
    const s = st(); const jobsOff = s === 'r-sys-jobsoff';
    const sweep = jobsOff ? `${C.pill('warn', 'waiting')} waiting: background jobs are off (<span class="mono">STEWARD_CONSOLE_JOBS=off</span>)` : `last run ${C.rel(ago(4 * MIN))} · re-pointed 12 spans, 41 still waiting`;
    const tot = R.perProject.reduce((a, p) => a + p.spans, 0);
    const name = (id) => { const p = D.projects.find((x) => x.id === id); return `<span class="trunc" title="${e(p ? p.name : id)}">${e(p ? p.name : id)}</span>`; };
    const rows = R.perProject.map((p) => `<tr><td class="c-name">${name(p.id)}</td><td class="num">${C.num(p.spans)}</td><td class="num">${C.num(p.rejected)}</td><td>${p.capHits ? C.pill('warn', 'own limit') : p.install ? C.pill('warn', `install limit: ${C.num(p.install)}`) : '<span class="muted">—</span>'}</td><td class="num">${C.num(p.waiting)}</td><td class="num">${p.waitingCost ? C.usd(p.waitingCost) : '<span class="muted">—</span>'}</td></tr>`).join('');
    const table = `<div class="table-wrap"><table class="tbl tbl-otlp"><thead><tr><th scope="col">Project</th><th scope="col" class="num">Spans today</th><th scope="col" class="num">Rejected</th><th scope="col">Daily limit</th><th scope="col" class="num">Waiting for a root</th><th scope="col" class="num">Cost waiting</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    const m = (l, v, sub) => `<div class="kpi"><span class="kpi-label">${l}</span><span class="kpi-value">${v}</span><span class="kpi-sub muted small">${sub}</span></div>`;
    const kpis = `<div class="kpis kpis-6 rc-kpis">${m('OTLP spans today', C.num(tot), `of ${C.num(R.installCap)} install-wide`)}${m('Per-project limit', C.num(R.perCap), `floor ${C.num(R.floor)} each · UTC day`)}${m('Rejected today', C.num(R.perProject.reduce((a, p) => a + p.rejected, 0)), 'all reasons')}${m('Waiting for a root', C.num(48), 'spans, all projects')}${m('Cost fallbacks', C.num(R.today.fallbacks), 'Steward cost refused, table price used')}</div>`;
    return { kpis, table, sweep };
  };
  const purgeSec = () => {
    const s = st(); const q = s === 'r-purge' || s === 'r-purge-err';
    const val = q ? `<tr><td class="c-name"><span class="trunc" title="Nightly evals">Nightly evals</span> <span class="mono muted small">nightly-evals</span></td><td>${s === 'r-purge-err' ? C.pill('warn', 'retrying') : C.pill('running', 'deleting')}</td><td class="num">about 2,140,000 rows left</td><td>${C.rel(ago(18 * MIN))}</td><td>${s === 'r-purge-err' ? `<span class="t-danger mono small">DB_BUSY</span> <span class="muted small">${C.rel(ago(2 * MIN))}</span>` : '<span class="muted">—</span>'}</td></tr>` : '';
    return `<section class="sys-sec rc-purge" aria-labelledby="rc-pq"><h2 id="rc-pq" class="h-sec">Project deletes in progress</h2>${q ? `<div class="table-wrap"><table class="tbl"><thead><tr><th scope="col">Project</th><th scope="col">State</th><th scope="col" class="num">Left</th><th scope="col">Queued</th><th scope="col">Last error</th></tr></thead><tbody>${val}</tbody></table></div><p class="muted small">Large projects are deleted in the background, 20,000 rows per batch. The project is already gone from every list; its keys were revoked.</p>` : '<p class="muted">None.</p>'}</section>`;
  };
  const baseSys = B.system;
  B.system = () => {
    let h = baseSys(); if (!ON() || ['loading', 'error'].includes(st())) return h;
    if (X('lastchecked')) { const k = { projectId: 'support-bot', label: SERVE[0].label, id: SERVE[0].id, scope: 'serve', health: {} }; h = h.replace(/(<section class="sys-sec" aria-labelledby="sys-k">[\s\S]*?)(<\/tbody>)/, `$1<tr class="rc-extra"><td><span class="mono">support-bot</span></td><td>${e(k.label)} <span class="mono muted small">${k.id.slice(0, 6)}</span>${tag('serve', 'scope serve: sends no data')}</td><td>${C.rel(SERVE[0].last)}</td><td class="num"><span class="muted">—</span></td><td class="num">0</td><td><span class="muted">—</span></td><td><span class="muted">—</span></td>${B.keyHealthExtraCell(k)}</tr>$2`); }
    const o = sysOtlp();
    if (V() === 'a') h += `<section class="sys-sec rc-sys" aria-labelledby="rc-sys"><h2 id="rc-sys" class="h-sec">OpenTelemetry ingest</h2>${o.kpis}${o.table}<p class="small rc-sweep"><strong>Root sweep</strong> · ${o.sweep}</p></section>`;
    else {
      const add = `<h3 class="h-sub rc-sys-b" id="rc-sys">OpenTelemetry (OTLP)</h3>${o.kpis}<details class="rc-det" ${['r-sys-jobsoff'].includes(st()) ? '' : 'open'}><summary>Per project today · root sweep ${o.sweep.replace(/<[^>]+>/g, '').slice(0, 60)}</summary>${o.table}</details>`;
      h = h.replace(/(<section class="sys-sec" aria-labelledby="sys-i">[\s\S]*?)(<\/section>)/, `$1${add}$2`);
    }
    return h + purgeSec();
  };
  // X5: serve key "last checked" column on the System key table
  const baseKH = B.keyHealthExtraHead, baseKC = B.keyHealthExtraCell;
  B.keyHealthExtraHead = () => (baseKH ? baseKH() : '') + (ON() && X('lastchecked') ? '<th scope="col" class="rc-extra">Last checked (serve)</th>' : '');
  B.keyHealthExtraCell = (k) => (baseKC ? baseKC(k) : '') + (ON() && X('lastchecked') ? (k.scope === 'serve' ? `<td class="rc-extra" title="last POST /v1/serve/authorize for this key">${C.rel(SERVE[0].last)}</td>` : '<td class="rc-extra"><span class="muted" title="not a serve key">—</span></td>') : '');

  // ------------------------------------------------------------------ S7 audit, S8 errors
  Object.assign(B.ACTION_WORDS, { model_price_set: 'Set a model price', model_price_deleted: 'Deleted a model price', model_prices_imported: 'Imported model prices', project_delete_queued: 'Queued a project delete', project_purged: 'Finished a project delete' });
  const AUD = [
    { at: ago(2 * HOUR), actorLabel: 'Ben Okafor <ben@example.org>', action: 'model_price_set', targetType: 'model', targetId: 'gpt-4o', detail: { model: 'gpt-4o', from: { inputPerMTok: 2.5, outputPerMTok: 10 }, to: { inputPerMTok: 3, outputPerMTok: 10 } } },
    { at: ago(3 * DAY), actorLabel: 'Ana Lima <ana@example.org>', action: 'key_created', targetType: 'key', targetId: 'a3f9e1c07b5d2864', detail: { label: 'serve (staging)', projectId: 'support-bot', scope: 'serve' } },
    { at: ago(4 * DAY), actorLabel: 'Ben Okafor <ben@example.org>', action: 'model_price_deleted', targetType: 'model', targetId: 'gpt-3.5-turbo', detail: { model: 'gpt-3.5-turbo', from: { inputPerMTok: 0.5, outputPerMTok: 1.5 } } },
    { at: ago(9 * DAY), actorLabel: 'Ana Lima <ana@example.org>', action: 'model_prices_imported', targetType: 'model_prices', targetId: '', detail: { added: 12, changed: 3, skipped: 40 } },
  ];
  const baseSum = B.auditSummaryExtra;
  B.auditSummaryExtra = (a) => {
    const d = a.detail || {};
    if (a.action === 'model_price_set') { const ch = ['inputPerMTok', 'outputPerMTok'].filter((k) => d.from[k] !== d.to[k]).map((k) => `${k === 'inputPerMTok' ? 'in' : 'out'} ${C.usd(d.from[k])} → ${C.usd(d.to[k])}`); return `Set the price of ${d.model}: ${ch.join(', ')}`; }
    if (a.action === 'model_price_deleted') return `Deleted the price of ${d.model} (was in ${C.usd(d.from.inputPerMTok)}, out ${C.usd(d.from.outputPerMTok)})`;
    if (a.action === 'model_prices_imported') return `Imported prices: ${d.added} added, ${d.changed} changed, ${d.skipped} skipped`;
    if (a.action === 'key_created' && d.scope === 'serve') return `${d.label} (${d.projectId}) · scope serve`;
    return baseSum ? baseSum(a) : null;
  };
  const baseAudit = B.auditTable;
  B.auditTable = () => { if (!ON() || st() !== 'normal') return baseAudit(); const o = D.audit; D.audit = [...AUD.filter((x) => Date.parse(x.at) > D.NOW - 3 * HOUR), ...o.filter((x) => Date.parse(x.at) > D.NOW - 3 * HOUR), ...AUD.filter((x) => Date.parse(x.at) <= D.NOW - 3 * HOUR), ...o.filter((x) => Date.parse(x.at) <= D.NOW - 3 * HOUR)].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)); try { return baseAudit(); } finally { D.audit = o; } };
  const baseErr = B.errorsTable;
  B.errorsTable = () => { if (!ON() || st() !== 'normal' || C.route().parts[1] !== 'support-bot') return baseErr(); const o = D.errors; D.errors = [{ kind: 'span', name: 'GET kb-search.internal/query', error_code: 'TimeoutError', meaning: 'error.type sent by an OpenTelemetry app', count: 7, runs: 6, first_seen: ago(19 * HOUR), last_seen: ago(7 * MIN), sample_run_id: OR, sample_span: null }, ...o]; try { return baseErr().replace(`href="#/p/support-bot/runs/${OR}"`, `href="#/p/support-bot/runs/${OR}?span=c1d2e3f4a5b60718"`); } finally { D.errors = o; } };

  // ------------------------------------------------------------------ S9 budget card (OQ6 c) on the Budgets page
  const budgetCard = () => {
    const s = st(); const b = R.budget;
    const stew = s === 'r-bud-hard' ? 60.12 : s === 'r-bud-otlp' ? 0 : b.steward; const otl = s === 'r-bud-otlp' ? 52.1 : b.otlp; const all = stew + otl;
    const state = stew >= b.hard && s !== 'r-bud-otlp' ? 'hard' : all >= b.soft ? 'soft' : 'ok';
    const top = Math.max(all, b.hard) * 1.12; const pc = (v) => `${((v / top) * 100).toFixed(2)}%`;
    const pill = state === 'hard' ? C.pill('error', 'Over the hard limit') : C.pill('warn', 'Over the soft limit');
    const otlpOnly = s === 'r-bud-otlp';
    const otlpLine = otlpOnly ? `<p class="small rc-b-note"><strong>Hard limit: no effect</strong> — no Steward app in this project to stop. OpenTelemetry apps spent ${C.usd(otl)}: counted for alerts.</p>` : `<p class="small rc-b-note">OpenTelemetry apps spent ${C.usd(otl)}: counted for alerts, but the Console cannot stop them.</p>`;
    const marker = (v, cls, label) => `<span class="rc-mk ${cls}" style="left:${pc(v)}" aria-hidden="true" title="${e(label)}"></span>`;
    if (V() === 'a') {
      const row = (label, val, limit, limitWord, cls) => `<div class="rc-mrow"><div class="rc-mrow-h"><span>${label}</span><span class="mono"><strong>${C.usd(val)}</strong> <span class="muted">of ${limitWord} ${C.usd(limit)}</span></span></div><div class="rc-track" role="meter" aria-label="${e(label)}" aria-valuemin="0" aria-valuemax="${limit}" aria-valuenow="${val}" aria-valuetext="${C.usd(val)} of the ${limitWord} ${C.usd(limit)}"><span class="rc-fill ${cls}" style="width:${pc(val)}"></span>${marker(limit, 'rc-mk-' + limitWord.split(' ')[0], limitWord)}</div></div>`;
      return `<div class="bu-meter rc-bcard"><div class="bu-meter-h"><div><div class="muted small">Spent this month</div><div class="bu-big mono">${C.usd(all)}</div></div>${pill}</div>${row('All spend', all, b.soft, 'soft limit', 'rc-fill-all')}${otlpOnly ? `<div class="rc-mrow"><div class="rc-mrow-h"><span>Stoppable spend (Steward apps)</span><span class="mono muted">no Steward app</span></div></div>` : row('Stoppable spend (Steward apps)', stew, b.hard, 'hard limit', 'rc-fill-stop')}${otlpLine}</div>`;
    }
    return `<div class="bu-meter rc-bcard"><div class="bu-meter-h"><div><div class="muted small">Spent this month</div><div class="bu-big mono">${C.usd(all)}</div></div>${pill}</div><div class="rc-track rc-track-b" role="meter" aria-label="Spend this month" aria-valuemin="0" aria-valuemax="${b.hard}" aria-valuenow="${all}" aria-valuetext="${C.usd(all)} in total, ${C.usd(stew)} stoppable"><span class="rc-fill rc-fill-stop" style="width:${pc(stew)}"></span><span class="rc-fill rc-fill-otlp" style="left:${pc(stew)};width:${pc(otl)}"></span>${marker(b.soft, 'rc-mk-soft', 'soft limit')}${otlpOnly ? '' : marker(b.hard, 'rc-mk-hard', 'hard limit')}</div><div class="legend rc-legend"><span class="lg"><span class="lg-sw rc-fill-stop"></span>Steward apps ${C.usd(stew)}</span><span class="lg"><span class="lg-sw rc-fill-otlp"></span>OpenTelemetry apps ${C.usd(otl)}</span><span class="lg"><span class="rc-mk-key rc-mk-soft"></span>Soft ${C.usd(b.soft)}</span>${otlpOnly ? '' : `<span class="lg"><span class="rc-mk-key rc-mk-hard"></span>Hard ${C.usd(b.hard)}</span>`}</div><dl class="rc-two"><div><dt>All spend</dt><dd><span class="mono">${C.usd(all)}</dd></div><div><dt>Stoppable spend (Steward apps)</dt><dd>${otlpOnly ? '<span class="muted">none</span>' : `<span class="mono">${C.usd(stew)}</span> <span class="muted">of hard ${C.usd(b.hard)}</span>`}</dd></div></dl>${otlpLine}</div>`;
  };

  // ------------------------------------------------------------------ page overrides (S1, S4 B header, S5 route, budgets)
  B.pageOverride = (key, pid, header, r, page) => {
    if (!ON()) return null;
    if (key === 'project') {
      if (st() === 'r-otlp-deleting') return `<nav class="a-crumbs" aria-label="Breadcrumb"><a href="#/admin/projects">Projects</a></nav>` + header('Project not found', '') + C.empty('This project is being deleted', 'Nightly evals (nightly-evals) was deleted 18 min ago and its data is being removed in the background. It is no longer listed; its keys were revoked.', '<a class="btn btn-secondary" href="#/admin/projects">Go to projects</a>');
      const p = B.projectById(r.parts[2]);
      if (V() === 'a') return page.replace('<section class="a-sec"><h2 class="h-sec">Settings</h2>', `${otlpBlockA(p)}${overrideSec()}<section class="a-sec"><h2 class="h-sec">Settings</h2>`);
      const tab = C.route().query.get('connect') === 'steward' ? 'steward' : 'otlp';
      return page.replace(/<section class="a-sec"><h2 class="h-sec">Connect an app<\/h2>([\s\S]*?)<\/section>/, (m, inner) => `<section class="a-sec rc-sec"><h2 class="h-sec">Connect an app</h2><div class="tabs" role="tablist" aria-label="How the app sends"><button role="tab" class="tab" aria-selected="${tab === 'steward'}" data-action="rc-ctab" data-val="steward">Steward SDK</button><button role="tab" class="tab" aria-selected="${tab === 'otlp'}" data-action="rc-ctab" data-val="otlp">OpenTelemetry</button></div><div class="rc-tabpane" role="tabpanel">${tab === 'steward' ? inner : otlpPaneB(p)}</div></section>${overrideSec()}`);
    }
    if (key === 'trace' && V() === 'b' && B._run && B._run.otlp && !['loading', 'error', 'empty'].includes(st())) return page.replace(/(<h1>[\s\S]*?)(<\/h1>)/, `$1 ${tag('OpenTelemetry', 'Sent with OpenTelemetry (OTLP)')}$2`).replace(/(<div class="a-head-t">[\s\S]*?<\/h1>)/, `$1<div class="a-sub"><span class="muted small rc-hnote" role="note">From ${e(R.service)}: no live view, budget stop or approvals.</span></div>`);
    if (key === 'prices') {
      if (V() === 'b') return header('Not found', '') + C.empty('Model prices are on the Usage page in this variant', '', `<a class="btn btn-secondary" href="${pricesHref(pid)}">Open Usage → Model prices</a>`);
      const b = pricesBody(pid); return header('Model prices', '<span class="muted">What OpenTelemetry model calls cost, per 1M tokens</span>', b.acts) + b.html;
    }
    if (key === 'usage' && V() === 'b') {
      const tab = C.route().query.get('tab') === 'prices' ? 'prices' : 'spend';
      const tabs = `<div class="tabs rc-utabs" role="tablist" aria-label="Usage"><button role="tab" class="tab" aria-selected="${tab === 'spend'}" data-action="rc-utab" data-val="spend">Spend</button><button role="tab" class="tab" aria-selected="${tab === 'prices'}" data-action="rc-utab" data-val="prices">Model prices</button></div>`;
      if (tab === 'spend') return page.replace(/(<div class="a-head">[\s\S]*?<\/div><\/div>)/, `$1${tabs}`);
      const b = pricesBody(pid); return header('Usage', '<span class="muted">Model prices apply to every project on this Console</span>', b.acts) + tabs + b.html;
    }
    if (key === 'budgets' && ['r-bud-mixed', 'r-bud-hard', 'r-bud-otlp'].includes(st())) return page.replace(/<div class="bu-meter">[\s\S]*?(?=<section)/, budgetCard());
    return null;
  };
  C.actions['rc-ctab'] = (t) => C.go(C.withQuery({ connect: t.dataset.val === 'otlp' ? null : 'steward' }));
  C.actions['rc-utab'] = (t) => C.go(C.withQuery({ tab: t.dataset.val === 'prices' ? 'prices' : null }));
  const baseNav = B.navItem;
  B.navItem = (it) => { const x = baseNav ? baseNav(it) : it; return x && x[0] === 'admin/prices' && C.mock().v9 !== 'a' ? null : x; }; // the item exists only while ?v9=a is on

  // ------------------------------------------------------------------ sketch strip: Reach switch, extras, states
  const baseStripExtra = C.stripExtra;
  C.stripExtra = (seg) => {
    const on = C.mock().x9.split(',').filter(Boolean);
    const chk = (k, l) => `<label class="sk-f sk-check"><input type="checkbox" data-x9="${k}" ${on.includes(k) ? 'checked' : ''}><span>${l}</span></label>`;
    if (!ON()) return baseStripExtra ? baseStripExtra(seg) : '';
    return (baseStripExtra ? baseStripExtra(seg) : '') + `<span class="sk-f"><span>Reach</span>${seg('v9', [['a', 'A own places'], ['b', 'B folded in']])}</span><span class="sk-f sk-x5"><span>Extras 9</span>${chk('send', 'X1 test span')}${chk('override', 'X2 overrides')}${chk('unpriced', 'X3 unpriced list')}${chk('srcfilter', 'X4 source filter')}${chk('lastchecked', 'X5 last checked')}</span>`;
  };
  document.addEventListener('change', (ev) => {
    const t = ev.target; if (!t.matches || !t.matches('[data-x9]')) return;
    const on = new Set(C.mock().x9.split(',').filter(Boolean)); if (t.checked) on.add(t.dataset.x9); else on.delete(t.dataset.x9);
    C.setMock('x9', [...on].join(','));
  });
  const MINE = {}; const add = (k, list) => { MINE[k] = [...(MINE[k] || []), ...list]; };
  add('project', [['r-otlp-empty', 'OTLP: no span yet'], ['r-otlp-content-off', 'OTLP: content off'], ['r-otlp-steward', 'OTLP: Steward exporter seen'], ['r-otlp-cap', 'OTLP: daily limit reached'], ['r-otlp-install', 'OTLP: install-wide limit'], ['r-otlp-off', 'OTLP: endpoint off'], ['r-otlp-hardhit', 'OTLP: Steward hit hard limit'], ['r-otlp-loading', 'OTLP: loading'], ['r-otlp-error', 'OTLP: error'], ['r-otlp-deleting', 'project being deleted'], ['r-key-new', 'dialog: create key (3 scopes)'], ['r-key-serve', 'dialog: create serve key'], ['r-key-serve-secret', 'dialog: serve key secret']]);
  add('trace', [['r-deep', 'OTLP: attrs too deep'], ['r-trace-cap', 'OTLP: 5,000-span cap']]);
  add('prices', [['r-price-add', 'dialog: add price'], ['r-price-edit', 'dialog: edit price'], ['r-price-err', 'dialog: field errors'], ['r-price-del', 'dialog: delete price'], ['r-imp-pick', 'import: pick file'], ['r-imp-preview', 'import: preview'], ['r-imp-notlitellm', 'import: not LiteLLM'], ['r-imp-toobig', 'import: over 32 MB'], ['r-imp-network', 'import: network error'], ['r-imp-zero', 'import: 0 usable'], ['r-imp-toomany', 'import: too many']]);
  add('usage', MINE.prices);
  add('system', [['r-sys-jobsoff', 'OTLP: root sweep jobs off'], ['r-purge', 'project purge running'], ['r-purge-err', 'project purge: last error']]);
  add('budgets', [['r-bud-mixed', 'OQ6: mixed spend'], ['r-bud-hard', 'OQ6: Steward hit hard'], ['r-bud-otlp', 'OQ6: OTLP only']]);
  const GROUP = ['Reach (phase 9)', [
    ['#/admin/projects/support-bot', 'S1 Project: OpenTelemetry block + S2 keys'],
    ['#/p/support-bot/runs', 'S3 Runs: OTLP rows'],
    [`#/p/support-bot/runs/${OR}`, 'S4 OTLP trace'],
    [`#/p/support-bot/runs/${OR}?span=b6c7d8e9f0a1c23d`, 'S4 OTLP trace: unpriced call'],
    [`#/p/support-bot/runs/${OR}?span=c1d2e3f4a5b60718`, 'S4 OTLP trace: exception span'],
    ['#/admin/prices', 'S5 Model prices (A)'],
    ['#/p/support-bot/usage?tab=prices', 'S5 Model prices (B: Usage tab)'],
    ['#/admin/system', 'S6 System: OTLP + purge'],
    ['#/admin/audit', 'S7 Audit: price rows'],
    ['#/p/support-bot/errors', 'S8 Errors: OTLP group'],
    ['#/p/support-bot/budgets', 'S9 Budgets: OQ6 card'],
  ]];
  // strip entries only while ?v9 is on (a native select is as wide as its longest option)
  const BASE_STATES = Object.fromEntries(Object.entries(C.EXTRA_STATES).map(([k, v]) => [k, v.slice()]));
  const syncStrip = () => {
    const on = ON(); const i = C.SCREENS.indexOf(GROUP);
    if (on && i < 0) C.SCREENS.push(GROUP); if (!on && i >= 0) C.SCREENS.splice(i, 1);
    for (const k of new Set([...Object.keys(MINE), ...Object.keys(BASE_STATES)])) { const base = BASE_STATES[k] || []; if (on && MINE[k]) C.EXTRA_STATES[k] = [...base, ...MINE[k]]; else if (base.length) C.EXTRA_STATES[k] = base.slice(); else delete C.EXTRA_STATES[k]; }
  };
  syncStrip();
  const openState = () => {
    const x = st(); const r = C.route(); if (!ON() || document.querySelector('.dlg-backdrop')) return;
    const onPrices = (r.parts[0] === 'admin' && r.parts[1] === 'prices' && V() === 'a') || (V() === 'b' && r.parts[2] === 'usage' && r.query.get('tab') === 'prices');
    if (onPrices) {
      if (x === 'r-price-add') setTimeout(() => priceDialog('', false, false), 0);
      if (x === 'r-price-edit') setTimeout(() => priceDialog('gpt-4o', true, false), 0);
      if (x === 'r-price-err') setTimeout(() => priceDialog('gpt-4o', true, true), 0);
      if (x === 'r-price-del') setTimeout(() => C.actions['rc-price-del']({ dataset: { model: 'gpt-4o' } }), 0);
      if (x.startsWith('r-imp-')) setTimeout(() => importDialog(x), 0);
    }
    if (r.parts[0] === 'admin' && r.parts[1] === 'projects' && r.parts[2] === 'support-bot') {
      if (x === 'r-key-new' || x === 'r-key-serve') setTimeout(() => C.actions['new-key']({ dataset: { project: 'support-bot' } }), 0);
      if (x === 'r-key-serve-secret') setTimeout(() => { const [b, a] = serveOnce(); C.dialog('Serve key created', b, a, { wide: true }); }, 0);
    }
  };
  window.addEventListener('hashchange', () => setTimeout(openState, 0));
  const setMock = C.setMock; C.setMock = (k, v) => { if (k === 'v9') { const p = new URLSearchParams(location.search); p.set('v9', v); history.replaceState(null, '', location.pathname + '?' + p + location.hash); syncStrip(); } setMock(k, v); if (k === 'state' || k === 'v9') openState(); };
  setTimeout(openState, 0);
})();
