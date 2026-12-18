/* Shared screen content, part 1: auth screens, runs, trace, sessions, errors, usage. Layout (where these blocks sit,
 * drawers vs pages, split panes) is the variant's job. */
(function () {
  'use strict';
  const D = window.SK, C = window.SKC;
  const B = (window.SKB = {});
  const e = C.esc;

  // ================================================================== auth (setup, login, invite, reset)
  const field = (id, label, type, opts = {}) => `<div class="field ${opts.err ? 'field-err' : ''}"><label for="${id}">${label}</label><input id="${id}" name="${id}" type="${type}" ${opts.value ? `value="${e(opts.value)}"` : ''} ${opts.auto ? `autocomplete="${opts.auto}"` : ''} ${opts.disabled ? 'disabled' : ''} ${opts.err ? `aria-invalid="true" aria-describedby="${id}-e"` : ''} ${opts.hint && !opts.err ? `aria-describedby="${id}-h"` : ''}>${opts.err ? `<p class="field-msg" id="${id}-e">${C.icon('error', 12)}${e(opts.err)}</p>` : opts.hint ? `<p class="field-hint" id="${id}-h">${opts.hint}</p>` : ''}</div>`;
  B.auth = (kind) => {
    const st = C.state(); const busy = st === 'loading';
    const brand = `<div class="auth-brand">${C.icon('run', 20)}<span>Steward Console</span></div>`;
    if (C.role() === 'local') return `<div class="auth-wrap"><div class="auth-card">${brand}<h1>Logins are off</h1><p class="muted">This Console runs in local mode (<span class="mono">STEWARD_CONSOLE_LOGINS=off</span>) and answers only on this machine. There is nothing to sign in to.</p><div class="row-gap"><a class="btn btn-primary" href="#/p/support-bot/runs">Open runs</a></div></div></div>`;
    const pw = '<span class="mono">12</span> characters or more';
    let title, intro, fields, btn, alert = '';
    if (kind === 'setup') {
      title = 'Create the first admin'; intro = `Paste the claim token from the server log: <span class="mono">docker compose logs console | grep 'CLAIM TOKEN'</span>. It works once.`;
      if (st === 'empty') return `<div class="auth-wrap"><div class="auth-card">${brand}<h1>Setup is done</h1><p class="muted">This Console already has an admin (<span class="mono">409 ALREADY_CLAIMED</span>). Sign in, or ask an admin for an invite.</p><div class="row-gap"><a class="btn btn-primary" href="#/login">Sign in</a></div></div></div>`;
      if (st === 'error') alert = B.formAlert('This claim token was already used or is unknown.', 'Sign in instead, or restart the Console to print a new token if no admin exists.', '410 TOKEN_USED_OR_EXPIRED');
      fields = field('token', 'Claim token', 'text', { auto: 'off', value: st === 'error' ? 'q8Xk2…already-used' : '', disabled: busy }) + field('name', 'Your name', 'text', { auto: 'name', value: 'Ana Lima', disabled: busy }) + field('email', 'Email', 'email', { auto: 'email', value: 'ana@example.org', disabled: busy }) + field('password', 'Password', 'password', { auto: 'new-password', hint: pw, disabled: busy }) + field('password2', 'Confirm password', 'password', { auto: 'new-password', disabled: busy });
      btn = 'Create admin account';
    } else if (kind === 'login') {
      title = 'Sign in'; intro = '';
      if (st === 'error') alert = B.formAlert('Wrong email or password.', '', '401 UNAUTHENTICATED');
      if (st === 'rate-limited') alert = B.formAlert('Too many failed sign-ins.', 'Try again in 15 min.', '429 RATE_LIMITED');
      if (st === 'expired') alert = `<div class="callout callout-info">${C.icon('info', 16)}<div><strong>You were signed out.</strong><p>Your session expired. Sign in to go back to the page you were on.</p></div></div>`;
      fields = field('email', 'Email', 'email', { auto: 'username', value: 'ana@example.org', disabled: busy || st === 'rate-limited' }) + field('password', 'Password', 'password', { auto: 'current-password', disabled: busy || st === 'rate-limited', err: st === 'error' ? 'Check the password and try again.' : '' });
      btn = 'Sign in';
    } else {
      const inv = kind === 'invite';
      title = inv ? 'Set a password to join' : 'Choose a new password';
      intro = inv ? 'You were invited to this Steward Console. Choose a password; you sign in with it and your email.' : 'This link resets your password. Every other session of your account is signed out afterwards.';
      if (st === 'error' || st === 'empty') {
        const msg = st === 'empty' ? 'This link has no token.' : inv ? 'This invite link was used or is older than 24 hours.' : 'This reset link was used or is older than 1 hour.';
        const fix = inv ? 'Ask an admin for a new invite link.' : 'Ask an admin to run steward-console admin reset <email> again.';
        return `<div class="auth-wrap"><div class="auth-card">${brand}<h1>${title}</h1>${B.formAlert(msg, fix, '410 TOKEN_USED_OR_EXPIRED')}<div class="row-gap"><a class="btn btn-secondary" href="#/login">Go to sign in</a></div></div></div>`;
      }
      fields = field('password', 'New password', 'password', { auto: 'new-password', hint: pw, disabled: busy }) + field('password2', 'Confirm new password', 'password', { auto: 'new-password', disabled: busy });
      btn = inv ? 'Set password and continue' : 'Set new password';
    }
    const foot = kind === 'login' ? `<details class="help"><summary>Forgot your password?</summary><p class="muted">The Console sends no email. An admin creates a one-hour reset link on the server: <span class="mono">steward-console admin reset &lt;email&gt;</span>.</p></details>` : '';
    return `<div class="auth-wrap"><form class="auth-card" data-submit="auth-${kind}" novalidate>${brand}<h1>${title}</h1>${intro ? `<p class="muted">${intro}</p>` : ''}${alert}${fields}<button class="btn btn-primary btn-block" type="submit" ${busy || st === 'rate-limited' ? 'disabled aria-busy="true"' : ''}>${busy ? 'Working' : btn}</button>${foot}</form></div>`;
  };
  B.formAlert = (msg, fix, code) => `<div class="callout callout-danger" role="alert">${C.icon('error', 16)}<div><strong>${e(msg)}</strong>${fix ? `<p>${e(fix)}</p>` : ''}<p class="mono small">${e(code)}</p></div></div>`;
  C.actions['auth-login'] = () => { C.toast('Signed in'); C.go('#/p/support-bot/runs'); };
  C.actions['auth-setup'] = () => { C.toast('Admin account created'); C.go('#/admin/projects'); };
  C.actions['auth-invite'] = () => { C.toast('Password set. Sign in with your email.'); C.go('#/login'); };
  C.actions['auth-reset'] = () => { C.toast('Password changed. Other sessions were signed out.'); C.go('#/login'); };

  // ================================================================== runs
  B.filters = () => { const q = C.route().query; return { status: (q.get('status') || '').split(',').filter(Boolean), agent: q.get('agent') || '', q: q.get('q') || '', page: Number(q.get('cursor') ? atob(q.get('cursor')).split(':')[1] : 0) }; };
  B.filteredRuns = () => {
    const f = B.filters();
    return D.runs.filter((r) => r.status !== 'running' || f.status.includes('running')).filter((r) => (!f.status.length || f.status.includes(r.status)) && (!f.agent || r.agent_id === f.agent) && (!f.q || r.run_id.includes(f.q) || r.agent_id.includes(f.q) || (r.session_id || '').includes(f.q)));
  };
  B.running = () => D.runs.filter((r) => r.status === 'running');
  B.statusChips = () => {
    const f = B.filters();
    const opts = [['error', 'Error'], ['abandoned', 'Abandoned'], ['aborted', 'Aborted'], ['ok', 'OK']];
    const agents = [...new Set(D.runs.map((r) => r.agent_id))];
    return `<div class="filters" role="group" aria-label="Filters">
      <label class="search">${C.icon('search', 14)}<input type="search" placeholder="Run, agent or session id" value="${e(f.q)}" data-change="filter-q" aria-label="Search runs"></label>
      ${opts.map(([v, l]) => `<button class="chip" aria-pressed="${f.status.includes(v)}" data-action="filter-status" data-val="${v}">${l}</button>`).join('')}
      <label class="select-wrap"><span class="sr">Agent</span><select data-change="filter-agent" aria-label="Agent"><option value="">All agents</option>${agents.map((a) => `<option ${f.agent === a ? 'selected' : ''} value="${e(a)}">${e(a)}</option>`).join('')}</select>${C.icon('down', 14, 'select-chev')}</label>
      ${f.status.length || f.agent || f.q ? `<button class="btn btn-ghost btn-sm" data-action="filter-clear">Clear all</button>` : ''}
    </div>`;
  };
  C.actions['filter-status'] = (t) => { const f = B.filters(); const v = t.dataset.val; const s = f.status.includes(v) ? f.status.filter((x) => x !== v) : [...f.status, v]; C.go(C.withQuery({ status: s.join(','), cursor: null })); };
  C.actions['filter-agent'] = (t) => C.go(C.withQuery({ agent: t.value, cursor: null }));
  C.actions['filter-q'] = (t) => C.go(C.withQuery({ q: t.value.trim(), cursor: null }));
  C.actions['filter-clear'] = () => C.go(C.withQuery({ status: null, agent: null, q: null, cursor: null }));
  C.actions['page'] = (t) => C.go(C.withQuery({ cursor: t.dataset.page === '0' ? null : btoa('started_at,span_id:' + t.dataset.page) }));

  B.runRowCells = (r) => {
    const durMs = r.ended_at ? Date.parse(r.ended_at) - Date.parse(r.started_at) : null;
    const dur = r.status === 'running' ? `<span data-elapsed-from="${Date.parse(r.started_at)}">${C.dur(D.NOW - Date.parse(r.started_at))}</span>` : r.status === 'abandoned' ? '<span class="muted" title="no end event received">no end</span>' : C.dur(durMs);
    return [
      `<td class="c-status">${C.pill(r.status)}${r.error_code ? `<span class="mono code-sm" title="error code">${e(r.error_code)}</span>` : ''}</td>`,
      `<td class="c-time">${C.rel(r.started_at)}</td>`,
      `<td class="c-agent"><span class="trunc" title="${e(r.agent_id)}">${e(r.agent_id)}</span></td>`,
      `<td class="num">${dur}</td>`,
      `<td class="num c-cost">${C.costCell(r.cost_usd, r.unpriced_calls)}</td>`,
      `<td class="num">${C.tok(r.tokens)}</td>`,
      `<td class="num"><span title="${r.model_calls} model calls, ${r.tool_calls} tool calls">${r.model_calls} / ${r.tool_calls}</span></td>`,
      `<td class="c-id">${C.idCell(r.run_id)}</td>`,
      `<td class="c-sess">${r.session_id ? `<span class="mono trunc" title="${e(r.session_id)}">${e(C.mid(r.session_id, 6))}</span>` : '<span class="muted">—</span>'}</td>`,
    ].join('');
  };
  B.runsHead = () => `<thead><tr><th scope="col">Status</th><th scope="col">Started</th><th scope="col">Agent</th><th scope="col" class="num">Duration</th><th scope="col" class="num">Cost</th><th scope="col" class="num">Tokens</th><th scope="col" class="num" title="model calls / tool calls">Calls</th><th scope="col">Run</th><th scope="col">Session</th></tr></thead>`;
  B.runsTable = (rowAttrs) => {
    const st = C.state();
    if (st === 'loading') return `<div class="table-wrap"><table class="tbl" aria-busy="true">${B.runsHead()}<tbody>${C.skelRows(10, 9)}</tbody></table></div>`;
    if (st === 'error') return C.problem(C.DB_BUSY);
    if (st === 'empty') return B.runsEmpty();
    const all = st === 'filtered-empty' ? [] : B.filteredRuns();
    if (!all.length) return C.empty('No runs match these filters', 'Try a wider filter, or clear them.', `<button class="btn btn-secondary" data-action="filter-clear">Clear filters</button>`);
    const f = B.filters(); const size = 50; const page = f.page; const rows = all.slice(page * size, page * size + size);
    const sel = C.route().query.get('run');
    return `<div class="table-wrap"><table class="tbl tbl-runs tbl-click">${B.runsHead()}<tbody>${rows.map((r) => `<tr tabindex="0" ${rowAttrs(r)} ${sel === r.run_id ? 'aria-selected="true"' : ''}>${B.runRowCells(r)}</tr>`).join('')}</tbody></table></div>
      <div class="pager"><span class="muted small">${rows.length} runs on this page · newest first</span><span class="row-gap"><button class="btn btn-secondary btn-sm" data-action="page" data-page="${page - 1}" ${page === 0 ? 'disabled' : ''}>${C.icon('left', 14)}Newer</button><button class="btn btn-secondary btn-sm" data-action="page" data-page="${page + 1}" ${(page + 1) * size >= all.length ? 'disabled' : ''}>Older${C.icon('right', 14)}</button></span></div>`;
  };
  B.connectSnippet = (pid) => `<pre class="code"><code>const exporter = consoleExporter({
  url: '${D.publicUrl}/v1/events',
  key: process.env.STEWARD_CONSOLE_KEY,
});
createTelemetry({ projectId: '${e(pid)}', observers: [exporter.observe] });</code></pre>`;
  B.runsEmpty = () => {
    const pid = C.route().parts[1] || 'support-bot';
    const act = C.isAdmin() ? `<a class="btn btn-primary" href="#/admin/projects/${e(pid)}">${C.icon('key', 14)}Create a key</a>` : `<span class="muted small">Ask an admin for a project key.</span>`;
    return `<div class="empty empty-left"><strong>No runs yet</strong><p class="muted">Runs appear here a second after an app built on Steward sends its events with a key for <span class="mono">${e(pid)}</span>.</p>${B.connectSnippet(pid)}<div class="row-gap">${act}<a class="btn btn-ghost" href="#/admin/system">Check ingest health</a></div></div>`;
  };
  B.liveLine = (lost) => lost
    ? `<span class="live live-lost" role="status">${C.icon('pause', 14)}Live updates paused. Reconnecting in 8 s<button class="btn btn-ghost btn-sm" data-action="reconnect">Reconnect</button></span>`
    : `<span class="live" role="status">${C.icon('live', 14)}Live<span class="muted small" data-ago-from="${Date.now() - 3000}">updated 3 s ago</span></span>`;
  C.actions.reconnect = () => C.setMock('state', 'normal');

  // ================================================================== trace
  B.runById = (id) => (B._run = D.runs.find((r) => r.run_id === id) || D.runs.find((r) => r.featured));
  B.tstate = () => { const st = C.state(); if (st !== 'normal') return st; const r = B._run; return r && (r.status === 'running' || r.status === 'abandoned') ? r.status : st; };
  B.traceRows = (collapsed) => {
    const st = B.tstate();
    let spans = D.spans.map((s) => ({ ...s }));
    if (st === 'running') { const cut = 12_000; const t0 = Date.parse(spans[0].started_at); spans = spans.filter((s) => Date.parse(s.started_at) - t0 < cut); spans.forEach((s) => { if (Date.parse(s.ended_at) - t0 > cut || s.kind === 'run') { s.ended_at = null; s.status = 'running'; } }); }
    if (st === 'abandoned') { const cut = 9_000; const t0 = Date.parse(spans[0].started_at); spans = spans.filter((s) => Date.parse(s.started_at) - t0 < cut); spans.forEach((s) => { if (Date.parse(s.ended_at) - t0 > cut || s.kind === 'run') { s.ended_at = null; s.status = 'abandoned'; } }); }
    const kids = {}; spans.forEach((s) => { (kids[s.parent_span_id || 'root'] ||= []).push(s); });
    Object.values(kids).forEach((l) => l.sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at)));
    const out = [];
    const walk = (s, depth) => { const ch = kids[s.span_id] || []; out.push({ s, depth, hasKids: ch.length > 0 }); if (!collapsed.has(s.span_id)) ch.forEach((c) => walk(c, depth + 1)); };
    (kids.root || []).forEach((r) => walk(r, 0));
    const t0 = Date.parse(spans[0].started_at);
    const end = Math.max(...spans.map((s) => (s.ended_at ? Date.parse(s.ended_at) : Date.parse(s.started_at) + 1500)));
    return { rows: out, t0, total: end - t0, all: spans };
  };
  B.spanLabel = (s) => (s.kind === 'model' ? s.usage.model : s.kind === 'tool' ? s.attrs.tool : s.kind === 'run' ? s.agent_id : s.name);
  B.spanKindWord = (s) => ({ model: 'model call', tool: 'tool call', run: s.parent_span_id ? 'sub-run' : 'run', workflow: 'workflow' })[s.kind];
  B.spanCost = (s) => (s.kind === 'model' ? C.costCell(s.usage.cost_usd, 0) : s.kind === 'run' ? B.subtreeCost(s) : '');
  B.subtreeCost = (s) => {
    const ids = new Set([s.span_id]); let grew = true; while (grew) { grew = false; D.spans.forEach((x) => { if (x.parent_span_id && ids.has(x.parent_span_id) && !ids.has(x.span_id)) { ids.add(x.span_id); grew = true; } }); }
    const ms = D.spans.filter((x) => ids.has(x.span_id) && x.usage); const priced = ms.filter((x) => x.usage.priced);
    if (!priced.length) return C.costCell(null);
    return C.costCell(priced.reduce((a, x) => a + x.usage.cost_usd, 0), ms.length - priced.length, true);
  };
  B.spanTokens = (s) => (s.usage ? s.usage.input_tokens + s.usage.cache_read_tokens + s.usage.cache_write_tokens + s.usage.output_tokens : null);
  B.spanDur = (s) => (s.ended_at ? C.dur(Date.parse(s.ended_at) - Date.parse(s.started_at)) : `<span data-elapsed-from="${Date.parse(s.started_at) + (D.nowMs() - D.NOW) * 0}">running</span>`);
  B.kindDot = (s) => `<span class="kind kind-${s.kind}" title="${B.spanKindWord(s)}">${C.icon(s.kind === 'run' ? 'run' : s.kind, 14)}</span>`;
  B.spanStatus = (s) => (s.status === 'ok' ? `<span class="sr">ok</span>` : C.pill(s.status));
  B.bar = (s, t0, total) => {
    const a = Date.parse(s.started_at) - t0; const b = (s.ended_at ? Date.parse(s.ended_at) : t0 + total) - t0;
    const left = (a / total) * 100; const w = Math.max(0.4, ((b - a) / total) * 100);
    return `<span class="wf-bar wf-${s.kind} ${s.status !== 'ok' ? 'wf-' + s.status : ''} ${s.ended_at ? '' : 'wf-open'}" style="left:${left.toFixed(2)}%;width:${w.toFixed(2)}%" title="${C.dur(a)} → ${s.ended_at ? C.dur(b) : 'still open'}"></span>`;
  };
  B.axis = (total) => `<div class="wf-axis" aria-hidden="true">${[0, 0.25, 0.5, 0.75, 1].map((f) => `<span style="left:${f * 100}%">${C.dur(total * f)}</span>`).join('')}</div>`;
  B.selectedSpan = (rows) => { const id = C.route().query.get('span'); return rows.all.find((s) => s.span_id === id) || rows.all.find((s) => s.status === 'error') || rows.all[0]; };
  B.traceHeaderStats = (run, rows) => {
    const st = B.tstate();
    const status = st === 'running' ? 'running' : st === 'abandoned' ? 'abandoned' : run.status;
    const ms = rows.all.filter((s) => s.usage); const priced = ms.filter((s) => s.usage.priced);
    const cost = priced.reduce((a, s) => a + s.usage.cost_usd, 0); const tok = ms.reduce((a, s) => a + B.spanTokens(s), 0);
    const dur = status === 'ok' ? C.dur(18_420) : status === 'running' ? `<span data-elapsed-from="${Date.parse(run.started_at)}">${C.dur(D.NOW - Date.parse(run.started_at))}</span>` : '<span class="muted">no end</span>';
    return [['Status', C.pill(status)], ['Agent', `<span class="trunc">${e(run.agent_id)}</span>`], ['Started', `<span title="app clock (ts)">${C.abs(run.started_at)}</span>`], ['Duration', dur], ['Hops', run.hops], ['Model / tool calls', `${ms.length} / ${rows.all.filter((s) => s.kind === 'tool').length}`], ['Tokens', C.tok(tok)], ['Cost', C.costCell(cost, ms.length - priced.length)]];
  };
  B.traceBanner = () => {
    const st = B.tstate();
    if (st === 'abandoned') return `<div class="callout callout-warning">${C.icon('abandoned', 16)}<div><strong>Abandoned run</strong><p>No end was received 24 h after the last event. The app may have crashed or lost its queue; the tail of this run is missing.</p></div></div>`;
    if (st === 'running') return `<div class="callout callout-info">${C.icon('running', 16)}<div><strong>Still running</strong><p>Open spans grow as events arrive (live).</p></div></div>`;
    return '';
  };
  B.spanDetail = (s, opts = {}) => {
    if (!s) return '';
    const u = s.usage; const a = s.attrs;
    const kv = (k, v) => `<div class="kv"><dt>${k}</dt><dd>${v}</dd></div>`;
    const tabs = `<div class="tabs" role="tablist"><button role="tab" aria-selected="true" class="tab">Details</button>${C.showLater() ? `<button role="tab" aria-selected="false" class="tab tab-later" data-action="content-later" title="Run content arrives with G3 (phase 4)">Content <span class="later-tag">Later</span></button>` : ''}</div>`;
    let body = '';
    if (s.error_code) body += `<div class="callout callout-${s.status === 'denied' ? 'warning' : 'danger'}">${C.icon(s.status === 'denied' ? 'denied' : 'error', 16)}<div><strong class="mono">${e(s.error_code)}</strong><p>${e(s.errorDetail || (a.decisions ? `Denied by ${a.decisions[0].hook}: ${a.decisions[0].reason}` : ''))}</p></div></div>`;
    body += '<dl class="kvs">';
    body += kv('Kind', B.spanKindWord(s)) + kv('Name', `<span class="mono">${e(s.name)}</span>`) + kv('Status', C.pill(s.status));
    if (s.kind === 'model') {
      body += kv('Requested model', `<span class="mono">${e(a.requestedModel)}</span>`) + kv('Served by', `<span class="mono">${e(a.served.model)}</span> <span class="muted">(${e(a.served.provider)})</span>`) + kv('Attempts', a.served.attempts > 1 ? `${a.served.attempts} <span class="muted">(retried by the router)</span>` : '1') + kv('Hop', a.hop);
      body += kv('Input tokens', C.num(u.input_tokens)) + kv('Cache read', C.num(u.cache_read_tokens)) + kv('Cache write', C.num(u.cache_write_tokens)) + kv('Output tokens', C.num(u.output_tokens));
      body += kv('Cost', u.priced ? C.usd(u.cost_usd) : `<span class="unpriced">unpriced</span> <span class="muted small">no price known for this model; not counted in totals</span>`);
      if (a.finalAnswer) body += kv('Final answer', 'yes');
    }
    if (s.kind === 'tool') { body += kv('Tool', `<span class="mono">${e(a.tool)}</span>`) + kv('Invocation', `<span class="mono">${e(a.invocationId)}</span>`) + kv('Hop', a.hop) + kv('Arguments', C.bytes(a.argBytes)) + kv('Result', C.bytes(a.resultBytes)); if (a.retryOf) body += kv('Retry', 'second call after the failed one'); if (a.decisions) body += kv('Decisions', a.decisions.map((d) => `<span class="mono">${e(d.hook)}</span>: ${e(d.action)}, “${e(d.reason)}”`).join('<br>')); }
    if (s.kind === 'run') body += kv('Agent', `<span class="mono">${e(s.agent_id)}</span>`) + kv('Hops', a.hops) + kv('Stop reason', `<span class="mono">${e(a.stopReason || '—')}</span>`) + kv('Cost (incl. children)', B.subtreeCost(s));
    body += kv('Started', C.abs(s.started_at)) + kv('Ended', s.ended_at ? C.abs(s.ended_at) : '<span class="muted">not yet</span>') + kv('Duration', B.spanDur(s)) + kv('Received', `${C.abs(s.received_at)}`);
    body += kv('Span id', `${C.idCell(s.span_id, 6)} ${C.copyBtn(s.span_id, 'Copy span id')}`) + kv('Parent', s.parent_span_id ? C.idCell(s.parent_span_id, 6) : '<span class="muted">none (root)</span>') + kv('Trace id', `${C.idCell(s.trace_id, 6)} ${C.copyBtn(s.trace_id, 'Copy trace id')}`);
    body += '</dl>';
    return `<div class="detail-head"><div class="detail-title">${B.kindDot(s)}<h2 class="trunc" title="${e(B.spanLabel(s))}">${e(B.spanLabel(s))}</h2></div>${opts.close ? `<button class="btn btn-ghost btn-icon-sm" data-action="${opts.close}" aria-label="Close details">${C.icon('x', 16)}</button>` : ''}</div>${tabs}<div class="detail-body">${body}</div>`;
  };
  C.actions['content-later'] = () => C.toast('Content (G3) arrives in phase 4: redacted messages and tool arguments');
  B.collapsed = new Set();
  C.actions['tree-toggle'] = (t) => { const id = t.dataset.span; if (B.collapsed.has(id)) B.collapsed.delete(id); else B.collapsed.add(id); C.rerender(); const el = document.querySelector(`[data-span-row="${id}"]`); if (el) el.focus(); };
  C.actions['span-select'] = (t) => { history.replaceState(null, '', location.pathname + location.search + C.withQuery({ span: t.closest('[data-span-row]').dataset.spanRow })); C.rerender(); const el = document.querySelector(`[data-span-row="${t.closest('[data-span-row]').dataset.spanRow}"]`); if (el) el.focus(); };
  C.actions['next-error'] = () => {
    const rows = B.traceRows(B.collapsed).all; const errs = rows.filter((s) => s.status === 'error' || s.status === 'denied'); const cur = C.route().query.get('span');
    const i = errs.findIndex((s) => s.span_id === cur); const nxt = errs[(i + 1) % errs.length];
    if (nxt) { history.replaceState(null, '', location.pathname + location.search + C.withQuery({ span: nxt.span_id })); C.rerender(); const el = document.querySelector(`[data-span-row="${nxt.span_id}"]`); if (el) el.focus(); }
  };
  // treegrid keyboard (APG): up/down move, left collapses or goes to parent, right expands, enter selects
  document.addEventListener('keydown', (ev) => {
    const row = ev.target.closest && ev.target.closest('[data-span-row]'); if (!row) return;
    const all = [...document.querySelectorAll('[data-span-row]')]; const i = all.indexOf(row); const id = row.dataset.spanRow;
    if (ev.key === 'ArrowDown' && all[i + 1]) { all[i + 1].focus(); ev.preventDefault(); }
    else if (ev.key === 'ArrowUp' && all[i - 1]) { all[i - 1].focus(); ev.preventDefault(); }
    else if (ev.key === 'ArrowRight' && row.getAttribute('aria-expanded') === 'false') { C.actions['tree-toggle']({ dataset: { span: id } }); ev.preventDefault(); }
    else if (ev.key === 'ArrowLeft') { if (row.getAttribute('aria-expanded') === 'true') C.actions['tree-toggle']({ dataset: { span: id } }); else { const p = document.querySelector(`[data-span-row="${row.dataset.parent}"]`); if (p) p.focus(); } ev.preventDefault(); }
    else if (ev.key === 'Enter' || ev.key === ' ') { C.actions['span-select']({ closest: () => row }); ev.preventDefault(); }
  });

  // ================================================================== sessions
  B.sessionsTable = (rowAttrs) => {
    const st = C.state();
    const head = `<thead><tr><th scope="col">Session</th><th scope="col">Last run</th><th scope="col" class="num">Runs</th><th scope="col">Agents</th><th scope="col" class="num">Errors</th><th scope="col" class="num">Tokens</th><th scope="col" class="num">Cost</th></tr></thead>`;
    if (st === 'loading') return `<div class="table-wrap"><table class="tbl">${head}<tbody>${C.skelRows(8, 7)}</tbody></table></div>`;
    if (st === 'error') return C.problem(C.DB_BUSY);
    if (st === 'empty') return C.empty('No sessions yet', 'A run belongs to a session when the app passes <span class="mono">sessionId</span> (a conversation or a workflow run).');
    return `<div class="table-wrap"><table class="tbl tbl-click">${head}<tbody>${D.sessions.map((s) => `<tr tabindex="0" ${rowAttrs(s)}><td class="c-sess-wide"><span class="mono trunc" title="${e(s.session_id)}">${e(s.session_id)}</span></td><td>${C.rel(s.last_started_at)}</td><td class="num">${s.runs}</td><td><span class="trunc" title="${e(s.agents.join(', '))}">${e(s.agents.join(', '))}</span></td><td class="num">${s.errors ? `<span class="t-danger">${s.errors}</span>` : '0'}</td><td class="num">${C.tok(s.tokens)}</td><td class="num">${C.costCell(s.cost_usd, s.unpriced)}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted small foot-note">${D.runsWithoutSession} runs in this period have no session and are not listed.</p>`;
  };
  B.sessionById = (id) => D.sessions.find((s) => s.session_id === id) || D.sessions[0];
  B.sessionRuns = (s) => D.runs.filter((r) => r.session_id === s.session_id).slice().reverse();

  // ================================================================== errors
  B.errorsTable = () => {
    const st = C.state();
    const head = `<thead><tr><th scope="col">Error</th><th scope="col">Where</th><th scope="col" class="num">Count</th><th scope="col" class="num">Runs</th><th scope="col">First seen</th><th scope="col">Last seen</th><th scope="col"><span class="sr">Example</span></th></tr></thead>`;
    if (st === 'loading') return `<div class="table-wrap"><table class="tbl">${head}<tbody>${C.skelRows(6, 7)}</tbody></table></div>`;
    if (st === 'error') return C.problem(C.DB_BUSY);
    if (st === 'empty') return C.empty('No errors in the last 24 h', 'Failed model calls, failed or denied tool calls and abandoned runs show up here, grouped by error code.');
    const pid = C.route().parts[1];
    return `<div class="table-wrap"><table class="tbl">${head}<tbody>${D.errors.map((x) => `<tr><td class="c-err"><span class="mono code">${e(x.error_code)}</span><span class="muted small trunc" title="${e(x.meaning || 'unknown code (sent by a newer SDK or the app)')}">${e(x.meaning || 'unknown code')}</span></td><td class="c-where">${B.kindDot({ kind: x.kind, parent_span_id: x.kind === 'run' ? null : 1 })}<span class="mono trunc" title="${e(x.name)}">${e(x.name)}</span>${x.derived ? ' <span class="muted small">(derived)</span>' : ''}</td><td class="num">${x.count}</td><td class="num">${x.runs}</td><td>${C.rel(x.first_seen)}</td><td>${C.rel(x.last_seen)}</td><td><a class="link" href="#/p/${pid}/runs/${x.sample_run_id}${x.sample_span ? '?span=' + D.spans.find((s) => s.attrs.tool === x.sample_span && s.status !== 'ok')?.span_id : ''}">Newest run</a></td></tr>`).join('')}</tbody></table></div>`;
  };

  // ================================================================== usage
  B.usageKpis = () => {
    const st = C.state(); const u = D.usage;
    const allUnpriced = st === 'all-unpriced';
    const cost = u.byModel.reduce((a, m) => a + (m.cost_usd || 0), 0); const tok = u.byModel.reduce((a, m) => a + m.tokens, 0); const calls = u.byModel.reduce((a, m) => a + m.calls, 0); const unp = u.byModel.reduce((a, m) => a + m.unpriced_calls, 0); const unpTok = u.byModel.filter((m) => m.cost_usd === null).reduce((a, m) => a + m.tokens, 0);
    const k = (label, value, sub) => `<div class="kpi"><span class="kpi-label">${label}</span><span class="kpi-value">${value}</span><span class="kpi-sub">${sub}</span></div>`;
    return `<div class="kpis">${k('Cost', allUnpriced ? '<span class="unpriced">unpriced</span>' : C.usd(cost), allUnpriced ? 'no model in this range has a price' : `${C.delta(cost, u.prev.cost)}<span class="muted small"> · excludes ${C.num(unp)} unpriced calls (${C.tok(unpTok)} tokens)</span>`)}${k('Tokens', C.tok(tok), C.delta(tok, u.prev.tokens))}${k('Model calls', C.num(calls), C.delta(calls, u.prev.calls))}${k('Unpriced calls', C.num(allUnpriced ? calls : unp), C.delta(unp, u.prev.unpriced))}</div>`;
  };
  B.usageChart = () => {
    const st = C.state(); const u = D.usage; const allUnpriced = st === 'all-unpriced';
    const W = 720, H = 200, pad = 28; const n = u.days.length; const bw = (W - pad) / n;
    const val = (d, m) => (allUnpriced ? d.byModel[m].tokens / 1e6 : d.byModel[m].cost_usd || 0);
    const max = Math.max(...u.days.map((d) => u.models.reduce((a, m) => a + val(d, m), 0))) * 1.1;
    const cat = { 'gpt-4.1': 1, 'gpt-4.1-mini': 3, 'claude-sonnet-4-5': 2, 'qwen2.5-32b-instruct': 4 };
    let bars = '';
    u.days.forEach((d, i) => { let y = H - 20; u.models.forEach((m) => { const v = val(d, m); if (!v) return; const h = (v / max) * (H - 36); y -= h; bars += `<rect x="${(pad + i * bw + 1).toFixed(1)}" y="${y.toFixed(1)}" width="${(bw - 3).toFixed(1)}" height="${h.toFixed(1)}" rx="1" style="fill:var(--dataviz-cat-${cat[m]})"><title>${d.day} · ${m}: ${allUnpriced ? C.num(d.byModel[m].tokens) + ' tokens' : C.usd(v)}</title></rect>`; }); });
    const ticks = [0, 0.5, 1].map((f) => `<text x="0" y="${(H - 20 - f * (H - 36) + 4).toFixed(1)}" class="axis-t">${allUnpriced ? (max * f).toFixed(1) + 'M' : '$' + (max * f).toFixed(1)}</text><line x1="${pad}" x2="${W}" y1="${(H - 20 - f * (H - 36)).toFixed(1)}" y2="${(H - 20 - f * (H - 36)).toFixed(1)}" class="grid-l"/>`).join('');
    const xl = [0, 10, 20, 29].map((i) => `<text x="${(pad + i * bw + (i === 29 ? bw : 0)).toFixed(1)}" y="${H - 4}" class="axis-t" text-anchor="${i === 29 ? 'end' : 'start'}">${u.days[i].day.slice(5)}</text>`).join('');
    const legend = u.models.map((m) => `<span class="lg"><span class="lg-sw" style="background:var(--dataviz-cat-${cat[m]})"></span><span class="mono">${m}</span>${m === 'qwen2.5-32b-instruct' && !allUnpriced ? ' <span class="muted small">(unpriced, not drawn)</span>' : ''}</span>`).join('');
    return `<figure class="chart"><figcaption><strong>${allUnpriced ? 'Tokens per day (no prices known)' : 'Cost per day, by model'}</strong><span class="muted small">last 30 days, UTC</span></figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${allUnpriced ? 'Tokens' : 'Cost'} per day for the last 30 days, stacked by model">${ticks}${bars}${xl}</svg><div class="legend">${legend}</div></figure>`;
  };
  B.usageByModel = () => {
    const allUnpriced = C.state() === 'all-unpriced';
    return `<div class="table-wrap"><table class="tbl"><thead><tr><th scope="col">Model</th><th scope="col">Provider</th><th scope="col" class="num">Calls</th><th scope="col" class="num">Input</th><th scope="col" class="num">Cache read</th><th scope="col" class="num">Cache write</th><th scope="col" class="num">Output</th><th scope="col" class="num">Cost</th></tr></thead><tbody>${D.usage.byModel.map((m) => `<tr><td><span class="mono">${e(m.model)}</span></td><td class="muted">${e(m.provider)}</td><td class="num">${C.num(m.calls)}</td><td class="num">${C.tok(m.input_tokens)}</td><td class="num">${C.tok(m.cache_read_tokens)}</td><td class="num">${C.tok(m.cache_write_tokens)}</td><td class="num">${C.tok(m.output_tokens)}</td><td class="num">${C.costCell(allUnpriced ? null : m.cost_usd, 0)}</td></tr>`).join('')}</tbody></table></div>`;
  };
  B.usageByAgent = () => {
    const allUnpriced = C.state() === 'all-unpriced';
    return `<div class="table-wrap"><table class="tbl"><thead><tr><th scope="col">Agent</th><th scope="col" class="num">Model calls</th><th scope="col" class="num">Tokens</th><th scope="col" class="num">Cost</th></tr></thead><tbody>${D.usage.byAgent.map((a) => `<tr><td><span class="trunc" title="${e(a.agent_id)}">${e(a.agent_id)}</span></td><td class="num">${C.num(a.calls)}</td><td class="num">${C.tok(a.tokens)}</td><td class="num">${C.costCell(allUnpriced ? null : a.cost_usd, a.cost_usd !== null && !allUnpriced ? a.unpriced_calls : 0)}</td></tr>`).join('')}</tbody></table></div>`;
  };
  B.usageGate = () => { const st = C.state(); if (st === 'loading') return C.skelBlock(4); if (st === 'error') return C.problem(C.DB_BUSY); if (st === 'empty') return C.empty('No model calls in this range', 'Cost and tokens come from model calls; pick a longer range or check that the app sends events.'); return null; };
  B.rangeSeg = () => { const r = C.route().query.get('range') || '30d'; return `<span class="seg" role="group" aria-label="Range">${['7d', '30d', '90d'].map((v) => `<button type="button" aria-pressed="${r === v}" data-action="range" data-val="${v}">${v}</button>`).join('')}</span>`; };
  C.actions.range = (t) => C.go(C.withQuery({ range: t.dataset.val === '30d' ? null : t.dataset.val }));
})();
