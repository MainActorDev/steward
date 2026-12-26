/* Stage S0 of steward serve (plan 20261225T235403Z §11) for sketch A, two variants behind the strip's Serve switch
 * (?v10=a|b; empty = off, so every earlier phase renders unchanged). ?v10 without ?v9 draws on phase 9's pick (A),
 * whose serve keys this round extends.
 *   A "Inline": the project keys table gains "Spend this month" and "Limits" columns; a key at a limit shows its pill
 *      in the Status cell; admins get "Edit limits" in the row's action cell; the run page shows the caller as a stat.
 *   B "Key panel": the keys table gains "Spend this month" only; a serve key row opens a side panel (the run peek
 *      grammar) holding spend, the limit state, the limits and "Edit limits"; the run page names the caller in the
 *      line under its title.
 * Both: Runs "Caller" column + caller filter, the Edit limits dialog (admin only) with its validation and
 * 409 KEY_REVOKED states, the revoked serve key. Extras E1-E3 behind ?x10= (spark, copylink, usagecol), all off by
 * default. Sample data only ADDS rows and fields (earlier phases' data is untouched). */
(function () {
  'use strict';
  const D = window.SK, C = window.SKC, B = window.SKB;
  const e = C.esc; const st = () => C.state();
  const q = () => new URLSearchParams(location.search);
  const ON = () => ['a', 'b'].includes(q().get('v10'));
  const V = () => (q().get('v10') === 'b' ? 'b' : 'a');
  const X = (k) => (q().get('x10') || '').split(',').includes(k);
  // phase 9's serve keys exist only under ?v9: with ?v10 on and no ?v9, use phase 9's pick (A)
  const baseMock = C.mock;
  C.mock = () => { const o = baseMock(); if (ON() && !q().get('v9')) o.v9 = 'a'; return o; };
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const ago = (ms) => iso(D.NOW - ms);
  const usd2 = (v) => '$' + Number(v).toFixed(2);
  const PERIOD_END = '1 Jan 2027';

  // ------------------------------------------------------------------ sample data (support-bot, December 2026 UTC)
  // Serve spend this month: 16.42 + 5.02 + 1.36 + 3.18 = $25.98, inside the project's Steward spend ($41.28, phase 5).
  const KEYS = [
    { id: 'c7e2a90d14b6f358', label: 'serve (production)', mine: true, revoked: null, last: ago(40_000), by: 'Ana Lima', at: ago(2 * DAY), spent: 16.42, soft: 15, hard: 20, rpm: 60, conc: 4, state: 'soft' },
    { id: '9b41d6e0a2c7f835', label: 'serve (nightly)', mine: true, revoked: null, last: ago(5 * HOUR), by: 'Ben Okafor', at: ago(20 * DAY), spent: 5.02, soft: null, hard: 5, rpm: 10, conc: 2, state: 'hard' },
    { id: 'a3f9e1c07b5d2864', label: 'serve (staging)', spent: 1.36, soft: null, hard: null, rpm: null, conc: null, state: 'none' },
    { id: '5e8d2c41f0a7b396', label: 'serve (old)', revokedKey: true, spent: 3.18, soft: null, hard: 20, rpm: 60, conc: null, state: 'ok' },
  ];
  const keyById = (id) => KEYS.find((k) => k.id === id);
  const SPARK = { c7e2a90d14b6f358: [0.2, 0.4, 0.5, 0.9, 1.1, 0.7, 1.4, 1.2, 1.8, 2.1, 1.9, 2.3, 1.6, 0.3], '9b41d6e0a2c7f835': [0.3, 0.3, 0.4, 0.3, 0.5, 0.4, 0.4, 0.3, 0.4, 0.5, 0.4, 0.42, 0, 0], a3f9e1c07b5d2864: [0, 0.1, 0, 0.05, 0.1, 0.1, 0, 0.08, 0.1, 0.12, 0.09, 0.05, 0.03, 0], '5e8d2c41f0a7b396': [0.3, 0.4, 0.3, 0.3, 0.4, 0.3, 0.3, 0.3, 0.3, 0.28, 0, 0, 0, 0] };
  // the plan's summary string: "$20 / month · 60 runs/min · 4 at once" or "No limits" (whole dollars drop the cents)
  const lim$ = (v) => (Number.isInteger(v) ? `$${v}` : usd2(v));
  const limitsParts = (k) => {
    const money = k.hard !== null ? `${lim$(k.hard)} / month` : k.soft !== null ? `${lim$(k.soft)} / month (alert only)` : '';
    const rate = [k.rpm !== null ? `${k.rpm} runs/min` : '', k.conc !== null ? `${k.conc} at once` : ''].filter(Boolean).join(' · ');
    return [money, rate].filter(Boolean);
  };
  const limitsSummary = (k) => limitsParts(k).join(' · ') || 'No limits';
  // the dialog states draw the key a state names; a race state draws production revoked while the dialog was open
  const stateKey = () => ({ 'sv-edit-empty': 'a3f9e1c07b5d2864' }[st()] || 'c7e2a90d14b6f358');

  // ------------------------------------------------------------------ runs: caller per run (deterministic)
  const callerOf = (r) => {
    if (!r || r.otlp) return null;
    if (r.featured) return KEYS[0];
    const i = D.runs.indexOf(r); if (i < 0) return null;
    const age = D.NOW - Date.parse(r.started_at);
    if (age > DAY && i % 6 === 3) return KEYS[3];
    if (i % 4 === 0) return KEYS[0]; if (i % 7 === 2 && age > 5 * HOUR) return KEYS[1]; if (i % 9 === 5) return KEYS[2];
    return null;
  };
  const callerCell = (r) => { const k = callerOf(r); return `<td class="sv-c-caller">${k ? `<span class="trunc" title="serve key ${e(k.label)} (${k.id})">${e(k.label)}</span>` : '<span class="muted" title="no serve key: the app ran it itself">—</span>'}</td>`; };
  const baseHead = B.runsHead;
  B.runsHead = () => { const h = baseHead(); if (!ON()) return h; return h.replace(/(<th scope="col" class="ag-c-ver">Version<\/th>|<th scope="col">Agent<\/th>)(?![\s\S]*ag-c-ver)/, '$1<th scope="col" class="sv-c-caller">Caller</th>'); };
  const baseCells = B.runRowCells;
  B.runRowCells = (r) => { const h = baseCells(r); if (!ON()) return h; return /<td class="ag-c-ver">/.test(h) ? h.replace(/(<td class="ag-c-ver">[\s\S]*?<\/td>)/, `$1${callerCell(r)}`) : h.replace(/(<td class="c-agent">[\s\S]*?<\/td>)/, `$1${callerCell(r)}`); };
  const baseFilters = B.filters;
  B.filters = () => ({ ...baseFilters(), caller: ON() ? C.route().query.get('caller') || '' : '' });
  const baseFiltered = B.filteredRuns;
  B.filteredRuns = () => { const all = baseFiltered(); const f = B.filters(); if (!ON() || !f.caller) return all; return all.filter((r) => { const k = callerOf(r); return k && k.id === f.caller; }); };
  const baseChips = B.statusChips;
  B.statusChips = () => {
    let h = baseChips(); if (!ON()) return h; const f = B.filters();
    const sel = `<label class="select-wrap sv-caller-f"><span class="sr">Caller</span><select data-change="sv-caller" aria-label="Caller"><option value="">Any caller</option>${KEYS.map((k) => `<option value="${k.id}" ${f.caller === k.id ? 'selected' : ''}>${e(k.label)}${k.revokedKey ? ' · revoked' : ''}</option>`).join('')}</select>${C.icon('down', 14, 'select-chev')}</label>`;
    // right after the Agent (and Version) select, before the evals toggle and Clear all
    const anchor = h.indexOf('aria-label="Version"') >= 0 ? h.indexOf('aria-label="Version"') : h.indexOf('aria-label="Agent"');
    const end = h.indexOf('</label>', anchor) + '</label>'.length; h = h.slice(0, end) + sel + h.slice(end);
    if (/data-action="filter-clear(-v)?"/.test(h)) h = h.replace(/data-action="filter-clear(-v)?"/, 'data-action="sv-clear"');
    else if (f.caller) { const i = h.lastIndexOf('</div>'); h = h.slice(0, i) + '<button class="btn btn-ghost btn-sm" data-action="sv-clear">Clear all</button>' + h.slice(i); }
    return h;
  };
  const baseRunning = B.running;
  B.running = () => { const all = baseRunning(); const f = B.filters(); if (!ON() || !f.caller) return all; return all.filter((r) => { const k = callerOf(r); return k && k.id === f.caller; }); };
  C.actions['sv-caller'] = (t) => C.go(C.withQuery({ caller: t.value || null, cursor: null }));
  C.actions['sv-clear'] = () => C.go(C.withQuery({ status: null, agent: null, ver: null, q: null, caller: null, cursor: null }));

  // ------------------------------------------------------------------ run page: the caller
  const baseStats = B.traceHeaderStats;
  B.traceHeaderStats = (run, rows) => {
    const s = baseStats(run, rows); if (!ON() || V() !== 'a') return s; const k = callerOf(run);
    const i = s.findIndex(([n]) => n === 'Version'); const j = i >= 0 ? i : s.findIndex(([n]) => n === 'Agent' || n === 'Source');
    s.splice(j + 1, 0, ['Caller', k ? `<span class="trunc" title="serve key ${e(k.label)} (${k.id})">${e(k.label)}</span>` : '<span class="muted" title="no serve key: the app ran it itself">—</span>']);
    return s;
  };

  // ------------------------------------------------------------------ keys table
  const statePill = (k, full) => {
    if (k.revokedKey) return null;
    if (k.state === 'hard') return full ? `<span class="sv-hard">${C.pill('failed', 'Hard limit reached')}<span class="small muted">runs refused until ${PERIOD_END}</span></span>` : C.pill('failed', 'Hard limit reached');
    if (k.state === 'soft') return C.pill('warn', 'Over soft limit');
    return null;
  };
  const spendCell = (k) => {
    const sp = X('spark') ? spark(SPARK[k.id]) : '';
    return `<td class="num sv-c-spend"><span class="sv-spend">${sp}<span class="mono">${C.usd(k.spent)}</span></span></td>`;
  };
  const spark = (vals) => { const w = 56, h = 16, mx = Math.max(...vals) || 1; const pts = vals.map((v, i) => `${(i * w / (vals.length - 1)).toFixed(1)},${(h - 1 - v / mx * (h - 2)).toFixed(1)}`).join(' '); return `<svg class="sv-spark sv-extra" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}"/></svg>`; };
  const editBtn = (k) => (k.revokedKey ? `<button class="btn btn-ghost btn-sm" disabled title="A revoked key's limits can't be changed">Edit limits</button>` : `<button class="btn btn-ghost btn-sm" data-action="sv-edit" data-key="${k.id}">Edit limits</button>`);
  const copyLink = (k) => (X('copylink') && !k.revokedKey ? `<button class="btn btn-ghost btn-sm sv-extra" data-action="sv-copylink" data-key="${k.id}">Copy runs link</button>` : '');
  C.actions['sv-copylink'] = () => C.toast('Link to Runs filtered by this caller copied');
  const NEW_ROWS = () => KEYS.filter((k) => k.mine).map((k) => `<tr class="rc-serve"><td class="c-name"><span class="trunc" title="${e(k.label)}">${e(k.label)}</span></td><td><span class="mono">${k.id}</span></td><td class="mono small">serve</td><td>${C.pill('active')}</td><td>${C.rel(k.last)}</td><td><span class="muted small">last checked ${C.rel(k.last)}</span></td><td class="small"><span class="trunc">${e(k.by)}</span> · ${C.rel(k.at)}</td>${C.isAdmin() ? `<td class="c-act"><button class="btn btn-ghost btn-sm t-danger" data-action="revoke-key" data-key="${k.id}" data-label="${e(k.label)}">Revoke</button></td>` : ''}</tr>`).join('');
  const baseKeys = B.keysTable;
  B.keysTable = (p) => {
    let h = baseKeys(p); if (!ON() || !h.includes('<tbody>') || p.id !== 'support-bot') return h;
    // the two new serve keys go above phase 9's serve rows (newest first within the serve keys)
    const firstServe = h.indexOf('<tr class="rc-serve">'); h = h.slice(0, firstServe) + NEW_ROWS() + h.slice(firstServe);
    const a = V() === 'a';
    h = h.replace('<th scope="col">Status</th>', '<th scope="col">Status</th><th scope="col" class="num sv-c-spend">Spend this month</th>').replace('<th scope="col">Ingest health</th>', '<th scope="col" class="sv-c-health">Ingest health</th>');
    h = h.replace(/<tr( class="rc-serve")?>([\s\S]*?)<\/tr>/g, (m, cls, inner) => {
      const cells = inner.match(/<td[\s\S]*?<\/td>/g); if (!cells) return m;
      const id = (cells[1].match(/[0-9a-f]{16}/) || [])[0]; const k = keyById(id);
      cells[5] = cells[5].replace(/^<td( class="[^"]*")?>([\s\S]*)<\/td>$/, (mm, kls, body) => `<td class="sv-c-health"><span class="trunc" title="${e(body.replace(/<[^>]+>/g, ''))}">${body}</span></td>`);
      if (!k) { cells.splice(4, 0, '<td class="num sv-c-spend"><span class="muted" title="only serve keys have their own spend">—</span></td>'); return `<tr${cls || ''}>${cells.join('')}</tr>`; }
      const pill = statePill(k, a); if (pill) cells[3] = `<td class="sv-c-status">${pill}</td>`;
      if (a) cells[0] = `<td class="c-name sv-c-label"><span class="trunc" title="${e(k.label)}">${e(k.label)}</span><span class="small sv-lim" title="Limits: ${e(limitsSummary(k))}">${(limitsParts(k).length ? limitsParts(k) : ['No limits']).map((x, i) => `<span class="trunc">${e(x)}</span>`).join('')}</span></td>`;
      cells.splice(4, 0, spendCell(k));
      if (C.isAdmin()) { const last = cells.length - 1; cells[last] = cells[last].replace('<td class="c-act">', '<td class="c-act">' + (a ? '<span class="sv-acts">' + editBtn(k) + copyLink(k) : copyLink(k))).replace(/<\/td>$/, a ? '</span></td>' : '</td>'); }
      const open = V() === 'b' ? ` tabindex="0" data-action="sv-open" data-key="${k.id}" ${C.route().query.get('key') === k.id ? 'aria-selected="true"' : ''}` : '';
      return `<tr class="rc-serve sv-row"${open}>${cells.join('')}</tr>`;
    });
    if (V() === 'b') h = h.replace('<table class="tbl">', '<table class="tbl tbl-click sv-keys">');
    else h = h.replace('<table class="tbl">', '<table class="tbl sv-keys sv-keys-a">');
    return h + (V() === 'b' ? '<p class="muted small sv-hint">Select a serve key to see its limits.</p>' : '<p class="muted small sv-hint">Spend this month (UTC) counts the runs each serve key started. A key at its hard limit gets new runs refused until the month ends.</p>');
  };
  C.actions['sv-open'] = (t) => { if (t.closest && t.closest('button')) return; C.go(C.withQuery({ key: t.dataset.key })); };
  C.actions['sv-close'] = () => C.go(C.withQuery({ key: null }));

  // ------------------------------------------------------------------ B: the key panel (run peek grammar)
  const panel = (k) => {
    const kv = (n, v) => `<div class="kv"><dt>${n}</dt><dd>${v}</dd></div>`;
    const lim = (v, f) => (v === null ? '<span class="muted">not set</span>' : f(v));
    const call = k.revokedKey ? `<div class="callout callout-info" role="status">${C.icon('info', 16)}<div><strong>Revoked ${e(ago(DAY).slice(0, 10))}</strong><p>Its spend stays counted for this month. A revoked key's limits can't be changed.</p></div></div>`
      : k.state === 'hard' ? `<div class="callout callout-danger" role="status">${C.icon('error', 16)}<div><strong>Hard limit reached — runs refused until ${PERIOD_END}</strong><p>${usd2(k.spent)} of ${usd2(k.hard)} this month. New runs with this key are refused; other callers are not affected.</p></div></div>`
        : k.state === 'soft' ? `<div class="callout callout-warning" role="status">${C.icon('warn', 16)}<div><strong>Over soft limit</strong><p>${usd2(k.spent)} of the ${usd2(k.soft)} soft limit this month: one alert was sent. Runs continue up to the hard limit.</p></div></div>` : '';
    const act = C.isAdmin() ? `<div class="row-gap a-drawer-act">${k.revokedKey ? `<button class="btn btn-secondary" disabled title="A revoked key's limits can't be changed">Edit limits</button>` : `<button class="btn btn-primary" data-action="sv-edit" data-key="${k.id}">Edit limits</button>`}${copyLink(k)}</div>` : '';
    return `<div class="a-drawer-scrim" data-action="sv-close"></div><aside class="a-drawer sv-panel" role="dialog" aria-modal="false" aria-label="Serve key ${e(k.label)}">
      <div class="detail-head"><div class="detail-title">${C.icon('key', 16)}<h2 class="trunc" title="${e(k.label)}">${e(k.label)}</h2></div><button class="btn btn-ghost btn-icon-sm" data-action="sv-close" aria-label="Close">${C.icon('x', 16)}</button></div>
      <div class="detail-body">${act}${call}
        <dl class="kvs">${kv('Key id', `<span class="mono">${k.id}</span>`)}${kv('Status', k.revokedKey ? C.pill('revoked', 'Revoked ' + ago(DAY).slice(0, 10)) : statePill(k, false) || C.pill('active'))}${kv('Spend this month', `<span class="mono">${C.usd(k.spent)}</span> <span class="muted small">December 2026 (UTC) · resets ${PERIOD_END}</span>`)}</dl>
        <h3 class="h-sec a-mt">Limits</h3>
        <dl class="kvs">${kv('Soft limit', lim(k.soft, (v) => `<span class="mono">${usd2(v)}</span> <span class="muted small">/ month</span>`))}${kv('Hard limit', lim(k.hard, (v) => `<span class="mono">${usd2(v)}</span> <span class="muted small">/ month</span>`))}${kv('Runs per minute', lim(k.rpm, (v) => String(v)))}${kv('Runs at once', lim(k.conc, (v) => String(v)))}</dl>
        ${k.state === 'none' && !k.revokedKey ? '<p class="muted small">No limits: this key is held only by the project\u2019s budget and steward serve\u2019s own caps.</p>' : ''}
      </div></aside>`;
  };

  // ------------------------------------------------------------------ the Edit limits dialog (admin only)
  const field = (id, label, val, unit, hint, err) => `<div class="field"><label for="${id}">${label}</label><div class="input-suffix"><input id="${id}" class="num" inputmode="decimal" value="${e(val)}" ${err ? `aria-invalid="true" aria-describedby="${id}-m"` : `aria-describedby="${id}-h"`}><span>${unit}</span></div>${err ? `<p class="field-msg" id="${id}-m">${C.icon('error', 12)}${e(err)}</p>` : `<p class="field-hint" id="${id}-h">${hint}</p>`}</div>`;
  const editDialog = (keyId, mode) => {
    const k = keyById(keyId) || KEYS[0]; const err = mode === 'err'; const race = mode === 'race'; const busy = mode === 'busy';
    const v = (x) => (x === null ? '' : String(x));
    const vals = err ? { soft: '25', hard: '20', rpm: '-5', conc: '2.5' } : { soft: v(k.soft), hard: v(k.hard), rpm: v(k.rpm), conc: v(k.conc) };
    const top = err ? `<div class="callout callout-danger" role="alert">${C.icon('error', 16)}<div><strong>Check the highlighted fields.</strong><p>Nothing was saved. <span class="mono small">400 VALIDATION</span></p></div></div>`
      : race ? `<div class="callout callout-warning" role="alert">${C.icon('warn', 16)}<div><strong>This key was revoked while the dialog was open.</strong><p>Nothing was saved: a revoked key's limits can't be changed. Its spend stays counted for this month. <span class="mono small">409 KEY_REVOKED</span></p></div></div>` : '';
    const dis = race ? 'disabled' : '';
    const body = `${top}<p class="muted">Applies to runs started with <strong>${e(k.label)}</strong> <span class="mono small">${k.id}</span>. The project's own budget still applies. Leave a field empty for no limit.</p><form id="sv-f" class="sv-form"><fieldset class="sv-fs" ${dis}><legend class="h-sub">Monthly spend (UTC)</legend><div class="sv-grid">${field('sv-soft', 'Soft limit', vals.soft, 'USD', 'One alert when this key\u2019s spend passes it.', err ? 'The soft limit must not be above the hard limit.' : '')}${field('sv-hard', 'Hard limit', vals.hard, 'USD', 'New runs with this key are refused above it until the month ends.', '')}</div></fieldset><fieldset class="sv-fs" ${dis}><legend class="h-sub">Rate</legend><div class="sv-grid">${field('sv-rpm', 'Runs per minute', vals.rpm, 'runs / min', 'More new runs get 429 RATE_LIMITED.', err ? 'Must be 1 or more.' : '')}${field('sv-conc', 'Runs at once', vals.conc, 'runs', 'More concurrent runs get 429 RATE_LIMITED.', err ? 'Must be a whole number.' : '')}</div></fieldset></form><p class="muted small">steward serve picks up a change within 60 s. Every change is in the audit log.</p>`;
    const foot = race ? '<button class="btn btn-primary" data-action="close-dialog">Close</button>' : `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-primary" data-action="sv-save" ${busy ? 'disabled aria-busy="true"' : ''}>${busy ? 'Saving…' : 'Save limits'}</button>`;
    C.dialog(`Edit limits: ${k.label}`, body, foot, { wide: true });
  };
  C.actions['sv-edit'] = (t) => editDialog(t.dataset.key, '');
  C.actions['sv-save'] = () => { C.closeDialog(); C.toast('Limits saved. steward serve picks them up within 60 s.'); };

  // ------------------------------------------------------------------ E3: "By caller" on the Usage page (extra)
  // follows the page's range like the other Usage tables: the five rows add up to the Cost KPI ($40.39)
  const byCaller = () => `<section class="sv-extra sv-usage"><h2 class="h-sec">By caller</h2><div class="table-wrap"><table class="tbl"><thead><tr><th scope="col">Caller</th><th scope="col" class="num">Runs</th><th scope="col" class="num">Cost</th></tr></thead><tbody>${KEYS.map((k) => `<tr><td><span class="trunc" title="${e(k.label)}">${e(k.label)}</span>${k.revokedKey ? ' <span class="muted small">revoked</span>' : ''}</td><td class="num">${C.num({ c7e2a90d14b6f358: 412, '9b41d6e0a2c7f835': 31, a3f9e1c07b5d2864: 57, '5e8d2c41f0a7b396': 96 }[k.id])}</td><td class="num">${C.usd(k.spent)}</td></tr>`).join('')}<tr><td class="muted">No caller</td><td class="num">1,204</td><td class="num">${C.usd(14.41)}</td></tr></tbody></table></div></section>`;

  // ------------------------------------------------------------------ page overrides (chained after phase 9's)
  const basePO = B.pageOverride;
  B.pageOverride = (key, pid, header, r, page) => {
    const x = basePO ? basePO(key, pid, header, r, page) : null; if (!ON()) return x; let out = x ?? page;
    if (key === 'project' && V() === 'b' && pid !== undefined) {
      const k = keyById(C.route().query.get('key') || ''); if (k && !['loading', 'error'].includes(st())) out += panel(k);
    }
    if (key === 'trace' && V() === 'b' && !['loading', 'error', 'empty'].includes(st())) {
      const run = B._run || B.runById(r.parts[3]); const ck = callerOf(run);
      const line = `<span class="sv-callerline small">Caller: ${ck ? `<strong title="serve key ${ck.id}">${e(ck.label)}</strong>` : '<span class="muted">none (the app ran it itself)</span>'}</span>`;
      out = out.replace(/(<div class="a-head-t">[\s\S]*?<\/h1>)/, `$1<div class="a-sub">${line}</div>`);
    }
    if (key === 'usage' && X('usagecol') && !['loading', 'error'].includes(st())) out = out.replace(/(<section><h2 class="h-sec">By agent<\/h2>[\s\S]*?<\/section>)(<\/div>)/, (m, a1, a2) => a1 + a2 + byCaller()); // a function: the table's "$16.42" would read as $1 in a replacement string
    return out === page && x === null ? null : out;
  };

  // ------------------------------------------------------------------ sketch strip: Serve switch, extras, states
  const baseStripExtra = C.stripExtra;
  C.stripExtra = (seg) => {
    const base = baseStripExtra ? baseStripExtra(seg) : ''; if (!ON()) return base;
    const on = (q().get('x10') || '').split(',').filter(Boolean);
    const chk = (k, l) => `<label class="sk-f sk-check"><input type="checkbox" data-x10="${k}" ${on.includes(k) ? 'checked' : ''}><span>${l}</span></label>`;
    const s10 = `<span class="sk-seg" role="group" aria-label="v10">${[['a', 'A inline'], ['b', 'B key panel']].map(([v, l]) => `<button type="button" data-sv10="${v}" aria-pressed="${V() === v}">${l}</button>`).join('')}</span>`;
    return base + `<span class="sk-f"><span>Serve</span>${s10}</span><span class="sk-f sk-x5"><span>Extras 10</span>${chk('spark', 'E1 spark')}${chk('copylink', 'E2 runs link')}${chk('usagecol', 'E3 by caller')}</span>`;
  };
  const setQ = (k, v) => { const p = q(); if (v) p.set(k, v); else p.delete(k); history.replaceState(null, '', location.pathname + '?' + p + location.hash); C.rerender(); setTimeout(openState, 0); };
  document.addEventListener('click', (ev) => { const t = ev.target.closest && ev.target.closest('[data-sv10]'); if (t) setQ('v10', t.dataset.sv10); }, true);
  document.addEventListener('change', (ev) => {
    const t = ev.target; if (!t.matches || !t.matches('[data-x10]')) return;
    const on = new Set((q().get('x10') || '').split(',').filter(Boolean)); if (t.checked) on.add(t.dataset.x10); else on.delete(t.dataset.x10);
    setQ('x10', [...on].join(','));
  });
  const MINE = { project: [['sv-edit', 'serve: dialog edit limits'], ['sv-edit-empty', 'serve: dialog, no limits yet'], ['sv-edit-err', 'serve: dialog validation errors'], ['sv-edit-race', 'serve: 409 KEY_REVOKED'], ['sv-edit-busy', 'serve: saving']] };
  const GROUP = ['Serve (S0)', [
    ['#/admin/projects/support-bot', 'Project keys: spend + limits'],
    ['#/p/support-bot/runs', 'Runs: Caller column + filter'],
    ['#/p/support-bot/runs?caller=c7e2a90d14b6f358', 'Runs: filtered by caller'],
    [`#/p/support-bot/runs/${(D.runs.find((r) => r.featured) || {}).run_id}`, 'Run page: caller'],
  ]];
  const BASE_STATES = Object.fromEntries(Object.entries(C.EXTRA_STATES).map(([k, v]) => [k, v.slice()]));
  const syncStrip = () => {
    const on = ON(); const i = C.SCREENS.indexOf(GROUP);
    if (on && i < 0) C.SCREENS.push(GROUP); if (!on && i >= 0) C.SCREENS.splice(i, 1);
    for (const k of Object.keys(MINE)) { const cur = (C.EXTRA_STATES[k] || []).filter(([v]) => !v.startsWith('sv-')); if (on) C.EXTRA_STATES[k] = [...cur, ...MINE[k]]; else if (BASE_STATES[k]) C.EXTRA_STATES[k] = cur; else if (!cur.length) delete C.EXTRA_STATES[k]; else C.EXTRA_STATES[k] = cur; }
  };
  syncStrip();
  function openState() {
    const x = st(); const r = C.route(); if (!ON() || document.querySelector('.dlg-backdrop')) return;
    if (r.parts[0] === 'admin' && r.parts[1] === 'projects' && r.parts[2] === 'support-bot' && C.isAdmin()) {
      const mode = { 'sv-edit': '', 'sv-edit-empty': '', 'sv-edit-err': 'err', 'sv-edit-race': 'race', 'sv-edit-busy': 'busy' }[x];
      if (mode !== undefined) setTimeout(() => editDialog(stateKey(), mode), 0);
    }
  }
  window.addEventListener('hashchange', () => setTimeout(openState, 0));
  const setMock = C.setMock; C.setMock = (k, v) => { setMock(k, v); if (k === 'state') openState(); };
  setTimeout(openState, 0);
})();
