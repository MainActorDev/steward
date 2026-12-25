/* Variant A "Slate ledger": left sidebar with the project switcher on top, dense tables (32 px rows), runs open in a
 * right drawer first (peek), the trace is a treegrid with a waterfall column and a fixed right detail panel. */
(function () {
  'use strict';
  const D = window.SK, C = window.SKC, B = window.SKB;
  const e = C.esc;
  let navOpen = false, switcherOpen = false, userOpen = false;

  const NAV = [
    ['Monitor', [['runs', 'Runs', 'runs'], ['sessions', 'Sessions', 'sessions'], ['errors', 'Errors', 'errors'], ['usage', 'Usage', 'usage']]],
    ['Control', [['approvals', 'Approvals', 'approvals', 'G5'], ['budgets', 'Budgets', 'budgets', 'G4'], ['agents', 'Agents', 'agents', 'G6'], ['evals', 'Evals', 'evals', 'G7']]],
    ['Admin', [['admin/projects', 'Projects & keys', 'projects'], ['admin/users', 'Users', 'users'], ['admin/audit', 'Audit log', 'audit'], ['admin/system', 'System', 'system'], ['admin/prices', 'Model prices', 'usage']]],
  ];

  const pidOf = (r) => (r.parts[0] === 'p' ? r.parts[1] : localStorage.getItem('sk-a-pid') || 'support-bot');
  const screenKey = (r) => {
    if (['setup', 'login', 'invite', 'reset'].includes(r.parts[0])) return r.parts[0];
    if (r.parts[0] === 'admin') return r.parts[1] === 'projects' && r.parts[2] ? 'project' : r.parts[1];
    if (r.parts[0] === 'p') return r.parts[2] === 'runs' && r.parts[3] ? 'trace' : r.parts[2] === 'sessions' && r.parts[3] ? 'session' : r.parts[2];
    return 'runs';
  };

  // ------------------------------------------------------------------ shell
  const sidebar = (r, key, pid) => {
    const p = B.projectById(pid);
    const items = NAV.map(([group, list]) => {
      const vis = list.map((it) => (B.navItem ? B.navItem(it) : it)).filter(Boolean).filter(([, , , later]) => !later || C.showLater());
      if (!vis.length) return '';
      return `<div class="a-nav-group"><div class="a-nav-h">${group}</div>${vis.map(([slug, label, ic, later]) => {
        const href = slug.startsWith('admin') ? `#/${slug}` : `#/p/${pid}/${slug}`;
        const active = (slug === key) || (slug === 'runs' && key === 'trace') || (slug === 'sessions' && key === 'session') || (slug === 'admin/projects' && key === 'project') || slug === 'admin/' + key;
        return `<a class="a-nav-item ${later ? 'is-later' : ''}" href="${href}" ${active ? 'aria-current="page"' : ''}>${C.icon(ic, 16)}<span>${label}</span>${later ? `<span class="later-tag" title="Arrives with ${later}">Later</span>` : ''}${B.navBadge ? B.navBadge(slug) : ''}</a>`;
      }).join('')}</div>`;
    }).join('');
    const who = C.role() === 'local' ? 'local (logins off)' : C.role() === 'member' ? 'Chen Wei' : 'Ana Lima';
    const role = C.role() === 'member' ? 'Member' : 'Admin';
    return `<aside class="a-side ${navOpen ? 'open' : ''}" id="a-side" aria-label="Main">
      <div class="a-brand">${C.icon('run', 18)}<span>Steward Console</span><button class="btn btn-ghost btn-icon-sm a-only-narrow" data-action="nav-close" aria-label="Close menu">${C.icon('x', 16)}</button></div>
      <div class="a-switch">
        <button class="a-switch-btn" data-action="switcher" aria-haspopup="listbox" aria-expanded="${switcherOpen}" aria-label="Project: ${e(p.name)}"><span class="a-switch-txt"><span class="trunc">${e(p.name)}</span><span class="mono muted trunc">${e(p.id)}</span></span>${C.icon('down', 14)}</button>
        ${switcherOpen ? switcherPop(pid, key) : ''}
      </div>
      <nav class="a-nav">${items}</nav>
      <div class="a-foot">
        <button class="a-user" data-action="user" aria-haspopup="menu" aria-expanded="${userOpen}"><span class="avatar" aria-hidden="true">${e(who[0].toUpperCase())}</span><span class="a-user-txt"><span class="trunc">${e(who)}</span><span class="muted small">${role}</span></span>${C.icon('more', 16)}</button>
        ${userOpen ? userMenu() : ''}
      </div>
    </aside>`;
  };
  const switcherPop = (pid, key) => {
    const st = C.state();
    const list = key !== 'runs' && st === 'empty' ? [] : D.projects;
    return `<div class="pop a-switch-pop" role="dialog" aria-label="Switch project"><label class="search">${C.icon('search', 14)}<input data-input="switch-filter" placeholder="Find a project" aria-label="Find a project"></label><ul role="listbox" aria-label="Projects">${list.map((p) => `<li role="option" aria-selected="${p.id === pid}" data-name="${e((p.name + ' ' + p.id).toLowerCase())}"><a href="#/p/${p.id}/${['runs', 'sessions', 'errors', 'usage', 'approvals', 'budgets', 'agents', 'evals'].includes(key) ? key : 'runs'}" data-action="switch-pick"><span class="trunc">${e(p.name)}</span><span class="mono muted small trunc">${e(p.id)}</span>${p.id === pid ? C.icon('check', 14) : ''}</a></li>`).join('')}</ul>${C.isAdmin() ? `<a class="pop-foot" href="#/admin/projects" data-action="switch-pick">${C.icon('plus', 14)}Create or manage projects</a>` : ''}</div>`;
  };
  const userMenu = () => `<div class="pop a-user-pop" role="menu">${C.role() !== 'local' ? `<button class="menu-item" role="menuitem" data-action="change-password">Change password</button>` : '<p class="muted small menu-note">Logins are off: local mode, admin rights.</p>'}<button class="menu-item" role="menuitem" data-action="theme-toggle">${C.mock().theme === 'dark' ? 'Light theme' : 'Dark theme'}</button>${C.role() !== 'local' ? `<button class="menu-item" role="menuitem" data-action="sign-out">${C.icon('logout', 14)} Sign out</button>` : ''}</div>`;
  const topbar = (pid) => `<header class="a-top"><button class="btn btn-ghost btn-icon-sm" data-action="nav-open" aria-label="Open menu" aria-controls="a-side" aria-expanded="${navOpen}">${C.icon('menu', 18)}</button><span class="a-top-brand">${C.icon('run', 16)}</span><span class="a-top-proj trunc">${e(B.projectById(pid).name)}</span></header>`;
  const header = (title, sub, actions = '') => `<div class="a-head"><div class="a-head-t"><h1>${title}</h1>${sub ? `<div class="a-sub">${sub}</div>` : ''}</div>${actions ? `<div class="a-head-act">${actions}</div>` : ''}</div>`;

  // ------------------------------------------------------------------ pages
  const runsPage = (pid) => {
    const st = C.state(); const sel = C.route().query.get('run');
    const running = ['normal', 'live-lost', 'filtered-empty'].includes(st) ? B.running() : [];
    let body = B.runsTable((r) => `data-action="peek" data-run="${r.run_id}" aria-label="Run ${r.run_id} by ${e(r.agent_id)}"`);
    if (running.length && !['loading', 'error', 'empty'].includes(st)) {
      const runRows = running.map((r) => `<tr tabindex="0" data-action="peek" data-run="${r.run_id}" ${sel === r.run_id ? 'aria-selected="true"' : ''}>${B.runRowCells(r)}</tr>`).join('');
      body = body.replace('<tbody>', `<tbody class="a-group"><tr class="a-group-row"><th colspan="${B.runsCols || 9}" scope="rowgroup">${C.icon('running', 14)}Running now <span class="muted">(${running.length})</span> <span class="muted small">· ${running.map((r) => `${e(r.agent_id)}: ${e(r.current)}`).join(' · ')}</span></th></tr>${runRows}</tbody><tbody><tr class="a-group-row"><th colspan="${B.runsCols || 9}" scope="rowgroup">Finished</th></tr>`);
      if (!body.includes('<tbody>')) body = body.replace('No runs match', 'No finished runs match');
    }
    const live = st === 'loading' || st === 'error' ? '' : B.liveLine(st === 'live-lost');
    return header('Runs', live, '') + (st === 'empty' ? '' : B.statusChips()) + `<div class="a-gap"></div>` + body + (sel ? peek(sel, pid) : '');
  };
  const peek = (runId, pid) => {
    const r = D.runs.find((x) => x.run_id === runId); if (!r) return '';
    const isF = r.featured; const top = isF ? D.spans.filter((s) => s.status !== 'ok' || s.kind === 'run').slice(0, 5) : [];
    return `<div class="a-drawer-scrim" data-action="peek-close"></div><aside class="a-drawer" role="dialog" aria-modal="false" aria-label="Run ${e(r.run_id)}">
      <div class="detail-head"><div class="detail-title">${C.pill(r.status)}<h2 class="mono trunc">${e(C.mid(r.run_id, 6))}</h2></div><button class="btn btn-ghost btn-icon-sm" data-action="peek-close" aria-label="Close">${C.icon('x', 16)}</button></div>
      <div class="detail-body">
        <div class="row-gap a-drawer-act"><a class="btn btn-primary" href="#/p/${pid}/runs/${r.run_id}">Open trace</a>${C.copyBtn(r.run_id, 'Copy run id')}</div>
        ${r.status === 'abandoned' ? `<div class="callout callout-warning">${C.icon('abandoned', 16)}<div><strong>Abandoned</strong><p>No end received 24 h after the last event.</p></div></div>` : ''}
        <dl class="kvs">
          <div class="kv"><dt>Agent</dt><dd>${e(r.agent_id)}</dd></div>
          ${B.peekVersionKv ? B.peekVersionKv(r, pid) : ''}
          <div class="kv"><dt>Session</dt><dd>${r.session_id ? `<a class="link mono" href="#/p/${pid}/sessions/${e(r.session_id)}">${e(C.mid(r.session_id, 8))}</a>` : '—'}</dd></div>
          <div class="kv"><dt>Started</dt><dd>${C.abs(r.started_at)}</dd></div>
          <div class="kv"><dt>Duration</dt><dd>${r.ended_at ? C.dur(Date.parse(r.ended_at) - Date.parse(r.started_at)) : r.status === 'running' ? `<span data-elapsed-from="${Date.parse(r.started_at)}">${C.dur(D.NOW - Date.parse(r.started_at))}</span>` : 'no end'}</dd></div>
          <div class="kv"><dt>Model / tool calls</dt><dd>${r.model_calls} / ${r.tool_calls}</dd></div>
          <div class="kv"><dt>Tokens</dt><dd>${C.tok(r.tokens)}</dd></div>
          <div class="kv"><dt>Cost</dt><dd>${C.costCell(r.cost_usd, r.unpriced_calls)}</dd></div>
          ${r.error_code ? `<div class="kv"><dt>Error</dt><dd class="mono t-danger">${e(r.error_code)}</dd></div>` : ''}
          ${r.status === 'running' ? `<div class="kv"><dt>Now</dt><dd class="mono">${e(r.current)}</dd></div>` : ''}
        </dl>
        ${B.peekContentBox ? B.peekContentBox(r, pid) : ''}
        ${top.length ? `<h3 class="h-sec a-mt">Spans worth a look</h3><ul class="a-peek-list">${top.map((s) => `<li><a href="#/p/${pid}/runs/${r.run_id}?span=${s.span_id}">${B.kindDot(s)}<span class="trunc">${e(B.spanLabel(s))}</span>${s.status !== 'ok' ? C.pill(s.status) : '<span class="muted small">sub-run</span>'}</a></li>`).join('')}</ul>` : ''}
      </div></aside>`;
  };
  const tracePage = (pid, runId) => {
    const st = C.state(); const run = B.runById(runId);
    const crumbs = `<nav class="a-crumbs" aria-label="Breadcrumb"><a href="#/p/${pid}/runs">Runs</a>${C.icon('right', 12)}<span class="mono">${e(C.mid(run.run_id, 6))}</span></nav>`;
    if (st === 'loading') return crumbs + header('Run', '') + C.skelBlock(2) + '<div class="a-gap"></div>' + `<div class="table-wrap"><table class="tbl"><tbody>${C.skelRows(12, 6)}</tbody></table></div>`;
    if (st === 'error') return crumbs + header('Run', '') + C.problem({ status: 404, code: 'NOT_FOUND', title: 'This run is not here', detail: "This run doesn't exist in this project, or retention deleted its spans (this project keeps run details 365 days).", fix: 'Cost rows are kept longer: the run may still count in Usage.', requestId: 'req-51a0c3' });
    if (st === 'empty') return crumbs + header('Run', '') + C.empty('No spans received for this run yet', 'The run is listed because its start event arrived; spans appear as their events arrive.');
    const rows = B.traceRows(B.collapsed); const sel = B.selectedSpan(rows);
    const stats = B.traceHeaderStats(run, rows).map(([k, v]) => `<div class="a-stat"><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    const tr = rows.rows.map(({ s, depth, hasKids }) => `<div class="a-tg-row ${sel && sel.span_id === s.span_id ? 'is-sel' : ''} ${s.status !== 'ok' && s.status !== 'running' ? 'is-bad' : ''}" role="row" tabindex="${sel && sel.span_id === s.span_id ? 0 : -1}" data-span-row="${s.span_id}" data-parent="${s.parent_span_id || ''}" aria-level="${depth + 1}" ${hasKids ? `aria-expanded="${!B.collapsed.has(s.span_id)}"` : ''} aria-selected="${sel && sel.span_id === s.span_id}" data-action="span-select">
        <div role="gridcell" class="a-tg-name" style="padding-left:calc(${depth} * var(--sp-6) + var(--sp-4))">${hasKids ? `<button class="a-twisty" data-action="tree-toggle" data-span="${s.span_id}" tabindex="-1" aria-label="${B.collapsed.has(s.span_id) ? 'Expand' : 'Collapse'}">${C.icon(B.collapsed.has(s.span_id) ? 'right' : 'down', 12)}</button>` : '<span class="a-twisty-sp"></span>'}${B.kindDot(s)}<span class="trunc ${s.kind === 'model' || s.kind === 'tool' ? 'mono' : ''}" title="${e(B.spanLabel(s))}">${e(B.spanLabel(s))}</span>${s.kind === 'run' && s.parent_span_id ? '<span class="muted small">sub-run</span>' : ''}</div>
        <div role="gridcell" class="a-tg-st">${B.spanStatus(s)}</div>
        <div role="gridcell" class="num">${s.ended_at ? C.dur(Date.parse(s.ended_at) - Date.parse(s.started_at)) : '<span class="muted">open</span>'}</div>
        <div role="gridcell" class="num">${B.spanTokens(s) !== null ? C.tok(B.spanTokens(s)) : ''}</div>
        <div role="gridcell" class="num">${B.spanCost(s)}</div>
        <div role="gridcell" class="a-tg-wf"><div class="wf-track">${B.bar(s, rows.t0, rows.total)}</div></div>
      </div>`).join('');
    const detailOpen = C.route().query.get('span');
    return crumbs + header(`<span class="trunc">${e(run.agent_id)}</span>`, `<span class="mono muted">run ${e(C.mid(run.run_id, 6))}</span> ${C.copyBtn(run.run_id, 'Copy run id')} <span class="mono muted">trace ${e(C.mid(D.TRACE, 6))}</span> ${C.copyBtn(D.TRACE, 'Copy trace id')}`, `<button class="btn btn-secondary btn-sm" data-action="next-error">${C.icon('next', 14)}Next error</button>`) + B.traceBanner() +
      `<dl class="a-stats">${stats}</dl>
      <div class="a-trace ${detailOpen ? 'has-detail' : ''}">
        <div class="a-tg table-wrap" role="treegrid" aria-label="Spans of this run" aria-readonly="true">
          <div class="a-tg-row a-tg-head" role="row"><div role="columnheader">Span</div><div role="columnheader">Status</div><div role="columnheader" class="num">Duration</div><div role="columnheader" class="num">Tokens</div><div role="columnheader" class="num">Cost</div><div role="columnheader" class="a-tg-wf">${B.axis(rows.total)}</div></div>
          ${tr}
        </div>
        <aside class="a-detail" aria-label="Span details">${B.spanDetail(sel, { close: 'detail-close' })}</aside>
      </div>`;
  };
  const sessionsPage = (pid, sid) => {
    const body = B.sessionsTable((s) => `data-action="sess-peek" data-sess="${e(s.session_id)}"`);
    let drawer = '';
    if (sid && C.state() === 'normal') {
      const s = B.sessionById(sid); const rs = B.sessionRuns(s);
      drawer = `<div class="a-drawer-scrim" data-action="sess-close"></div><aside class="a-drawer a-drawer-wide" role="dialog" aria-label="Session"><div class="detail-head"><div class="detail-title">${C.icon('sessions', 16)}<h2 class="mono trunc" title="${e(s.session_id)}">${e(s.session_id)}</h2></div><button class="btn btn-ghost btn-icon-sm" data-action="sess-close" aria-label="Close">${C.icon('x', 16)}</button></div><div class="detail-body"><dl class="kvs"><div class="kv"><dt>Runs</dt><dd>${s.runs}</dd></div><div class="kv"><dt>Span</dt><dd>${C.abs(s.first_started_at)} → ${C.abs(s.last_started_at)}</dd></div><div class="kv"><dt>Tokens</dt><dd>${C.tok(s.tokens)}</dd></div><div class="kv"><dt>Cost</dt><dd>${C.costCell(s.cost_usd, s.unpriced)}</dd></div></dl>${B.sessionContentBox ? B.sessionContentBox(s, pid) : ''}<h3 class="h-sec a-mt">Runs in this session</h3><div class="table-wrap"><table class="tbl tbl-click"><thead><tr><th>Status</th><th>Started</th><th>Agent</th><th class="num">Cost</th></tr></thead><tbody>${rs.map((r) => `<tr tabindex="0" data-href="#/p/${pid}/runs/${r.run_id}"><td>${C.pill(r.status)}</td><td>${C.rel(r.started_at)}</td><td><span class="trunc">${e(r.agent_id)}</span></td><td class="num">${C.costCell(r.cost_usd, r.unpriced_calls)}</td></tr>`).join('')}</tbody></table></div></div></aside>`;
    }
    return header('Sessions', '<span class="muted">Conversations and workflow runs, newest activity first</span>') + body + drawer;
  };
  const usagePage = () => {
    const g = B.usageGate();
    return header('Usage', '<span class="muted">Cost and tokens from model calls · UTC days</span>', B.rangeSeg()) + (g || B.usageKpis() + B.usageChart() + `<div class="a-two"><section><h2 class="h-sec">By model</h2>${B.usageByModel()}</section><section><h2 class="h-sec">By agent</h2>${B.usageByAgent()}</section></div>`);
  };
  const projectsPage = () => header('Projects & keys', C.memberNote(), C.isAdmin() ? `<button class="btn btn-primary" data-action="new-project">${C.icon('plus', 14)}Create project</button>` : '') + B.projectsTable((p) => `#/admin/projects/${p.id}`);
  const projectPage = (id) => {
    const p = B.projectById(id); const st = C.state();
    const crumbs = `<nav class="a-crumbs" aria-label="Breadcrumb"><a href="#/admin/projects">Projects</a>${C.icon('right', 12)}<span class="mono">${e(p.id)}</span></nav>`;
    if (st === 'key-created') setTimeout(() => { const [b, a] = B.keyOnce(p.id); C.dialog('Key created', b, a, { wide: true }); }, 0);
    return crumbs + header(`<span class="trunc" title="${e(p.name)}">${e(p.name)}</span>`, C.memberNote() || `<span class="mono muted">${e(p.id)}</span>`, C.isAdmin() ? `<button class="btn btn-primary" data-action="new-key" data-project="${e(p.id)}">${C.icon('plus', 14)}Create key</button>` : '') +
      `<section class="a-sec"><h2 class="h-sec">Keys</h2>${B.keysTable(p)}</section>` +
      (st === 'loading' || st === 'error' ? '' : `<section class="a-sec"><h2 class="h-sec">Connect an app</h2>${B.connectBlock(p)}</section><section class="a-sec"><h2 class="h-sec">Settings</h2>${B.projectSettings(p)}</section>${B.projectContentSection ? B.projectContentSection(p) : ''}${B.laterProjectBits() ? `<section class="a-sec">${B.laterProjectBits()}</section>` : ''}<section class="a-sec">${B.dangerZone(p)}</section>`);
  };
  const usersPage = () => header('Users', C.memberNote() || '<span class="muted">Admins manage projects, keys and users. Members view everything.</span>', C.isAdmin() && C.role() !== 'local' ? `<button class="btn btn-secondary" data-action="revoke-all">Sign everyone out</button><button class="btn btn-primary" data-action="new-user">${C.icon('plus', 14)}Add user</button>` : '') + B.usersTable();
  const auditPage = () => header('Audit log', '<span class="muted">Changes to users, keys and projects. Sign-ins are kept separately for 90 days.</span>') + B.auditTable();
  const systemPage = () => header('System', C.memberNote() || '<span class="muted">Health of this Console: ingest, jobs, backups and storage</span>', `<span class="muted small">checked ${C.rel(new Date(D.NOW - 10_000).toISOString())}</span>`) + B.system();

  // ------------------------------------------------------------------ render
  C.render = () => {
    const r = C.route(); const m = C.mock();
    document.documentElement.dataset.theme = m.theme;
    if (!r.parts.length) { location.replace('#/p/support-bot/runs'); return; }
    const key = screenKey(r);
    const strip = C.strip('A · sidebar + dense tables', key);
    let html;
    if (['setup', 'login', 'invite', 'reset'].includes(key)) html = B.auth(key);
    else {
      const pid = pidOf(r); localStorage.setItem('sk-a-pid', pid);
      let page;
      if (key === 'runs') page = runsPage(pid);
      else if (key === 'trace') page = tracePage(pid, r.parts[3]);
      else if (key === 'sessions' || key === 'session') page = sessionsPage(pid, r.parts[3]);
      else if (key === 'errors') page = header('Errors', '<span class="muted">Failed spans grouped by error code · last 24 h</span>') + B.errorsTable();
      else if (key === 'usage') page = usagePage();
      else if (B.budgetsPage && key === 'budgets' && B.budgetsPage(pid, header)) page = B.budgetsPage(pid, header);
      else if (B.approvalsPage && key === 'approvals') page = B.approvalsPage(pid, header);
      else if (B.agentsPage && key === 'agents') page = B.agentsPage(pid, header, r);
      else if (B.evalsPage && key === 'evals') page = B.evalsPage(pid, header, r);
      else if (B.LATER[key]) page = header(B.LATER[key][0], '') + B.laterPage(key);
      else if (key === 'projects') page = projectsPage();
      else if (key === 'project') page = projectPage(r.parts[2]);
      else if (key === 'users') page = usersPage();
      else if (key === 'audit') page = auditPage();
      else if (key === 'system') page = systemPage();
      else page = header('Not found', '') + C.empty('This page does not exist', '', '<a class="btn btn-secondary" href="#/p/support-bot/runs">Go to runs</a>');
      if (B.pageOverride) page = B.pageOverride(key, pid, header, r, page) ?? page;
      html = `<div class="a-shell">${sidebar(r, key, pid)}${navOpen ? '<div class="a-side-scrim" data-action="nav-close"></div>' : ''}<div class="a-main">${topbar(pid)}<main class="a-content ${key === 'trace' ? 'is-wide' : ''}" tabindex="-1" id="main">${B.projectBanner && r.parts[0] === 'p' ? B.projectBanner(pid, key) : ''}${page}</main></div></div>`;
    }
    document.getElementById('app').innerHTML = strip + html;
  };

  // ------------------------------------------------------------------ actions
  const closePops = () => { switcherOpen = false; userOpen = false; };
  C.actions.switcher = () => { userOpen = false; switcherOpen = !switcherOpen; C.rerender(); if (switcherOpen) document.querySelector('.a-switch-pop input').focus(); };
  C.actions['switch-filter'] = (t) => { const q = t.value.toLowerCase(); document.querySelectorAll('.a-switch-pop li').forEach((li) => { li.hidden = !li.dataset.name.includes(q); }); };
  C.actions['switch-pick'] = (t) => { closePops(); navOpen = false; C.go(t.getAttribute('href')); };
  C.actions.user = () => { switcherOpen = false; userOpen = !userOpen; C.rerender(); };
  C.actions['theme-toggle'] = () => { userOpen = false; C.setMock('theme', C.mock().theme === 'dark' ? 'light' : 'dark'); };
  C.actions['nav-open'] = () => { navOpen = true; C.rerender(); document.querySelector('.a-side .a-nav-item')?.focus(); };
  C.actions['nav-close'] = () => { navOpen = false; C.rerender(); document.querySelector('[data-action=nav-open]')?.focus(); };
  C.actions.peek = (t) => { C.go(C.withQuery({ run: t.dataset.run })); setTimeout(() => document.querySelector('.a-drawer .btn-primary')?.focus(), 0); };
  C.actions['peek-close'] = () => C.go(C.withQuery({ run: null }));
  C.actions['sess-peek'] = (t) => C.go(`#/p/${C.route().parts[1]}/sessions/${encodeURIComponent(t.dataset.sess)}`);
  C.actions['sess-close'] = () => C.go(`#/p/${C.route().parts[1]}/sessions`);
  C.actions['detail-close'] = () => C.go(C.withQuery({ span: null }));
  C.onEscape = () => { if (switcherOpen || userOpen) { closePops(); C.rerender(); return; } if (navOpen) return C.actions['nav-close'](); const q = C.route().query; if (q.get('run')) return C.actions['peek-close'](); if (C.route().parts[2] === 'sessions' && C.route().parts[3]) return C.actions['sess-close'](); if (q.get('span')) return C.actions['detail-close'](); };
  document.addEventListener('click', (ev) => { if ((switcherOpen || userOpen) && !ev.target.closest('.pop,[data-action=switcher],[data-action=user]')) { closePops(); C.rerender(); } }, true);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.matches('tr[data-action=peek]')) C.actions.peek(ev.target); if (ev.key === 'Enter' && ev.target.matches('tr[data-action=sess-peek]')) C.actions['sess-peek'](ev.target); });
  C.rerender();
})();
