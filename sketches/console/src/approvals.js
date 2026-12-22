/* Phase 6 (stage 6.0) approvals inbox (G5) for sketch A, two variants behind the strip's Approvals switch (?v6=a1|a2):
 *   A1 "Inbox + drawer": a project-level Approvals page under Control; a row opens a right drawer (the run peek's
 *      grammar) holding the arguments and the actions; Approve asks for a confirm dialog.
 *   A2 "Inline expand": the same page; a row expands in place (the trace tree's twisty grammar) to show the arguments
 *      and the actions; Approve is one click with an inline result.
 * Both: Deny and Edit open dialogs, history sits under the waiting list, the nav's "Approvals · Later" item becomes real.
 * Designer extras are ticked in the strip (?x6=badge,lastcheck,bulk,notify); none is accepted yet, so the default is none.
 * Field names follow plan §6.4 (state, tool, args, argsRedactions, argsTruncated, editable, expiresAt, lastPolledAt,
 * appGone, deciderLabel, reason, outcome) and §11.1. */
(function () {
  'use strict';
  const D = window.SK, C = window.SKC, B = window.SKB;
  const e = C.esc; const st = () => C.state();
  C.v6 = () => (C.mock().v6 === 'a2' ? 'a2' : 'a1');
  const X = (k) => C.mock().x6.split(',').includes(k);
  const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN;
  const iso = (t) => new Date(t).toISOString();
  const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const RUN = () => D.runs[1].run_id, RUN0 = () => D.runs[0].run_id;
  const me = () => (C.role() === 'local' ? 'local (logins off)' : 'Ana Lima');

  // ------------------------------------------------------------------ sample data (GET /api/projects/:id/approvals; `now` from the server)
  const BIG = '{"report":"monthly-refunds","rows":[' + Array.from({ length: 14 }, (_, i) => `{"order_id":"ord_8${8200 + i}","amount_usd":${(12.5 + i * 3.25).toFixed(2)},"status":"refunded"}`).join(',') + ',{"order_id":"ord_88';
  const PENDING = () => [
    { id: 'ap-1', tool: 'issue_refund', runId: RUN(), sessionId: 'conv_8f2a41d0c39e4b7aa1f3', createdAt: iso(D.NOW - 2 * MIN - 10 * SEC), expiresAt: iso(D.NOW + 48 * SEC), lastPolledAt: iso(D.NOW - 6 * SEC), appGone: false,
      args: '{"order_id":"ord_88213","amount_usd":42.5,"currency":"USD","reason":"damaged on arrival"}', argsRedactions: 0, argsTruncated: false, argsBytes: 92 },
    { id: 'ap-2', tool: 'send_email', runId: RUN0(), sessionId: null, createdAt: iso(D.NOW - 4 * MIN - 31 * SEC), expiresAt: iso(D.NOW + 7 * MIN + 12 * SEC), lastPolledAt: iso(D.NOW - 11 * SEC), appGone: false,
      args: '{"to":"m.okafor@example.com","subject":"Your refund is on its way","headers":{"Authorization":"[REDACTED:bearer]"},[REDACTED:credential],"body":"Hi Maya, we refunded $42.50 to your card."}', argsRedactions: 2, argsTruncated: false, argsBytes: 211 },
    { id: 'ap-3', tool: 'delete_customer_data', runId: D.runs[5].run_id, sessionId: 'conv_31c0aa9e5d7741f2b8e6', createdAt: iso(D.NOW - 8 * MIN - 30 * SEC), expiresAt: iso(D.NOW + 21 * MIN + 30 * SEC), lastPolledAt: iso(D.NOW - 2 * MIN - 4 * SEC), appGone: true,
      args: '{"customer_id":"cus_51920","scope":["orders","messages"],"dry_run":false}', argsRedactions: 0, argsTruncated: false, argsBytes: 74 },
    { id: 'ap-4', tool: 'export_report', runId: D.runs[7].run_id, sessionId: null, createdAt: iso(D.NOW - 1 * MIN - 55 * SEC), expiresAt: iso(D.NOW + 28 * MIN + 5 * SEC), lastPolledAt: iso(D.NOW - 3 * SEC), appGone: false,
      args: BIG, argsRedactions: 0, argsTruncated: true, argsBytes: 65_536 },
  ].map((a) => ({ ...a, editable: a.argsRedactions === 0 && !a.argsTruncated, state: 'pending' }));
  const HIST = () => [
    { id: 'h-1', tool: 'issue_refund', state: 'approved', outcome: null, by: 'Ana Lima', decidedAt: iso(D.NOW - 12 * MIN), reason: null, runId: D.runs[3].run_id },
    { id: 'h-2', tool: 'send_email', state: 'denied', outcome: null, by: 'Ana Lima', decidedAt: iso(D.NOW - 41 * MIN), reason: 'customer opted out of email', runId: D.runs[2].run_id },
    { id: 'h-3', tool: 'update_ticket_status', state: 'edited', outcome: null, by: 'Rui Costa', decidedAt: iso(D.NOW - 1 * HOUR - 5 * MIN), reason: null, runId: D.runs[9].run_id },
    { id: 'h-4', tool: 'issue_refund', state: 'approved', outcome: 'too_late', by: 'Rui Costa', decidedAt: iso(D.NOW - 2 * HOUR - 20 * MIN), reason: null, runId: D.runs[11].run_id },
    { id: 'h-5', tool: 'close_account', state: 'expired', outcome: null, by: null, decidedAt: iso(D.NOW - 3 * HOUR - 2 * MIN), reason: null, runId: D.runs[12].run_id },
    { id: 'h-6', tool: 'send_sms', state: 'cancelled', outcome: null, by: null, decidedAt: iso(D.NOW - 5 * HOUR - 44 * MIN), reason: null, runId: D.runs[14].run_id },
    { id: 'h-7', tool: 'add_ticket_note', state: 'edited', outcome: 'too_late', by: 'Ana Lima', decidedAt: iso(D.NOW - 26 * HOUR), reason: null, runId: D.runs[16].run_id },
    { id: 'h-8', tool: 'delete_customer_data', state: 'approved', outcome: null, by: 'Rui Costa', decidedAt: iso(D.NOW - 30 * HOUR), reason: null, runId: D.runs[18].run_id, appGone: true },
  ];
  const pending = () => {
    const s = st(); const all = PENDING();
    if (s === 'empty' || s === 'ap-pend-empty') return [];
    if (s === 'ap-one') return all.slice(0, 1);
    if (s === 'ap-race' || s === 'ap-expired-open' || s === 'ap-approve-done') return all.slice(1);
    if (s === 'ap-gone-decided') return all.filter((a) => a.id !== 'ap-3');
    if (s === 'ap-cancelled') return all.filter((a) => a.id !== 'ap-2');
    return all;
  };
  const history = () => {
    const s = st(); if (s === 'empty' || s === 'ap-hist-empty') return [];
    const h = HIST();
    if (s === 'ap-race') return [{ id: 'h-0', tool: 'issue_refund', state: 'approved', outcome: null, by: 'Rui Costa', decidedAt: iso(D.NOW - 3 * SEC), reason: null, runId: RUN() }, ...h];
    if (s === 'ap-approve-done') return [{ id: 'h-0', tool: 'issue_refund', state: 'approved', outcome: null, by: me(), decidedAt: iso(D.NOW - 1 * SEC), reason: null, runId: RUN() }, ...h];
    if (s === 'ap-expired-open') return [{ id: 'h-0', tool: 'issue_refund', state: 'expired', outcome: null, by: null, decidedAt: iso(D.NOW - 1 * SEC), reason: null, runId: RUN() }, ...h];
    if (s === 'ap-cancelled') return [{ id: 'h-0', tool: 'send_email', state: 'cancelled', outcome: null, by: null, decidedAt: iso(D.NOW - 2 * SEC), reason: null, runId: RUN0() }, ...h];
    if (s === 'ap-gone-decided') return [{ id: 'h-0', tool: 'delete_customer_data', state: 'approved', outcome: null, by: me(), decidedAt: iso(D.NOW - 2 * SEC), reason: null, runId: D.runs[5].run_id, appGone: true }, ...h];
    return h;
  };
  window.SKC6 = { pending, history };

  // ------------------------------------------------------------------ shared pieces
  const left = (a) => Date.parse(a.expiresAt) - D.NOW;
  const leftCell = (a) => { const ms = left(a); return `<span class="mono ${ms < MIN ? 'ap-soon' : ''}" title="expires ${C.abs(a.expiresAt)} (server clock)">${mmss(ms)}</span>${ms < MIN ? '<span class="sr-only"> (under a minute)</span>' : ''}`; };
  const waited = (a) => C.dur(D.NOW - Date.parse(a.createdAt));
  const gonePill = () => `<span class="pill pill-neutral">${C.icon('paused', 12)}<span>App not waiting</span></span>`;
  const statePill = (h) => {
    if (h.outcome === 'too_late') return `${C.pill('warn', h.state === 'edited' ? 'Edited, too late' : 'Approved, too late')}`;
    return { approved: C.pill('ok', 'Approved'), edited: C.pill('ok', 'Edited'), denied: C.pill('denied', 'Denied'), expired: C.pill('aborted', 'Expired'), cancelled: C.pill('aborted', 'Cancelled') }[h.state];
  };
  const histNote = (h) => {
    if (h.outcome === 'too_late') return 'not run: the answer reached the app after its deadline';
    if (h.state === 'expired') return 'nobody decided in time; the app denied the call';
    if (h.state === 'cancelled') return 'the run was stopped';
    if (h.state === 'denied') return h.reason ? `“${e(h.reason)}”` : '<span class="muted">no reason given</span>';
    if (h.state === 'edited') return 'ran with edited arguments';
    if (h.appGone) return 'the app was not waiting; nothing ran';
    return '';
  };
  // verbatim text: never parsed or pretty-printed (a credential marker can leave it invalid JSON, plan p4); markers stand out
  const argsBlock = (a, id) => {
    const marked = e(a.args).replace(/\[REDACTED:[a-z_-]+\]/g, (m) => `<mark class="ap-mark">${m}</mark>`);
    const notes = [a.argsRedactions ? `${C.icon('lock', 12)}${a.argsRedactions} ${a.argsRedactions === 1 ? 'value' : 'values'} redacted` : '', a.argsTruncated ? `${C.icon('info', 12)}cut at 64 KiB (${C.bytes(a.argsBytes)} shown)` : ''].filter(Boolean);
    return `<div class="ap-args"><div class="ap-args-h"><span class="small muted" id="${id}">Arguments · verbatim, as the app sent them</span>${C.copyBtn(a.args, 'Copy arguments')}</div><pre class="code ap-pre" aria-labelledby="${id}" tabindex="0">${marked}</pre>${notes.length ? `<p class="ap-notes small">${notes.map((n) => `<span>${n}</span>`).join('')}</p>` : ''}</div>`;
  };
  const goneLine = (a) => (a.appGone ? `<div class="callout callout-warning ap-gone" role="status">${C.icon('paused', 16)}<div><strong>App not waiting</strong><p>The app stopped checking ${C.rel(a.lastPolledAt)}; a decision will probably not be used. It expires in ${mmss(left(a))}.</p></div></div>` : '');
  const editWhy = (a) => (a.argsRedactions ? 'Edit is off: the arguments hold redacted values, and an edit would send the markers to the tool.' : a.argsTruncated ? 'Edit is off: the arguments were cut at 64 KiB, so the full text is not here.' : '');
  const actions = (a, where) => {
    if (!C.isAdmin()) return '';
    const busy = st() === 'ap-approving' && a.id === 'ap-1';
    const approve = C.v6() === 'a1'
      ? `<button class="btn btn-primary btn-sm" data-action="ap-approve" data-ap="${a.id}">${C.icon('check', 14)}Approve</button>`
      : `<button class="btn btn-primary btn-sm" data-action="ap-approve-now" data-ap="${a.id}" ${busy ? 'disabled aria-busy="true"' : ''}>${busy ? 'Approving…' : `${C.icon('check', 14)}Approve`}</button>`;
    const edit = `<button class="btn btn-secondary btn-sm" data-action="ap-edit" data-ap="${a.id}" ${a.editable ? '' : `disabled aria-describedby="${where}-why-${a.id}"`}>Edit arguments</button>`;
    return `<div class="row-gap ap-act">${approve}<button class="btn btn-secondary btn-sm" data-action="ap-deny" data-ap="${a.id}">Deny</button>${edit}</div>${a.editable ? '' : `<p class="small muted ap-why" id="${where}-why-${a.id}">${C.icon('info', 12)}${editWhy(a)}</p>`}`;
  };
  const facts = (a, pid) => `<dl class="kvs ap-kvs"><div class="kv"><dt>Time left</dt><dd>${leftCell(a)}</dd></div><div class="kv"><dt>Waiting</dt><dd>${waited(a)}</dd></div><div class="kv"><dt>Run</dt><dd><a class="link mono" href="#/p/${pid}/runs?run=${a.runId}">${e(C.mid(a.runId, 6))}</a></dd></div><div class="kv"><dt>Session</dt><dd>${a.sessionId ? `<a class="link mono" href="#/p/${pid}/sessions/${e(a.sessionId)}">${e(C.mid(a.sessionId, 8))}</a>` : '—'}</dd></div>${X('lastcheck') ? `<div class="kv ap-extra"><dt>App last checked</dt><dd>${C.rel(a.lastPolledAt)}</dd></div>` : ''}</dl>`;

  // ------------------------------------------------------------------ notices above the list (races and ends, §11.1 row 7)
  const notice = () => {
    const s = st();
    const n = {
      'ap-race': ['warning', 'Already approved by Rui Costa', 'issue_refund was decided 3 s ago, before your answer. The row moved to History.'],
      'ap-expired-open': ['warning', 'issue_refund expired while the dialog was open', 'Nothing was sent; the app denied the call at its deadline. The row moved to History.'],
      'ap-cancelled': ['info', 'send_email was cancelled: the run was stopped', 'The app stopped the run while it waited, so there is nothing to decide.'],
      'ap-gone-decided': ['info', 'Approved delete_customer_data', 'Recorded and audited. The app was not waiting, so the tool will probably not run; a restarted app asks again as a new row.'],
      'ap-approve-done': ['info', 'Approved issue_refund', 'The app continues the run with the original arguments.'],
    }[s];
    return n ? `<div class="callout callout-${n[0]} ap-notice" role="status">${C.icon(n[0] === 'warning' ? 'warn' : 'info', 16)}<div><strong>${e(n[1])}</strong><p>${e(n[2])}</p></div></div>` : '';
  };

  // ------------------------------------------------------------------ the waiting list (A1 table + drawer | A2 expandable rows)
  const selected = () => C.route().query.get('ap');
  const waitingTable = (pid) => {
    const s = st(); const list = pending();
    if (s === 'loading') return `<div class="table-wrap"><table class="tbl"><tbody>${C.skelRows(4, 5)}</tbody></table></div>`;
    if (s === 'error') return C.problem({ status: 500, code: 'INTERNAL', title: "Couldn't load approvals", detail: 'The Console answered with an error.', fix: 'Retry. If it keeps failing, check the server log for this request id.', requestId: 'req-6d02b4' });
    if (!list.length) return C.empty('No tool calls are waiting', `An app asks here when its model calls a tool listed in <span class="mono">approvals.tools</span>. <a class="link" href="#/p/${pid}/runs">See docs/console.md, Approvals</a>.`);
    const bulk = X('bulk') && C.isAdmin();
    const open = selected() || (C.v6() === 'a2' ? openA2() : null);
    const head = `<thead><tr>${bulk ? '<th scope="col" class="ap-c-sel ap-extra"><input type="checkbox" aria-label="Select all"></th>' : ''}${C.v6() === 'a2' ? '<th scope="col" class="ap-c-tw"><span class="sr-only">Expand</span></th>' : ''}<th scope="col">Tool</th><th scope="col" class="num">Time left</th><th scope="col">Waiting</th><th scope="col">Run</th><th scope="col">Arguments</th>${X('lastcheck') ? '<th scope="col" class="ap-extra">App last checked</th>' : ''}</tr></thead>`;
    const cols = 5 + (bulk ? 1 : 0) + (C.v6() === 'a2' ? 1 : 0) + (X('lastcheck') ? 1 : 0);
    const rows = list.map((a) => {
      const isOpen = open === a.id;
      const argNote = a.argsRedactions ? `${a.argsRedactions} redacted` : a.argsTruncated ? 'cut at 64 KiB' : C.bytes(a.argsBytes);
      const cells = `${bulk ? `<td class="ap-c-sel ap-extra"><input type="checkbox" aria-label="Select ${e(a.tool)}"></td>` : ''}${C.v6() === 'a2' ? `<td class="ap-c-tw"><button class="a-twisty" data-action="ap-toggle" data-ap="${a.id}" aria-expanded="${isOpen}" aria-controls="ap-x-${a.id}" aria-label="${isOpen ? 'Collapse' : 'Expand'} ${e(a.tool)}">${C.icon(isOpen ? 'down' : 'right', 12)}</button></td>` : ''}<td class="c-name"><span class="mono trunc">${e(a.tool)}</span>${a.appGone ? ' ' + gonePill() : ''}</td><td class="num">${leftCell(a)}</td><td>${waited(a)}</td><td><span class="mono">${e(C.mid(a.runId, 4))}</span></td><td class="muted small">${argNote}</td>${X('lastcheck') ? `<td class="ap-extra">${C.rel(a.lastPolledAt)}</td>` : ''}`;
      const tr = C.v6() === 'a1'
        ? `<tr tabindex="0" data-action="ap-open" data-ap="${a.id}" ${isOpen ? 'aria-selected="true"' : ''} aria-label="${e(a.tool)}, ${mmss(left(a))} left">${cells}</tr>`
        : `<tr class="${isOpen ? 'ap-row-open' : ''}" data-ap-row="${a.id}">${cells}</tr>`;
      const x = C.v6() === 'a2' && isOpen ? `<tr class="ap-x" id="ap-x-${a.id}"><td colspan="${cols}"><div class="ap-x-body">${goneLine(a)}${facts(a, pid)}${argsBlock(a, 'ap-al-' + a.id)}${actions(a, 'x')}</div></td></tr>` : '';
      return tr + x;
    }).join('');
    const bulkBar = bulk ? `<div class="row-gap ap-bulk ap-extra"><span class="small muted">0 selected</span><button class="btn btn-secondary btn-sm" disabled>Approve selected</button><button class="btn btn-secondary btn-sm" disabled>Deny selected</button></div>` : '';
    return `${bulkBar}<div class="table-wrap"><table class="tbl ${C.v6() === 'a1' ? 'tbl-click' : ''} ap-tbl"><caption class="sr-only">Tool calls waiting for a decision, soonest expiry first</caption>${head}<tbody>${rows}</tbody></table></div>`;
  };
  // A2 opens no row by itself; these sketch states show one row open (the deny and edit dialogs open from it)
  const openA2 = () => { const s = st(); if (['ap-approve', 'ap-approving', 'ap-x-1', 'ap-deny', 'ap-deny-busy'].includes(s) || s.startsWith('ap-edit')) return 'ap-1'; if (s === 'ap-x-redacted') return 'ap-2'; if (s === 'ap-x-gone') return 'ap-3'; if (s === 'ap-x-cut') return 'ap-4'; return null; };
  const drawer = (pid) => {
    if (C.v6() !== 'a1') return '';
    const id = selected(); const a = PENDING().find((x) => x.id === id); if (!a || !pending().some((x) => x.id === id)) return '';
    return `<div class="a-drawer-scrim" data-action="ap-close"></div><aside class="a-drawer a-drawer-wide ap-drawer" role="dialog" aria-modal="false" aria-label="Approval: ${e(a.tool)}"><div class="detail-head"><div class="detail-title">${C.icon('tool', 16)}<h2 class="mono trunc">${e(a.tool)}</h2>${a.appGone ? gonePill() : ''}</div><button class="btn btn-ghost btn-icon-sm" data-action="ap-close" aria-label="Close">${C.icon('x', 16)}</button></div><div class="detail-body">${actions(a, 'd')}${goneLine(a)}${facts(a, pid)}${argsBlock(a, 'ap-dl-' + a.id)}</div></aside>`;
  };

  // ------------------------------------------------------------------ history (decided and ended)
  const historyTable = (pid) => {
    const s = st(); if (s === 'loading' || s === 'error') return '';
    const list = history();
    const body = list.length ? `<div class="table-wrap"><table class="tbl ap-hist"><caption class="sr-only">Decided and ended approvals, newest first</caption><thead><tr><th scope="col">Tool</th><th scope="col">Result</th><th scope="col">By</th><th scope="col">When</th><th scope="col">Note</th><th scope="col">Run</th></tr></thead><tbody>${list.map((h) => `<tr><td class="c-name"><span class="mono trunc">${e(h.tool)}</span></td><td>${statePill(h)}</td><td>${h.by ? e(h.by) : '<span class="muted">—</span>'}</td><td>${C.rel(h.decidedAt)}</td><td class="ap-note">${histNote(h) ? `<span class="trunc" title="${histNote(h).replace(/<[^>]+>/g, '')}">${histNote(h)}</span>` : ''}</td><td class="ap-run"><a class="link mono" href="#/p/${pid}/runs?run=${h.runId}">${e(C.mid(h.runId, 4))}</a></td></tr>`).join('')}</tbody></table></div><div class="row-gap ap-more"><button class="btn btn-secondary btn-sm" data-action="ap-more">Load more</button></div>` : `<p class="muted small ap-none">Nothing decided yet. Decided, expired and cancelled calls are kept up to 30 days.</p>`;
    return `<section class="ap-sec" aria-labelledby="ap-h-hist"><h2 id="ap-h-hist" class="h-sec">History <span class="muted small">· newest first · kept up to 30 days</span></h2>${body}</section>`;
  };

  B.approvalsPage = (pid, header) => {
    const s = st(); const n = ['loading', 'error'].includes(s) ? null : pending().length;
    const act = X('notify') && C.isAdmin() ? `<button class="btn btn-secondary btn-sm ap-extra" data-action="ap-notify">Turn on browser notifications</button>` : '';
    const busy = s === 'ap-busy' ? `<div class="callout callout-warning" role="status">${C.icon('warn', 16)}<div><strong>The database is busy (503 DB_BUSY)</strong><p>Showing the list from 12 s ago. The Console retries by itself; decisions may fail until it recovers.</p></div></div>` : '';
    const member = C.isAdmin() ? '' : `<p class="member-note">${C.icon('lock', 14)}Members can view the queue. Admins decide.</p>`;
    return header('Approvals', `<span class="muted">Tool calls waiting for a person · live</span>`, act) + member + busy + notice() +
      `<section class="ap-sec" aria-labelledby="ap-h-wait"><h2 id="ap-h-wait" class="h-sec">Waiting${n !== null ? ` <span class="muted">(${n})</span>` : ''} <span class="muted small">· soonest expiry first</span></h2>${waitingTable(pid)}</section>` + historyTable(pid) + drawer(pid);
  };

  // ------------------------------------------------------------------ dialogs: approve (A1), deny, edit
  const byId = (id) => PENDING().find((a) => a.id === id) || PENDING()[0];
  const approveDialog = (a) => C.dialog(`Approve ${a.tool}?`, `<p>The app runs <span class="mono">${e(a.tool)}</span> with the arguments as shown. ${mmss(left(a))} left.</p>`, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-primary" data-action="ap-approve-ok">Approve</button>`);
  const denyDialog = (a, busy) => C.dialog(`Deny ${a.tool}?`, `<div class="field"><label for="ap-reason">Reason <span class="muted">(optional)</span></label><textarea id="ap-reason" rows="3" maxlength="500" aria-describedby="ap-reason-h" data-input="ap-count">${busy ? 'customer opted out of email' : ''}</textarea><p class="field-hint" id="ap-reason-h">The model sees “denied by ${e(me())}” and this reason. <span class="mono" data-ap-count>${busy ? 27 : 0} / 500</span></p></div>`, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-danger" data-action="ap-deny-ok" ${busy ? 'disabled aria-busy="true"' : ''}>${busy ? 'Denying…' : 'Deny'}</button>`);
  const EDIT_ERR = {
    'ap-edit-invalid': ['{"order_id":"ord_88213","amount_usd":40,', 'This is not valid JSON: unexpected end of input at line 1, column 40.'],
    'ap-edit-notobj': ['["ord_88213", 40]', 'Arguments must be a JSON object ({…}), not an array or a value.'],
    'ap-edit-big': ['{"order_id":"ord_88213","note":"…70 KB of text…"}', 'The edited arguments are 71.3 KB; the limit is 64 KiB.'],
    'ap-edit-secret': ['{"order_id":"ord_88213","amount_usd":40,"api_key":"sk-live-…"}', 'The edit contains a secret pattern (APPROVAL_EDIT_SECRET). Secrets are not typed into the Console; remove it and let the tool read its own credentials.'],
  };
  const editDialog = (a) => {
    const err = EDIT_ERR[st()];
    const v = err ? err[0] : a.args.replace('42.5', '40');
    C.dialog(`Edit arguments of ${a.tool}`, `<div class="field"><label for="ap-edit">Arguments (JSON object)</label><textarea id="ap-edit" rows="7" spellcheck="false" ${err ? 'aria-invalid="true" aria-describedby="ap-edit-m"' : 'aria-describedby="ap-edit-h"'}>${e(v)}</textarea>${err ? `<p class="field-msg" id="ap-edit-m">${C.icon('error', 12)}${e(err[1])}</p>` : `<p class="field-hint" id="ap-edit-h">The tool runs with these arguments instead of the model's. At most 64 KiB.</p>`}</div>`, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-primary" data-action="ap-edit-ok">Approve with edits</button>`, { wide: true });
  };
  C.actions['ap-open'] = (t) => C.go(C.withQuery({ ap: t.dataset.ap }));
  C.actions['ap-close'] = () => C.go(C.withQuery({ ap: null }));
  C.actions['ap-toggle'] = (t) => { const cur = selected() || openA2(); C.go(C.withQuery({ ap: cur === t.dataset.ap ? 'none' : t.dataset.ap })); };
  C.actions['ap-approve'] = (t) => approveDialog(byId(t.dataset.ap));
  C.actions['ap-approve-ok'] = () => { C.closeDialog(); C.setMock('state', 'ap-approve-done'); };
  C.actions['ap-approve-now'] = () => C.setMock('state', 'ap-approve-done');
  C.actions['ap-deny'] = (t) => denyDialog(byId(t.dataset.ap));
  C.actions['ap-deny-ok'] = () => { C.closeDialog(); C.toast('Denied'); };
  C.actions['ap-edit'] = (t) => editDialog(byId(t.dataset.ap));
  C.actions['ap-edit-ok'] = () => { C.closeDialog(); C.toast('Approved with edits'); };
  C.actions['ap-count'] = (t) => { const c = document.querySelector('[data-ap-count]'); if (c) c.textContent = `${t.value.length} / 500`; };
  C.actions['ap-more'] = () => C.toast('No older approvals');
  C.actions['ap-notify'] = () => C.toast('Extra: the browser would ask for permission');
  C.onEscape = ((base) => () => { if (C.route().parts[2] === 'approvals' && selected() && C.v6() === 'a1') return C.actions['ap-close'](); return base && base(); })(C.onEscape);

  // ------------------------------------------------------------------ nav: the Later item becomes real (+ the count badge extra)
  const baseNavItem = B.navItem, baseBadge = B.navBadge;
  B.navItem = (it) => { const x = baseNavItem ? baseNavItem(it) : it; return x && x[0] === 'approvals' ? [x[0], x[1], x[2]] : x; };
  B.navBadge = (slug) => (baseBadge ? baseBadge(slug) : '') + (slug === 'approvals' && X('badge') && pending().length && !['loading', 'error'].includes(st()) ? `<span class="ap-badge ap-extra" title="${pending().length} waiting">${pending().length}<span class="sr-only"> waiting</span></span>` : '');

  // ------------------------------------------------------------------ run page and run peek (§11.1 row 9)
  const RUNST = ['ap-waiting', 'ap-r-approved', 'ap-r-denied', 'ap-r-toolate', 'ap-r-expired', 'ap-r-cancelled', 'ap-r-edited'];
  const runNote = (pid) => {
    const s = st(); if (!RUNST.includes(s)) return '';
    if (s === 'ap-waiting') return `<div class="callout callout-info ap-runnote" role="status">${C.icon('paused', 16)}<div><strong>Waiting for approval: <span class="mono">send_email</span></strong><p>${mmss(7 * MIN + 12 * SEC)} left. The run continues when an admin decides. <a class="link" href="#/p/${pid}/approvals${C.v6() === 'a1' ? '?ap=ap-2' : ''}">Open in Approvals</a></p></div></div>`;
    const m = { 'ap-r-approved': ['info', 'Approved by Ana Lima', 'send_email ran with the original arguments.'], 'ap-r-edited': ['info', 'Edited by Ana Lima', 'send_email ran with edited arguments.'], 'ap-r-denied': ['warning', 'Denied by Ana Lima: “customer opted out of email”', 'The model was told the call was refused and continued.'], 'ap-r-toolate': ['warning', 'Approved by Rui Costa, too late: not run', 'The answer reached the app after its deadline, so send_email did not run (APPROVAL_TOO_LATE).'], 'ap-r-expired': ['warning', 'Approval timed out', 'Nobody decided before the deadline; the app denied send_email.'], 'ap-r-cancelled': ['neutral', 'Approval cancelled', 'The run was stopped while send_email waited.'] }[s];
    return `<div class="callout callout-${m[0] === 'neutral' ? 'info' : m[0]} ap-runnote" role="status">${C.icon(m[0] === 'warning' ? 'denied' : 'info', 16)}<div><strong>${e(m[1])}</strong><p>${e(m[2])} <a class="link" href="#/p/${pid}/approvals">History</a></p></div></div>`;
  };
  const baseRunById = B.runById;
  B.runById = (id) => { const r = baseRunById(id); return st() === 'ap-waiting' && r && r.featured ? { ...r, status: 'running', ended_at: null, current: 'tool.call send_email (waiting for approval)' } : r; };
  const basePeekBox = B.peekContentBox;
  B.peekContentBox = (r, pid) => (r.featured ? runNote(pid) : '') + (basePeekBox ? basePeekBox(r, pid) : '');
  const baseTraceBanner = B.traceBanner;
  B.traceBanner = () => runNote(C.route().parts[1] || 'support-bot') + baseTraceBanner();
  // the featured run's send_email span carries the approval's outcome in the tree and the detail (one story per state)
  const fixSpan = (s) => {
    const x = st(); if (!RUNST.includes(x) || !s || s.kind !== 'tool' || s.attrs.tool !== 'send_email' || s.run_id !== D.FEATURED) return s;
    const dec = (action, reason) => ({ ...s.attrs, decisions: [{ hook: 'steward.approvals', action, ...(reason ? { reason } : {}) }] });
    if (x === 'ap-waiting') return { ...s, status: 'running', error_code: null, ended_at: null, attrs: { ...s.attrs, decisions: undefined } };
    if (x === 'ap-r-approved') return { ...s, status: 'ok', error_code: null, attrs: dec('allow') };
    if (x === 'ap-r-edited') return { ...s, status: 'ok', error_code: null, attrs: dec('modify') };
    if (x === 'ap-r-denied') return { ...s, attrs: dec('deny', 'denied by Ana Lima: customer opted out of email') };
    if (x === 'ap-r-toolate') return { ...s, error_code: 'APPROVAL_TOO_LATE', attrs: dec('deny', 'approval timed out') };
    if (x === 'ap-r-expired') return { ...s, attrs: dec('deny', 'approval timed out') };
    return { ...s, error_code: 'ABORTED', attrs: dec('deny', 'aborted') };
  };
  const baseTraceRows = B.traceRows;
  B.traceRows = (...a) => { const r = baseTraceRows(...a); if (!RUNST.includes(st())) return r; return { ...r, rows: r.rows.map((x) => ({ ...x, s: fixSpan(x.s) })), all: r.all.map(fixSpan) }; };
  const baseSpanDetail = B.spanDetail;
  B.spanDetail = (s, opts = {}) => {
    const html = baseSpanDetail(fixSpan(s), opts);
    if (!RUNST.includes(st()) || !s || s.kind !== 'tool' || s.attrs.tool !== 'send_email') return html;
    return html.replace(/(<div class="detail-body[^"]*"[^>]*>)/, `$1${runNote(C.route().parts[1] || 'support-bot').replace('ap-runnote', 'ap-runnote ap-spannote')}`);
  };

  // ------------------------------------------------------------------ System: long-polls per project (§11.1 row 10)
  const baseSystem = B.system;
  B.system = () => {
    const s = st(); const html = baseSystem(); if (['loading', 'error'].includes(s)) return html;
    const full = s === 'ap-polls-full';
    const rows = s === 'empty' ? [] : [['support-bot', full ? 50 : 4], ['code-review', full ? 31 : 1], ['docs-search', full ? 12 : 0]].filter(([, n]) => n);
    const total = rows.reduce((t, [, n]) => t + n, 0);
    const sec = `<section class="sys-sec" aria-labelledby="sys-ap"><h2 id="sys-ap" class="h-sec">Approval long-polls</h2>${full ? `<div class="callout callout-warning" role="status">${C.icon('warn', 16)}<div><strong>support-bot is at its cap of 50 waiting polls.</strong><p>Its apps get 503 APPROVAL_WAITS_FULL and retry until each call expires. Raise <code class="mono ap-brk">STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT</code> if this is normal load.</p></div></div>` : ''}<p class="muted small ap-sys-lead">${total} of 200 open on this instance · at most 50 per project. A waiting poll holds no database connection.</p>${rows.length ? `<div class="table-wrap"><table class="tbl ap-sys"><thead><tr><th scope="col">Project</th><th scope="col" class="num">Open polls</th><th scope="col" class="num">Project cap</th></tr></thead><tbody>${rows.map(([p, n]) => `<tr><td class="mono">${p}</td><td class="num ${n >= 50 ? 't-warning' : ''}">${n}</td><td class="num">50</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">No app is waiting for an approval.</p>'}</section>`;
    return html.replace(/(<span class="kpi-value">)\d+ \/ 200(<\/span><span class="kpi-sub muted small">approvals, cap 200)/, `$1${total} / 200$2`).replace(/(<section class="sys-sec" aria-labelledby="sys-j">)/, `${sec}$1`);
  };

  // ------------------------------------------------------------------ webhook events on the Budgets page (§11.1 row 12, OQ2 = c)
  const baseBudgets = B.budgetsPage;
  B.budgetsPage = (pid, header) => {
    const html = baseBudgets(pid, header); if (!html) return html;
    const s = st(); if (['loading', 'error'].includes(s)) return html;
    const noHook = ['b-no-webhook', 'b-key-missing'].includes(s); const admin = C.isAdmin();
    const budget = s !== 'ap-ev-approval'; const approval = ['ap-ev-both', 'ap-ev-saved', 'ap-ev-saving', 'ap-ev-approval'].includes(s);
    const none = s === 'ap-ev-none';
    const dis = noHook || !admin || s === 'ap-ev-saving';
    const box = (id, label, on, hint) => `<label class="ap-ev-row" for="${id}"><input type="checkbox" id="${id}" ${on && !none ? 'checked' : ''} ${dis ? 'disabled' : ''}><span><span>${label}</span><span class="block muted small">${hint}</span></span></label>`;
    const fs = `<fieldset class="ap-ev" ${noHook ? 'aria-describedby="ap-ev-off"' : ''}><legend class="h-sub">Events</legend>${box('ap-ev-b', 'Budget alerts', budget, 'Soft and hard limit crossings (budget.alert)')}${box('ap-ev-a', 'Approval requests', approval, 'A tool call starts waiting (approval.requested). Tool, run and expiry only, never arguments')}${noHook ? `<p class="muted small" id="ap-ev-off">Add a webhook first.</p>` : none ? `<p class="field-msg" role="status">${C.icon('error', 12)}Pick at least one event, or remove the webhook.</p>` : ''}${admin && !noHook ? `<div class="row-gap"><button class="btn btn-primary btn-sm" data-action="ap-ev-save" ${none || s === 'ap-ev-saving' ? 'disabled' : ''} ${s === 'ap-ev-saving' ? 'aria-busy="true"' : ''}>${s === 'ap-ev-saving' ? 'Saving…' : 'Save events'}</button>${s === 'ap-ev-saved' ? `<span class="t-success small" role="status">${C.icon('check', 12)} Saved</span>` : ''}</div>` : ''}<p class="muted small ap-ev-help">Receivers must ignore event types they do not know. Send test always sends.</p></fieldset>`;
    return html.replace(/(<section class="bu-sub" aria-labelledby="bu-wh">[\s\S]*?)(<\/section>)/, `$1${fs}$2`);
  };
  C.actions['ap-ev-save'] = () => C.setMock('state', 'ap-ev-saved');

  // ------------------------------------------------------------------ sketch strip: variant switch, extras, screens and states
  const baseStripExtra = C.stripExtra;
  C.stripExtra = (seg) => {
    const on = C.mock().x6.split(',').filter(Boolean);
    const chk = (k, l) => `<label class="sk-f sk-check"><input type="checkbox" data-x6="${k}" ${on.includes(k) ? 'checked' : ''}><span>${l}</span></label>`;
    return (baseStripExtra ? baseStripExtra(seg) : '') + `<span class="sk-f"><span>Approvals</span>${seg('v6', [['a1', 'A1 drawer'], ['a2', 'A2 inline']])}</span><span class="sk-f sk-x5"><span>Extras 6</span>${chk('badge', 'Nav count')}${chk('lastcheck', 'App last checked')}${chk('bulk', 'Bulk')}${chk('notify', 'Browser notify')}</span>`;
  };
  document.addEventListener('change', (ev) => {
    const t = ev.target; if (!t.matches || !t.matches('[data-x6]')) return;
    const on = new Set(C.mock().x6.split(',').filter(Boolean)); if (t.checked) on.add(t.dataset.x6); else on.delete(t.dataset.x6);
    C.setMock('x6', [...on].join(','));
  });
  C.SCREENS.push(['Approvals (phase 6)', [
    ['#/p/support-bot/approvals', 'Approvals inbox'],
    [`#/p/support-bot/runs/${D.FEATURED}`, 'Run waiting / decided'],
    ['#/p/support-bot/budgets', 'Webhook events'],
    ['#/admin/system', 'System: long-polls'],
  ]]);
  const add = (k, list) => { C.EXTRA_STATES[k] = [...(C.EXTRA_STATES[k] || []), ...list]; };
  add('approvals', [['ap-one', 'one row'], ['ap-x-1', 'open: clean args'], ['ap-busy', '503 database busy'], ['ap-x-redacted', 'open: redacted args'], ['ap-x-cut', 'open: cut args'], ['ap-x-gone', 'open: app gone'], ['ap-approve', 'dialog: approve (A1)'], ['ap-approving', 'approving (A2 inline)'], ['ap-approve-done', 'approved'], ['ap-deny', 'dialog: deny'], ['ap-deny-busy', 'dialog: denying'], ['ap-edit', 'dialog: edit'], ['ap-edit-invalid', 'edit: invalid JSON'], ['ap-edit-notobj', 'edit: not an object'], ['ap-edit-big', 'edit: over 64 KiB'], ['ap-edit-secret', 'edit: secret pattern'], ['ap-race', '409 already approved'], ['ap-expired-open', 'expired while open'], ['ap-cancelled', 'cancelled: run stopped'], ['ap-gone-decided', 'decided on app-gone row'], ['ap-pend-empty', 'waiting empty'], ['ap-hist-empty', 'history empty']]);
  add('trace', RUNST.map((s) => [s, 'approval: ' + s.replace('ap-r-', '').replace('ap-', '')]));
  add('runs', [['ap-waiting', 'approval: waiting (peek)']]);
  add('system', [['ap-polls-full', 'long-polls: project at cap']]);
  add('budgets', [['ap-ev-both', 'events: both'], ['ap-ev-none', 'events: none ticked'], ['ap-ev-saving', 'events: saving'], ['ap-ev-saved', 'events: saved']]);
  const openState = () => {
    const x = st(); const r = C.route();
    if (!(r.parts[0] === 'p' && r.parts[2] === 'approvals')) return;
    const a1 = C.v6() === 'a1';
    if (a1 && !r.query.get('ap')) { const id = { 'ap-x-1': 'ap-1', 'ap-x-redacted': 'ap-2', 'ap-x-cut': 'ap-4', 'ap-x-gone': 'ap-3', 'ap-approve': 'ap-1', 'ap-deny': 'ap-1', 'ap-deny-busy': 'ap-1', 'ap-edit': 'ap-1', 'ap-edit-invalid': 'ap-1', 'ap-edit-notobj': 'ap-1', 'ap-edit-big': 'ap-1', 'ap-edit-secret': 'ap-1' }[x]; if (id) { window.history.replaceState(null, '', location.pathname + location.search + C.withQuery({ ap: id })); C.rerender(); } }
    const a = byId('ap-1');
    if (x === 'ap-approve' && a1) setTimeout(() => approveDialog(a), 0);
    if (x === 'ap-deny' || x === 'ap-deny-busy') setTimeout(() => denyDialog(a, x === 'ap-deny-busy'), 0);
    if (x.startsWith('ap-edit')) setTimeout(() => editDialog(a), 0);
  };
  window.addEventListener('hashchange', () => setTimeout(openState, 0));
  const setMock = C.setMock; C.setMock = (k, v) => { setMock(k, v); if (k === 'state' || k === 'v6') openState(); };
  setTimeout(openState, 0);
})();
