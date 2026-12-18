/* Variant B "Stone workbench": a top bar with the project as a breadcrumb switcher, a tab strip of the project's pages,
 * an "All projects" home, runs open as their own page, the trace is a resizable split (tree | detail), and admin pages
 * live in a Settings area with its own sub-navigation. A project's keys live in that project's Settings tab. */
(function () {
  'use strict';
  const D = window.SK, C = window.SKC, B = window.SKB;
  const e = C.esc;
  let switcherOpen = false, userOpen = false;
  let split = Number(localStorage.getItem('sk-b-split') || 58);

  const TABS = [['runs', 'Runs'], ['sessions', 'Sessions'], ['errors', 'Errors'], ['usage', 'Usage'], ['approvals', 'Approvals', 'G5'], ['budgets', 'Budgets', 'G4'], ['agents', 'Agents', 'G6'], ['evals', 'Evals', 'G7'], ['settings', 'Settings']];
  const SETTINGS = [['projects', 'Projects', 'projects'], ['users', 'Users', 'users'], ['audit', 'Audit log', 'audit'], ['system', 'System', 'system']];

  const screenKey = (r) => {
    if (['setup', 'login', 'invite', 'reset'].includes(r.parts[0])) return r.parts[0];
    if (!r.parts.length) return 'home';
    if (r.parts[0] === 'admin') return r.parts[1] === 'projects' && r.parts[2] ? 'project' : r.parts[1];
    if (r.parts[0] === 'p') return r.parts[2] === 'runs' && r.parts[3] ? 'trace' : r.parts[2] === 'sessions' && r.parts[3] ? 'session' : r.parts[2] === 'settings' ? 'project' : r.parts[2];
    return 'home';
  };

  // ------------------------------------------------------------------ chrome
  const topbar = (pid, inSettings) => {
    const p = pid ? B.projectById(pid) : null;
    const who = C.role() === 'local' ? 'local (logins off)' : C.role() === 'member' ? 'Chen Wei' : 'Ana Lima';
    return `<header class="b-top">
      <a class="b-brand" href="#/" aria-label="Steward Console, all projects">${C.icon('run', 18)}<span class="b-brand-t">Steward</span></a>
      <span class="b-slash" aria-hidden="true">/</span>
      <div class="b-switch">
        <button class="b-switch-btn" data-action="switcher" aria-haspopup="listbox" aria-expanded="${switcherOpen}">${inSettings ? '<span>Settings</span>' : p ? `<span class="trunc" title="${e(p.name)}">${e(p.name)}</span>` : '<span>All projects</span>'}${C.icon('down', 14)}</button>
        ${switcherOpen ? switcherPop(pid) : ''}
      </div>
      <div class="b-top-right">
        <a class="btn btn-ghost b-settings-link" href="#/admin/projects" ${inSettings ? 'aria-current="page"' : ''} aria-label="Settings">${C.icon('settings', 16)}<span class="b-hide-sm">Settings</span></a>
        <button class="btn btn-ghost btn-icon-sm" data-action="theme-toggle" aria-label="${C.mock().theme === 'dark' ? 'Light theme' : 'Dark theme'}">${C.icon(C.mock().theme === 'dark' ? 'sun' : 'moon', 16)}</button>
        <div class="b-user-wrap"><button class="b-user" data-action="user" aria-haspopup="menu" aria-expanded="${userOpen}" aria-label="Account: ${e(who)}"><span class="avatar" aria-hidden="true">${e(who[0].toUpperCase())}</span></button>${userOpen ? userMenu(who) : ''}</div>
      </div>
    </header>`;
  };
  const switcherPop = (pid) => `<div class="pop b-switch-pop" role="dialog" aria-label="Switch project"><label class="search">${C.icon('search', 14)}<input data-input="switch-filter" placeholder="Find a project" aria-label="Find a project"></label><a class="b-pop-all" href="#/" data-action="switch-pick">${C.icon('home', 14)}All projects</a><ul role="listbox" aria-label="Projects">${D.projects.map((p) => `<li role="option" aria-selected="${p.id === pid}" data-name="${e((p.name + ' ' + p.id).toLowerCase())}"><a href="#/p/${p.id}/runs" data-action="switch-pick"><span class="trunc">${e(p.name)}</span><span class="mono muted small trunc">${e(p.id)}</span>${p.id === pid ? C.icon('check', 14) : ''}</a></li>`).join('')}</ul></div>`;
  const userMenu = (who) => `<div class="pop b-user-pop" role="menu"><div class="b-user-head"><strong class="trunc">${e(who)}</strong><span class="muted small">${C.role() === 'member' ? 'Member' : 'Admin'}</span></div>${C.role() !== 'local' ? `<button class="menu-item" role="menuitem" data-action="change-password">Change password</button><button class="menu-item" role="menuitem" data-action="sign-out">${C.icon('logout', 14)} Sign out</button>` : '<p class="muted small menu-note">Logins are off: local mode, admin rights.</p>'}</div>`;
  const tabstrip = (pid, key) => {
    const cur = key === 'trace' ? 'runs' : key === 'session' ? 'sessions' : key === 'project' ? 'settings' : key;
    return `<nav class="b-tabs" aria-label="Project"><div class="b-tabs-in">${TABS.filter(([, , later]) => !later || C.showLater()).map(([slug, label, later], i, arr) => {
      const href = `#/p/${pid}/${slug}`;
      const sep = later && arr[i - 1] && !arr[i - 1][2] ? '<span class="b-tab-sep" aria-hidden="true"></span>' : '';
      return `${sep}<a class="b-tab ${later ? 'is-later' : ''}" href="${href}" ${cur === slug ? 'aria-current="page"' : ''}>${label}${later ? `<span class="later-tag" title="Arrives with ${later}">Later</span>` : ''}</a>`;
    }).join('')}</div></nav>`;
  };
  const head = (title, sub, actions = '') => `<div class="b-head"><div class="b-head-t"><h1>${title}</h1>${sub ? `<div class="b-sub">${sub}</div>` : ''}</div>${actions ? `<div class="b-head-act">${actions}</div>` : ''}</div>`;

  // ------------------------------------------------------------------ pages
  const homePage = () => {
    const st = C.state();
    let body;
    if (st === 'loading') body = C.skelBlock(5);
    else if (st === 'error') body = C.problem(C.DB_BUSY);
    else if (st === 'empty') body = C.empty('No projects yet', C.isAdmin() ? 'Create a project for each app that sends events. Its id is the <span class="mono">projectId</span> the app passes.' : 'An admin creates projects.', C.isAdmin() ? `<button class="btn btn-primary" data-action="new-project">${C.icon('plus', 14)}Create project</button>` : '');
    else body = `<div class="b-plist" role="list">${D.projects.map((p) => { const s = D.projectStats[p.id]; return `<a class="b-prow" role="listitem" href="#/p/${p.id}/runs"><span class="b-prow-name"><strong class="trunc" title="${e(p.name)}">${e(p.name)}</strong><span class="mono muted small trunc">${e(p.id)}</span></span><span class="b-prow-m"><span class="b-m-l">Runs 24 h</span><span class="b-num">${C.num(s.runs24h)}</span></span><span class="b-prow-m"><span class="b-m-l">Errors 24 h</span><span class="b-num ${s.errors24h ? 't-danger' : ''}">${s.errors24h}</span></span><span class="b-prow-m"><span class="b-m-l">Running</span><span class="b-num">${s.running}</span></span><span class="b-prow-m"><span class="b-m-l">Cost this month</span><span class="b-num">${s.costMtd === null ? '<span class="muted">—</span>' : C.usd(s.costMtd)}${s.unpricedMtd ? `<span class="unpriced-plus" title="${s.unpricedMtd} unpriced calls not included"> +${s.unpricedMtd} unpriced</span>` : ''}</span></span><span class="b-prow-m b-prow-last"><span class="b-m-l">Last event</span><span>${s.lastEvent ? C.rel(new Date(s.lastEvent).toISOString()) : '<span class="muted">never</span>'}</span></span></a>`; }).join('')}</div>`;
    return `<div class="b-page">${head('All projects', '<span class="muted">Pick a project to see its runs, sessions, errors and cost.</span>', C.isAdmin() ? `<button class="btn btn-secondary" data-action="new-project">${C.icon('plus', 14)}Create project</button>` : '')}${body}</div>`;
  };
  const runsPage = (pid) => {
    const st = C.state();
    const running = ['normal', 'live-lost', 'filtered-empty'].includes(st) ? B.running() : [];
    const live = st === 'loading' || st === 'error' ? '' : B.liveLine(st === 'live-lost');
    const runningBox = running.length ? `<section class="b-running" aria-labelledby="b-rn"><div class="b-running-h"><h2 id="b-rn" class="h-sec">${C.icon('running', 16)}Running now <span class="muted">${running.length}</span></h2>${live}</div><ul>${running.map((r) => `<li><a href="#/p/${pid}/runs/${r.run_id}"><span class="b-rn-agent trunc">${e(r.agent_id)}</span><span class="mono muted small b-rn-id">${e(C.mid(r.run_id, 4))}</span><span class="mono small trunc b-rn-now" title="current span">${e(r.current)}</span><span class="b-num" data-elapsed-from="${Date.parse(r.started_at)}">${C.dur(D.NOW - Date.parse(r.started_at))}</span><span class="b-num muted">hop ${r.hops}</span></a></li>`).join('')}</ul></section>` : '';
    return `<div class="b-page">${head('Runs', running.length ? '' : live)}${runningBox}${st === 'empty' ? '' : B.statusChips()}<div class="b-gap"></div>${B.runsTable((r) => `data-href="#/p/${pid}/runs/${r.run_id}" aria-label="Run ${r.run_id} by ${e(r.agent_id)}"`)}</div>`;
  };
  const tracePage = (pid, runId) => {
    const st = C.state(); const run = B.runById(runId);
    const back = `<a class="b-back" href="#/p/${pid}/runs">${C.icon('left', 14)}Runs</a>`;
    if (st === 'loading') return `<div class="b-page">${back}${head('Run', '')}${C.skelBlock(2)}<div class="b-gap"></div>${C.skelBlock(8)}</div>`;
    if (st === 'error') return `<div class="b-page">${back}${head('Run', '')}${C.problem({ status: 404, code: 'NOT_FOUND', title: 'This run is not here', detail: "This run doesn't exist in this project, or retention deleted its spans (this project keeps run details 365 days).", fix: 'Cost rows are kept longer: the run may still count in Usage.', requestId: 'req-51a0c3' })}</div>`;
    if (st === 'empty') return `<div class="b-page">${back}${head('Run', '')}${C.empty('No spans received for this run yet', 'The run is listed because its start event arrived; spans appear as their events arrive.')}</div>`;
    const rows = B.traceRows(B.collapsed); const sel = B.selectedSpan(rows);
    const stats = B.traceHeaderStats(run, rows).map(([k, v]) => `<div class="kpi"><span class="kpi-label">${k}</span><span class="kpi-value b-kv">${v}</span></div>`).join('');
    const tree = rows.rows.map(({ s, depth, hasKids }) => `<div class="b-tr ${sel && sel.span_id === s.span_id ? 'is-sel' : ''}" role="row" tabindex="${sel && sel.span_id === s.span_id ? 0 : -1}" data-span-row="${s.span_id}" data-parent="${s.parent_span_id || ''}" aria-level="${depth + 1}" ${hasKids ? `aria-expanded="${!B.collapsed.has(s.span_id)}"` : ''} aria-selected="${sel && sel.span_id === s.span_id}" data-action="span-select">
        <div role="gridcell" class="b-tr-name" style="padding-left:calc(${depth} * var(--sp-6) + var(--sp-4))">${hasKids ? `<button class="b-twisty" data-action="tree-toggle" data-span="${s.span_id}" tabindex="-1" aria-label="${B.collapsed.has(s.span_id) ? 'Expand' : 'Collapse'}">${C.icon(B.collapsed.has(s.span_id) ? 'right' : 'down', 12)}</button>` : '<span class="b-twisty-sp"></span>'}${B.kindDot(s)}<span class="b-tr-label"><span class="trunc ${s.kind === 'model' || s.kind === 'tool' ? 'mono' : ''}" title="${e(B.spanLabel(s))}">${e(B.spanLabel(s))}</span>${s.status !== 'ok' ? C.pill(s.status) : ''}</span><span class="b-tr-meta b-num">${s.ended_at ? C.dur(Date.parse(s.ended_at) - Date.parse(s.started_at)) : 'open'}${s.usage ? ` · ${s.usage.priced ? C.usd(s.usage.cost_usd) : '<span class="unpriced">unpriced</span>'}` : ''}</span></div>
        <div role="gridcell" class="b-tr-wf"><div class="wf-track">${B.bar(s, rows.t0, rows.total)}</div></div>
      </div>`).join('');
    return `<div class="b-page b-page-trace">${back}${head(`<span class="trunc">${e(run.agent_id)}</span>`, `<span class="mono muted">run ${e(C.mid(run.run_id, 6))}</span>${C.copyBtn(run.run_id, 'Copy run id')}<span class="mono muted">trace ${e(C.mid(D.TRACE, 6))}</span>${C.copyBtn(D.TRACE, 'Copy trace id')}${run.session_id ? `<a class="link small" href="#/p/${pid}/sessions/${e(run.session_id)}">session</a>` : ''}`, `<button class="btn btn-secondary" data-action="next-error">${C.icon('next', 14)}Next error</button>`)}${B.traceBanner()}
      <div class="kpis b-trace-kpis">${stats}</div>
      <div class="b-split" style="--split:${split}%">
        <section class="b-pane b-pane-tree" aria-label="Spans">
          <div class="b-tr b-tr-head" role="row"><div role="columnheader">Span <span class="muted small">· duration · cost</span></div><div role="columnheader" class="b-tr-wf">${B.axis(rows.total)}</div></div>
          <div role="treegrid" aria-label="Spans of this run" aria-readonly="true" class="b-tree">${tree}</div>
        </section>
        <div class="b-splitter" role="separator" aria-orientation="vertical" aria-label="Resize panes" aria-valuemin="35" aria-valuemax="75" aria-valuenow="${Math.round(split)}" tabindex="0" data-splitter></div>
        <section class="b-pane b-pane-detail" aria-label="Span details">${B.spanDetail(sel)}</section>
      </div></div>`;
  };
  const sessionsPage = (pid) => `<div class="b-page">${head('Sessions', '<span class="muted">Conversations and workflow runs, newest activity first</span>')}${B.sessionsTable((s) => `data-href="#/p/${pid}/sessions/${encodeURIComponent(s.session_id)}"`)}</div>`;
  const sessionPage = (pid, sid) => {
    const st = C.state(); const s = B.sessionById(decodeURIComponent(sid));
    const back = `<a class="b-back" href="#/p/${pid}/sessions">${C.icon('left', 14)}Sessions</a>`;
    if (st === 'loading') return `<div class="b-page">${back}${C.skelBlock(5)}</div>`;
    if (st === 'error') return `<div class="b-page">${back}${C.problem(C.DB_BUSY)}</div>`;
    const rs = st === 'empty' ? [] : B.sessionRuns(s);
    const k = (l, v) => `<div class="kpi"><span class="kpi-label">${l}</span><span class="kpi-value b-kv">${v}</span></div>`;
    return `<div class="b-page">${back}${head(`<span class="mono trunc" title="${e(s.session_id)}">${e(s.session_id)}</span>`, `${C.copyBtn(s.session_id, 'Copy session id')}<span class="muted">${C.abs(s.first_started_at)} → ${C.abs(s.last_started_at)}</span>`)}<div class="kpis">${k('Runs', s.runs)}${k('Errors', s.errors)}${k('Tokens', C.tok(s.tokens))}${k('Cost', C.costCell(s.cost_usd, s.unpriced))}</div>${rs.length ? `<div class="table-wrap"><table class="tbl tbl-click">${B.runsHead()}<tbody>${rs.map((r) => `<tr tabindex="0" data-href="#/p/${pid}/runs/${r.run_id}">${B.runRowCells(r)}</tr>`).join('')}</tbody></table></div>` : C.empty('No runs left in this session', 'Retention deleted their spans; cost rows still count in Usage.')}</div>`;
  };
  const usagePage = () => { const g = B.usageGate(); return `<div class="b-page">${head('Usage', '<span class="muted">Cost and tokens from model calls · UTC days</span>', B.rangeSeg())}${g || B.usageKpis() + B.usageChart() + `<h2 class="h-sec">By model</h2>${B.usageByModel()}<div class="b-gap-lg"></div><h2 class="h-sec">By agent</h2>${B.usageByAgent()}`}</div>`; };
  const projectSettingsPage = (pid, inSettings) => {
    const p = B.projectById(pid); const st = C.state();
    if (st === 'key-created') setTimeout(() => { const [b, a] = B.keyOnce(p.id); C.dialog('Key created', b, a, { wide: true }); }, 0);
    const back = inSettings ? `<a class="b-back" href="#/admin/projects">${C.icon('left', 14)}Projects</a>` : '';
    return `${back}${head(inSettings ? `<span class="trunc" title="${e(p.name)}">${e(p.name)}</span>` : 'Project settings', C.memberNote() || `<span class="mono muted">${e(p.id)}</span>`)}
      <section class="b-card"><div class="b-card-h"><h2 class="h-sec">Keys</h2>${C.isAdmin() && st !== 'empty' ? `<button class="btn btn-primary" data-action="new-key" data-project="${e(p.id)}">${C.icon('plus', 14)}Create key</button>` : ''}</div>${B.keysTable(p)}</section>
      ${st === 'loading' || st === 'error' ? '' : `<section class="b-card"><h2 class="h-sec">Connect an app</h2>${B.connectBlock(p)}</section><section class="b-card"><h2 class="h-sec">General</h2>${B.projectSettings(p)}</section>${B.laterProjectBits() ? `<section class="b-card b-card-plain">${B.laterProjectBits()}</section>` : ''}${B.dangerZone(p)}`}`;
  };
  const settingsShell = (key, inner) => `<div class="b-settings"><nav class="b-subnav" aria-label="Settings">${SETTINGS.map(([slug, label, ic]) => `<a href="#/admin/${slug}" ${key === slug || (slug === 'projects' && key === 'project') ? 'aria-current="page"' : ''}>${C.icon(ic, 16)}<span>${label}</span></a>`).join('')}</nav><div class="b-settings-body">${inner}</div></div>`;
  const settingsPage = (key, r) => {
    let inner;
    if (key === 'projects') inner = head('Projects', C.memberNote(), C.isAdmin() ? `<button class="btn btn-primary" data-action="new-project">${C.icon('plus', 14)}Create project</button>` : '') + B.projectsTable((p) => `#/admin/projects/${p.id}`);
    else if (key === 'project') inner = projectSettingsPage(r.parts[2], true);
    else if (key === 'users') inner = head('Users', C.memberNote() || '<span class="muted">Admins manage projects, keys and users. Members view everything.</span>', C.isAdmin() && C.role() !== 'local' ? `<button class="btn btn-secondary" data-action="revoke-all">Sign everyone out</button><button class="btn btn-primary" data-action="new-user">${C.icon('plus', 14)}Add user</button>` : '') + B.usersTable();
    else if (key === 'audit') inner = head('Audit log', '<span class="muted">Changes to users, keys and projects. Sign-ins are kept separately for 90 days.</span>') + B.auditTable();
    else inner = head('System', C.memberNote() || '<span class="muted">Health of this Console: ingest, jobs, backups and storage</span>', `<span class="muted small">checked ${C.rel(new Date(D.NOW - 10_000).toISOString())}</span>`) + B.system();
    return `<div class="b-page b-page-settings">${settingsShell(key, inner)}</div>`;
  };

  // ------------------------------------------------------------------ render
  C.render = () => {
    const r = C.route(); const m = C.mock();
    document.documentElement.dataset.theme = m.theme;
    const key = screenKey(r);
    const strip = C.strip('B · top bar + project-first', key === 'project' ? 'project' : key);
    if (['setup', 'login', 'invite', 'reset'].includes(key)) { document.getElementById('app').innerHTML = strip + B.auth(key); return; }
    const inSettings = r.parts[0] === 'admin';
    const pid = r.parts[0] === 'p' ? r.parts[1] : null;
    let page;
    if (key === 'home') page = homePage();
    else if (inSettings) page = settingsPage(key, r);
    else if (key === 'runs') page = runsPage(pid);
    else if (key === 'trace') page = tracePage(pid, r.parts[3]);
    else if (key === 'sessions') page = sessionsPage(pid);
    else if (key === 'session') page = sessionPage(pid, r.parts[3]);
    else if (key === 'errors') page = `<div class="b-page">${head('Errors', '<span class="muted">Failed spans grouped by error code · last 24 h</span>')}${B.errorsTable()}</div>`;
    else if (key === 'usage') page = usagePage();
    else if (key === 'project') page = `<div class="b-page">${projectSettingsPage(pid, false)}</div>`;
    else if (B.LATER[key]) page = `<div class="b-page">${B.laterPage(key)}</div>`;
    else page = `<div class="b-page">${C.empty('This page does not exist', '', '<a class="btn btn-secondary" href="#/">All projects</a>')}</div>`;
    document.getElementById('app').innerHTML = strip + `<div class="b-shell">${topbar(pid, inSettings)}${pid ? tabstrip(pid, key) : ''}<main class="b-main" id="main" tabindex="-1">${page}</main></div>`;
  };

  // ------------------------------------------------------------------ actions
  const closePops = () => { switcherOpen = false; userOpen = false; };
  C.actions.switcher = () => { userOpen = false; switcherOpen = !switcherOpen; C.rerender(); if (switcherOpen) document.querySelector('.b-switch-pop input').focus(); };
  C.actions['switch-filter'] = (t) => { const q = t.value.toLowerCase(); document.querySelectorAll('.b-switch-pop li').forEach((li) => { li.hidden = !li.dataset.name.includes(q); }); };
  C.actions['switch-pick'] = (t) => { closePops(); C.go(t.getAttribute('href')); };
  C.actions.user = () => { switcherOpen = false; userOpen = !userOpen; C.rerender(); };
  C.actions['theme-toggle'] = () => { userOpen = false; C.setMock('theme', C.mock().theme === 'dark' ? 'light' : 'dark'); };
  C.onEscape = () => { if (switcherOpen || userOpen) { closePops(); C.rerender(); } };
  document.addEventListener('click', (ev) => { if ((switcherOpen || userOpen) && !ev.target.closest('.pop,[data-action=switcher],[data-action=user]')) { closePops(); C.rerender(); } }, true);
  // splitter: pointer drag and arrow keys (shadcn-vue Resizable / Reka Splitter in the build)
  document.addEventListener('pointerdown', (ev) => {
    const h = ev.target.closest('[data-splitter]'); if (!h) return;
    const box = h.parentElement.getBoundingClientRect(); h.setPointerCapture(ev.pointerId);
    const move = (m) => { split = Math.min(75, Math.max(35, ((m.clientX - box.left) / box.width) * 100)); h.parentElement.style.setProperty('--split', split + '%'); h.setAttribute('aria-valuenow', Math.round(split)); };
    const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); localStorage.setItem('sk-b-split', split); };
    h.addEventListener('pointermove', move); h.addEventListener('pointerup', up);
  });
  document.addEventListener('keydown', (ev) => {
    const h = ev.target.closest && ev.target.closest('[data-splitter]'); if (!h) return;
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { split = Math.min(75, Math.max(35, split + (ev.key === 'ArrowLeft' ? -2 : 2))); h.parentElement.style.setProperty('--split', split + '%'); h.setAttribute('aria-valuenow', Math.round(split)); localStorage.setItem('sk-b-split', split); ev.preventDefault(); }
  });
  C.rerender();
})();
