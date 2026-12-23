/* Phase 7 (stage 7.0) agent versions and aliases (G6) for sketch A, two variants behind the strip's Agents switch (?v7=a1|a2):
 *   A1 "Tabs + pages": agents list → agent page with tabs (Versions | Aliases | History); a version opens as its own page
 *      (breadcrumb) and "Compare with…" shows a unified diff on that page (GitHub's compare page grammar).
 *   A2 "One page + drawer": agents list → agent page as one scrolling page (aliases card on top, versions table below);
 *      a version, its diff and an alias's history open in a right drawer (the run peek's grammar).
 * Both: the create-version and move-alias dialogs, the runs list Version column + filter, the run page / peek version
 * line, the two audit rows, deep-link not-found. Designer extras are ticked in the strip (?x7=lastrun,copyjson,lastread,
 * promote,split,badge); none is accepted yet, so the default is none. Field names follow plan §6.4 and §11.1. */
(function () {
  'use strict';
  const D = window.SK, C = window.SKC, B = window.SKB;
  const e = C.esc; const st = () => C.state();
  C.v7 = () => (C.mock().v7 === 'a2' ? 'a2' : 'a1');
  const X = (k) => C.mock().x7.split(',').includes(k);
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const ago = (ms) => iso(D.NOW - ms);
  const me = () => (C.role() === 'local' ? 'local (logins off)' : 'Ana Lima');

  // ------------------------------------------------------------------ sample data (one story across every screen)
  const P7 = [
    'You are the support assistant for Acme Outdoor.',
    'Answer in the customer\'s language. Keep answers under 120 words.',
    '',
    '## Refunds',
    'Refunds are allowed within 30 days of delivery.',
    'Look up the order with lookup_order before you promise anything.',
    'Never issue a refund yourself; hand off to refund-agent.',
    '',
    '## Tone',
    'Be direct and kind. No emoji.',
    'If the customer is angry, acknowledge it once, then solve the problem.',
    '',
    '## Escalation',
    'Escalate to a person when the order is over $500 or the customer asks for one.',
  ].join('\n');
  const P6 = P7.replace('Answer in the customer\'s language. Keep answers under 120 words.', 'Answer in English. Keep answers short.')
    .replace('Look up the order with lookup_order before you promise anything.\n', '')
    .replace('If the customer is angry, acknowledge it once, then solve the problem.', 'If the customer is angry, apologise.');
  const P3 = P6.replace('## Tone', '## Tone\nGreet the customer by first name.');
  const P4 = P3.replace('Greet the customer by first name.', 'Greet the customer warmly, by first name, and thank them for writing.');
  const FAQ = (n, tag) => Array.from({ length: n }, (_, i) => `${tag}-${i + 1} ok.`).join('\n'); // short lines: 2,000+ of them stay under 32 KiB
  const P1 = 'You are the support assistant for Acme Outdoor.\n\n## Full returns FAQ\n' + FAQ(2050, 'Old');
  const P2 = 'You are the support assistant for Acme Outdoor.\n\n## Full returns FAQ (rewritten)\n' + FAQ(2140, 'New');
  const cfg = (prompt, tools, params, model = 'claude-sonnet-4-5') => ({ systemPrompt: prompt, model, tools, params });
  const T6 = ['search_kb', 'create_ticket', 'handoff'];
  const SB = [ // support-bot v1..v7 (newest last); v5 reverts v4, so v3 and v5 hold the same config
    { v: 1, by: 'Ana Lima', at: ago(27 * DAY), note: 'First import from the old bot', bytes: 28_400, sha: '0c4e91a2', c: cfg(P1, ['search_kb'], { temperature: 0.5 }) },
    { v: 2, by: 'Rui Costa', at: ago(20 * DAY + 2 * HOUR), note: 'Rewrite the FAQ section', bytes: 30_900, sha: '7d21f0b9', c: cfg(P2, ['search_kb'], { temperature: 0.5 }) },
    { v: 3, by: 'Ana Lima', at: ago(13 * DAY + 5 * HOUR), note: 'Move the FAQ into the search_kb tool', bytes: 3_640, sha: 'a93be6c1', c: cfg(P3, T6, { temperature: 0.3, max_output_tokens: 800 }) },
    { v: 4, by: 'Rui Costa', at: ago(9 * DAY), note: 'Try a warmer greeting', bytes: 3_690, sha: '4f0d2a77', c: cfg(P4, T6, { temperature: 0.3, max_output_tokens: 800 }) },
    { v: 5, by: 'Ana Lima', at: ago(8 * DAY + 3 * HOUR), note: 'Revert v4: the greeting confused repeat customers', bytes: 3_640, sha: 'a93be6c1', c: cfg(P3, T6, { temperature: 0.3, max_output_tokens: 800 }) },
    { v: 6, by: 'Ana Lima', at: ago(6 * DAY + 1 * HOUR), note: 'Drop the greeting line; shorter answers', bytes: 3_580, sha: 'e2b71c05', c: cfg(P6, T6, { temperature: 0.3, max_output_tokens: 800 }) },
    { v: 7, by: 'Ana Lima', at: ago(2 * HOUR + 10 * MIN), note: 'Answer in the customer\'s language; look up the order first', bytes: 4_120, sha: '9b4c11de', c: cfg(P7, [...T6, 'lookup_order'], { temperature: 0.2, max_output_tokens: 800, locale_fallback: 'en' }) },
  ];
  const SB_MOVES = { // newest first; the first move of an alias reads "created → vN"
    prod: [
      { from: 6, to: 7, by: 'Ana Lima', at: ago(2 * HOUR) },
      { from: 7, to: 6, by: 'Rui Costa', at: ago(1 * DAY + 4 * HOUR) },
      { from: 6, to: 7, by: 'Ana Lima', at: ago(1 * DAY + 6 * HOUR) },
      { from: 5, to: 6, by: 'Ana Lima', at: ago(6 * DAY) },
      { from: 3, to: 5, by: 'Ana Lima', at: ago(8 * DAY + 2 * HOUR) },
      { from: 2, to: 3, by: 'Rui Costa', at: ago(13 * DAY) },
      { from: 1, to: 2, by: 'Ana Lima', at: ago(20 * DAY) },
      { from: null, to: 1, by: 'Ana Lima', at: ago(27 * DAY) },
    ],
    staging: [
      { from: 6, to: 7, by: 'Ana Lima', at: ago(2 * HOUR + 8 * MIN) },
      { from: 4, to: 6, by: 'Ana Lima', at: ago(6 * DAY + 1 * HOUR) },
      { from: 3, to: 4, by: 'Rui Costa', at: ago(9 * DAY) },
      { from: null, to: 3, by: 'Rui Costa', at: ago(13 * DAY + 4 * HOUR) },
    ],
  };
  // refund-agent is the featured run's agent (sketch A's data): its runs carry v3, older ones v2, one the fallback config
  const RA = [
    { v: 1, by: 'Rui Costa', at: ago(16 * DAY), note: 'First version', bytes: 2_210, sha: '51aa0e3f', c: cfg('You issue refunds for Acme Outdoor.\nCheck the order before refunding.', ['lookup_order', 'issue_refund'], { temperature: 0 }) },
    { v: 2, by: 'Rui Costa', at: ago(5 * DAY), note: 'Ask for a reason before refunding', bytes: 2_480, sha: '0e7c4d12', c: cfg('You issue refunds for Acme Outdoor.\nCheck the order before refunding.\nAsk for a reason first.', ['lookup_order', 'issue_refund'], { temperature: 0 }) },
    { v: 3, by: 'Ana Lima', at: ago(3 * HOUR + 20 * MIN), note: 'Summarise long threads first', bytes: 2_730, sha: 'c4f9e810', c: cfg('You issue refunds for Acme Outdoor.\nCheck the order before refunding.\nAsk for a reason first.\nSummarise long threads with summarizer first.', ['lookup_order', 'issue_refund', 'send_email'], { temperature: 0 }) },
  ];
  const RA_MOVES = { prod: [{ from: 2, to: 3, by: 'Ana Lima', at: ago(3 * HOUR) }, { from: 1, to: 2, by: 'Rui Costa', at: ago(5 * DAY) }, { from: null, to: 1, by: 'Rui Costa', at: ago(16 * DAY) }], staging: [{ from: 2, to: 3, by: 'Ana Lima', at: ago(3 * HOUR + 15 * MIN) }, { from: null, to: 2, by: 'Rui Costa', at: ago(5 * DAY) }] };
  // triage has a long history (312 versions) so the versions table shows "50 of 312" and Load more
  const TRI_N = 312;
  const TR = Array.from({ length: TRI_N }, (_, i) => { const v = i + 1; return { v, by: v % 3 ? 'Rui Costa' : 'Ana Lima', at: ago((TRI_N - v) * 2 * HOUR + 40 * MIN), note: v === TRI_N ? 'Route billing questions to refund-agent' : `Nightly tuning #${v}`, bytes: 1_900 + (v % 17) * 13, sha: (v * 2654435761 >>> 0).toString(16).padStart(8, '0'), c: cfg(`Route each message to one queue.\nTuning ${v}.`, ['route'], { temperature: 0 }, 'gpt-4.1-mini') }; });
  const TR_MOVES = { prod: [{ from: 310, to: 311, by: 'Rui Costa', at: ago(1 * HOUR + 50 * MIN) }, { from: null, to: 1, by: 'Rui Costa', at: ago(26 * DAY) }], staging: [{ from: 311, to: 312, by: 'Rui Costa', at: ago(40 * MIN) }, { from: null, to: 1, by: 'Rui Costa', at: ago(26 * DAY) }] };
  // sizes are the canonical config's UTF-8 bytes (D1), computed from the configs drawn here so every screen agrees
  const byteLen = (c) => new TextEncoder().encode(JSON.stringify({ systemPrompt: c.systemPrompt, model: c.model, tools: c.tools, params: c.params })).length;
  const OS = [{ v: 1, by: 'Chen Wei', at: ago(4 * HOUR + 30 * MIN), note: null, bytes: 1_310, sha: '77e0a5b4', c: cfg('You answer "where is my order" questions.', [], {}, 'gpt-4.1-mini') }];
  for (const x of [...SB, ...RA, ...TR, ...OS]) x.bytes = byteLen(x.c);
  const AGENTS = () => {
    const sb = { id: 'support-bot', versions: SB.slice(), moves: JSON.parse(JSON.stringify(SB_MOVES)), created: SB[0].at };
    if (st() === 'ag-created') sb.versions.push({ v: 8, by: me(), at: ago(2_000), note: 'Escalate orders over $300', bytes: SB[6].bytes, sha: '1d6e2f90', c: cfg(P7.replace('over $500', 'over $300'), [...T6, 'lookup_order'], { temperature: 0.2, max_output_tokens: 800, locale_fallback: 'en' }) });
    if (st() === 'ag-move-race') sb.moves.prod.unshift({ from: 7, to: 5, by: 'Rui Costa', at: ago(4_000) });
    if (st() === 'ag-moved') sb.moves.prod.unshift({ from: 7, to: 6, by: me(), at: ago(1_000) });
    if (st() === 'ag-alias-limit') for (let i = 1; i <= 18; i++) sb.moves[`exp-${String(i).padStart(2, '0')}`] = [{ from: null, to: 5 + (i % 3), by: 'Rui Costa', at: ago((20 + i) * HOUR) }];
    return [
      sb,
      { id: 'refund-agent', versions: RA, moves: RA_MOVES, created: RA[0].at },
      { id: 'triage', versions: TR, moves: TR_MOVES, created: TR[0].at },
      { id: 'order-status', versions: OS, moves: {}, created: OS[0].at },
    ];
  };
  const latest = (a) => a.versions[a.versions.length - 1];
  const aliasesOf = (a) => Object.entries(a.moves).map(([alias, m]) => ({ alias, v: m[0].to, by: m[0].by, at: m[0].at, moves: m }));
  const lastChange = (a) => [latest(a).at, ...aliasesOf(a).map((x) => x.at)].sort().pop();
  const agentList = () => { const s = st(); if (s === 'empty') return []; const all = AGENTS().sort((x, y) => lastChange(y).localeCompare(lastChange(x))); return s === 'ag-one' ? all.filter((a) => a.id === 'support-bot') : all; };
  const agentById = (id) => AGENTS().find((a) => a.id === id);
  // E1 (last run per version): one grouped read per page; versions without a span in retention say so
  // each version ran while an alias pointed at it (the moves above); order-status v1 was never loaded by an app
  const LASTRUN = { 'support-bot': { 7: 3 * MIN, 6: 2 * HOUR + 1 * MIN, 5: 6 * DAY, 4: 6 * DAY + 1 * HOUR, 3: 8 * DAY + 2 * HOUR, 2: 13 * DAY, 1: 20 * DAY }, 'refund-agent': { 3: 1 * MIN, 2: 3 * HOUR + 2 * MIN, 1: 5 * DAY }, triage: { 312: 47 * 1000, 311: 2 * MIN } };
  const lastRun = (aid, v) => { const t = (LASTRUN[aid] || {})[v] || (aid === 'triage' ? (TRI_N - v - 1) * 2 * HOUR + 41 * MIN : 0); return t ? `last run ${C.rel(ago(t))}` : '<span class="muted">no runs in the last 365 d</span>'; };
  window.SKC7 = { AGENTS, agentById };

  // ------------------------------------------------------------------ runs: version per run (coherent with the registry)
  const runVersion = (r) => {
    if (r.featured) { const s = st(); return s === 'ag-run-fallback' ? 'fallback' : s === 'ag-run-none' ? null : s === 'ag-run-text' ? '2026-12-rc1' : '3'; }
    const i = D.runs.indexOf(r);
    if (r.agent_id === 'refund-agent') return i === 9 ? 'fallback' : Date.parse(r.started_at) > D.NOW - 3 * HOUR ? '3' : '2';
    if (r.agent_id === 'triage') return Date.parse(r.started_at) > D.NOW - 40 * MIN ? '312' : '311';
    return null;
  };
  const isNum = (v) => /^[1-9][0-9]*$/.test(v || '');
  const versionCell = (r, pid, link = true) => {
    const v = runVersion(r);
    if (!v) return '<span class="muted sr-only">none</span>';
    if (v === 'fallback') return `<span class="muted ag-fallback" title="The app could not reach the Console at start and used the config it ships">Fallback config</span>`;
    if (!isNum(v)) return `<span class="mono" title="Not a Console version number">${e(v)}</span>`;
    return link ? `<a class="link mono" href="#/p/${pid}/agents/${e(r.agent_id)}/versions/${v}" title="${e(r.agent_id)} version ${v}">v${v}</a>` : `<span class="mono">v${v}</span>`;
  };
  const baseHead = B.runsHead; B.runsHead = () => baseHead().replace('<th scope="col">Agent</th>', '<th scope="col">Agent</th><th scope="col" class="ag-c-ver">Version</th>');
  const baseCells = B.runRowCells; B.runRowCells = (r) => baseCells(r).replace(/(<td class="c-agent">[\s\S]*?<\/td>)/, `$1<td class="ag-c-ver">${versionCell(r, C.route().parts[1] || 'support-bot', false)}</td>`);
  B.runsCols = 10;
  const baseFilters = B.filters; B.filters = () => ({ ...baseFilters(), ver: C.route().query.get('ver') || '' });
  const baseFiltered = B.filteredRuns; B.filteredRuns = () => { const f = B.filters(); const all = baseFiltered(); return f.agent && f.ver ? all.filter((r) => runVersion(r) === f.ver) : all; };
  const baseChips = B.statusChips;
  B.statusChips = () => {
    const html = baseChips(); const f = B.filters(); if (!f.agent) return html.replace('data-action="filter-clear"', 'data-action="filter-clear-v"');
    const a = agentById(f.agent); const vs = a ? a.versions.slice(-6).reverse().map((x) => String(x.v)) : [];
    if (f.ver && !vs.includes(f.ver) && isNum(f.ver)) vs.push(f.ver);
    const sel = `<label class="select-wrap ag-ver-f"><span class="sr">Version</span><select data-change="filter-ver" aria-label="Version"><option value="">All versions</option>${vs.map((v) => `<option value="${v}" ${f.ver === v ? 'selected' : ''}>v${v}</option>`).join('')}<option value="fallback" ${f.ver === 'fallback' ? 'selected' : ''}>Fallback config</option></select>${C.icon('down', 14, 'select-chev')}</label>`;
    return html.replace(/(<label class="select-wrap"><span class="sr">Agent<\/span>[\s\S]*?<\/label>)/, `$1${sel}`).replace('data-action="filter-clear"', 'data-action="filter-clear-v"');
  };
  C.actions['filter-ver'] = (t) => C.go(C.withQuery({ ver: t.value, cursor: null }));
  C.actions['filter-clear-v'] = () => C.go(C.withQuery({ status: null, agent: null, ver: null, q: null, cursor: null }));
  const baseAgentF = C.actions['filter-agent']; C.actions['filter-agent'] = (t) => C.go(C.withQuery({ agent: t.value, ver: null, cursor: null }));
  // run page header stat and run peek row
  const baseStats = B.traceHeaderStats;
  B.traceHeaderStats = (run, rows) => { const s = baseStats(run, rows); const v = runVersion(run); if (!v) return s; const i = s.findIndex(([k]) => k === 'Agent'); s.splice(i + 1, 0, ['Version', versionCell(run, C.route().parts[1] || 'support-bot').replace('>v3<', '>Version 3<')]); return s; };
  B.peekVersionKv = (r, pid) => { const v = runVersion(r); return v ? `<div class="kv"><dt>Version</dt><dd>${versionCell(r, pid).replace(/>v(\d+)</, '>Version $1<')}</dd></div>` : ''; };

  // ------------------------------------------------------------------ audit rows (§11.1 row 12)
  const baseAudit = B.auditTable;
  B.auditTable = () => {
    const html = baseAudit(); if (!html.includes('<tbody>')) return html;
    const row = (at, who, words, action, type, id, sum, detail) => `<tr><td>${C.rel(at)}</td><td class="c-name"><span class="trunc" title="${e(who)}">${e(who)}</span></td><td>${e(words)} <span class="mono muted small">${e(action)}</span></td><td><span class="muted small">${type}</span> <span class="mono">${e(id)}</span></td><td class="c-detail"><details><summary><span class="trunc">${e(sum)}</span></summary><pre class="code small">${e(JSON.stringify(detail, null, 2))}</pre></details></td></tr>`;
    const rows = row(ago(2 * HOUR), 'Ana Lima', 'Moved an alias', 'agent_alias_moved', 'agent', 'support-bot', 'prod v6 → v7 (support-bot project)', { agentId: 'support-bot', alias: 'prod', from: 6, to: 7 })
      + row(ago(2 * HOUR + 10 * MIN), 'Ana Lima', 'Created an agent version', 'agent_version_created', 'agent', 'support-bot', `support-bot v7, ${C.bytes(SB[6].bytes)} (support-bot project)`, { agentId: 'support-bot', version: 7, configSha256: '9b4c11de…', bytes: SB[6].bytes, note: true })
      + row(ago(1 * DAY + 4 * HOUR), 'Rui Costa', 'Moved an alias', 'agent_alias_moved', 'agent', 'support-bot', 'prod v7 → v6 (support-bot project)', { agentId: 'support-bot', alias: 'prod', from: 7, to: 6 });
    return html.replace('<tbody>', '<tbody>' + rows);
  };

  // ------------------------------------------------------------------ diff (small line LCS, common start/end trimmed, cell cap)
  const CAP = 4_000_000;
  const lineDiff = (a, b) => {
    const x = a.split('\n'), y = b.split('\n'); let s = 0; while (s < x.length && s < y.length && x[s] === y[s]) s++;
    let ex = x.length, ey = y.length; while (ex > s && ey > s && x[ex - 1] === y[ey - 1]) { ex--; ey--; }
    const xm = x.slice(s, ex), ym = y.slice(s, ey);
    if (xm.length * ym.length > CAP) return { tooBig: true, cells: xm.length * ym.length };
    const L = Array.from({ length: xm.length + 1 }, () => new Uint16Array(ym.length + 1));
    for (let i = xm.length - 1; i >= 0; i--) for (let j = ym.length - 1; j >= 0; j--) L[i][j] = xm[i] === ym[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const mid = []; let i = 0, j = 0;
    while (i < xm.length && j < ym.length) { if (xm[i] === ym[j]) { mid.push([' ', xm[i]]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) mid.push(['-', xm[i++]]); else mid.push(['+', ym[j++]]); }
    while (i < xm.length) mid.push(['-', xm[i++]]); while (j < ym.length) mid.push(['+', ym[j++]]);
    return { lines: [...x.slice(0, s).map((l) => [' ', l]), ...mid, ...x.slice(ex).map((l) => [' ', l])] };
  };
  const fieldChanges = (A, Bc) => {
    const out = [];
    if (A.model !== Bc.model) out.push(['Model', `<span class="mono">${e(A.model)}</span> → <span class="mono">${e(Bc.model)}</span>`]);
    const add = Bc.tools.filter((t) => !A.tools.includes(t)), rem = A.tools.filter((t) => !Bc.tools.includes(t));
    if (add.length || rem.length) out.push(['Tools', [...add.map((t) => `<span class="ag-add mono">+ ${e(t)}</span>`), ...rem.map((t) => `<span class="ag-rem mono">− ${e(t)}</span>`)].join(' ')]);
    const keys = [...new Set([...Object.keys(A.params), ...Object.keys(Bc.params)])].sort(); const pc = [];
    for (const k of keys) { const a = A.params[k], b = Bc.params[k]; if (a === undefined) pc.push(`<span class="ag-add mono">+ ${e(k)}: ${e(JSON.stringify(b))}</span>`); else if (b === undefined) pc.push(`<span class="ag-rem mono">− ${e(k)}</span>`); else if (a !== b) pc.push(`<span class="mono">${e(k)}: ${e(JSON.stringify(a))} → ${e(JSON.stringify(b))}</span>`); }
    if (pc.length) out.push(['Params', pc.join(' ')]);
    return out;
  };
  const diffSummary = (from, to) => { const d = lineDiff(from.c.systemPrompt, to.c.systemPrompt); const add = d.lines ? d.lines.filter((l) => l[0] === '+').length : 0, rem = d.lines ? d.lines.filter((l) => l[0] === '-').length : 0; return { add, rem, fields: fieldChanges(from.c, to.c), tooBig: d.tooBig }; };
  const verPicker = (a, cur, name, label, exclude) => `<label class="select-wrap ag-pick"><span class="sr">${e(label)}</span><select data-change="${name}" aria-label="${e(label)}">${a.versions.slice().reverse().filter((x) => x.v !== exclude).slice(0, 12).map((x) => `<option value="${x.v}" ${x.v === cur ? 'selected' : ''}>v${x.v}</option>`).join('')}</select>${C.icon('down', 14, 'select-chev')}</label>`;
  const diffBlock = (a, from, to, pid) => {
    const head = `<div class="ag-diff-h"><span class="small muted">Compare</span>${verPicker(a, from.v, 'ag-cmp-from', 'Base version', null)}<span aria-hidden="true">→</span>${verPicker(a, to.v, 'ag-cmp-to', 'Compared version', null)}${X('split') ? `<span class="sk-seg ag-extra" role="group" aria-label="Diff view"><button type="button" aria-pressed="${!C.route().query.get('split')}" data-action="ag-split" data-val="">Unified</button><button type="button" aria-pressed="${!!C.route().query.get('split')}" data-action="ag-split" data-val="1">Split</button></span>` : ''}</div>`;
    if (from.sha === to.sha) return head + `<div class="callout callout-info ag-same" role="status">${C.icon('info', 16)}<div><strong>v${from.v} and v${to.v} have the same config</strong><p>Prompt, model, tools and params are identical (hash <span class="mono">${e(to.sha)}</span>).</p></div></div>`;
    const d = lineDiff(from.c.systemPrompt, to.c.systemPrompt);
    let prompt;
    if (d.tooBig) prompt = `<div class="callout callout-warning ag-big" role="status">${C.icon('warn', 16)}<div><strong>Too large to compare line by line</strong><p>The prompts differ in too many lines (v${from.v}: ${C.bytes(from.bytes)}, ${C.num(from.c.systemPrompt.split('\n').length)} lines; v${to.v}: ${C.bytes(to.bytes)}, ${C.num(to.c.systemPrompt.split('\n').length)} lines). Open each version to read it: <a class="link" href="${verHref(pid, a.id, from.v)}">v${from.v}</a> · <a class="link" href="${verHref(pid, a.id, to.v)}">v${to.v}</a></p></div></div>`;
    else if (X('split') && C.route().query.get('split')) {
      const L = d.lines.filter((l) => l[0] !== '+'), R = d.lines.filter((l) => l[0] !== '-');
      const col = (ls, tag) => `<pre class="code ag-diff" tabindex="0" aria-label="v${tag}">${ls.map(([k, t]) => `<span class="ag-l ${k === '+' ? 'ag-l-add' : k === '-' ? 'ag-l-rem' : ''}"><span class="ag-mk" aria-hidden="true">${k === '+' ? '+' : k === '-' ? '−' : ' '}</span>${e(t) || ' '}</span>`).join('')}</pre>`;
      prompt = `<div class="ag-split ag-extra">${col(L, from.v)}${col(R, to.v)}</div>`;
    } else {
      const add = d.lines.filter((l) => l[0] === '+').length, rem = d.lines.filter((l) => l[0] === '-').length;
      prompt = `<p class="small muted ag-dstat"><span class="ag-add">${add} ${add === 1 ? 'line' : 'lines'} added</span> · <span class="ag-rem">${rem} removed</span></p><pre class="code ag-diff" tabindex="0" aria-label="System prompt diff, v${from.v} to v${to.v}">${d.lines.map(([k, t]) => `<span class="ag-l ${k === '+' ? 'ag-l-add' : k === '-' ? 'ag-l-rem' : ''}"><span class="ag-mk" aria-hidden="true">${k === '+' ? '+' : k === '-' ? '−' : ' '}</span>${k !== ' ' ? `<span class="sr-only">${k === '+' ? 'added: ' : 'removed: '}</span>` : ''}${e(t) || ' '}</span>`).join('')}</pre>`;
    }
    const f = fieldChanges(from.c, to.c);
    return head + `<h2 class="h-sub ag-h3">System prompt</h2>${prompt}<h2 class="h-sub ag-h3">Fields</h2>${f.length ? `<dl class="kvs ag-fields">${f.map(([k, v]) => `<div class="kv"><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : '<p class="muted small">Model, tools and params are unchanged.</p>'}`;
  };

  // ------------------------------------------------------------------ shared pieces
  const verHref = (pid, aid, v) => (C.v7() === 'a1' ? `#/p/${pid}/agents/${aid}/versions/${v}` : `#/p/${pid}/agents/${aid}?ver=${v}`);
  const aliasPill = (al, v, aid, pid) => `<a class="ag-alias" href="${verHref(pid, aid, v)}" title="${e(al)} points at v${v}"><span class="mono">${e(al)}</span><span aria-hidden="true">→</span><span class="mono">v${v}</span></a>`;
  const aliasPills = (a, v, pid) => { const on = aliasesOf(a).filter((x) => x.v === v); return on.slice(0, 2).map((x) => `<span class="ag-alias ag-alias-s mono">${e(x.alias)}</span>`).join(' ') + (on.length > 2 ? ` <span class="muted small" title="${e(on.slice(2).map((x) => x.alias).join(', '))}">+${on.length - 2}</span>` : ''); };
  const memberNote = () => (C.isAdmin() ? '' : `<p class="member-note">${C.icon('lock', 14)}Admins create versions and move aliases.</p>`);
  const busyBanner = () => (st() === 'ag-busy' ? `<div class="callout callout-warning" role="status">${C.icon('warn', 16)}<div><strong>The database is busy (503 DB_BUSY)</strong><p>Showing the list from 12 s ago. The Console retries by itself; creating versions and moving aliases may fail until it recovers.</p></div></div>` : '');
  const crumbs = (pid, items) => `<nav class="a-crumbs" aria-label="Breadcrumb"><a href="#/p/${pid}/agents">Agents</a>${items.map(([h, t]) => `${C.icon('right', 12)}${h ? `<a href="${h}" class="mono">${e(t)}</a>` : `<span class="mono">${e(t)}</span>`}`).join('')}</nav>`;
  const errProblem = (what) => C.problem({ status: 500, code: 'INTERNAL', title: `Couldn't load ${what}`, detail: 'The Console answered with an error.', fix: 'Retry. If it keeps failing, check the server log for this request id.', requestId: 'req-7a31c2' });
  const notFound = (pid, header, title, body, href, label) => header('Not found', '') + C.empty(title, body, `<a class="btn btn-secondary" href="${href}">${e(label)}</a>`);

  // ------------------------------------------------------------------ agents list (§11.1 row 2)
  const listPage = (pid, header) => {
    const s = st(); const list = agentList(); const admin = C.isAdmin();
    const act = admin && !['loading', 'error'].includes(s) && list.length ? `<button class="btn btn-primary" data-action="ag-create-new">${C.icon('plus', 14)}Create version</button>` : '';
    let body;
    if (s === 'loading') body = `<div class="table-wrap"><table class="tbl"><tbody>${C.skelRows(4, 4)}</tbody></table></div>`;
    else if (s === 'error') body = errProblem('agents');
    else if (!list.length) body = C.empty('No agents yet', `An app loads a version through an alias with <span class="mono">agentLoader({ agentId, alias })</span>; see docs/console.md, Agent versions.`, admin ? `<button class="btn btn-primary" data-action="ag-create-new">${C.icon('plus', 14)}Create version</button>` : '<span class="muted small">Ask an admin to create one.</span>');
    else body = `<div class="table-wrap"><table class="tbl tbl-click ag-list"><caption class="sr-only">Agents, last change first</caption><thead><tr><th scope="col">Agent</th><th scope="col">Aliases</th><th scope="col" class="num">Latest</th><th scope="col">Last change</th>${X('badge') ? '' : ''}</tr></thead><tbody>${list.map((a) => { const al = aliasesOf(a); const lc = lastChange(a); const who = lc === latest(a).at ? latest(a).by : al.find((x) => x.at === lc).by; return `<tr tabindex="0" data-href="#/p/${pid}/agents/${a.id}"><td class="c-name"><a class="link mono trunc" href="#/p/${pid}/agents/${a.id}">${e(a.id)}</a></td><td class="ag-c-al">${al.length ? `<span class="ag-pills">${al.slice(0, 3).map((x) => aliasPill(x.alias, x.v, a.id, pid)).join('')}${al.length > 3 ? `<span class="muted small">+${al.length - 3}</span>` : ''}</span>` : '<span class="muted small">no aliases</span>'}</td><td class="num mono">v${latest(a).v}</td><td class="ag-c-when"><span class="trunc">${C.rel(lc)} · ${e(who)}</span></td></tr>`; }).join('')}</tbody></table></div>`;
    return header('Agents', '<span class="muted">Versioned prompts and configs; apps load one through an alias</span>', act) + memberNote() + busyBanner() + body;
  };

  // ------------------------------------------------------------------ agent page (§11.1 row 3)
  const PAGE = 50;
  const versionsTable = (a, pid) => {
    const all = a.versions.slice().reverse(); const shown = all.slice(0, PAGE); const hl = st() === 'ag-created' ? 8 : null;
    const rows = shown.map((x) => `<tr tabindex="0" data-href="${verHref(pid, a.id, x.v)}" ${x.v === hl ? 'class="ag-new" aria-selected="true"' : ''}><td class="ag-c-v"><a class="link mono" href="${verHref(pid, a.id, x.v)}">v${x.v}</a></td><td class="ag-c-note">${x.note ? `<span class="trunc" title="${e(x.note)}">${e(x.note)}</span>` : '<span class="muted">—</span>'}</td><td class="ag-c-al">${aliasPills(a, x.v, pid)}</td><td class="ag-c-when"><span class="trunc">${C.rel(x.at)} · ${e(x.by)}</span></td>${X('lastrun') ? `<td class="ag-c-run ag-extra"><span class="trunc">${lastRun(a.id, x.v)}</span></td>` : ''}<td class="num">${C.bytes(x.bytes)}</td></tr>`).join('');
    return `<div class="table-wrap"><table class="tbl tbl-click ag-vers"><caption class="sr-only">Versions of ${e(a.id)}, newest first</caption><thead><tr><th scope="col">Version</th><th scope="col">Note</th><th scope="col">Aliases</th><th scope="col">Created</th>${X('lastrun') ? '<th scope="col" class="ag-extra">Last run</th>' : ''}<th scope="col" class="num">Size</th></tr></thead><tbody>${rows}</tbody></table></div><div class="pager"><span class="muted small">${shown.length} of ${C.num(all.length)} · newest first</span>${all.length > shown.length ? `<button class="btn btn-secondary btn-sm" data-action="ag-more">Load more</button>` : ''}</div>`;
  };
  const aliasesBlock = (a, pid) => {
    const al = aliasesOf(a); const admin = C.isAdmin();
    if (!al.length) return C.empty('No aliases yet', 'Point one at a version to let apps load it.', admin ? `<button class="btn btn-secondary btn-sm" data-action="ag-alias-new">${C.icon('plus', 14)}New alias</button>` : '');
    const histHref = (x) => (C.v7() === 'a1' ? `#/p/${pid}/agents/${a.id}?tab=history&alias=${x.alias}` : `#/p/${pid}/agents/${a.id}?hist=${x.alias}`);
    const stg = al.find((x) => x.alias === 'staging'), prd = al.find((x) => x.alias === 'prod'); const same = stg && prd && stg.v === prd.v;
    const promote = X('promote') && admin && stg && prd ? `<button class="btn btn-secondary btn-sm ag-extra" data-action="ag-move" data-alias="prod" data-to="${stg.v}" ${same ? `disabled title="staging and prod both point at v${stg.v}"` : ''}>Promote staging → prod</button>` : '';
    return `<div class="table-wrap"><table class="tbl ag-al"><caption class="sr-only">Aliases of ${e(a.id)}</caption><thead><tr><th scope="col">Alias</th><th scope="col">Version</th><th scope="col">Moved</th>${X('lastread') ? '<th scope="col" class="ag-extra">Last read by an app</th>' : ''}<th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${al.map((x) => `<tr><td class="mono">${e(x.alias)}</td><td><a class="link mono" href="${verHref(pid, a.id, x.v)}">v${x.v}</a></td><td class="ag-c-when"><span class="trunc">${C.rel(x.at)} · ${e(x.by)}</span></td>${X('lastread') ? `<td class="ag-extra"><span class="trunc">${C.rel(ago(x.alias === 'prod' ? 40_000 : 6 * MIN))} · ${x.alias === 'prod' ? 'production key' : 'staging key'}</span></td>` : ''}<td class="c-act"><span class="row-gap ag-al-act">${admin ? `<button class="btn btn-secondary btn-sm" data-action="ag-move" data-alias="${e(x.alias)}">Move</button>` : ''}<a class="link small" href="${histHref(x)}">History</a></span></td></tr>`).join('')}</tbody></table></div>${admin || promote ? `<div class="row-gap ag-al-foot">${admin ? `<button class="btn btn-ghost btn-sm" data-action="ag-alias-new">${C.icon('plus', 14)}New alias</button>` : ''}${promote}<span class="muted small">${al.length} of 20 aliases</span></div>` : ''}`;
  };
  const historyList = (a, alias, pid) => {
    const x = aliasesOf(a).find((y) => y.alias === alias);
    if (!x || st() === 'ag-hist-empty') return `<p class="muted small ag-none">No moves yet. Each move of an alias is kept here for as long as the agent exists.</p>`;
    const seen = new Set();
    const rows = x.moves.slice().reverse().map((m) => { const back = m.from !== null && seen.has(m.to) && m.to < m.from; if (m.from !== null) seen.add(m.from); seen.add(m.to); return { ...m, back }; }).reverse();
    return `<div class="table-wrap"><table class="tbl ag-hist"><caption class="sr-only">Moves of ${e(alias)}, newest first</caption><thead><tr><th scope="col">Move</th><th scope="col">By</th><th scope="col">When</th></tr></thead><tbody>${rows.map((m) => `<tr><td class="ag-c-move"><span class="mono">${m.from === null ? 'created' : `v${m.from}`} → <a class="link" href="${verHref(pid, a.id, m.to)}">v${m.to}</a></span>${m.back ? ' <span class="pill pill-neutral ag-back">moved back</span>' : ''}</td><td><span class="trunc">${e(m.by)}</span></td><td>${C.rel(m.at)}</td></tr>`).join('')}</tbody></table></div><div class="pager"><span class="muted small">${rows.length} moves · newest first</span>${rows.length > 6 ? '<button class="btn btn-secondary btn-sm" data-action="ag-more-h">Load more</button>' : ''}</div>`;
  };
  const agentHeader = (a, pid, header) => {
    const L = latest(a);
    const act = C.isAdmin() ? `<button class="btn btn-primary" data-action="ag-create" data-from="${L.v}">${C.icon('plus', 14)}Create version</button>` : '';
    return crumbs(pid, [[null, a.id]]) + header(`<span class="mono trunc">${e(a.id)}</span>`, `<span class="muted">Latest v${L.v} · agent created ${C.rel(a.created)}</span> <a class="link small" href="#/p/${pid}/runs?agent=${e(a.id)}">Runs of this agent</a>`, act) + memberNote() + busyBanner();
  };
  const agentPage = (pid, header, a) => {
    const s = st();
    if (s === 'loading') return crumbs(pid, [[null, a.id]]) + header(`<span class="mono">${e(a.id)}</span>`, '') + C.skelBlock(3) + '<div class="a-gap"></div>' + `<div class="table-wrap"><table class="tbl"><tbody>${C.skelRows(6, 5)}</tbody></table></div>`;
    if (s === 'error') return crumbs(pid, [[null, a.id]]) + header(`<span class="mono">${e(a.id)}</span>`, '') + errProblem('this agent');
    const q = C.route().query;
    if (C.v7() === 'a1') {
      const tab = q.get('tab') || 'versions'; const al = aliasesOf(a); const alias = q.get('alias') || (al[0] && al[0].alias);
      const tabBtn = (k, t) => `<a role="tab" class="tab" id="ag-t-${k}" aria-selected="${tab === k}" aria-controls="ag-panel" href="#/p/${pid}/agents/${a.id}?tab=${k}">${t}</a>`;
      let panel;
      if (tab === 'aliases') panel = aliasesBlock(a, pid);
      else if (tab === 'history') panel = al.length ? `<div class="row-gap ag-hist-pick" role="group" aria-label="Alias">${al.map((x) => `<a class="chip" ${x.alias === alias ? 'aria-current="true"' : ''} href="#/p/${pid}/agents/${a.id}?tab=history&alias=${x.alias}">${e(x.alias)}</a>`).join('')}</div>${historyList(a, alias, pid)}` : historyList(a, null, pid);
      else panel = versionsTable(a, pid);
      return agentHeader(a, pid, header) + `<div class="tabs ag-tabs" role="tablist" aria-label="Agent">${tabBtn('versions', `Versions <span class="muted">${C.num(a.versions.length)}</span>`)}${tabBtn('aliases', `Aliases <span class="muted">${al.length}</span>`)}${tabBtn('history', 'History')}</div><div id="ag-panel" role="tabpanel" aria-labelledby="ag-t-${tab}" class="ag-panel">${panel}</div>`;
    }
    return agentHeader(a, pid, header) + `<section class="ag-sec" aria-labelledby="ag-h-al"><h2 id="ag-h-al" class="h-sec">Aliases</h2>${aliasesBlock(a, pid)}</section><section class="ag-sec" aria-labelledby="ag-h-v"><h2 id="ag-h-v" class="h-sec">Versions</h2>${versionsTable(a, pid)}</section>` + drawerA2(a, pid);
  };

  // ------------------------------------------------------------------ version detail (§11.1 row 4) + diff (row 5)
  const versionBody = (a, x, pid) => {
    const prev = a.versions.find((y) => y.v === x.v - 1);
    const admin = C.isAdmin();
    const acts = `<div class="row-gap ag-v-act">${admin ? `<button class="btn btn-primary btn-sm" data-action="ag-create" data-from="${x.v}">Create version from this</button>` : ''}${prev ? `<a class="btn btn-secondary btn-sm" href="${cmpHref(pid, a.id, x.v, prev.v)}">Compare with…</a>` : ''}<a class="btn btn-ghost btn-sm" href="#/p/${pid}/runs?agent=${e(a.id)}&ver=${x.v}">Runs on this version</a>${X('copyjson') ? `<button class="btn btn-ghost btn-sm ag-extra" data-action="copy" data-copy="${e(JSON.stringify(x.c, null, 2))}">${C.icon('copy', 14)}Copy config as JSON</button>` : ''}</div>`;
    const params = Object.entries(x.c.params);
    return `${acts}<dl class="kvs ag-kvs"><div class="kv"><dt>Created</dt><dd>${C.rel(x.at)} · ${e(x.by)}</dd></div><div class="kv"><dt>Note</dt><dd>${x.note ? e(x.note) : '<span class="muted">—</span>'}</dd></div><div class="kv"><dt>Aliases</dt><dd>${aliasPills(a, x.v, pid) || '<span class="muted">none</span>'}</dd></div><div class="kv"><dt>Model</dt><dd class="mono">${e(x.c.model)}</dd></div><div class="kv"><dt>Size · hash</dt><dd>${C.bytes(x.bytes)} · <span class="mono">${e(x.sha)}</span></dd></div>${X('lastrun') ? `<div class="kv ag-extra"><dt>Last run</dt><dd>${lastRun(a.id, x.v)}</dd></div>` : ''}</dl>
      <h2 class="h-sub ag-h3">System prompt <span class="muted small">· verbatim, ${C.num(x.c.systemPrompt.split('\n').length)} lines</span></h2><pre class="code ag-prompt" tabindex="0" aria-label="System prompt of v${x.v}">${e(x.c.systemPrompt)}</pre>
      <h2 class="h-sub ag-h3">Tools <span class="muted small">· the allow-list</span></h2>${x.c.tools.length ? `<ul class="ag-tools">${x.c.tools.map((t) => `<li class="mono">${e(t)}</li>`).join('')}</ul>` : '<p class="muted small">No tools allowed.</p>'}
      <h2 class="h-sub ag-h3">Params</h2>${params.length ? `<div class="table-wrap"><table class="tbl ag-params"><thead><tr><th scope="col">Key</th><th scope="col">Value</th></tr></thead><tbody>${params.map(([k, v]) => `<tr><td class="mono">${e(k)}</td><td class="mono">${e(JSON.stringify(v))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">No params.</p>'}`;
  };
  const cmpHref = (pid, aid, v, other) => (C.v7() === 'a1' ? `#/p/${pid}/agents/${aid}/versions/${v}?compare=${other}` : `#/p/${pid}/agents/${aid}?ver=${v}&compare=${other}`);
  const cmpFor = (a, x) => { const c = Number(C.route().query.get('compare')); const s = st(); if (s === 'ag-diff-same') return [a.versions.find((y) => y.v === 3), a.versions.find((y) => y.v === 5)]; if (s === 'ag-diff-big') return [a.versions.find((y) => y.v === 1), a.versions.find((y) => y.v === 2)]; if (s === 'ag-diff') return [a.versions.find((y) => y.v === x.v - 1), x]; const o = a.versions.find((y) => y.v === c); return o ? [o, x] : null; };
  const versionPage = (pid, header, a, vNum) => {
    const s = st(); const x = a.versions.find((y) => y.v === vNum);
    if (!x) return crumbs(pid, [[`#/p/${pid}/agents/${a.id}`, a.id], [null, `v${vNum}`]]) + notFound(pid, header, `${a.id} has no version ${vNum} (latest is v${latest(a).v})`, '', `#/p/${pid}/agents/${a.id}`, `Back to ${a.id}`);
    const cr = crumbs(pid, [[`#/p/${pid}/agents/${a.id}`, a.id], [null, `v${x.v}`]]);
    if (s === 'loading') return cr + header(`<span class="mono">${e(a.id)} v${x.v}</span>`, '') + C.skelBlock(4);
    if (s === 'error') return cr + header(`<span class="mono">${e(a.id)} v${x.v}</span>`, '') + errProblem('this version');
    const cmp = cmpFor(a, x);
    const title = cmp ? `<span class="mono">${e(a.id)}</span> <span class="muted">v${cmp[0].v} → v${cmp[1].v}</span>` : `<span class="mono">${e(a.id)} v${x.v}</span>`;
    return cr + header(title, cmp ? `<a class="link small" href="${verHref(pid, a.id, x.v)}">Back to v${x.v}</a>` : `<span class="muted">${x.note ? e(x.note) : 'No note'}</span>`) + memberNote() + (cmp ? diffBlock(a, cmp[0], cmp[1], pid) : versionBody(a, x, pid));
  };
  const drawerA2 = (a, pid) => {
    const q = C.route().query; const hist = q.get('hist'); const vq = Number(q.get('ver'));
    const shell = (title, body, label) => `<div class="a-drawer-scrim" data-action="ag-close"></div><aside class="a-drawer a-drawer-wide ag-drawer" role="dialog" aria-modal="false" aria-label="${e(label)}"><div class="detail-head"><div class="detail-title"><h2 class="mono trunc">${title}</h2></div><button class="btn btn-ghost btn-icon-sm" data-action="ag-close" aria-label="Close">${C.icon('x', 16)}</button></div><div class="detail-body">${body}</div></aside>`;
    if (hist) return shell(`${e(hist)} · history`, historyList(a, hist, pid), `History of ${hist}`);
    if (!vq) return '';
    const x = a.versions.find((y) => y.v === vq); if (!x) return shell(`v${vq}`, C.empty(`${a.id} has no version ${vq} (latest is v${latest(a).v})`, '', `<button class="btn btn-secondary" data-action="ag-close">Back to ${e(a.id)}</button>`), 'Version not found');
    const cmp = cmpFor(a, x);
    return shell(cmp ? `v${cmp[0].v} → v${cmp[1].v}` : `${e(a.id)} v${x.v}`, cmp ? `<p class="small ag-back-l"><a class="link" href="${verHref(pid, a.id, x.v)}">Back to v${x.v}</a></p>${diffBlock(a, cmp[0], cmp[1], pid)}` : versionBody(a, x, pid), cmp ? `Compare v${cmp[0].v} and v${cmp[1].v}` : `Version ${x.v}`);
  };

  // ------------------------------------------------------------------ page entry
  B.agentsPage = (pid, header, r) => {
    const aid = r.parts[3]; const s = st();
    if (!aid) return listPage(pid, header);
    const a = agentById(s === 'ag-hist-empty' || s === 'ag-no-aliases' ? 'order-status' : aid);
    if (!a) return crumbs(pid, [[null, aid]]) + notFound(pid, header, `No agent ${aid} in this project`, 'Agent ids are case-sensitive; check the link.', `#/p/${pid}/agents`, 'Back to agents');
    if (r.parts[4] === 'versions' && r.parts[5]) return versionPage(pid, header, a, Number(r.parts[5]));
    return agentPage(pid, header, a);
  };

  // ------------------------------------------------------------------ dialogs: create version (row 6), move alias (row 7)
  const SB_ = () => agentById('support-bot');
  const CREATE_ERR = {
    'ag-create-invalid': ['params row 2 (value)', 'AGENT_VERSION_INVALID', 'A value must be a string, a number, true, false or null; nested objects are not allowed.'],
    'ag-create-secret': ['params row 4 (key)', 'AGENT_VERSION_SECRET', 'This looks like an API key (class: openai_key). The value is not shown or stored. Remove it; the app reads its own credentials.'],
    'ag-create-unchanged': [null, 'AGENT_VERSION_UNCHANGED', 'Same as v7 — nothing to save. Change a field, or close the dialog.'],
    'ag-create-limit': [null, 'AGENT_LIMIT', 'support-bot has 1,000 versions, the limit per agent. (The other limits: 200 agents per project, 256 MiB of config per project.)'],
    'ag-create-big': [null, 'AGENT_VERSION_INVALID', 'The config is 66.2 KB; the limit is 64 KiB. The system prompt alone may be up to 32 KiB.'],
  };
  const createDialog = (fromV, first) => {
    const s = st(); const a = SB_(); const x = first ? null : a.versions.find((y) => y.v === fromV) || latest(a); const err = CREATE_ERR[s]; const busy = s === 'ag-create-busy';
    const c = x ? x.c : { systemPrompt: '', model: '', tools: [], params: {} };
    let params = Object.entries(c.params).map(([k, v]) => [k, JSON.stringify(v)]);
    if (s === 'ag-create-invalid') params = [['temperature', '0.2'], ['max_output_tokens', '{"soft": 800}'], ['locale_fallback', '"en"']];
    if (s === 'ag-create-secret') params = [...params, ['sk-proj-••••••••', '"x"']];
    const bad = (row, col) => err && err[0] === `params row ${row} (${col})`;
    const bytes = new TextEncoder().encode(c.systemPrompt).length;
    const pRows = (params.length ? params : [['', '']]).map(([k, v], i) => `<div class="ag-prow"><input aria-label="Param ${i + 1} key" class="mono" value="${e(k)}" ${bad(i + 1, 'key') ? 'aria-invalid="true" aria-describedby="ag-c-err"' : ''}><input aria-label="Param ${i + 1} value (JSON)" class="mono" value="${e(v)}" ${bad(i + 1, 'value') ? 'aria-invalid="true" aria-describedby="ag-c-err"' : ''}><button type="button" class="btn btn-ghost btn-icon-sm" aria-label="Remove param ${i + 1}">${C.icon('x', 14)}</button></div>`).join('');
    const errBox = err ? `<div class="callout callout-danger ag-c-err" id="ag-c-err" role="alert">${C.icon('error', 16)}<div><strong>${err[0] ? `${e(err[0])}: ` : ''}${err[1] === 'AGENT_VERSION_SECRET' ? 'secret found' : err[1] === 'AGENT_VERSION_UNCHANGED' ? 'nothing changed' : err[1] === 'AGENT_LIMIT' ? 'limit reached' : 'not valid'}</strong><p>${e(err[2])} <span class="mono small">${err[1]}</span></p></div></div>` : '';
    const body = `${errBox}${first ? `<div class="field"><label for="ag-c-id">Agent id</label><input id="ag-c-id" class="mono" value="" placeholder="support-bot" aria-describedby="ag-c-id-h"><p class="field-hint" id="ag-c-id-h">Lowercase letters, digits, dot, dash or underscore; up to 128. The agent is created with its first version.</p></div>` : `<p class="small muted ag-c-from">Prefilled from v${x.v}. Saving creates v${latest(a).v + 1}; versions never change after they are saved.</p>`}
      <div class="field"><label for="ag-c-p">System prompt</label><textarea id="ag-c-p" class="mono" rows="6" spellcheck="false" aria-describedby="ag-c-p-h">${e(c.systemPrompt)}</textarea><p class="field-hint" id="ag-c-p-h"><span class="mono">${C.num(bytes)} / 32,768 bytes</span> · shown verbatim, never rendered</p></div>
      <div class="ag-c-grid"><div class="field"><label for="ag-c-m">Model</label><input id="ag-c-m" class="mono" value="${e(c.model)}"></div>
      <div class="field"><label for="ag-c-t">Tools <span class="muted">(one name per line; the allow-list)</span></label><textarea id="ag-c-t" class="mono" rows="4" spellcheck="false">${e(c.tools.join('\n'))}</textarea></div></div>
      <fieldset class="field ag-params-f"><legend>Params <span class="muted">(key, JSON value; no nesting)</span></legend>${pRows}<button type="button" class="btn btn-ghost btn-sm ag-padd">${C.icon('plus', 14)}Add param</button></fieldset>
      <div class="field"><label for="ag-c-n">Note <span class="muted">(what changed, optional)</span></label><input id="ag-c-n" value="${s === 'ag-create-unchanged' ? '' : 'Escalate orders over $300'}" aria-describedby="ag-c-n-h"><p class="field-hint" id="ag-c-n-h"><span class="mono">${s === 'ag-create-unchanged' ? 0 : 25} / 500</span></p></div>`;
    C.dialog(first ? 'Create the first version' : `New version of ${a.id}`, body, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-primary" data-action="ag-create-ok" ${busy ? 'disabled aria-busy="true"' : ''}>${busy ? 'Saving…' : first ? 'Create agent and v1' : `Save as v${latest(a).v + 1}`}</button>`, { wide: true });
  };
  const moveDialog = (alias, toV) => {
    const s = st(); const a = SB_(); const al = aliasesOf(a); const busy = s === 'ag-move-busy';
    if (s === 'ag-alias-new' || s === 'ag-alias-limit') {
      const lim = s === 'ag-alias-limit';
      return C.dialog('New alias', `${lim ? `<div class="callout callout-danger" role="alert">${C.icon('error', 16)}<div><strong>20 aliases reached</strong><p>support-bot already has 20 aliases, the limit per agent. Move an existing alias instead. <span class="mono small">AGENT_LIMIT</span></p></div></div>` : ''}<div class="field"><label for="ag-a-n">Alias name</label><input id="ag-a-n" class="mono" value="${lim ? 'canary' : 'canary'}" aria-describedby="ag-a-n-h" ${lim ? 'aria-invalid="true"' : ''}><p class="field-hint" id="ag-a-n-h">Starts with a lowercase letter; letters, digits and dashes; up to 32. An app loads it with <span class="mono">alias: 'canary'</span>.</p></div><div class="field"><label for="ag-a-v">Version</label><span class="select-wrap"><select id="ag-a-v">${a.versions.slice().reverse().map((x) => `<option ${x.v === 7 ? 'selected' : ''}>v${x.v}</option>`).join('')}</select>${C.icon('down', 14, 'select-chev')}</span></div><p class="muted small">${lim ? 20 : al.length} of 20 aliases on support-bot.</p>`, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-primary" data-action="ag-move-ok" ${lim ? 'disabled' : ''}>Create alias canary → v7</button>`);
    }
    const cur = al.find((x) => x.alias === alias) || al[0];
    const race = s === 'ag-move-race';
    const target = toV || (race ? 6 : (cur.v === 7 ? 6 : 7));
    const from = a.versions.find((y) => y.v === cur.v), to = a.versions.find((y) => y.v === target);
    const back = cur.moves.some((m) => m.from === target || (m.from === null && m.to === target)) && target < cur.v;
    const sum = diffSummary(from, to);
    const label = `${back ? 'Move back' : `Move ${cur.alias}`} to v${target}`.replace('Move back', `Move ${cur.alias} back`);
    const body = `${race ? `<div class="callout callout-warning" role="alert">${C.icon('warn', 16)}<div><strong>${e(cur.alias)} was moved to v${cur.v} by Rui Costa ${C.rel(cur.at).replace(/<[^>]+>/g, '')}</strong><p>Nothing changed from your side. The current version below is refreshed; check the target and confirm again. <span class="mono small">ALIAS_MOVED</span></p></div></div>` : ''}
      <dl class="kvs ag-m-kvs"><div class="kv"><dt>Alias</dt><dd class="mono">${e(cur.alias)}</dd></div><div class="kv"><dt>Now</dt><dd><span class="mono">v${cur.v}</span> <span class="muted small">· moved ${C.rel(cur.at)} by ${e(cur.by)}</span></dd></div></dl>
      <div class="field"><label for="ag-m-to">Move to</label><span class="select-wrap"><select id="ag-m-to" data-change="ag-move-to">${a.versions.slice().reverse().map((x) => `<option value="${x.v}" ${x.v === target ? 'selected' : ''} ${x.v === cur.v ? 'disabled' : ''}>v${x.v}${x.v === cur.v ? ' (current)' : ''}${x.note ? ` · ${e(x.note.slice(0, 40))}` : ''}</option>`).join('')}</select>${C.icon('down', 14, 'select-chev')}</span></div>
      <h2 class="h-sub ag-h3">What changes</h2><ul class="ag-what">${sum.tooBig ? '<li>Prompt: too large to compare line by line</li>' : `<li>Prompt: <span class="ag-add">${sum.add} ${sum.add === 1 ? 'line' : 'lines'} added</span>, <span class="ag-rem">${sum.rem} removed</span></li>`}${sum.fields.map(([k, v]) => `<li>${k}: ${v}</li>`).join('')}</ul>
      <p class="small"><a class="link" href="${cmpHref(C.route().parts[1] || 'support-bot', a.id, target, cur.v)}" data-action="close-dialog-go">See the full diff</a></p>
      <p class="muted small">Apps on <span class="mono">${e(cur.alias)}</span> pick up v${target} at their next refresh (within about a minute); running runs keep their version.</p>`;
    C.dialog(`Move ${cur.alias}`, body, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-primary" data-action="ag-move-ok" ${busy ? 'disabled aria-busy="true"' : ''}>${busy ? 'Moving…' : e(label)}</button>`, { wide: true });
  };
  C.actions['ag-create'] = (t) => createDialog(Number(t.dataset.from), false);
  C.actions['ag-create-new'] = () => createDialog(null, st() === 'empty' || !agentList().length);
  C.actions['ag-create-ok'] = () => { C.closeDialog(); C.setMock('state', 'ag-created'); };
  C.actions['ag-move'] = (t) => moveDialog(t.dataset.alias, t.dataset.to ? Number(t.dataset.to) : null);
  C.actions['ag-move-to'] = (t) => moveDialog(null, Number(t.value));
  C.actions['ag-move-ok'] = () => { C.closeDialog(); C.toast('Moved'); };
  C.actions['ag-alias-new'] = () => { C.setMock('state', 'ag-alias-new'); };
  C.actions['ag-close'] = () => C.go(C.withQuery({ ver: null, compare: null, hist: null, split: null }));
  C.actions['ag-more'] = () => C.toast('Loads the next 50 (keyset)');
  C.actions['ag-more-h'] = () => C.toast('Loads older moves (keyset)');
  C.actions['ag-split'] = (t) => C.go(C.withQuery({ split: t.dataset.val || null }));
  C.actions['close-dialog-go'] = (t) => { C.closeDialog(); C.go(t.getAttribute('href')); };
  const pickCmp = (k) => (t) => { const r = C.route(); const q = r.query; if (C.v7() === 'a1') { const base = `#/p/${r.parts[1]}/agents/${r.parts[3]}/versions/`; const to = k === 'to' ? t.value : r.parts[5]; const from = k === 'from' ? t.value : q.get('compare'); C.go(`${base}${to}?compare=${from}`); } else C.go(C.withQuery(k === 'to' ? { ver: t.value } : { compare: t.value })); };
  C.actions['ag-cmp-from'] = pickCmp('from'); C.actions['ag-cmp-to'] = pickCmp('to');
  C.onEscape = ((base) => () => { const q = C.route().query; if (C.route().parts[2] === 'agents' && (q.get('ver') || q.get('hist'))) return C.actions['ag-close'](); return base && base(); })(C.onEscape);

  // ------------------------------------------------------------------ nav: the Later item becomes real (+ the count badge extra)
  const baseNavItem = B.navItem, baseBadge = B.navBadge;
  B.navItem = (it) => { const x = baseNavItem ? baseNavItem(it) : it; return x && x[0] === 'agents' ? [x[0], x[1], x[2]] : x; };
  B.navBadge = (slug) => (baseBadge ? baseBadge(slug) : '') + (slug === 'agents' && X('badge') && !['loading', 'error', 'empty'].includes(st()) ? `<span class="ap-badge ag-extra" title="${agentList().length} agents">${agentList().length}<span class="sr-only"> agents</span></span>` : '');

  // ------------------------------------------------------------------ sketch strip: variant switch, extras, screens and states
  const baseStripExtra = C.stripExtra;
  C.stripExtra = (seg) => {
    const on = C.mock().x7.split(',').filter(Boolean);
    const chk = (k, l) => `<label class="sk-f sk-check"><input type="checkbox" data-x7="${k}" ${on.includes(k) ? 'checked' : ''}><span>${l}</span></label>`;
    return (baseStripExtra ? baseStripExtra(seg) : '') + `<span class="sk-f"><span>Agents</span>${seg('v7', [['a1', 'A1 tabs + pages'], ['a2', 'A2 one page + drawer']])}</span><span class="sk-f sk-x5"><span>Extras 7</span>${chk('lastrun', 'E1 last run')}${chk('copyjson', 'E2 copy JSON')}${chk('lastread', 'E3 last read')}${chk('promote', 'E4 promote')}${chk('split', 'E5 split diff')}${chk('badge', 'E6 nav count')}</span>`;
  };
  document.addEventListener('change', (ev) => {
    const t = ev.target; if (!t.matches || !t.matches('[data-x7]')) return;
    const on = new Set(C.mock().x7.split(',').filter(Boolean)); if (t.checked) on.add(t.dataset.x7); else on.delete(t.dataset.x7);
    C.setMock('x7', [...on].join(','));
  });
  C.SCREENS.push(['Agents (phase 7)', [
    ['#/p/support-bot/agents', 'Agents list'],
    ['#/p/support-bot/agents/support-bot', 'Agent page'],
    ['#/p/support-bot/agents/support-bot/versions/7', 'Version v7 (A1 page)'],
    ['#/p/support-bot/agents/support-bot/versions/7?compare=6', 'Diff v6 → v7 (A1 page)'],
    ['#/p/support-bot/agents/support-bot?ver=7&compare=6', 'Diff v6 → v7 (A2 drawer)'],
    ['#/p/support-bot/agents/triage', 'Agent with 312 versions'],
    ['#/p/support-bot/agents/ghost', 'Unknown agent (deep link)'],
    ['#/p/support-bot/agents/support-bot/versions/99', 'Unknown version (deep link)'],
    ['#/p/support-bot/runs?agent=refund-agent&ver=3', 'Runs filtered by version'],
    ['#/admin/audit', 'Audit: agent rows'],
  ]]);
  const add = (k, list) => { C.EXTRA_STATES[k] = [...(C.EXTRA_STATES[k] || []), ...list]; };
  add('agents', [['ag-one', 'one agent'], ['ag-busy', '503 database busy'], ['ag-no-aliases', 'no aliases (order-status)'], ['ag-hist-empty', 'history empty'], ['ag-diff', 'diff vs previous'], ['ag-diff-same', 'diff: identical (v3, v5)'], ['ag-diff-big', 'diff: too large (v1, v2)'], ['ag-create', 'dialog: create version'], ['ag-create-first', 'dialog: first version'], ['ag-create-invalid', 'create: invalid'], ['ag-create-secret', 'create: secret found'], ['ag-create-unchanged', 'create: unchanged 409'], ['ag-create-limit', 'create: limit 409'], ['ag-create-big', 'create: over 64 KiB'], ['ag-create-busy', 'create: saving'], ['ag-created', 'created v8 (highlighted)'], ['ag-move', 'dialog: move prod (back to v6)'], ['ag-move-busy', 'move: moving'], ['ag-move-race', 'move: 409 ALIAS_MOVED'], ['ag-moved', 'moved (history row)'], ['ag-alias-new', 'dialog: new alias'], ['ag-alias-limit', 'new alias: 20 reached']]);
  add('trace', [['ag-run-fallback', 'version: fallback'], ['ag-run-none', 'version: none'], ['ag-run-text', 'version: not a number']]);
  add('runs', [['ag-run-fallback', 'version: fallback (peek)']]);
  const DIALOG = (x) => x.startsWith('ag-create') || x.startsWith('ag-move') || x.startsWith('ag-alias');
  const openState = () => {
    const x = st(); const r = C.route();
    if (!(r.parts[0] === 'p' && r.parts[2] === 'agents')) return;
    if (C.v7() === 'a2' && r.parts[3] && !r.parts[4] && !r.query.get('ver') && ['ag-diff', 'ag-diff-same', 'ag-diff-big'].includes(x)) { window.history.replaceState(null, '', location.pathname + location.search + C.withQuery({ ver: x === 'ag-diff-same' ? 5 : x === 'ag-diff-big' ? 2 : 7 })); C.rerender(); }
    if (!DIALOG(x) || document.querySelector('.dlg-backdrop')) return;
    if (x === 'ag-create-first') setTimeout(() => createDialog(null, true), 0);
    else if (x.startsWith('ag-create')) setTimeout(() => createDialog(7, false), 0);
    else setTimeout(() => moveDialog('prod', null), 0);
  };
  window.addEventListener('hashchange', () => setTimeout(openState, 0));
  const setMock = C.setMock; C.setMock = (k, v) => { setMock(k, v); if (k === 'state' || k === 'v7') openState(); };
  setTimeout(openState, 0);
})();
