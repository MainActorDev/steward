/* Phase 5 (stage 5.0) budgets and alerts (G4) for sketch A, two variants behind the strip's Budgets switch (?v5=b1|b2):
 *   B1 "Budgets page": a project-level page under Control (meter, alerts, limits, webhook, delivery log); the nav's
 *      "Budgets · Later" item becomes a real item. The project admin page gets nothing new.
 *   B2 "Project section": the same blocks as a "Budget and alerts" section on the project's admin page, like Run
 *      content; the nav's Budgets item is dropped (no page).
 * Designer extras are ticked in the strip (?x5=test,dot,dismiss,check). Owner pick (2026-12-21): B1 with test, dismiss and
 * check (the default view, ?x5=test,dismiss,check); the nav dot was declined and is drawn only when ticked.
 * Field names follow plan §6.3 (state, spentUsd, softUsd, hardUsd, periodStart, periodEnd) and §7. */
(function () {
  'use strict';
  const D = window.SK, C = window.SKC, B = window.SKB;
  const e = C.esc; const st = () => C.state();
  C.v5 = () => (C.mock().v5 === 'b2' ? 'b2' : 'b1');
  const X = (k) => C.mock().x5.split(',').includes(k);
  const H = () => (C.v5() === 'b1' ? 'h2' : 'h3'); // B1: sub-blocks under the page h1; B2: under the section's h2
  const MIN = 60_000, HOUR = 60 * MIN;
  const iso = (t) => new Date(t).toISOString();
  // display uses sketch A's cost formatter (C.usd, as Usage and the run pages); the 6-decimal numbers are wire format only (§6.3)
  const usd6 = (v) => (v === null ? '—' : `<span title="${v} USD">${C.usd(v)}</span>`);
  const usd2 = (v) => C.usd(v);

  // ------------------------------------------------------------------ sample data (GET /api/projects/:id/budget, …/webhook, …/deliveries)
  const PERIOD = { periodStart: '2026-12-01', periodEnd: '2027-01-01' };
  const budget = () => {
    const s = st();
    const base = { ...PERIOD, softUsd: 40, hardUsd: 60, spentUsd: 41.281734, calls: 1204, unpricedCalls: 18 };
    if (s === 'b-none') return { ...base, state: 'none', softUsd: null, hardUsd: null };
    if (s === 'b-under') return { ...base, state: 'ok', spentUsd: 27.402119, calls: 806, unpricedCalls: 0 };
    if (s === 'b-hard' || s === 'b-stopped') return { ...base, state: 'hard', spentUsd: 60.018204, calls: 1771 };
    if (s === 'b-reset') return { periodStart: '2027-01-01', periodEnd: '2027-02-01', softUsd: 40, hardUsd: 60, spentUsd: 0, calls: 0, unpricedCalls: 0, state: 'ok' };
    return { ...base, state: 'soft' };
  };
  const alerts = () => {
    const s = st(); const b = budget();
    const soft = { threshold: 'soft', limitUsd: 40, spentUsd: 40.012907, crossedAt: iso(D.NOW - 26 * HOUR - 14 * MIN), delivery: 'delivered' };
    const hard = { threshold: 'hard', limitUsd: 60, spentUsd: 60.018204, crossedAt: iso(D.NOW - 38 * MIN), delivery: s === 'b-410' ? 'refused' : 'delivered' };
    if (b.state === 'ok' || b.state === 'none') return [];
    return b.state === 'hard' ? [hard, soft] : [soft];
  };
  const keyMissing = () => st() === 'b-key-missing';
  const webhook = () => {
    const s = st();
    if (s === 'b-no-webhook' || keyMissing()) return null;
    if (s === 'b-410') return { host: 'alerts.example.org', enabled: false, disabledAt: T410, lastDelivery: { at: T410, status: 'refused' } };
    return { host: 'hooks.example.net', enabled: true, disabledReason: null, lastDelivery: { at: iso(D.NOW - 26 * HOUR - 14 * MIN), status: 'delivered' } };
  };
  const T410 = iso(D.NOW - 38 * MIN); // one moment for the 410 state: banner, card and log row
  const DELIV_ALL = [
    { id: '0193e1a2-7c4d-7b0e-9f21-6a0d3e5b8c10', createdAt: iso(D.NOW - 26 * HOUR - 14 * MIN), threshold: 'soft', attempt: 1, status: 'delivered', httpStatus: 204, errorClass: null, nextAttemptAt: null },
    { id: '0193dc40-11aa-7f3e-8e02-4b7c9d1e2f33', createdAt: iso(D.NOW - 9 * 24 * HOUR), threshold: 'test', attempt: 3, status: 'failed', httpStatus: 503, errorClass: 'http_status', nextAttemptAt: null },
    { id: '0193dc3f-08b1-7d22-a4c5-91e2f0a7b644', createdAt: iso(D.NOW - 9 * 24 * HOUR - 6 * MIN), threshold: 'test', attempt: 3, status: 'failed', httpStatus: null, errorClass: 'timeout', nextAttemptAt: null },
  ];
  // test deliveries exist only with the "Send test webhook" extra (R16); without it there is no budget.test message
  const DELIV = () => DELIV_ALL.filter((d) => d.threshold !== 'test' || X('test'));
  const deliveries = () => {
    const s = st();
    if (s === 'b-log-empty' || s === 'b-no-webhook' || keyMissing()) return [];
    if (s === 'b-410') return [{ id: '0193e7f0-2d11-7a90-b3c4-5e6f7a8b9c01', createdAt: T410, threshold: 'hard', attempt: 1, status: 'refused', httpStatus: 410, errorClass: 'gone', nextAttemptAt: null }, ...DELIV()];
    if (s === 'b-hard' || s === 'b-retrying') return [{ id: '0193e7f0-2d11-7a90-b3c4-5e6f7a8b9c01', createdAt: iso(D.NOW - 38 * MIN), threshold: 'hard', attempt: 2, status: 'pending', httpStatus: 502, errorClass: 'http_status', nextAttemptAt: iso(D.NOW + 4 * MIN + 12_000) }, ...DELIV()];
    return DELIV();
  };

  // ------------------------------------------------------------------ blocks shared by B1 and B2
  const TONE = { ok: 'success', soft: 'warning', hard: 'danger', none: 'neutral' };
  const meter = () => {
    const s = st();
    if (s === 'loading') return `<div class="bu-meter">${C.skelBlock(3)}</div>`;
    if (s === 'error') return C.problem(C.DB_BUSY);
    const b = budget();
    // one scale for every state: the highest set limit sits at 80 %, so spend past the hard limit is a full bar beyond its marker
    const top = Math.max(b.hardUsd || 0, b.softUsd || 0) * 1.25 || 1;
    const over = b.hardUsd !== null && b.spentUsd > b.hardUsd;
    const pct = (v) => Math.min(100, (v / top) * 100).toFixed(2);
    const leg = (cls, label, v) => `<li><span class="bu-key ${cls}" aria-hidden="true"></span>${label} <span class="mono">${usd2(v)}</span></li>`;
    const word = { ok: 'Under the soft limit', soft: 'Over the soft limit', hard: 'Over the hard limit', none: 'No budget set' }[b.state];
    const tick = (v, k) => (v === null ? '' : `<span class="bu-tick bu-tick-${k}" style="left:${pct(v)}%" aria-hidden="true"></span>`);
    const lim = (k, v) => `<div class="bu-lim"><dt>${k} limit</dt><dd>${v === null ? '<span class="muted">not set</span>' : `<span class="mono">${usd2(v)}</span>`}</dd></div>`;
    const bar = b.state === 'none' ? '' : `<div class="bu-bar" role="meter" aria-label="Spend this month" aria-valuemin="0" aria-valuemax="${b.hardUsd}" aria-valuenow="${b.spentUsd}" aria-valuetext="${usd2(b.spentUsd)} of the ${usd2(b.hardUsd)} hard limit"><span class="bu-fill bu-fill-${b.state}" style="width:${over ? 100 : pct(b.spentUsd)}%"></span>${tick(b.softUsd, 'soft')}${tick(b.hardUsd, 'hard')}</div><ul class="bu-legend small">${leg('bu-key-fill bu-fill-' + b.state, 'Spent', b.spentUsd)}${b.softUsd !== null ? leg('bu-key-tick', 'Soft', b.softUsd) : ''}${b.hardUsd !== null ? leg('bu-key-tick', 'Hard', b.hardUsd) : ''}</ul>`;
    const stopped = b.state === 'hard' ? `<p class="bu-stop">${C.icon('error', 14)}Model calls are stopped for apps using the budget guard, until the limit is raised or the month ends (UTC).</p>` : '';
    const unpriced = b.unpricedCalls ? `<div class="callout callout-info bu-unpriced" role="status">${C.icon('info', 16)}<div><p>${C.num(b.unpricedCalls)} of ${C.num(b.calls)} calls this month have no price and are not counted.</p></div></div>` : '';
    const none = b.state === 'none' ? `<p class="muted small">No limits are set. Spend is still counted; set a soft limit to get an alert, a hard limit to stop model calls.</p>` : '';
    return `<div class="bu-meter"><div class="bu-meter-h"><div><div class="muted small">Spent this month</div><div class="bu-big mono">${usd6(b.spentUsd)}</div></div>${C.pill(TONE[b.state] === 'neutral' ? 'later' : b.state === 'ok' ? 'ok' : b.state === 'soft' ? 'warn' : 'failed', word)}</div>${bar}${stopped}${none}<dl class="bu-lims">${lim('Soft', b.softUsd)}${lim('Hard', b.hardUsd)}</dl>${period(b)}${unpriced}</div>`;
  };
  const period = (b) => {
    const name = b.periodStart.startsWith('2027-01') ? 'January 2027' : 'December 2026';
    const end = b.periodStart.startsWith('2027-01') ? '1 Feb 2027' : '1 Jan 2027';
    const reset = st() === 'b-reset' ? ' · the month just started: spend is back to $0.00' : '';
    return `<p class="bu-period muted small">${name} (UTC) · resets ${end}, 00:00 UTC (07:00 your time)${reset}</p>`;
  };
  const alertsBlock = () => {
    const list = alerts();
    if (['loading', 'error'].includes(st())) return '';
    const rows = list.map((a) => `<tr><td>${C.pill(a.threshold === 'hard' ? 'failed' : 'warn', a.threshold === 'hard' ? 'Hard' : 'Soft')}</td><td class="num mono">${usd2(a.limitUsd)}</td><td class="num mono">${usd6(a.spentUsd)}</td><td title="${C.abs(a.crossedAt)}">${C.rel(a.crossedAt)}</td><td>${webhook() || a.delivery === 'refused' ? delivPill(a.delivery) : '<span class="muted">no webhook</span>'}</td></tr>`).join('');
    return `<section class="bu-sub" aria-labelledby="bu-al"><${H()} id="bu-al" class="h-sub">Alerts this period</${H()}>${list.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th scope="col">Threshold</th><th scope="col" class="num">Limit</th><th scope="col" class="num">Spend at crossing</th><th scope="col">Crossed</th><th scope="col">Webhook</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="muted small bu-none">No limit crossed this month. One alert per threshold per month.</p>`}</section>`;
  };
  const delivPill = (s) => ({ delivered: C.pill('ok', 'Delivered'), failed: C.pill('failed', 'Failed'), pending: C.pill('warn', 'Retrying'), sending: C.pill('warn', 'Sending'), refused: C.pill('failed', 'Refused (410)') }[s]);
  const limitsForm = () => {
    if (['loading', 'error'].includes(st())) return '';
    const b = budget(); const err = st() === 'b-edit-error';
    if (!C.isAdmin()) return `<section class="bu-sub" aria-labelledby="bu-lf"><${H()} id="bu-lf" class="h-sub">Limits</${H()}><dl class="kvs"><div class="kv"><dt>Soft limit</dt><dd>${b.softUsd === null ? 'not set' : usd2(b.softUsd)}</dd></div><div class="kv"><dt>Hard limit</dt><dd>${b.hardUsd === null ? 'not set' : usd2(b.hardUsd)}</dd></div></dl></section>`;
    const f = (id, label, v, hint, bad) => `<div class="field"><label for="${id}">${label}</label><div class="input-suffix"><input id="${id}" inputmode="decimal" value="${v}" ${bad ? `aria-invalid="true" aria-describedby="${id}-m"` : `aria-describedby="${id}-h"`}><span>USD</span></div>${bad ? `<p class="field-msg" id="${id}-m">${C.icon('error', 12)}${bad}</p>` : `<p class="field-hint" id="${id}-h">${hint}</p>`}</div>`;
    const sv = err ? '75' : b.softUsd ?? ''; const hv = err ? '60' : b.hardUsd ?? '';
    return `<section class="bu-sub" aria-labelledby="bu-lf"><${H()} id="bu-lf" class="h-sub">Limits</${H()}><form class="bu-form" data-action="bu-noop"><div class="bu-form-grid">${f('bu-soft', 'Soft limit', sv, 'Sends one alert when month-to-date spend passes it.', err ? 'The soft limit must not be above the hard limit.' : '')}${f('bu-hard', 'Hard limit', hv, 'Apps using the budget guard stop model calls above it.', '')}</div><div class="row-gap"><button type="button" class="btn btn-primary btn-sm" data-action="bu-save">Save limits</button>${st() === 'b-saved' ? `<span class="t-success small" role="status">${C.icon('check', 12)} Saved</span>` : ''}<span class="muted small">Leave a field empty for no limit. Limits are greater than $0.</span></div></form></section>`;
  };
  const webhookBlock = () => {
    if (['loading', 'error'].includes(st())) return '';
    const w = webhook(); const admin = C.isAdmin();
    let body;
    if (keyMissing()) body = `<div class="callout callout-warning" role="status">${C.icon('warn', 16)}<div><strong>Webhooks are off on this Console.</strong><p>${admin ? 'Set STEWARD_CONSOLE_SECRET_KEY in console.env and restart to add a webhook. Budgets and the hard stop work without it.' : 'An admin has to set the Console\'s secret key first. Budgets and the hard stop work without it.'}</p></div></div>${admin ? `<button class="btn btn-secondary btn-sm" disabled>${C.icon('plus', 14)}Add webhook</button>` : ''}`;
    else if (!w) body = `<p class="muted small bu-none">${admin ? 'No webhook. Add one to get a signed POST when a limit is crossed.' : 'No webhook.'}</p>${admin ? `<button class="btn btn-secondary btn-sm" data-action="bu-wh-add">${C.icon('plus', 14)}Add webhook</button>` : ''}`;
    else {
      const dis = !w.enabled ? `<div class="callout callout-danger" role="status">${C.icon('error', 16)}<div><strong>Webhook disabled</strong><p>The receiver answered 410 Gone <span title="${C.abs(w.disabledAt)}">${C.rel(w.disabledAt)}</span>, so deliveries stopped.${admin ? ' Use Change URL (the same URL is fine) to turn deliveries back on.' : ''}</p></div></div>` : '';
      body = `${dis}<div class="bu-wh"><dl class="kvs"><div class="kv"><dt>Receiver</dt><dd><span class="mono">https://${e(w.host)}/…</span> ${w.enabled ? C.pill('ok', 'Enabled') : C.pill('failed', 'Disabled')}</dd></div><div class="kv"><dt>Last delivery</dt><dd>${delivPill(w.lastDelivery.status)} <span title="${C.abs(w.lastDelivery.at)}">${C.rel(w.lastDelivery.at)}</span></dd></div><div class="kv"><dt>Signing</dt><dd>Standard Webhooks (<span class="mono">webhook-signature</span>)</dd></div></dl>${admin ? `<div class="row-gap bu-wh-act"><button class="btn btn-secondary btn-sm" data-action="bu-wh-add">Change URL</button><button class="btn btn-secondary btn-sm" data-action="bu-rotate">Rotate secret</button>${X('test') ? `<button class="btn btn-secondary btn-sm bu-extra" data-action="bu-test" title="Extra accepted by the owner">Send test webhook</button>` : ''}<button class="btn btn-ghost btn-sm t-danger-btn" data-action="bu-wh-del">Remove</button></div>` : ''}</div>`;
    }
    return `<section class="bu-sub" aria-labelledby="bu-wh"><${H()} id="bu-wh" class="h-sub">Webhook</${H()}>${body}</section>`;
  };
  const logBlock = () => {
    if (['loading', 'error'].includes(st()) || keyMissing() || st() === 'b-no-webhook') return '';
    const list = deliveries();
    const rows = list.map((d) => `<tr><td title="${C.abs(d.createdAt)}">${C.rel(d.createdAt)}</td><td>${d.threshold === 'test' ? 'Test' : d.threshold === 'hard' ? 'Hard' : 'Soft'}</td><td class="num">${d.attempt}/3</td><td>${delivPill(d.status)}${d.nextAttemptAt ? ` <span class="muted small">next ${C.rel(d.nextAttemptAt).replace(' ago', '')}</span>` : ''}</td><td class="num mono">${d.httpStatus ?? '—'}</td><td class="mono">${d.errorClass ?? '—'}</td><td class="mono muted">msg_${e(d.id.slice(0, 8))}…</td></tr>`).join('');
    return `<section class="bu-sub" aria-labelledby="bu-dl"><${H()} id="bu-dl" class="h-sub">Deliveries <span class="muted small">· kept 30 days</span></${H()}>${list.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th scope="col">Time</th><th scope="col">Threshold</th><th scope="col" class="num">Attempt</th><th scope="col">Status</th><th scope="col" class="num">HTTP</th><th scope="col">Error</th><th scope="col">Message id</th></tr></thead><tbody>${rows}</tbody></table></div><div class="row-gap bu-more"><button class="btn btn-secondary btn-sm" data-action="bu-more">Load more</button></div>` : `<p class="muted small bu-none">No deliveries yet.</p>`}</section>`;
  };
  const allBlocks = () => `${meter()}${alertsBlock()}${limitsForm()}${webhookBlock()}${logBlock()}`;

  // ------------------------------------------------------------------ B1: a project-level Budgets page under Control
  B.budgetsPage = (pid, header) => {
    if (C.v5() !== 'b1') return null;
    return header('Budgets', `<span class="muted">Month-to-date spend from priced model calls · UTC month</span>`, '') + C.memberNote() + `<div class="bu-page">${allBlocks()}</div>`;
  };
  // ------------------------------------------------------------------ B2: a section on the project's admin page (after Run content)
  const baseSection = B.projectContentSection;
  B.projectContentSection = (p) => (baseSection ? baseSection(p) : '') + (C.v5() === 'b2' ? `<section class="a-sec" id="budget" aria-labelledby="bu-h2"><h2 id="bu-h2" class="h-sec">Budget and alerts</h2><p class="muted small bu-lead">Month-to-date spend from priced model calls, per UTC month. Members can see this section; admins change it.</p>${allBlocks()}</section>` : '');
  // nav: B1 turns the Later item into a real one (+ the optional dot extra); B2 drops it
  B.navItem = (it) => (it[0] !== 'budgets' ? it : C.v5() === 'b1' ? [it[0], it[1], it[2]] : null);
  B.navBadge = (slug) => {
    if (!X('dot') || C.v5() !== 'b1' || slug !== 'budgets') return '';
    const s = budget().state; if (s !== 'soft' && s !== 'hard') return '';
    return `<span class="bu-dot bu-dot-${s}" title="${s === 'hard' ? 'Hard limit passed' : 'Soft limit passed'}"><span class="sr-only">${s === 'hard' ? 'hard limit passed' : 'soft limit passed'}</span></span>`;
  };
  const budgetHref = (pid) => (C.v5() === 'b1' ? `#/p/${pid}/budgets` : `#/admin/projects/${pid}?section=budget`);

  // ------------------------------------------------------------------ project banners (§8b), on every project page
  let dismissed = false;
  B.projectBanner = (pid, key) => {
    const s = st(); if (pid !== 'support-bot') return '';
    const hard = ['b-hard-banner', 'b-hard', 'b-stopped'].includes(s); const soft = ['b-soft-banner', 'b-soft-dismissed'].includes(s) || (s === 'normal' && key === 'budgets');
    if (hard) return `<div class="callout callout-danger bu-banner" role="alert">${C.icon('error', 16)}<div><strong>Model calls are stopped: spend passed the hard limit.</strong><p>Apps using the budget guard refuse new model calls until the limit is raised or the month ends (UTC).</p>${C.isAdmin() ? `<p><a class="link" href="${budgetHref(pid)}">Change limits</a></p>` : ''}</div></div>`;
    if (soft && !(X('dismiss') && (dismissed || s === 'b-soft-dismissed'))) return `<div class="callout callout-warning bu-banner" role="status">${C.icon('warn', 16)}<div class="bu-banner-t"><strong>Spend this month passed the soft limit (${C.usd(budget().spentUsd)} of ${C.usd(budget().softUsd)}).</strong>${key !== 'budgets' ? `<p><a class="link" href="${budgetHref(pid)}">${C.v5() === 'b1' ? 'Open Budgets' : 'Open budget settings'}</a></p>` : ''}</div>${X('dismiss') ? `<button class="btn btn-ghost btn-sm bu-extra" data-action="bu-dismiss" title="Extra accepted by the owner">Dismiss for this month</button>` : ''}</div>`;
    return '';
  };
  C.actions['bu-dismiss'] = () => { dismissed = true; C.rerender(); };

  // ------------------------------------------------------------------ run stopped by the budget (state b-stopped on the featured run)
  const baseRunById = B.runById;
  B.runById = (id) => { const r = baseRunById(id); return st() === 'b-stopped' && r && r.featured ? { ...r, status: 'error', error_code: 'BUDGET_EXCEEDED' } : r; };
  const basePeekBox = B.peekContentBox;
  B.peekContentBox = (r, pid) => (st() === 'b-stopped' && r.featured ? `<div class="callout callout-danger bu-runstop" role="status">${C.icon('error', 16)}<div><strong>Stopped by the project's hard budget</strong><p class="mono small">BUDGET_EXCEEDED · steward.budget denied the next model call</p></div></div>` : '') + (basePeekBox ? basePeekBox(r, pid) : '');
  const baseTraceBanner = B.traceBanner;
  B.traceBanner = () => (st() === 'b-stopped' ? `<div class="callout callout-danger" role="status">${C.icon('error', 16)}<div><strong>Stopped by the project's hard budget</strong><p>Run status <span class="mono">error</span>, code <span class="mono">BUDGET_EXCEEDED</span>: the budget guard refused the model call below. <a class="link" href="${budgetHref('support-bot')}">See the budget</a></p></div></div>` : '') + baseTraceBanner();
  const baseSpanDetail = B.spanDetail;
  B.spanDetail = (s, opts = {}) => {
    const html = baseSpanDetail(s, opts);
    if (st() !== 'b-stopped' || !s || s.kind !== 'model') return html;
    return html.replace(/(<div class="detail-body[^"]*"[^>]*>)/, `$1<div class="callout callout-danger bu-deny" role="status">${C.icon('error', 16)}<div><strong>Denied by <span class="mono">steward.budget</span></strong><p class="mono small">decision deny · code BUDGET_EXCEEDED · state hard · spent ${C.usd(60.018204)} of ${C.usd(60)} hard</p></div></div>`);
  };

  // ------------------------------------------------------------------ dialogs: add/change URL, reveal once, rotate, remove, test
  const SECRET = 'whsec_k7Qm2Vx9pL4rTz8nB1cY6wE3aH5sJ0dFgU';
  const reveal = (title) => C.dialog(title, `<div class="callout callout-warning">${C.icon('warn', 16)}<div><strong>Copy the signing secret now. You won't see it again.</strong><p>Your receiver uses it to check the <span class="mono">webhook-signature</span> header.</p></div></div><div class="bu-secret"><code class="mono">${SECRET}</code>${C.copyBtn(SECRET, 'Copy secret')}</div>`, `<button class="btn btn-primary" data-action="close-dialog">I copied it</button>`, { wide: true });
  const urlDialog = (bad) => C.dialog(webhook() ? 'Change webhook URL' : 'Add webhook', `<div class="field"><label for="bu-url">Receiver URL</label><input id="bu-url" value="${bad ? 'http://10.0.4.12/hook' : 'https://hooks.example.net/steward/budget'}" ${bad ? 'aria-invalid="true" aria-describedby="bu-url-m"' : 'aria-describedby="bu-url-h"'}>${bad ? `<p class="field-msg" id="bu-url-m">${C.icon('error', 12)}Use an https URL on a public address. Private, loopback and link-local addresses are refused (WEBHOOK_URL_REFUSED).</p>` : '<p class="field-hint" id="bu-url-h">https only. The Console shows the host only after saving; a new signing secret is shown once.</p>'}</div>`, `<button class="btn btn-secondary" data-action="close-dialog">Cancel</button><button class="btn btn-primary" data-action="bu-wh-save" ${st() === 'b-saving' ? 'disabled aria-busy="true"' : ''}>${st() === 'b-saving' ? 'Saving…' : 'Save'}</button>`);
  C.actions['bu-wh-add'] = () => urlDialog(false);
  C.actions['bu-wh-save'] = () => { C.closeDialog(); reveal('Webhook saved'); };
  C.actions['bu-rotate'] = () => C.dialog('Rotate signing secret?', `<p>A new secret replaces the current one at once. Receivers using the old secret will fail until updated.</p>`, `<button class="btn btn-secondary" data-action="close-dialog">Cancel</button><button class="btn btn-danger" data-action="bu-rotate-ok">Rotate secret</button>`);
  C.actions['bu-rotate-ok'] = () => { C.closeDialog(); reveal('New signing secret'); };
  C.actions['bu-wh-del'] = () => C.dialog('Remove webhook?', `<p>No alerts are sent until a webhook is added again. The delivery log is kept for 30 days.</p>`, `<button class="btn btn-secondary" data-action="close-dialog">Cancel</button><button class="btn btn-danger" data-action="close-dialog">Remove</button>`);
  C.actions['bu-test'] = () => C.toast('Test webhook queued (budget.test); see Deliveries');
  C.actions['bu-save'] = () => C.setMock('state', 'b-saved');
  C.actions['bu-more'] = () => C.toast('No more deliveries');
  C.actions['bu-noop'] = () => {};

  // ------------------------------------------------------------------ System rows and banner (§8b) + key health extra
  const baseSystem = B.system;
  B.system = () => {
    const s = st();
    const key = s === 'b-key-missing' ? 'not set — webhooks off' : s === 'b-key-unknown' ? 'set, 1 webhook under an unknown key id' : 'set';
    const sender = s === 'b-jobs-off' ? 'jobs off on every instance — no webhooks are sent' : 'running on this instance · 0 of 16 in flight';
    const m = (k, v, sub, tone) => `<div class="kpi"><span class="kpi-label">${k}</span><span class="kpi-value ${tone ? 't-' + tone : ''}">${v}</span>${sub ? `<span class="muted small">${sub}</span>` : ''}</div>`;
    const fail = s === 'b-system-fail';
    const sec = `<section class="sys-sec" aria-labelledby="sys-b"><h2 id="sys-b" class="h-sec">Budgets and webhooks</h2><dl class="kvs bu-sys"><div class="kv"><dt>Secret key</dt><dd class="${s === 'b-key-missing' || s === 'b-key-unknown' ? 't-warning' : ''}">${key}${s === 'b-key-unknown' ? ' — run <span class="mono">steward-console secrets rotate</span>' : ''}</dd></div><div class="kv"><dt>Webhook sender</dt><dd class="${s === 'b-jobs-off' ? 't-warning' : ''}">${sender}</dd></div><div class="kv"><dt>Budget query</dt><dd>p99 4 ms (last 5 min) · 0 errors</dd></div></dl><div class="kpis bu-sys-k">${m('Delivered (24 h)', fail ? 3 : 7, 'all projects')}${m('Failed (24 h)', fail ? 3 : 0, fail ? `<a class="link" href="${budgetHref('code-review')}">code-review</a>` : 'all projects', fail ? 'danger' : '')}${m('Pending', fail ? 0 : 1, 'next attempt within 5 min')}</div></section>`;
    return baseSystem() + sec;
  };
  const baseBanners = B.systemExtraBanners;
  B.systemExtraBanners = (sst) => [...(baseBanners ? baseBanners(sst) : []), ...(sst === 'b-system-fail' ? [['danger', 'A webhook is failing: code-review\'s last 3 deliveries failed.', 'Its receiver timed out 3 times in a row. Alerts are still recorded on the project\'s budget.', `<a class="link" href="${budgetHref('code-review')}">Open code-review's webhook</a>`]] : []), ...(sst === 'b-410' ? [['danger', 'A webhook was disabled: support-bot\'s receiver answered 410 Gone.', 'Open its webhook and use Change URL (the same URL is fine) to turn deliveries back on.', `<a class="link" href="${budgetHref('support-bot')}">Open support-bot's webhook</a>`]] : [])];
  const baseKH = B.keyHealthExtraHead, baseKC = B.keyHealthExtraCell;
  B.keyHealthExtraHead = () => (baseKH ? baseKH() : '') + (X('check') ? '<th scope="col" class="bu-extra-th" title="Extra accepted by the owner">Last budget check</th>' : '');
  B.keyHealthExtraCell = (k) => (baseKC ? baseKC(k) : '') + (X('check') ? `<td>${k.label === 'production' ? C.rel(iso(D.NOW - 40_000)) : '<span class="muted">never</span>'}</td>` : '');

  // ------------------------------------------------------------------ sketch strip: variant switch, extras, screens and states
  const baseStripExtra = C.stripExtra;
  C.stripExtra = (seg) => {
    const on = C.mock().x5.split(',').filter(Boolean);
    const chk = (k, l) => `<label class="sk-f sk-check"><input type="checkbox" data-x5="${k}" ${on.includes(k) ? 'checked' : ''}><span>${l}</span></label>`;
    return (baseStripExtra ? baseStripExtra(seg) : '') + `<span class="sk-f"><span>Budgets</span>${seg('v5', [['b1', 'B1 page'], ['b2', 'B2 section']])}</span><span class="sk-f sk-x5"><span>Extras</span>${chk('test', 'Send test')}${chk('dot', 'Nav dot (declined)')}${chk('dismiss', 'Dismiss banner')}${chk('check', 'Last budget check')}</span>`;
  };
  document.addEventListener('change', (ev) => {
    const t = ev.target; if (!t.matches || !t.matches('[data-x5]')) return;
    const on = new Set(C.mock().x5.split(',').filter(Boolean)); if (t.checked) on.add(t.dataset.x5); else on.delete(t.dataset.x5);
    C.setMock('x5', [...on].join(','));
  });
  C.SCREENS.push(['Budgets (phase 5)', [
    ['#/p/support-bot/budgets', 'B1: Budgets page'],
    ['#/admin/projects/support-bot?section=budget', 'B2: project section'],
    ['#/p/support-bot/runs', 'Runs with a budget banner'],
    [`#/p/support-bot/runs/${D.FEATURED}`, 'Run stopped by the budget'],
    ['#/admin/system', 'System: budgets and webhooks'],
  ]]);
  const BST = [['b-under', 'budget: under soft'], ['b-none', 'budget: none set'], ['b-hard', 'budget: over hard'], ['b-reset', 'budget: month just started'], ['b-edit-error', 'limits: soft > hard'], ['b-saved', 'limits: saved'], ['b-no-webhook', 'webhook: none'], ['b-key-missing', 'webhook: secret key not set'], ['b-410', 'webhook: disabled by 410'], ['b-retrying', 'deliveries: retrying'], ['b-log-empty', 'deliveries: empty'], ['b-url-refused', 'dialog: URL refused'], ['b-saving', 'dialog: saving'], ['b-reveal', 'dialog: secret once'], ['b-rotate', 'dialog: rotate secret']];
  const add = (k, list) => { C.EXTRA_STATES[k] = [...(C.EXTRA_STATES[k] || []), ...list]; };
  add('budgets', BST); add('project', BST);
  add('runs', [['b-soft-banner', 'budget: soft banner'], ['b-hard-banner', 'budget: hard banner'], ['b-stopped', 'budget: run stopped'], ...(true ? [['b-soft-dismissed', 'budget: soft dismissed (extra)']] : [])]);
  add('trace', [['b-stopped', 'budget: run stopped']]);
  add('system', [['b-key-missing', 'budget: key not set'], ['b-key-unknown', 'budget: unknown key id'], ['b-jobs-off', 'budget: jobs off'], ['b-system-fail', 'budget: failing webhook'], ['b-410', 'budget: webhook disabled (410)']]);
  const openState = () => {
    const x = st(); const r = C.route();
    const here = (r.parts[0] === 'p' && r.parts[2] === 'budgets' && C.v5() === 'b1') || (r.parts[0] === 'admin' && r.parts[2] && C.v5() === 'b2');
    if (here && x === 'b-url-refused') setTimeout(() => urlDialog(true), 0);
    if (here && x === 'b-saving') setTimeout(() => urlDialog(false), 0);
    if (here && x === 'b-reveal') setTimeout(() => reveal('Webhook saved'), 0);
    if (here && x === 'b-rotate') setTimeout(() => C.actions['bu-rotate'](), 0);
    if (r.query.get('section') === 'budget') setTimeout(() => document.getElementById('budget')?.scrollIntoView({ block: 'start' }), 0);
  };
  window.addEventListener('hashchange', openState);
  const setMock = C.setMock; C.setMock = (k, v) => { setMock(k, v); if (k === 'state' || k === 'v5') { dismissed = false; openState(); } };
  setTimeout(openState, 0);
  // the built app's v-scroll-focus (console/web): a .table-wrap that scrolls sideways is a Tab stop, one that fits is not
  const scrollFocus = () => document.querySelectorAll('.table-wrap').forEach((el) => { if (el.scrollWidth > el.clientWidth + 1) el.setAttribute('tabindex', '0'); else if (!el.matches('[role=treegrid]')) el.removeAttribute('tabindex'); });
  const baseRerender = C.rerender; C.rerender = () => { baseRerender(); scrollFocus(); };
  window.addEventListener('resize', scrollFocus);
  window.SKC5 = { budget, deliveries };
})();
