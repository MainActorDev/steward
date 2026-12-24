/* Shared sketch core: mock state in the URL, routing, formatters, icons and UI primitives. Both variants use it;
 * each variant supplies its own shell and layouts (variant-a.js / variant-b.js). */
(function () {
  'use strict';
  const D = window.SK;
  const C = (window.SKC = {});

  // ------------------------------------------------------------------ mock state (query string) + route (hash)
  const MOCK_KEYS = { theme: 'light', role: 'admin', state: 'normal', later: '1', v4: 'a1', v5: 'b1', x5: 'test,dismiss,check', v6: 'a1', x6: 'badge', v7: 'a1', x7: '', v8: 'e1', x8: 'test,lastverdict', v9: '', x9: '' }; // v4: phase-4 content variant (a1 | a2), read by content.js only; v5: phase-5 budgets variant (b1 | b2) and x5: its designer extras shown (comma list), read by budgets.js only; defaults = the owner's picks (A1; B1 with test, dismiss, check); v6: phase-6 approvals variant (a1 | a2) and x6: its extras (owner: badge only), read by approvals.js only; v7: phase-7 agents variant (a1 | a2) and x7: its extras (none accepted yet), read by agents.js only; v8: phase-8 evals variant (e1 | e2) and x8: its extras (owner: test + lastverdict, E2 and E8), read by evals.js only; v9: phase-9 reach variant (a | b; empty = off, so earlier phases' screens render unchanged) and x9: its extras X1-X5 (all off by default), read by reach.js only
  C.mock = () => { const p = new URLSearchParams(location.search); const o = {}; for (const k in MOCK_KEYS) o[k] = ((k === 'x5' || k === 'x6' || k === 'x7' || k === 'x8' || k === 'x9') && p.has(k)) ? p.get(k) : p.get(k) || MOCK_KEYS[k]; return o; }; // x5/x6 may be empty on purpose (every extra unticked)
  C.setMock = (k, v) => {
    const p = new URLSearchParams(location.search); if (v === MOCK_KEYS[k]) p.delete(k); else p.set(k, v);
    history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : '') + location.hash);
    C.rerender();
  };
  C.route = () => {
    const h = location.hash.replace(/^#/, '') || '';
    const [path, qs] = h.split('?');
    return { parts: path.split('/').filter(Boolean), query: new URLSearchParams(qs || ''), raw: path };
  };
  C.go = (hash) => { if (location.hash === hash) C.rerender(); else location.hash = hash; };
  C.withQuery = (changes) => {
    const r = C.route(); const q = new URLSearchParams(r.query);
    for (const [k, v] of Object.entries(changes)) { if (v === null || v === '' || v === undefined) q.delete(k); else q.set(k, v); }
    return '#' + (r.raw.startsWith('/') ? r.raw : '/' + r.raw) + (q.toString() ? '?' + q : '');
  };
  C.role = () => C.mock().role; // admin | member | local
  C.isAdmin = () => C.role() !== 'member';
  C.state = () => C.mock().state;
  C.showLater = () => C.mock().later !== '0';

  // ------------------------------------------------------------------ text + formatting
  C.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const usdSmall = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 4, maximumFractionDigits: 4 });
  C.usd = (v) => (v === null || v === undefined ? null : Math.abs(v) < 1 ? usdSmall.format(v) : usdFmt.format(v));
  C.costCell = (cost, unpricedCalls, compactPlus = false) => {
    if (cost === null || cost === undefined) return `<span class="unpriced" title="No price is known for these model calls; they are not counted in totals">unpriced</span>`;
    const main = `<span title="${C.esc(cost)} USD">${C.usd(cost)}</span>`;
    return unpricedCalls ? `${main}<span class="unpriced-plus" title="${unpricedCalls} model call(s) without a price are not included">${compactPlus ? ` +${unpricedCalls}` : ` + ${unpricedCalls} unpriced`}</span>` : main;
  };
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
  const full = new Intl.NumberFormat('en-US');
  C.num = (n) => full.format(n);
  C.tok = (n) => (n === null || n === undefined ? '—' : `<span title="${full.format(n)} tokens">${n >= 10_000 ? compact.format(n) : full.format(n)}</span>`);
  C.dur = (ms) => { if (ms === null || ms === undefined) return '—'; if (ms < 1000) return `${Math.round(ms)} ms`; if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`; const m = Math.floor(ms / 60_000); const s = Math.floor((ms % 60_000) / 1000); if (m < 60) return `${m}m ${String(s).padStart(2, '0')}s`; return `${Math.floor(m / 60)}h ${m % 60}m`; };
  C.abs = (iso) => (iso ? new Date(iso).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC') : '—');
  C.rel = (iso) => {
    if (!iso) return '—';
    const d = D.NOW - Date.parse(iso); const a = Math.abs(d); const fut = d < 0;
    const t = a < 60_000 ? `${Math.max(1, Math.round(a / 1000))} s` : a < 3_600_000 ? `${Math.round(a / 60_000)} min` : a < 86_400_000 ? `${Math.round(a / 3_600_000)} h` : `${Math.round(a / 86_400_000)} d`;
    return `<time datetime="${iso}" title="${C.abs(iso)}">${fut ? 'in ' + t : t + ' ago'}</time>`;
  };
  C.bytes = (n) => { if (n === null || n === undefined) return '—'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let v = n; while (v >= 1000 && i < u.length - 1) { v /= 1000; i++; } return `${v.toFixed(v < 10 && i ? 1 : 0)} ${u[i]}`; };
  C.mid = (id, keep = 4) => (id && id.length > keep * 2 + 1 ? id.slice(0, keep) + '…' + id.slice(-keep) : id);
  C.idCell = (id, keep = 4) => `<span class="mono id" title="${C.esc(id)}">${C.esc(C.mid(id, keep))}</span>`;
  C.pct = (v) => `${(v * 100).toFixed(v < 0.01 ? 1 : 0)}%`;
  C.delta = (cur, prev, goodWhenDown = true) => {
    if (!prev) return '';
    const d = (cur - prev) / prev; const up = d > 0;
    const sign = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format(d);
    const tone = Math.abs(d) < 0.02 ? 'neutral' : up === goodWhenDown ? 'warn' : 'good';
    return `<span class="delta delta-${tone}" title="previous period">${sign} vs previous 30 d</span>`;
  };

  // ------------------------------------------------------------------ icons (lucide-style strokes, inline)
  const P = {
    runs: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    sessions: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
    errors: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    usage: '<path d="M12 20V10M18 20V4M6 20v-4"/>',
    approvals: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    budgets: '<path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
    agents: '<rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 8V4H8M2 14h2M20 14h2M15 13v2M9 13v2"/>',
    evals: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/>',
    projects: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
    users: '<circle cx="9" cy="7" r="4"/><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
    audit: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
    system: '<rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><path d="M6 7h.01M6 17h.01"/>',
    settings: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    right: '<path d="m9 18 6-6-6-6"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    refresh: '<path d="M21 12a9 9 0 0 1-15 6.7L3 16M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/>',
    pause: '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>',
    play: '<path d="m6 3 14 9-14 9z"/>',
    ok: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    error: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
    denied: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
    running: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    abandoned: '<path d="M10.1 2.2a10 10 0 0 1 3.8 0M17.6 3.7a10 10 0 0 1 2.7 2.7M21.8 10.1a10 10 0 0 1 0 3.8M20.3 17.6a10 10 0 0 1-2.7 2.7M13.9 21.8a10 10 0 0 1-3.8 0M6.4 20.3a10 10 0 0 1-2.7-2.7M2.2 13.9a10 10 0 0 1 0-3.8M3.7 6.4a10 10 0 0 1 2.7-2.7"/><path d="M12 8v4M12 16h.01"/>',
    aborted: '<path d="M7.9 2h8.2L22 7.9v8.2L16.1 22H7.9L2 16.1V7.9z"/><path d="M9 9h6v6H9z"/>',
    paused: '<circle cx="12" cy="12" r="10"/><path d="M10 15V9M14 15V9"/>',
    warn: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    model: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>',
    tool: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>',
    run: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="12" r="3"/><path d="M6 9v6M9 6.5l6.4 4M9 17.5l6.4-4"/>',
    workflow: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M6 9v3a3 3 0 0 0 3 3h6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    next: '<path d="m13 17 5-5-5-5M6 17l5-5-5-5"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    home: '<path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
    live: '<path d="M4.9 19.1a10 10 0 0 1 0-14.2M19.1 4.9a10 10 0 0 1 0 14.2M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4"/><circle cx="12" cy="12" r="2"/>',
  };
  C.icon = (n, size = 16, cls = '') => `<svg class="ic ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${P[n] || ''}</svg>`;

  // ------------------------------------------------------------------ status
  const STATUS = {
    ok: ['success', 'ok', 'OK'], running: ['info', 'running', 'Running'], error: ['danger', 'error', 'Error'], denied: ['warning', 'denied', 'Denied'],
    aborted: ['neutral', 'aborted', 'Aborted'], abandoned: ['warning', 'abandoned', 'Abandoned'], paused: ['info', 'paused', 'Paused'],
    active: ['success', 'ok', 'Active'], revoked: ['neutral', 'denied', 'Revoked'], invited: ['info', 'info', 'Invited'], disabled: ['neutral', 'denied', 'Disabled'],
    failed: ['danger', 'error', 'Failed'], skipped: ['neutral', 'info', 'Skipped'], warn: ['warning', 'warn', 'Warning'], later: ['neutral', 'info', 'Later'],
  };
  C.pill = (s, label) => { const [tone, ic, word] = STATUS[s] || ['neutral', 'info', s]; return `<span class="pill pill-${tone}">${C.icon(ic, 12)}<span>${C.esc(label || word)}</span></span>`; };

  // ------------------------------------------------------------------ blocks
  C.problem = (p) => `
    <div class="problem" role="alert">
      <div class="problem-head">${C.icon('error', 16)}<strong>${C.esc(p.title)}</strong></div>
      <p>${C.esc(p.detail)}</p>
      ${p.fix ? `<p class="muted">${C.esc(p.fix)}</p>` : ''}
      <div class="problem-meta"><span class="mono">${p.status} ${C.esc(p.code)}</span><span class="mono">request ${C.esc(p.requestId || 'req-4f2c9a')}</span>${p.retryAfter ? `<span>Retry after ${p.retryAfter} s</span>` : ''}</div>
      <div class="row-gap"><button class="btn btn-secondary" data-action="retry">${C.icon('refresh', 14)}Retry</button></div>
    </div>`;
  C.DB_BUSY = { status: 503, code: 'DB_BUSY', title: "Couldn't load this page", detail: 'The database is busy; retry shortly.', fix: 'The Console retries by itself. If this keeps happening, check DB pool use on the System page.', retryAfter: 2, requestId: 'req-8c1d07' };
  C.empty = (title, body, action = '') => `<div class="empty"><strong>${C.esc(title)}</strong>${body ? `<p class="muted">${body}</p>` : ''}${action ? `<div class="row-gap">${action}</div>` : ''}</div>`;
  C.skelRows = (n, cols) => Array.from({ length: n }, () => `<tr class="skel-row">${Array.from({ length: cols }, (_, i) => `<td><span class="skel" style="width:${[70, 45, 60, 35, 50][i % 5]}%"></span></td>`).join('')}</tr>`).join('');
  C.skelBlock = (lines = 3) => `<div class="skel-block" aria-busy="true" aria-label="Loading">${Array.from({ length: lines }, (_, i) => `<span class="skel" style="width:${[80, 55, 65, 40][i % 4]}%"></span>`).join('')}</div>`;
  C.copyBtn = (text, label = 'Copy') => `<button class="btn btn-ghost btn-icon-sm" data-action="copy" data-copy="${C.esc(text)}" aria-label="${C.esc(label)}" title="${C.esc(label)}">${C.icon('copy', 14)}</button>`;
  C.memberNote = () => (C.isAdmin() ? '' : `<p class="member-note">${C.icon('lock', 14)}Members can view this page. An admin makes changes.</p>`);
  C.forbidden = () => C.problem({ status: 403, code: 'FORBIDDEN', title: "Your role can't do this", detail: 'admins only', fix: 'Ask an admin to make this change, or to make you an admin.', requestId: 'req-2b77e1' });

  // ------------------------------------------------------------------ dialogs + toasts (one at a time; Esc closes)
  let lastFocus = null;
  C.dialog = (title, body, actions, opts = {}) => {
    C.closeDialog(); lastFocus = document.activeElement;
    const el = document.createElement('div');
    el.className = 'dlg-backdrop'; el.innerHTML = `<div class="dlg ${opts.wide ? 'dlg-wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="dlg-t"><div class="dlg-head"><h2 id="dlg-t">${C.esc(title)}</h2><button class="btn btn-ghost btn-icon-sm" data-action="close-dialog" aria-label="Close">${C.icon('x', 16)}</button></div><div class="dlg-body">${body}</div>${actions ? `<div class="dlg-foot">${actions}</div>` : ''}</div>`;
    document.body.appendChild(el);
    const f = el.querySelector('input,select,textarea,button:not([data-action=close-dialog])'); (f || el.querySelector('button')).focus();
  };
  C.closeDialog = () => { const el = document.querySelector('.dlg-backdrop'); if (el) { el.remove(); if (lastFocus && document.contains(lastFocus)) lastFocus.focus(); } };
  C.toast = (msg) => { let t = document.querySelector('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); } t.textContent = msg; t.classList.add('show'); clearTimeout(C._tt); C._tt = setTimeout(() => t.classList.remove('show'), 2600); };

  // ------------------------------------------------------------------ the sketch control strip (mockup only)
  C.SCREENS = [
    ['Auth', [['#/setup', 'Setup (claim)'], ['#/login', 'Sign in'], ['#/invite', 'Accept invite'], ['#/reset', 'Reset password']]],
    ['Project', [['#/p/support-bot/runs', 'Runs'], ['#/p/support-bot/runs/' + D.FEATURED, 'Run trace'], ['#/p/support-bot/sessions', 'Sessions'], ['#/p/support-bot/sessions/conv_8f2a41d0c39e4b7aa1f3', 'Session detail'], ['#/p/support-bot/errors', 'Errors'], ['#/p/support-bot/usage', 'Usage']]],
    ['Later', [['#/p/support-bot/approvals', 'Approvals (G5)'], ['#/p/support-bot/budgets', 'Budgets (G4)'], ['#/p/support-bot/agents', 'Agents (G6)'], ['#/p/support-bot/evals', 'Evals (G7)']]],
    ['Admin', [['#/admin/projects', 'Projects'], ['#/admin/projects/support-bot', 'Project & keys'], ['#/admin/users', 'Users & invites'], ['#/admin/audit', 'Audit log'], ['#/admin/system', 'System']]],
  ];
  C.EXTRA_STATES = { runs: [['live-lost', 'live stream lost'], ['filtered-empty', 'no match for filters']], trace: [['running', 'run still running'], ['abandoned', 'abandoned run']], system: [['degraded', 'degraded'], ['backups-off', 'backups off']], usage: [['all-unpriced', 'all unpriced']], login: [['rate-limited', '429 rate limited'], ['expired', 'session expired']], users: [['last-admin', '409 last admin']], project: [['key-created', 'key just created']] };
  C.strip = (variant, screenKey) => {
    const m = C.mock(); const cur = '#' + C.route().raw;
    const exact = C.SCREENS.some(([, items]) => items.some(([h]) => h === location.hash)); // several entries can share a path (phase 4 content screens)
    const opts = C.SCREENS.map(([g, items]) => `<optgroup label="${g}">${items.map(([h, l]) => `<option value="${h}" ${(exact ? h === location.hash : h.split('?')[0] === cur) ? 'selected' : ''}>${l}</option>`).join('')}</optgroup>`).join('');
    const extra = C.EXTRA_STATES[screenKey] || [];
    const states = [['normal', 'normal'], ['empty', 'empty'], ['loading', 'loading'], ['error', 'error'], ...extra];
    const seg = (k, vals) => `<span class="sk-seg" role="group" aria-label="${k}">${vals.map(([v, l]) => `<button type="button" data-mock="${k}" data-val="${v}" aria-pressed="${m[k] === v}">${l}</button>`).join('')}</span>`;
    return `<div class="sk-strip" aria-label="Sketch controls (not part of the design)">
      <span class="sk-tag">Sketch ${variant}</span>
      <label class="sk-f"><span>Screen</span><select data-mock-screen>${opts}</select></label>
      <label class="sk-f"><span>State</span><select data-mock-sel="state">${states.map(([v, l]) => `<option value="${v}" ${m.state === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${C.stripExtra ? C.stripExtra(seg) : ''}
      ${seg('theme', [['light', 'Light'], ['dark', 'Dark']])}
      ${seg('role', [['admin', 'Admin'], ['member', 'Member'], ['local', 'Logins off']])}
      <label class="sk-f sk-check"><input type="checkbox" data-mock-later ${m.later !== '0' ? 'checked' : ''}><span>Later items</span></label>
    </div>`;
  };

  // ------------------------------------------------------------------ global event wiring
  C.actions = {};
  // the sketch strip is mockup chrome above the app: fixed drawers start below it (in the build they start at 0)
  C.rerender = () => { if (C.render) C.render(); const st = document.querySelector('.sk-strip'); document.documentElement.style.setProperty('--sk-top', (st ? st.offsetHeight : 0) + 'px'); };
  window.addEventListener('resize', () => { const st = document.querySelector('.sk-strip'); document.documentElement.style.setProperty('--sk-top', (st ? st.offsetHeight : 0) + 'px'); });
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-mock],[data-action],[data-href]');
    if (!t) return;
    if (t.dataset.mock) { C.setMock(t.dataset.mock, t.dataset.val); return; }
    if (t.dataset.href && !e.target.closest('a,button:not([data-href])')) { C.go(t.dataset.href); return; }
    const a = t.dataset.action;
    if (a === 'close-dialog') return C.closeDialog();
    if (a === 'copy') { const v = t.dataset.copy; (navigator.clipboard ? navigator.clipboard.writeText(v).catch(() => {}) : Promise.resolve()).finally(() => C.toast('Copied')); return; }
    if (a === 'retry') { C.setMock('state', 'normal'); return; }
    if (C.actions[a]) { e.preventDefault(); C.actions[a](t, e); }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-mock-screen]')) { const p = new URLSearchParams(location.search); p.delete('state'); history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : '') + t.value); C.rerender(); }
    else if (t.matches('[data-mock-sel]')) C.setMock(t.dataset.mockSel, t.value);
    else if (t.matches('[data-mock-later]')) C.setMock('later', t.checked ? '1' : '0');
    else if (t.dataset.change && C.actions[t.dataset.change]) C.actions[t.dataset.change](t, e);
  });
  document.addEventListener('input', (e) => { const t = e.target; if (t.dataset.input && C.actions[t.dataset.input]) C.actions[t.dataset.input](t, e); });
  document.addEventListener('submit', (e) => { const f = e.target; e.preventDefault(); if (f.dataset.submit && C.actions[f.dataset.submit]) C.actions[f.dataset.submit](f, e); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (document.querySelector('.dlg-backdrop')) return C.closeDialog(); if (C.onEscape) C.onEscape(); }
    if (e.key === 'Enter' && e.target.matches('tr[data-href],[role=row][data-href]')) C.go(e.target.dataset.href);
  });
  window.addEventListener('hashchange', () => { C.rerender(); const m = document.querySelector('main'); if (m) m.focus({ preventScroll: true }); });

  // live clock for running runs: update every [data-elapsed-from] once a second
  setInterval(() => {
    document.querySelectorAll('[data-elapsed-from]').forEach((el) => { el.textContent = C.dur(D.nowMs() - Number(el.dataset.elapsedFrom)); });
    document.querySelectorAll('[data-ago-from]').forEach((el) => { el.textContent = `updated ${Math.max(1, Math.round((Date.now() - Number(el.dataset.agoFrom)) / 1000))} s ago`; });
  }, 1000);
})();
