/* Phase 8 (stage 8.0) evals and CI gates (G7) for sketch A, two variants behind the strip's Evals switch (?v8=e1|e2):
 *   E1 "Trend first": suite page reads top-down (gate card → trend chart → version comparison → runs table); the run
 *      page leads with a verdict banner and a full-width case table; a case opens its history as its own page.
 *   E2 "Runs first": suite page leads with the runs table, trend and versions sit in tabs beside it; the run page shows
 *      the verdict as a stats strip and splits cases (left) from the selected case's detail and history (right, the
 *      trace page's detail-panel grammar; the run peek's drawer below 1100 px).
 * Both: suites list, gate dialog (admin) with the owner-approved extra E2 "Test this gate", the agent page's per-version
 * eval verdicts (extra E8), audit rows, delete preview, runs/errors "Include eval runs", suite delete, key scope, System
 * purge row. Extras toggle in the strip (?x8=test,lastverdict; both owner-approved, so on by default). Plan §11.1. */
(function () {
  'use strict';
  const D = window.SK, C = window.SKC, B = window.SKB;
  const e = C.esc; const st = () => C.state();
  C.v8 = () => (C.mock().v8 === 'e2' ? 'e2' : 'e1');
  const X = (k) => C.mock().x8.split(',').includes(k);
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const iso = (t) => new Date(t).toISOString();
  const ago = (ms) => iso(D.NOW - ms);
  const me = () => (C.role() === 'local' ? 'local (logins off)' : 'Ana Lima');
  const pct = (v) => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(1).replace(/\.0$/, '')}%`);
  const sc = (v) => v.toFixed(2);

  // ------------------------------------------------------------------ sample data (one story; agrees with phase 7)
  // support-bot's versions: v5 (8 d ago), v6 (6 d ago), v7 (2 h 10 min ago); prod → v7 since 2 h ago, staging → v7.
  // support-replies: 200 cases, gate on (min 90%, helpfulness ≥ 0.80, vs prod on refs/heads/main, max drop 5 pts, no
  // new failures). Its newest run (a PR's code change on the same agent v7) fails; the baseline is the v7 main run.
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const sha = () => Math.floor(rnd() * 0xfffffff).toString(16).padStart(7, '0');
  const SUP = []; // newest first
  const verAt = (t) => (t < 2 * HOUR + 10 * MIN ? 7 : t < 6 * DAY + 1 * HOUR ? 6 : t < 8 * DAY + 3 * HOUR ? 5 : 3);
  for (let i = 0; i < 46; i++) {
    const t = i === 0 ? 25 * MIN : i === 1 ? 1 * HOUR + 40 * MIN : i === 2 ? 2 * HOUR + 5 * MIN : 3 * HOUR + (i - 3) * 15.5 * HOUR;
    const v = verAt(t); const main = i === 2 || (i > 0 && i % 3 === 0); // SUP[1] is a PR run; v7's newest main run is SUP[2], the baseline
    let rate = v === 7 ? 0.945 : v === 6 ? 0.92 + rnd() * 0.03 : v === 5 ? 0.9 + rnd() * 0.04 : 0.86 + rnd() * 0.08;
    if (i === 0) rate = 0.86; if (i === 2) rate = 0.93; if (i === 17) rate = 0.84; if (i === 29) rate = 0.885;
    const passed = Math.round(rate * 200); rate = passed / 200;
    const help = +(0.78 + rate * 0.1 + (rnd() - 0.5) * 0.02).toFixed(2), tone = +(0.88 + (rnd() - 0.5) * 0.04).toFixed(2);
    const verdict = rate < 0.9 || help < 0.8 || i === 0 ? 'fail' : 'pass';
    SUP.push({ id: `er_${(9_312 - i).toString(36)}${sha().slice(0, 4)}`, t, at: ago(t), v, alias: v === 7 ? 'prod' : null, sha: i === 0 ? '5e0c2d9' : sha(), ref: main ? 'refs/heads/main' : i === 0 ? 'refs/pull/412/merge' : i === 1 ? 'refs/pull/411/merge' : `refs/pull/${400 - i}/merge`, cases: 200, passed, rate, scores: { helpfulness: help, tone }, verdict, durMs: 4 * MIN + Math.floor(rnd() * 90_000) });
  }
  const BASE = SUP[2]; // v7 on main, passed: the baseline of the failing newest run
  SUP[0].baseline = BASE.id; SUP[0].scores = { helpfulness: 0.79, tone: 0.9 };
  for (const r of SUP.slice(1)) if (r.verdict === 'pass' || r.ref === 'refs/heads/main') r.baseline = SUP.find((x) => x.t > r.t && x.ref === 'refs/heads/main' && x.verdict === 'pass')?.id || null;
  // refund-policy: gated, all pass; retrieval-kb: no gate (verdict none, no agent: evalRetrieval runs no loop);
  // triage-routing: > 500 runs in 90 days (dense trend), 1,000 cases per run, no agent alias on its gate.
  const RP = Array.from({ length: 12 }, (_, i) => ({ id: `er_rp${i}${sha().slice(0, 3)}`, t: 1 * HOUR + i * 2.5 * DAY, v: 3, sha: sha(), ref: 'refs/heads/main', cases: 48, passed: 48 - (i % 4 === 1 ? 1 : 0), verdict: 'pass', scores: {}, agent: 'refund-agent' })).map((r) => ({ ...r, at: ago(r.t), rate: r.passed / r.cases }));
  const RK = Array.from({ length: 9 }, (_, i) => ({ id: `er_rk${i}${sha().slice(0, 3)}`, t: 5 * HOUR + i * 3 * DAY, v: null, sha: sha(), ref: 'refs/heads/main', cases: 64, passed: 58 + (i % 3), verdict: 'none', scores: { recall_at_5: 0.82 + i * 0.004, mrr: 0.71 } })).map((r) => ({ ...r, at: ago(r.t), rate: r.passed / r.cases }));
  const TRN = 640;
  const TR = Array.from({ length: TRN }, (_, i) => { const t = 40 * MIN + i * 3.3 * HOUR; const passed = 930 + Math.floor(rnd() * 60) - (i === 0 ? 40 : 0); return { id: `er_tr${i}`, t, at: ago(t), v: i < 1 ? 312 : 311, agent: 'triage', sha: sha(), ref: i % 5 ? 'refs/heads/main' : `refs/pull/${900 - i}/merge`, cases: 1000, passed, rate: passed / 1000, verdict: passed / 1000 >= 0.93 ? 'pass' : 'fail', scores: {} }; });
  const GATES = {
    'support-replies': { minPassRate: 0.9, minScores: { helpfulness: 0.8 }, baseline: { alias: 'prod', ref: 'refs/heads/main', maxDrop: 0.05, noNewFailures: true, onMissing: 'pass' }, by: 'Ana Lima', at: ago(3 * DAY + 2 * HOUR) },
    'refund-policy': { minPassRate: 0.95, minScores: {}, baseline: null, by: 'Rui Costa', at: ago(12 * DAY) },
    'retrieval-kb': null,
    'triage-routing': { minPassRate: 0.93, minScores: {}, baseline: { alias: 'prod', ref: 'refs/heads/main', maxDrop: 0.02, noNewFailures: false, onMissing: 'fail' }, by: 'Rui Costa', at: ago(20 * DAY) },
  };
  const SUITES = () => {
    const s = st();
    if (s === 'empty' || s === 'ev-only') return [];
    const all = [
      { id: 'support-replies', agent: 'support-bot', runs: SUP, gate: GATES['support-replies'] },
      { id: 'triage-routing', agent: 'triage', runs: TR, gate: GATES['triage-routing'] },
      { id: 'refund-policy', agent: 'refund-agent', runs: RP, gate: GATES['refund-policy'] },
      { id: 'retrieval-kb', agent: null, runs: RK, gate: null },
    ];
    if (s === 'ev-deleted') return all.filter((x) => x.id !== 'support-replies');
    if (s === 'ev-gate-cleared') all[0] = { ...all[0], gate: null };
    if (s === 'ev-gate-saved') all[0] = { ...all[0], gate: { ...all[0].gate, minPassRate: 0.85, by: me(), at: ago(3_000) } };
    return all;
  };
  const suiteById = (id) => SUITES().find((x) => x.id === id) || (st() === 'empty' ? null : null);
  const in30 = (s) => s.runs.filter((r) => r.t <= 30 * DAY).length;
  window.SKC8 = { SUITES, SUP };

  // cases of a run: 200 for support-replies (17 fail on the newest run, 5 of them newly failing vs the baseline)
  const LONG_ID = 'locale/pt-BR/refund-request-after-31-days-with-partial-shipment-and-gift-card-balance-split-across-two-orders-escalate-x';
  const LONG_DETAIL = 'Expected the answer to name the 30-day window and hand off to refund-agent; the reply promised a refund of the gift-card part directly ("I have refunded R$ 120,00 to your card"), which the prompt forbids, and answered in English after the first sentence.';
  const NAMES = ['refund/late-delivery', 'refund/no-receipt', 'tone/angry-customer', 'locale/es-greeting', 'escalate/over-500', 'order/lookup-before-promise', 'faq/shipping-times', 'faq/returns-window', 'handoff/refund-agent', 'locale/de-short-answer'];
  const casesOf = (suite, run) => {
    const n = run.cases; const failN = run.cases - run.passed; const out = [];
    for (let i = 0; i < n; i++) {
      const id = suite.id === 'support-replies' && i === 0 ? LONG_ID : suite.id === 'support-replies' && i === 1 ? 'locale/ja/返品 📦 after 30 days' : `${NAMES[i % NAMES.length]}-${String(Math.floor(i / NAMES.length) + 1).padStart(2, '0')}`;
      const pass = i >= failN; const newly = !pass && run.baseline && i < 5;
      const tr = i % 9 === 4 ? 'none' : i % 13 === 6 ? 'notstored' : i === 2 && st() === 'ev-run-xproj' ? 'xproj' : 'ok';
      out.push({ id, pass, newly, scores: suite.id === 'retrieval-kb' ? { recall_at_5: pass ? 1 : 0.4 } : suite.id === 'support-replies' ? { helpfulness: pass ? 0.86 + (i % 7) * 0.01 : 0.52 + (i % 5) * 0.04, tone: 0.9 } : {}, metric: pass ? null : i === 0 ? 'judge: policy' : i % 2 ? 'contains' : 'judge: helpfulness', detail: pass ? null : i === 0 ? LONG_DETAIL : i % 2 ? 'Missing "30 days" in the reply.' : 'Judge: answer skips the order lookup before promising a date.', trace: tr, runId: tr === 'ok' || tr === 'xproj' ? `run_${(4_000 + i).toString(36)}c9e1` : null });
    }
    return out;
  };

  // ------------------------------------------------------------------ shared pieces
  const href = (pid, ...p) => `#/p/${pid}/evals${p.length ? '/' + p.map(encodeURIComponent).join('/') : ''}`;
  const crumbs = (pid, items) => `<nav class="a-crumbs" aria-label="Breadcrumb"><a href="#/p/${pid}/evals">Evals</a>${items.map(([h, t]) => `${C.icon('right', 12)}${h ? `<a href="${h}" class="mono trunc">${e(t)}</a>` : `<span class="mono trunc" title="${e(t)}">${e(t)}</span>`}`).join('')}</nav>`;
  const vPill = (v) => (v === 'pass' ? C.pill('ok', 'Pass') : v === 'fail' ? C.pill('error', 'Fail') : C.pill('skipped', 'No gate'));
  const gateSummary = (g) => {
    if (!g) return '<span class="muted">No gate — recorded only</span>';
    const p = [`pass rate ≥ ${pct(g.minPassRate)}`, ...Object.entries(g.minScores).map(([k, v]) => `${e(k)} ≥ ${sc(v)}`)];
    if (g.baseline) p.push(`vs <span class="mono">${e(g.baseline.alias)}</span> on <span class="mono">${e(g.baseline.ref.replace('refs/heads/', ''))}</span>: drop ≤ ${Math.round(g.baseline.maxDrop * 100)} pts${g.baseline.noNewFailures ? ', no new failures' : ''}`);
    return p.join(' · ');
  };
  const verLink = (pid, agent, v) => (agent && v ? `<a class="link mono" href="#/p/${pid}/agents/${e(agent)}/versions/${v}" title="${e(agent)} version ${v}">v${v}</a>` : '<span class="muted">—</span>');
  const errProblem = (what) => C.problem({ status: 500, code: 'INTERNAL', title: `Couldn't load ${what}`, detail: 'The Console answered with an error.', fix: 'Retry. If it keeps failing, check the server log for this request id.', requestId: 'req-8e20b4' });
  const notFound = (header, title, body, h, label) => header('Not found', '') + C.empty(title, body, `<a class="btn btn-secondary" href="${h}">${e(label)}</a>`);
  const memberNote = () => (C.isAdmin() ? '' : `<p class="member-note">${C.icon('lock', 14)}Admins edit gates and delete suites.</p>`);
  const SNIPPET = `# CI step, after your eval script wrote eval-results.json\nnpx steward-eval post eval-results.json --junit junit.xml\n# env: STEWARD_CONSOLE_URL, STEWARD_CONSOLE_KEY (a key of scope evals)`;

  // ------------------------------------------------------------------ S2 suites list
  const listPage = (pid, header) => {
    const s = st(); const list = SUITES();
    let body;
    if (s === 'loading') body = `<div class="table-wrap"><table class="tbl"><tbody>${C.skelRows(4, 6)}</tbody></table></div>`;
    else if (s === 'error') body = errProblem('eval suites');
    else if (!list.length) body = `<div class="empty ev-empty"><strong>No eval suites yet</strong><p class="muted">A suite is a named set of test cases your CI runs against an agent. Each run posts its results here; a gate can then pass or fail the CI job.</p><pre class="code ev-snip" tabindex="0" aria-label="CI snippet">${e(SNIPPET)}</pre><div class="row-gap">${C.copyBtn('npx steward-eval post eval-results.json --junit junit.xml', 'Copy command')}<a class="link small" href="#/p/${pid}/evals">docs/console.md, Evals and CI gates</a></div></div>`;
    else body = `<div class="table-wrap"><table class="tbl tbl-click ev-suites"><caption class="sr-only">Eval suites, last run first</caption><thead><tr><th scope="col">Suite</th><th scope="col">Gate</th><th scope="col">Last verdict</th><th scope="col" class="num">Pass rate</th><th scope="col" class="num">Runs (30 d)</th><th scope="col">Last run</th></tr></thead><tbody>${list.map((x) => { const r = x.runs[0]; return `<tr tabindex="0" data-href="${href(pid, x.id)}"><td class="c-name"><a class="link mono trunc" href="${href(pid, x.id)}">${e(x.id)}</a></td><td class="ev-c-gate"><span class="trunc" title="${e(gateSummary(x.gate).replace(/<[^>]+>/g, ''))}">${gateSummary(x.gate)}</span></td><td>${vPill(r.verdict)}</td><td class="num">${pct(r.rate)}</td><td class="num">${C.num(in30(x))}</td><td class="ev-c-when"><span class="trunc">${C.rel(r.at)}</span></td></tr>`; }).join('')}</tbody></table></div>`;
    const hint = list.length && !['loading', 'error'].includes(s) ? `<span class="muted">Suites posted by CI with <span class="mono">steward-eval post</span>, last run first</span>` : '<span class="muted">Test-case suites run by CI, and the gates that pass or fail them</span>';
    return header('Evals', hint) + memberNote() + (s === 'ev-deleted' ? `<div class="callout callout-info" role="status">${C.icon('info', 16)}<div><strong>Suite support-replies deleted</strong><p>Its 46 runs are gone from every list; about 9,200 case rows are removed in the background.</p></div></div>` : '') + body;
  };

  // ------------------------------------------------------------------ S3 trend chart (plain SVG, markers + legend row)
  const RANGES = [['30', '30 days'], ['90', '90 days'], ['365', '365 days']];
  const range = () => Number(C.route().query.get('range') || 30);
  const trend = (suite, pid) => {
    const s = st(); const days = range(); const agentF = C.route().query.get('ver') || '';
    let runs = suite.runs.filter((r) => r.t <= days * DAY && (!agentF || String(r.v) === agentF));
    if (s === 'ev-trend-one') runs = runs.slice(0, 1);
    const g = suite.gate; const W = 800, H = 200, padY = 10;
    const lo = suite.id === 'triage-routing' ? 0.9 : 0.8; const y = (v) => padY + (1 - (v - lo) / (1 - lo)) * (H - 2 * padY);
    const x = (t) => W - (t / (days * DAY)) * W;
    const dense = runs.length > 500;
    let marks = '';
    if (dense) {
      const byDay = new Map(); for (const r of runs) { const d = Math.floor(r.t / DAY); const a = byDay.get(d) || []; a.push(r.rate); byDay.set(d, a); }
      const pts = [...byDay.entries()].sort((a, b) => b[0] - a[0]).map(([d, a]) => [x((d + 0.5) * DAY), Math.min(...a), Math.max(...a), a.reduce((p, c) => p + c, 0) / a.length]);
      marks = `<path class="ev-band" d="M${pts.map((p) => `${p[0].toFixed(1)},${y(p[2]).toFixed(1)}`).join('L')}L${pts.slice().reverse().map((p) => `${p[0].toFixed(1)},${y(p[1]).toFixed(1)}`).join('L')}Z"/><path class="ev-line" d="M${pts.map((p) => `${p[0].toFixed(1)},${y(p[3]).toFixed(1)}`).join('L')}"/>`;
    } else {
      marks = (runs.length > 1 ? `<path class="ev-line" d="M${runs.map((r) => `${x(r.t).toFixed(1)},${y(r.rate).toFixed(1)}`).join('L')}"/>` : '') + runs.map((r) => { const cx = x(r.t).toFixed(1), cy = y(r.rate).toFixed(1); const t = `${C.abs(r.at)} · ${pct(r.rate)} · ${r.verdict}`; return r.verdict === 'fail' ? `<rect class="ev-pt ev-pt-fail" x="${cx - 5}" y="${cy - 5}" width="10" height="10" transform="rotate(45 ${cx} ${cy})"><title>${t}</title></rect>` : `<circle class="ev-pt ${r.verdict === 'pass' ? 'ev-pt-pass' : 'ev-pt-none'}" cx="${cx}" cy="${cy}" r="5"><title>${t}</title></circle>`; }).join('');
    }
    const ticks = [1, (1 + lo) / 2, lo].map((v) => `<span class="ev-yl" style="top:${(y(v) / H * 100).toFixed(1)}%">${pct(v)}</span>`).join('');
    const minLine = g ? `<line class="ev-min" x1="0" x2="${W}" y1="${y(g.minPassRate).toFixed(1)}" y2="${y(g.minPassRate).toFixed(1)}"/>` : '';
    const versions = [...new Set(suite.runs.map((r) => r.v).filter(Boolean))].sort((a, b) => b - a).slice(0, 6);
    const filt = `<div class="row-gap ev-tr-f">${`<span class="sk-seg" role="group" aria-label="Range">${RANGES.map(([v, l]) => `<button type="button" aria-pressed="${String(days) === v}" data-action="ev-range" data-val="${v}">${l}</button>`).join('')}</span>`}${suite.agent ? `<label class="select-wrap"><span class="sr">Agent version</span><select data-change="ev-ver" aria-label="Agent and version"><option value="">${e(suite.agent)} · all versions</option>${versions.map((v) => `<option value="${v}" ${agentF === String(v) ? 'selected' : ''}>${e(suite.agent)} v${v}</option>`).join('')}</select>${C.icon('down', 14, 'select-chev')}</label>` : ''}<button class="btn btn-ghost btn-sm" data-action="ev-table" aria-pressed="${!!C.route().query.get('tbl')}">${C.route().query.get('tbl') ? 'Show chart' : 'Show as table'}</button></div>`;
    if (C.route().query.get('tbl')) return filt + `<div class="table-wrap"><table class="tbl ev-trend-t"><caption class="sr-only">Pass rate per run</caption><thead><tr><th scope="col">Run</th><th scope="col">Version</th><th scope="col">Verdict</th><th scope="col" class="num">Pass rate</th></tr></thead><tbody>${runs.slice(0, 20).map((r) => `<tr><td>${C.abs(r.at)}</td><td>${verLink(pid, suite.agent, r.v)}</td><td>${vPill(r.verdict)}</td><td class="num">${pct(r.rate)}</td></tr>`).join('')}</tbody></table></div><div class="pager"><span class="muted small">${Math.min(20, runs.length)} of ${C.num(runs.length)} runs · newest first</span></div>`;
    const leg = `<div class="ev-legend small" aria-hidden="${dense}">${dense ? `<span><span class="ev-k ev-k-band"></span>daily min–max</span><span><span class="ev-k ev-k-line"></span>daily mean</span>` : `<span><span class="ev-k ev-k-pass"></span>pass</span><span><span class="ev-k ev-k-fail"></span>fail</span><span><span class="ev-k ev-k-none"></span>no gate</span>`}${g ? `<span><span class="ev-k ev-k-min"></span>min pass rate ${pct(g.minPassRate)}</span>` : ''}</div>`;
    return filt + (dense ? `<p class="small muted ev-dense">${C.num(runs.length)} runs in ${days} days: showing the daily mean and range. Use the table for single runs.</p>` : '') + `<figure class="ev-chart"><div class="ev-plot">${ticks}<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Pass rate per run over ${days} days; ${runs.length} runs">${minLine}${marks}</svg></div><div class="ev-xl small muted"><span>${days} days ago</span><span>now</span></div>${leg}</figure>` + (runs.length === 1 ? `<p class="small muted">One run so far; the trend fills in as CI posts more.</p>` : '');
  };
  const versionsTable = (suite, pid) => {
    if (!suite.agent) return `<p class="muted small ev-none">These runs carry no agent version (retrieval evals run no agent loop).</p>`;
    const vs = [...new Set(suite.runs.map((r) => r.v))].sort((a, b) => b - a).slice(0, 8);
    const keys = Object.keys(suite.runs[0].scores);
    return `<div class="table-wrap"><table class="tbl ev-vers"><caption class="sr-only">Pass rate by agent version</caption><thead><tr><th scope="col">Version</th><th scope="col" class="num">Runs</th><th scope="col" class="num">Mean pass rate</th>${keys.map((k) => `<th scope="col" class="num">${e(k)}</th>`).join('')}<th scope="col">Last run</th></tr></thead><tbody>${vs.map((v) => { const rs = suite.runs.filter((r) => r.v === v); const m = rs.reduce((p, r) => p + r.rate, 0) / rs.length; return `<tr><td>${verLink(pid, suite.agent, v)}</td><td class="num">${C.num(rs.length)}</td><td class="num">${pct(m)}</td>${keys.map((k) => `<td class="num">${sc(rs.reduce((p, r) => p + r.scores[k], 0) / rs.length)}</td>`).join('')}<td><span class="trunc">${C.rel(rs[0].at)}</span></td></tr>`; }).join('')}</tbody></table></div>`;
  };
  const runsTable = (suite, pid, n = 25) => {
    const rs = suite.runs.slice(0, n);
    return `<div class="table-wrap"><table class="tbl tbl-click ev-runs"><caption class="sr-only">Runs of ${e(suite.id)}, newest first</caption><thead><tr><th scope="col">Received</th><th scope="col">Git</th><th scope="col">Version</th><th scope="col">Verdict</th><th scope="col" class="num">Pass rate</th><th scope="col">Baseline</th></tr></thead><tbody>${rs.map((r) => { const b = suite.runs.find((x) => x.id === r.baseline); return `<tr tabindex="0" data-href="${href(pid, suite.id, 'runs', r.id)}"><td class="ev-c-when"><a class="link" href="${href(pid, suite.id, 'runs', r.id)}">${C.rel(r.at)}</a></td><td class="ev-c-git"><span class="trunc" title="${e(r.sha)} ${e(r.ref)}"><span class="mono">${e(r.sha)}</span> <span class="muted mono">${e(r.ref.replace('refs/heads/', '').replace('/merge', ''))}</span></span></td><td class="ev-c-ver">${verLink(pid, suite.agent, r.v)}${r.alias ? ` <span class="ag-alias ag-alias-s mono">${e(r.alias)}</span>` : ''}</td><td>${vPill(r.verdict)}</td><td class="num">${pct(r.rate)}</td><td class="ev-c-base">${b ? `<a class="link small" href="${href(pid, suite.id, 'runs', b.id)}">${C.rel(b.at).replace(/<[^>]+>/g, '')}</a>` : '<span class="muted small">—</span>'}</td></tr>`; }).join('')}</tbody></table></div><div class="pager"><span class="muted small">${rs.length} of ${C.num(suite.runs.length)} · newest first</span>${suite.runs.length > rs.length ? '<button class="btn btn-secondary btn-sm" data-action="ev-more">Load more</button>' : ''}</div>`;
  };
  const gateCard = (suite) => {
    const g = suite.gate; const admin = C.isAdmin();
    const noAgent = st() === 'ev-gate-noagent' || (!suite.agent && g && g.baseline);
    return `<section class="ev-gate" aria-labelledby="ev-h-gate"><div class="ev-gate-h"><h2 id="ev-h-gate" class="h-sec">Gate</h2>${admin ? `<div class="row-gap">${g ? `<button class="btn btn-secondary btn-sm" data-action="ev-gate">Edit gate</button>` : `<button class="btn btn-primary btn-sm" data-action="ev-gate">Add a gate</button>`}</div>` : ''}</div><p class="ev-gate-s">${gateSummary(g)}</p>${g ? `<p class="small muted">Set ${C.rel(g.at)} by ${e(g.by)} · the CI step fails when a run fails the gate</p>` : '<p class="small muted">Runs are stored and charted; nothing fails CI.</p>'}${noAgent ? `<div class="callout callout-warning" role="status">${C.icon('warn', 16)}<div><strong>The gate cannot resolve its baseline</strong><p>The last run carried no agent id, so <span class="mono">prod</span> has nothing to point at. Post runs with <span class="mono">agent</span> set, or remove the baseline rule.</p></div></div>` : ''}</section>`;
  };
  const suitePage = (pid, header, suite) => {
    const s = st(); const admin = C.isAdmin(); const v = C.v8();
    const cr = crumbs(pid, [[null, suite.id]]);
    const del = admin ? `<button class="btn btn-ghost btn-sm" data-action="ev-delete">Delete suite</button>` : '';
    if (s === 'loading') return cr + header(`<span class="mono">${e(suite.id)}</span>`, '') + C.skelBlock(3) + '<div class="a-gap"></div>' + `<div class="table-wrap"><table class="tbl"><tbody>${C.skelRows(8, 6)}</tbody></table></div>`;
    if (s === 'error') return cr + header(`<span class="mono">${e(suite.id)}</span>`, '') + errProblem('this suite');
    const last = suite.runs[0];
    const sub = `<span class="muted">${C.num(suite.runs.length)} runs · last ${C.rel(last.at)}${suite.agent ? ` · agent <a class="link mono" href="#/p/${pid}/agents/${e(suite.agent)}">${e(suite.agent)}</a>` : ''}</span>`;
    if (v === 'e1') {
      return cr + header(`<span class="mono trunc">${e(suite.id)}</span>`, sub, del) + memberNote() + gateCard(suite) +
        `<section class="ev-sec" aria-labelledby="ev-h-tr"><h2 id="ev-h-tr" class="h-sec">Pass rate per run</h2>${trend(suite, pid)}</section>` +
        `<section class="ev-sec" aria-labelledby="ev-h-v"><h2 id="ev-h-v" class="h-sec">By agent version</h2>${versionsTable(suite, pid)}</section>` +
        `<section class="ev-sec" aria-labelledby="ev-h-r"><h2 id="ev-h-r" class="h-sec">Runs</h2>${runsTable(suite, pid)}</section>`;
    }
    const tab = C.route().query.get('tab') || 'runs';
    const tabBtn = (k, t) => `<a role="tab" class="tab" id="ev-t-${k}" aria-selected="${tab === k}" aria-controls="ev-panel" href="${href(pid, suite.id)}?tab=${k}">${t}</a>`;
    const gateLine = `<div class="ev-gate-line">${vPill(last.verdict)}<span class="ev-gate-s"><span class="muted">Gate:</span> ${gateSummary(suite.gate)}</span>${admin ? `<button class="btn btn-secondary btn-sm" data-action="ev-gate">${suite.gate ? 'Edit gate' : 'Add a gate'}</button>` : ''}</div>`;
    const panel = tab === 'trend' ? trend(suite, pid) : tab === 'versions' ? versionsTable(suite, pid) : runsTable(suite, pid);
    return cr + header(`<span class="mono trunc">${e(suite.id)}</span>`, sub, del) + memberNote() + gateLine + (st() === 'ev-gate-noagent' ? gateCard(suite).replace(/^[\s\S]*?(<div class="callout)/, '$1').replace('</section>', '') : '') +
      `<div class="tabs ev-tabs" role="tablist" aria-label="Suite">${tabBtn('runs', `Runs <span class="muted">${C.num(suite.runs.length)}</span>`)}${tabBtn('trend', 'Trend')}${tabBtn('versions', 'By version')}</div><div id="ev-panel" role="tabpanel" aria-labelledby="ev-t-${tab}" class="ev-panel">${panel}</div>`;
  };

  // ------------------------------------------------------------------ S4 run page (+ S5 case history)
  const runReasons = (suite, run) => {
    const s = st(); const g = suite.gate; const out = [];
    if (s === 'ev-run-nobase') return ['gate cannot resolve its baseline: no passing run of support-bot v7 (prod) on refs/heads/main yet; on missing baseline = pass'];
    if (!g) return [];
    if (run.rate < g.minPassRate) out.push(`pass rate ${pct(run.rate)} is below the minimum ${pct(g.minPassRate)}`);
    for (const [k, m] of Object.entries(g.minScores)) if (run.scores[k] < m) out.push(`${k} mean ${sc(run.scores[k])} is below ${sc(m)}`);
    const b = suite.runs.find((x) => x.id === run.baseline);
    if (g.baseline && b && b.rate - run.rate > g.baseline.maxDrop) out.push(`pass rate dropped ${Math.round((b.rate - run.rate) * 100)} pts vs the baseline (max ${Math.round(g.baseline.maxDrop * 100)})`);
    if (g.baseline && g.baseline.noNewFailures && run.verdict === 'fail' && b) out.push('5 cases fail that passed on the baseline');
    return out;
  };
  const baselineLine = (suite, run, pid) => {
    if (!suite.gate || !suite.gate.baseline) return '<p class="small muted ev-base">No baseline rule on this gate.</p>';
    if (st() === 'ev-run-nobase' || !run.baseline) return `<p class="small muted ev-base">No baseline: no passing run of <span class="mono">${e(suite.agent)}</span> v7 (${e(suite.gate.baseline.alias)}) on <span class="mono">${e(suite.gate.baseline.ref)}</span> yet.</p>`;
    const b = suite.runs.find((x) => x.id === run.baseline);
    return `<p class="small ev-base">vs <span class="mono">${e(suite.gate.baseline.alias)}</span> (v${b.v}) on <span class="mono">${e(suite.gate.baseline.ref)}</span>, run <a class="link" href="${href(pid, suite.id, 'runs', b.id)}">${C.abs(b.at)}</a> · ${pct(b.rate)}</p>`;
  };
  const traceCell = (c, pid) => c.trace === 'ok' ? `<a class="link small" href="#/p/${pid}/runs/${e(c.runId)}">Open run</a>` : c.trace === 'xproj' ? `<a class="link small" href="#/p/eval-sandbox/runs/${e(c.runId)}" title="The case ran in project eval-sandbox">run in another project</a>` : c.trace === 'notstored' ? '<span class="muted small" title="Retention removed the run, or the exporter dropped it">run not stored</span>' : '<span class="muted small">no trace</span>';
  const caseRows = (suite, run, pid, cases, selectable) => cases.map((c) => {
    const old = st() === 'ev-run-old';
    const h = `${href(pid, suite.id, 'cases')}?id=${encodeURIComponent(c.id)}`;
    const sel = selectable && C.route().query.get('case') === c.id;
    return `<tr tabindex="0" ${selectable ? `data-action="ev-case" data-case="${e(c.id)}" ${sel ? 'aria-selected="true"' : ''}` : `data-href="${h}"`}><td class="ev-c-case"><span class="trunc mono" title="${e(c.id)}">${e(c.id)}</span>${c.newly ? ' <span class="pill pill-warning ev-new">newly failing</span>' : ''}</td><td>${c.pass ? C.pill('ok', 'Pass') : C.pill('error', 'Fail')}</td><td class="ev-c-sc num">${Object.entries(c.scores).map(([k, v]) => `<span title="${e(k)}">${sc(v)}</span>`).join(' · ') || '<span class="muted">—</span>'}</td>${selectable ? '' : `<td class="ev-c-det">${c.pass ? '<span class="muted">—</span>' : old ? '<span class="muted small">detail deleted after 30 days</span>' : `<span class="trunc" title="${e(c.detail)}"><span class="mono small muted">${e(c.metric)}</span> ${e(c.detail)}</span>`}</td><td class="ev-c-tr">${traceCell(c, pid)}</td>`}</tr>`;
  }).join('');
  const caseHead = (selectable) => `<thead><tr><th scope="col">Case</th><th scope="col">Result</th><th scope="col" class="num">Scores</th>${selectable ? '' : '<th scope="col">Detail</th><th scope="col">Trace</th>'}</tr></thead>`;
  const runPage = (pid, header, suite, runId) => {
    const s = st(); const run = suite.runs.find((r) => r.id === runId);
    const cr = (t) => crumbs(pid, [[href(pid, suite.id), suite.id], [null, t]]);
    if (!run) return cr(runId) + notFound(header, `No run ${runId} in ${suite.id}`, 'The link may point at a run that was deleted with its suite, or at another project.', href(pid, suite.id), `Back to ${suite.id}`);
    if (s === 'loading') return cr(C.mid(run.id, 6)) + header('Eval run', '') + C.skelBlock(3) + `<div class="table-wrap"><table class="tbl"><tbody>${C.skelRows(10, 5)}</tbody></table></div>`;
    if (s === 'error') return cr(C.mid(run.id, 6)) + header('Eval run', '') + errProblem('this run');
    const all = casesOf(suite, run); const failing = all.filter((c) => !c.pass);
    const onlyF = C.route().query.get('failing') === '1';
    const shown = (onlyF ? failing : all).slice(0, 50);
    const reasons = runReasons(suite, run);
    const verdict = s === 'ev-run-nobase' ? 'pass' : run.verdict;
    const title = `<span class="mono trunc">${e(suite.id)}</span> <span class="muted">· ${C.abs(run.at).replace(' UTC', '')}</span>`;
    const sub = `<span class="mono">${e(run.sha)}</span> <span class="muted mono">${e(run.ref)}</span> · ${suite.agent ? `${e(suite.agent)} ${verLink(pid, suite.agent, run.v)}` : '<span class="muted">no agent</span>'} · <span class="muted">${C.dur(run.durMs || 180_000)}</span>`;
    const filt = `<div class="row-gap ev-case-f"><span class="sk-seg" role="group" aria-label="Cases"><button type="button" aria-pressed="${!onlyF}" data-action="ev-failing" data-val="">All ${C.num(all.length)}</button><button type="button" aria-pressed="${onlyF}" data-action="ev-failing" data-val="1">Failing ${C.num(failing.length)}</button></span><span class="muted small">failing first, then by case id</span></div>`;
    const pager = `<div class="pager"><span class="muted small">${shown.length} of ${C.num(onlyF ? failing.length : all.length)} cases</span>${(onlyF ? failing.length : all.length) > shown.length ? '<button class="btn btn-secondary btn-sm" data-action="ev-more">Load more</button>' : ''}</div>`;
    if (C.v8() === 'e1') {
      const tone = verdict === 'pass' ? 'success' : verdict === 'fail' ? 'danger' : 'info';
      const banner = `<div class="callout callout-${tone} ev-verdict" role="status">${C.icon(verdict === 'pass' ? 'ok' : verdict === 'fail' ? 'error' : 'info', 16)}<div><strong>${verdict === 'pass' ? 'Passed the gate' : verdict === 'fail' ? 'Failed the gate' : 'No gate: recorded only'} · ${pct(run.rate)} (${C.num(run.passed)} of ${C.num(run.cases)} cases)</strong>${reasons.length ? `<ul class="ev-reasons">${reasons.map((r) => `<li>${e(r)}</li>`).join('')}</ul>` : verdict === 'pass' ? '<p>Every rule held.</p>' : ''}${Object.keys(run.scores).length ? `<p class="ev-means">Score means: ${Object.entries(run.scores).map(([k, v]) => `${e(k)} <strong>${sc(v)}</strong>`).join(' · ')}</p>` : ''}${baselineLine(suite, run, pid)}</div></div>`;
      return cr(C.mid(run.id, 6)) + header(title, sub) + banner +
        `<section class="ev-sec" aria-labelledby="ev-h-c"><h2 id="ev-h-c" class="h-sec">Cases</h2>${filt}<div class="table-wrap"><table class="tbl tbl-click ev-cases"><caption class="sr-only">Cases, failing first</caption>${caseHead(false)}<tbody>${caseRows(suite, run, pid, shown, false)}</tbody></table></div>${pager}</section>`;
    }
    // E2: stats strip + split pane (cases | selected case)
    const stats = [['Verdict', vPill(verdict)], ['Pass rate', `${pct(run.rate)} <span class="muted small">${C.num(run.passed)}/${C.num(run.cases)}</span>`], ...Object.entries(run.scores).map(([k, v]) => [`${e(k)} mean`, sc(v)]), ['Baseline', run.baseline && suite.gate && suite.gate.baseline && s !== 'ev-run-nobase' ? `<a class="link" href="${href(pid, suite.id, 'runs', run.baseline)}">${e(suite.gate.baseline.alias)} v${suite.runs.find((x) => x.id === run.baseline).v}</a>` : '<span class="muted">none</span>']];
    const reasonBox = reasons.length ? `<div class="callout callout-${verdict === 'fail' ? 'danger' : 'info'} ev-why" role="status">${C.icon(verdict === 'fail' ? 'error' : 'info', 16)}<div><strong>${verdict === 'fail' ? 'Why it failed' : 'Note'}</strong><ul class="ev-reasons">${reasons.map((r) => `<li>${e(r)}</li>`).join('')}</ul>${baselineLine(suite, run, pid)}</div></div>` : baselineLine(suite, run, pid);
    const selId = C.route().query.get('case') || (failing[0] || all[0]).id; const sel = all.find((c) => c.id === selId) || all[0];
    return cr(C.mid(run.id, 6)) + header(title, sub) + `<dl class="a-stats ev-run-stats">${stats.map(([k, v]) => `<div class="a-stat"><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` + reasonBox +
      `<div class="ev-split ${C.route().query.get('case') ? 'has-detail' : ''}"><div class="ev-split-l">${filt}<div class="table-wrap"><table class="tbl tbl-click ev-cases ev-cases-s"><caption class="sr-only">Cases, failing first</caption>${caseHead(true)}<tbody>${caseRows(suite, run, pid, shown, true).replace(`data-case="${e(sel.id)}" `, `data-case="${e(sel.id)}" aria-selected="true" `)}</tbody></table></div>${pager}</div><aside class="a-detail ev-detail" aria-label="Case ${e(sel.id)}">${caseDetail(suite, run, sel, pid)}</aside></div>`;
  };
  const caseDetail = (suite, run, c, pid) => `<div class="detail-head"><div class="detail-title">${c.pass ? C.pill('ok', 'Pass') : C.pill('error', 'Fail')}<h2 class="mono trunc" title="${e(c.id)}">${e(c.id)}</h2></div><button class="btn btn-ghost btn-icon-sm a-only-narrow" data-action="ev-case-close" aria-label="Close">${C.icon('x', 16)}</button></div><div class="detail-body"><dl class="kvs">${c.newly ? '<div class="kv"><dt>Change</dt><dd><span class="pill pill-warning">newly failing</span> passed on the baseline</dd></div>' : ''}<div class="kv"><dt>Scores</dt><dd>${Object.entries(c.scores).map(([k, v]) => `${e(k)} ${sc(v)}`).join(' · ') || '—'}</dd></div>${c.pass ? '' : `<div class="kv"><dt>Metric</dt><dd class="mono">${e(c.metric)}</dd></div><div class="kv"><dt>Detail</dt><dd class="ev-dd">${st() === 'ev-run-old' ? '<span class="muted">detail deleted after 30 days</span>' : e(c.detail)}</dd></div>`}<div class="kv"><dt>Trace</dt><dd>${traceCell(c, pid)}</dd></div></dl><h3 class="h-sec a-mt">Last runs of this case</h3>${histStrip(suite, c)}<p class="small"><a class="link" href="${href(pid, suite.id, 'cases')}?id=${encodeURIComponent(c.id)}">Full case history</a></p></div>`;
  const caseHist = (suite, id) => { if (st() === 'ev-case-one') return suite.runs.slice(0, 1).map((r) => ({ r, pass: false })); return suite.runs.slice(0, 30).map((r, i) => ({ r, pass: i === 0 ? !casesOf(suite, r).find((c) => c.id === id) || casesOf(suite, r).find((c) => c.id === id).pass : (i * 7 + id.length) % 11 !== 0 })); };
  const histStrip = (suite, id) => { const cid = typeof id === 'string' ? id : id.id; const h = caseHist(suite, cid).slice().reverse(); return `<div class="ev-strip" role="img" aria-label="Last ${h.length} runs: ${h.filter((x) => x.pass).length} passed, ${h.filter((x) => !x.pass).length} failed; oldest left">${h.map((x) => `<span class="ev-cell ${x.pass ? 'is-pass' : 'is-fail'}" title="${C.abs(x.r.at)} · ${x.pass ? 'pass' : 'fail'}"></span>`).join('')}</div><div class="ev-legend small"><span><span class="ev-k ev-k-pass ev-k-sq"></span>pass</span><span><span class="ev-k ev-k-fail ev-k-sq"></span>fail</span><span class="muted">oldest left · newest right</span></div>`; };
  const casePage = (pid, header, suite) => {
    const id = C.route().query.get('id') || LONG_ID; const h = caseHist(suite, id);
    const cr = crumbs(pid, [[href(pid, suite.id), suite.id], [null, id]]);
    if (st() === 'loading') return cr + header('Case', '') + C.skelBlock(2);
    if (st() === 'error') return cr + header('Case', '') + errProblem('this case');
    return cr + header(`<span class="mono trunc ev-case-t" title="${e(id)}">${e(id)}</span>`, `<span class="muted">${h.length === 1 ? 'Seen in one run so far' : `Last ${h.length} runs of ${e(suite.id)}`} · ${h.filter((x) => x.pass).length} passed</span>`) +
      histStrip(suite, id) + `<div class="a-gap"></div><div class="table-wrap"><table class="tbl tbl-click ev-chist"><caption class="sr-only">Runs of this case, newest first</caption><thead><tr><th scope="col">Run</th><th scope="col">Version</th><th scope="col">Git</th><th scope="col">Result</th></tr></thead><tbody>${h.map(({ r, pass }) => `<tr tabindex="0" data-href="${href(pid, suite.id, 'runs', r.id)}"><td class="ev-c-when"><a class="link" href="${href(pid, suite.id, 'runs', r.id)}">${C.rel(r.at)}</a></td><td>${verLink(pid, suite.agent, r.v)}</td><td class="ev-c-git"><span class="trunc"><span class="mono">${e(r.sha)}</span> <span class="muted mono">${e(r.ref.replace('refs/heads/', '').replace('/merge', ''))}</span></span></td><td>${pass ? C.pill('ok', 'Pass') : C.pill('error', 'Fail')}</td></tr>`).join('')}</tbody></table></div>`;
  };

  // ------------------------------------------------------------------ page entry
  B.evalsPage = (pid, header, r) => {
    const sid = r.parts[3] ? decodeURIComponent(r.parts[3]) : null;
    if (!sid) return listPage(pid, header);
    const suite = suiteById(sid) || (['empty', 'ev-only'].includes(st()) ? null : null);
    if (!suite) return crumbs(pid, [[null, sid]]) + notFound(header, `No suite ${sid} in this project`, 'Suite names are case-sensitive. A suite appears when CI first posts a run with that name.', `#/p/${pid}/evals`, 'Back to evals');
    if (r.parts[4] === 'runs' && r.parts[5]) return runPage(pid, header, suite, decodeURIComponent(r.parts[5]));
    if (r.parts[4] === 'cases') return casePage(pid, header, suite);
    return suitePage(pid, header, suite);
  };
  C.actions['ev-range'] = (t) => C.go(C.withQuery({ range: t.dataset.val === '30' ? null : t.dataset.val }));
  C.actions['ev-ver'] = (t) => C.go(C.withQuery({ ver: t.value || null }));
  C.actions['ev-table'] = () => C.go(C.withQuery({ tbl: C.route().query.get('tbl') ? null : '1' }));
  C.actions['ev-failing'] = (t) => C.go(C.withQuery({ failing: t.dataset.val || null }));
  C.actions['ev-more'] = () => C.toast('Loads the next 50 (keyset)');
  C.actions['ev-case'] = (t) => C.go(C.withQuery({ case: t.dataset.case }));
  C.actions['ev-case-close'] = () => C.go(C.withQuery({ case: null }));

  // ------------------------------------------------------------------ nav: Evals is a real item (owner pick E1, the default
  // v8; the "Evals · Later" mark is gone as phases 6/7 did). E2 keeps rendering behind ?v8=e2 as the round's record.
  const baseNavItem = B.navItem;
  B.navItem = (it) => { const x = baseNavItem ? baseNavItem(it) : it; return x && x[0] === 'evals' ? [x[0], x[1], x[2]] : x; };

  // ------------------------------------------------------------------ sketch strip
  const baseStripExtra = C.stripExtra;
  C.stripExtra = (seg) => {
    const on = C.mock().x8.split(',').filter(Boolean);
    const chk = (k, l) => `<label class="sk-f sk-check"><input type="checkbox" data-x8="${k}" ${on.includes(k) ? 'checked' : ''}><span>${l}</span></label>`;
    return (baseStripExtra ? baseStripExtra(seg) : '') + `<span class="sk-f"><span>Evals</span>${seg('v8', [['e1', 'E1 trend first (pick)'], ['e2', 'E2 runs first + split (dropped)']])}</span><span class="sk-f sk-x5"><span>Extras 8</span>${chk('test', 'E2 test gate')}${chk('lastverdict', 'E8 verdict per version')}</span>`;
  };
  document.addEventListener('change', (ev) => {
    const t = ev.target; if (!t.matches || !t.matches('[data-x8]')) return;
    const on = new Set(C.mock().x8.split(',').filter(Boolean)); if (t.checked) on.add(t.dataset.x8); else on.delete(t.dataset.x8);
    C.setMock('x8', [...on].join(','));
  });
  C.SCREENS.push(['Evals (phase 8)', [
    ['#/p/support-bot/evals', 'Suites list'],
    ['#/p/support-bot/evals/support-replies', 'Suite page (support-replies)'],
    ['#/p/support-bot/evals/triage-routing?range=90', 'Suite: dense trend (640 runs)'],
    ['#/p/support-bot/evals/retrieval-kb', 'Suite: no gate'],
    [`#/p/support-bot/evals/support-replies/runs/${SUP[0].id}`, 'Run page (fail)'],
    [`#/p/support-bot/evals/support-replies/runs/${SUP[2].id}`, 'Run page (pass, baseline)'],
    [`#/p/support-bot/evals/retrieval-kb/runs/${RK[0].id}`, 'Run page (no gate)'],
    [`#/p/support-bot/evals/triage-routing/runs/${TR[0].id}`, 'Run page (1,000 cases)'],
    [`#/p/support-bot/evals/support-replies/cases?id=${encodeURIComponent(LONG_ID)}`, 'Case history (128-char id)'],
    [`#/p/support-bot/evals/support-replies/cases?id=${encodeURIComponent('locale/ja/返品 📦 after 30 days')}`, 'Case history (emoji and /)'],
    ['#/p/support-bot/evals/ghost-suite', 'Unknown suite (deep link)'],
    ['#/p/support-bot/evals/support-replies/runs/er_missing', 'Unknown run (deep link)'],
  ]]);
  const add = (k, list) => { C.EXTRA_STATES[k] = [...(C.EXTRA_STATES[k] || []), ...list]; };
  add('evals', [['ev-deleted', 'suite deleted (toast + list)'], ['ev-trend-one', 'trend: one run'], ['ev-gate-noagent', 'gate: cannot resolve (no agent id)'], ['ev-run-nobase', 'run: no baseline yet'], ['ev-run-old', 'run: details deleted'], ['ev-run-xproj', 'run: case in another project'], ['ev-case-one', 'case: one run only'], ['ev-gate', 'dialog: edit gate'], ['ev-gate-invalid', 'gate: field errors'], ['ev-gate-tested', 'gate: tested (E2)'], ['ev-gate-clear', 'gate: clear confirmation'], ['ev-gate-412', 'gate: 412 changed'], ['ev-gate-first', 'gate: first gate'], ['ev-gate-first-412', 'gate: first gate 412'], ['ev-gate-saving', 'gate: saving'], ['ev-gate-saved', 'gate: saved'], ['ev-gate-cleared', 'gate: cleared'], ['ev-delete', 'dialog: delete suite'], ['ev-delete-412', 'delete: 412 changed']]);
  window.SKC8.add = add; window.SKC8.X = X; window.SKC8.helpers = { href, gateSummary, vPill, pct, sc, GATES, ago, me, MIN, HOUR, DAY, TR, RK, RP };
})();

;
/* Phase 8, part 2: gate dialog (S6, S13) with the owner-approved extra E2 "Test this gate", suite delete (S10), audit rows
 * (S7), project delete preview (S8), "Include eval runs" on runs and errors (S9), key scope (S11), System purge row (S12)
 * and the agent page's last eval verdict per version (extra E8). */
(function () {
  'use strict';
  const D = window.SK, C = window.SKC, B = window.SKB; const K = window.SKC8; const H = K.helpers;
  const e = C.esc; const st = () => C.state(); const X = K.X;
  const { ago, MIN, HOUR, DAY, pct, sc, vPill, gateSummary } = H;
  const suiteOf = () => { const id = C.route().parts[3] ? decodeURIComponent(C.route().parts[3]) : 'support-replies'; return K.SUITES().find((x) => x.id === id) || K.SUITES()[0]; };

  // ------------------------------------------------------------------ S6 gate dialog
  const ALIASES = { 'support-bot': ['prod', 'staging'], triage: ['prod', 'staging'], 'refund-agent': ['prod', 'staging'] };
  const gateDialog = () => {
    const s = st(); const suite = suiteOf(); const first = s.startsWith('ev-gate-first') || !suite.gate;
    const g = first ? { minPassRate: 0.9, minScores: {}, baseline: { alias: 'prod', ref: 'refs/heads/main', maxDrop: 0.05, noNewFailures: true, onMissing: 'pass' } } : suite.gate;
    const inv = s === 'ev-gate-invalid'; const busy = s === 'ev-gate-saving'; const noAgent = s === 'ev-gate-noagent' || !suite.agent;
    const keys = Object.keys(suite.runs[0].scores); const last = suite.runs[0];
    const race = s === 'ev-gate-412' ? `<div class="callout callout-warning" role="alert">${C.icon('warn', 16)}<div><strong>Rui Costa saved this gate 1 min ago</strong><p>Their gate: pass rate ≥ 92% · helpfulness ≥ 0.80 · vs <span class="mono">prod</span> on <span class="mono">main</span>: drop ≤ 5 pts, no new failures. Your edits are kept below; check them and save again to replace it. <span class="mono small">412 GATE_CHANGED</span></p></div></div>`
      : s === 'ev-gate-first-412' ? `<div class="callout callout-warning" role="alert">${C.icon('warn', 16)}<div><strong>A gate was added meanwhile</strong><p>Rui Costa added a gate to ${e(suite.id)} 40 s ago: pass rate ≥ 95%. Your rule is kept below; save again to replace theirs. <span class="mono small">412 GATE_CHANGED</span></p></div></div>` : '';
    const err = inv ? `<div class="callout callout-danger" id="ev-g-err" role="alert">${C.icon('error', 16)}<div><strong>2 fields are not valid</strong><p>Fix the marked fields and save again. <span class="mono small">400 GATE_INVALID</span></p></div></div>` : '';
    const scoreRows = (inv ? [['helpfulness', '1.4'], ['tone', '']] : Object.entries(g.minScores).map(([k, v]) => [k, sc(v)])).map(([k, v], i) => `<div class="ev-g-row"><span class="select-wrap"><select aria-label="Score ${i + 1}">${keys.map((x) => `<option ${x === k ? 'selected' : ''}>${e(x)}</option>`).join('')}</select>${C.icon('down', 14, 'select-chev')}</span><input aria-label="Minimum ${e(k)} mean" class="mono" value="${e(v)}" ${inv && i === 0 ? 'aria-invalid="true" aria-describedby="ev-g-s-m"' : ''}><button type="button" class="btn btn-ghost btn-icon-sm" aria-label="Remove score rule ${i + 1}">${C.icon('x', 14)}</button></div>${inv && i === 0 ? `<p class="field-msg" id="ev-g-s-m">${C.icon('error', 12)}A score minimum is between 0 and 1.</p>` : ''}`).join('');
    const b = g.baseline || { alias: 'prod', ref: 'refs/heads/main', maxDrop: 0.05, noNewFailures: true, onMissing: 'pass' };
    const tested = s === 'ev-gate-tested';
    const test = X('test') ? `<div class="ev-g-test ev-extra"><button type="button" class="btn btn-secondary btn-sm" data-action="ev-gate-test">Test this gate</button><span class="muted small">Checks the rule above against the last run (${C.rel(last.at).replace(/<[^>]+>/g, '')}, <span class="mono">${e(last.sha)}</span>); nothing is saved.</span></div>${tested ? `<div class="callout callout-danger ev-g-res" role="status">${C.icon('error', 16)}<div><strong>The last run would fail this gate</strong><ul class="ev-reasons"><li>pass rate ${pct(last.rate)} is below the minimum 88%</li><li>helpfulness mean ${sc(last.scores.helpfulness || 0)} is below 0.80</li><li>5 cases fail that passed on the baseline (prod v7, ${C.rel(K.SUP[2].at).replace(/<[^>]+>/g, '')})</li></ul><p class="small">With the saved gate it failed too. The 30 runs before it: 26 would pass, 4 would fail.</p></div></div>` : ''}` : '';
    const body = `${race}${err}${noAgent ? `<div class="callout callout-warning" role="status">${C.icon('warn', 16)}<div><strong>The baseline rule cannot resolve yet</strong><p>The suite's last run carried no agent id, so an alias has nothing to point at. Runs need <span class="mono">agent</span> set (the SDK's <span class="mono">writeResults</span> option), or leave the baseline off.</p></div></div>` : ''}
      ${first ? '<p class="small muted">A gate decides pass or fail for each new run of this suite; the CI step exits non-zero on fail. Runs already stored keep their verdict.</p>' : ''}
      <div class="field"><label for="ev-g-min">Minimum pass rate</label><span class="ev-g-pct"><input id="ev-g-min" class="mono" inputmode="decimal" value="${inv ? '140' : s === 'ev-gate-tested' ? '88' : Math.round(g.minPassRate * 100)}" ${inv ? 'aria-invalid="true" aria-describedby="ev-g-min-m"' : 'aria-describedby="ev-g-min-h"'}><span class="muted">%</span></span>${inv ? `<p class="field-msg" id="ev-g-min-m">${C.icon('error', 12)}Between 0 and 100.</p>` : `<p class="field-hint" id="ev-g-min-h">Share of cases that must pass.</p>`}</div>
      <fieldset class="field ev-g-set"><legend>Minimum score means <span class="muted">(optional)</span></legend>${scoreRows || '<p class="muted small">No score rules.</p>'}${keys.length ? `<button type="button" class="btn btn-ghost btn-sm">${C.icon('plus', 14)}Add score rule</button>` : '<p class="muted small">This suite\'s runs carry no scores.</p>'}</fieldset>
      <fieldset class="ap-ev ev-g-base"><legend class="h-sub">Baseline</legend>
        <label class="ap-ev-row" for="ev-g-b-on"><input type="checkbox" id="ev-g-b-on" ${g.baseline || first ? 'checked' : ''}><span><span>Compare with a baseline</span><span class="block muted small">The gate also compares each run with the last passing run of the version the alias points at.</span></span></label>
        <div class="ev-g-grid"><div class="field ev-g-f-al"><label for="ev-g-al">Alias</label><span class="select-wrap"><select id="ev-g-al">${(ALIASES[suite.agent] || ['prod']).map((a) => `<option ${a === b.alias ? 'selected' : ''}>${e(a)}</option>`).join('')}</select>${C.icon('down', 14, 'select-chev')}</span></div>
        <div class="field ev-g-f-ref"><label for="ev-g-ref">On git ref</label><input id="ev-g-ref" class="mono" value="${e(b.ref)}" aria-describedby="ev-g-ref-h"><p class="field-hint" id="ev-g-ref-h">Full ref name, e.g. <span class="mono">refs/heads/main</span>.</p></div>
        <div class="field ev-g-f-drop"><label for="ev-g-drop">Max pass-rate drop</label><span class="ev-g-pct"><input id="ev-g-drop" class="mono" value="${Math.round(b.maxDrop * 100)}"><span class="muted">pts</span></span></div></div>
        <label class="ap-ev-row" for="ev-g-nnf"><input type="checkbox" id="ev-g-nnf" ${b.noNewFailures ? 'checked' : ''}><span><span>No new failures</span><span class="block muted small">A case that passed on the baseline must pass.</span></span></label>
        <fieldset class="radios ev-g-miss"><legend>When no baseline run exists</legend><label><input type="radio" name="ev-g-miss" ${b.onMissing === 'pass' ? 'checked' : ''}> Skip the baseline rules</label><label><input type="radio" name="ev-g-miss" ${b.onMissing === 'fail' ? 'checked' : ''}> Fail the run</label></fieldset>
      </fieldset>${test}`;
    const acts = `${!first && C.isAdmin() ? '<button class="btn btn-ghost t-danger ev-g-clear" data-action="ev-gate-clear">Clear gate</button>' : ''}<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-primary" data-action="ev-gate-ok" ${busy ? 'disabled aria-busy="true"' : ''}>${busy ? 'Saving…' : first ? 'Add gate' : 'Save gate'}</button>`;
    C.dialog(first ? `Add a gate to ${suite.id}` : `Edit the gate of ${suite.id}`, body, acts, { wide: true });
    // the tested state is the moment after the click: the dialog body scrolls the result into view above the sticky footer
    // (an inline result is brought into view, as form UIs do), keeping the button on screen when both fit
    const res = document.querySelector('.dlg .ev-g-res'); const foot = document.querySelector('.dlg .dlg-foot');
    if (res) { res.style.scrollMarginBottom = `${(foot ? foot.offsetHeight : 0) + 8}px`; res.scrollIntoView({ block: 'nearest' }); }
  };
  const clearDialog = () => { const suite = suiteOf(); C.dialog('Clear the gate?', `<p>Runs of <span class="mono">${e(suite.id)}</span> will be recorded only: nothing fails CI. Stored runs keep their verdicts. The audit log keeps the old rule.</p><p class="small muted">Current gate: ${gateSummary(suite.gate)}</p>`, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-danger" data-action="ev-gate-clear-ok">Clear gate</button>`); };
  C.actions['ev-gate'] = () => gateDialog();
  C.actions['ev-gate-test'] = () => { C.closeDialog(); C.setMock('state', 'ev-gate-tested'); };
  C.actions['ev-gate-ok'] = () => { C.closeDialog(); C.setMock('state', 'ev-gate-saved'); setTimeout(() => C.toast('Gate saved'), 50); };
  C.actions['ev-gate-clear'] = () => { C.closeDialog(); C.setMock('state', 'ev-gate-clear'); };
  C.actions['ev-gate-clear-ok'] = () => { C.closeDialog(); C.setMock('state', 'ev-gate-cleared'); setTimeout(() => C.toast('Gate cleared'), 50); };

  // ------------------------------------------------------------------ S10 suite delete
  const deleteDialog = () => {
    const suite = suiteOf(); const cases = suite.runs.reduce((p, r) => p + r.cases, 0); const race = st() === 'ev-delete-412';
    C.dialog('Delete suite?', `${race ? `<div class="callout callout-warning" role="alert">${C.icon('warn', 16)}<div><strong>The suite changed meanwhile</strong><p>Rui Costa saved a new gate 30 s ago. Nothing was deleted; check and confirm again. <span class="mono small">412 GATE_CHANGED</span></p></div></div>` : ''}<p>This deletes <span class="mono">${e(suite.id)}</span>, its gate and <strong>${C.num(suite.runs.length)} runs with about ${C.num(Math.round(cases / 100) * 100)} case results</strong>. It can't be undone; the audit log keeps the counts.</p><p class="small muted">The runs disappear at once; case results are removed in the background (about a minute per year of eval data). The next CI post with this name starts a new suite. Agent runs the cases traced stay in Runs.</p><div class="field"><label for="ev-del">Type <span class="mono">${e(suite.id)}</span> to confirm</label><input id="ev-del" class="mono" data-input="dp-check" data-want="${e(suite.id)}" autocomplete="off"></div>`, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-danger" id="dp-go" data-action="ev-delete-ok" disabled>Delete suite</button>`);
  };
  C.actions['ev-delete'] = () => deleteDialog();
  C.actions['ev-delete-ok'] = () => { C.closeDialog(); C.go(`#/p/${C.route().parts[1]}/evals`); C.setMock('state', 'ev-deleted'); setTimeout(() => C.toast('Suite deleted'), 50); };

  // ------------------------------------------------------------------ S7 audit rows
  const baseAudit = B.auditTable;
  B.auditTable = () => {
    const html = baseAudit(); if (!html.includes('<tbody>')) return html;
    const row = (at, who, words, action, id, sum, detail) => `<tr><td>${C.rel(at)}</td><td class="c-name"><span class="trunc" title="${e(who)}">${e(who)}</span></td><td>${e(words)} <span class="mono muted small">${e(action)}</span></td><td><span class="muted small">eval suite</span> <span class="mono">${e(id)}</span></td><td class="c-detail"><details><summary><span class="trunc">${e(sum)}</span></summary><pre class="code small">${e(JSON.stringify(detail, null, 2))}</pre></details></td></tr>`;
    const g = H.GATES['support-replies'];
    const rows = row(g.at, 'Ana Lima', 'Changed a gate', 'eval_gate_changed', 'support-replies', 'pass rate ≥ 85% → ≥ 90%; added helpfulness ≥ 0.80 (support-bot project)', { suite: 'support-replies', from: { minPassRate: 0.85, baseline: { alias: 'prod', ref: 'refs/heads/main', maxDrop: 0.05, noNewFailures: true } }, to: { minPassRate: 0.9, minScores: { helpfulness: 0.8 }, baseline: { alias: 'prod', ref: 'refs/heads/main', maxDrop: 0.05, noNewFailures: true } } })
      + row(H.GATES['refund-policy'].at, 'Rui Costa', 'Changed a gate', 'eval_gate_changed', 'refund-policy', 'none → pass rate ≥ 95% (support-bot project)', { suite: 'refund-policy', from: null, to: { minPassRate: 0.95 } });
    const at = html.indexOf('<tbody>') + 7; const trs = html.slice(at).split('</tr>');
    // keep time order: the gate rows are 3 d and 12 d old, after the newer phase-7 rows
    return html.slice(0, at) + trs.slice(0, 3).join('</tr>') + (trs.length > 3 ? '</tr>' : '') + rows + trs.slice(3).join('</tr>');
  };

  // ------------------------------------------------------------------ S8 project delete preview
  const baseDel = C.actions['delete-project'];
  C.actions['delete-project'] = (t) => { baseDel(t); const p = document.querySelector('.dlg-backdrop .dlg-body > p, .dlg-backdrop p'); if (!p || t.dataset.project !== 'support-bot') return; const runs = K.SUITES().reduce((a, s) => a + s.runs.length, 0), cases = K.SUITES().reduce((a, s) => a + s.runs.reduce((q, r) => q + r.cases, 0), 0); p.insertAdjacentHTML('afterend', `<p class="small">Eval data: <strong>4 suites, ${C.num(runs)} runs, about ${C.num(Math.round(cases / 1000) * 1000)} case rows</strong>. Eval results are removed in the background after the project is deleted (about a minute per year of eval data).</p>`); };

  // ------------------------------------------------------------------ S9 include eval runs (runs, errors)
  const HIDDEN = () => (st() === 'ev-runs-cap' ? '1,000+' : '312');
  const evalOn = () => C.route().query.get('eval') === '1';
  const toggle = () => `<label class="chip ev-inc"><input type="checkbox" data-change="ev-inc" ${evalOn() ? 'checked' : ''}> Include eval runs</label><span class="muted small ev-hid">${evalOn() ? `including ${HIDDEN()} eval runs` : `${HIDDEN()} eval runs hidden`}</span>`;
  const baseChips = B.statusChips;
  B.statusChips = () => { const h = baseChips(); const i = h.lastIndexOf('</div>'); return i < 0 ? h + toggle() : h.slice(0, i) + toggle() + h.slice(i); };
  const baseFiltered = B.filteredRuns;
  B.filteredRuns = () => {
    const all = baseFiltered(); if (st() === 'ev-only' && !evalOn()) return [];
    if (!evalOn()) return all;
    const tpl = D.runs.find((r) => !r.featured && r.status === 'ok') || D.runs[0];
    const ev = [0, 1, 2].map((i) => ({ ...tpl, featured: false, run_id: `run_${(4_000 + i).toString(36)}c9e1`, agent_id: 'support-bot', session_id: 'eval:support-replies', status: i === 0 ? 'error' : 'ok', error_code: i === 0 ? null : tpl.error_code, started_at: ago(25 * MIN + i * 4_000), ended_at: ago(25 * MIN + i * 4_000 - 9_000) }));
    return [...ev, ...(st() === 'ev-only' ? [] : all)];
  };
  const baseTable = B.runsTable;
  B.runsTable = (attrs) => { if (st() === 'ev-only' && !evalOn()) return C.empty('No runs in this range', `This project has only eval runs: ${HIDDEN()} are hidden. Tick <strong>Include eval runs</strong> above to see them.`); return baseTable(attrs); };
  const baseErr = B.errorsTable;
  B.errorsTable = () => `<div class="row-gap ev-err-f">${toggle()}</div>` + baseErr();
  C.actions['ev-inc'] = (t) => C.go(C.withQuery({ eval: t.checked ? '1' : null }));

  // ------------------------------------------------------------------ S11 key scope
  const baseKeys = B.keysTable;
  B.keysTable = (p) => {
    let h = baseKeys(p); if (!h.includes('<tbody>')) return h;
    h = h.replace('<th scope="col">Key id</th>', '<th scope="col">Key id</th><th scope="col">Scope</th>').replace(/(<td><span class="mono">[0-9a-f]+<\/span><\/td>)/g, '$1<td class="mono small">ingest</td>');
    if (p.id === 'support-bot') { const row = `<tr><td class="c-name"><span class="trunc" title="ci (github actions)">ci (github actions)</span></td><td><span class="mono">e7a0c3b19d42f685</span></td><td class="mono small">evals</td><td>${C.pill('active')}</td><td>${C.rel(ago(25 * MIN))}</td><td><span class="muted small">posts eval runs only</span></td><td class="small"><span class="trunc">Ana Lima</span> · ${C.rel(ago(14 * DAY))}</td>${C.isAdmin() ? '<td class="c-act"><button class="btn btn-ghost btn-sm t-danger" data-action="revoke-key" data-key="e7a0c3b19d42f685" data-label="ci (github actions)">Revoke</button></td>' : ''}</tr>`; h = h.replace('<tbody>', '<tbody>' + row); }
    return h;
  };
  const baseNewKey = C.actions['new-key'];
  C.actions['new-key'] = (t) => { baseNewKey(t); const f = document.querySelector('#nk'); if (!f) return; f.insertAdjacentHTML('beforeend', `<fieldset class="radios ev-scope"><legend>Scope</legend><label><input type="radio" name="nk-scope" checked><span><span class="mono">ingest</span> <span class="muted small">— posts telemetry</span></span></label><label><input type="radio" name="nk-scope"><span><span class="mono">evals</span> <span class="muted small">— posts eval runs only; use this in CI</span></span></label></fieldset>`); };

  // ------------------------------------------------------------------ S12 System: eval data purge
  const baseSys = B.system;
  B.system = () => {
    const h = baseSys(); if (!C.isAdmin() || ['loading', 'error'].includes(st())) return h;
    const s = st(); const val = s === 'ev-purge' ? `<strong>running</strong> · 1 run, about 9,200 case rows left · started ${C.rel(ago(40_000))}` : s === 'ev-purge-off' ? `${C.pill('warn', 'waiting')} 1 run, about 9,200 case rows left · waiting: background jobs are off (<span class="mono">STEWARD_CONSOLE_JOBS=off</span>)` : s === 'ev-purge-err' ? `${C.pill('warn', 'retrying')} 1 run, about 9,200 case rows left · last batch failed: <span class="mono">DB_BUSY</span>, ${C.rel(ago(3 * MIN))}` : '<span class="muted">idle · nothing to remove</span>';
    return h + `<section class="a-sec ev-sys"><h2 class="h-sec">Eval data purge</h2><div class="table-wrap"><table class="tbl"><tbody><tr><th scope="row">Case results of deleted suites and projects</th><td>${val}</td></tr></tbody></table></div><p class="small muted">Runs disappear at once on delete; their case rows are removed here in batches, about a minute per year of eval data.</p></section>`;
  };

  // ------------------------------------------------------------------ E8 last eval verdict per version (agent page)
  // E8 (reviewer ruling): the newest run of the version on the suite gate's baseline ref, else the default branch; PR runs
  // never show here (a repo's status badge shows the default branch). The server reads (suite, agent, version, ref), any verdict.
  const refOf = (s) => (s.gate && s.gate.baseline ? s.gate.baseline.ref : 'refs/heads/main');
  const lastPer = (aid, v) => K.SUITES().filter((s) => s.agent === aid).map((s) => { const r = s.runs.find((x) => x.v === v && x.ref === refOf(s)); return r ? { s, r } : null; }).filter(Boolean);
  const verdictCell = (aid, v, pid) => { const l = lastPer(aid, v); return l.length ? l.map(({ s, r }) => `<a class="ev-e8" href="#/p/${pid}/evals/${s.id}/runs/${r.id}" title="${e(s.id)}: last run on ${e(refOf(s))}, ${C.abs(r.at)}, ${pct(r.rate)}">${vPill(r.verdict)}<span class="mono small trunc">${e(s.id)}</span></a>`).join(' ') : '<span class="muted small">no eval runs on main</span>'; };
  const baseAgents = B.agentsPage;
  B.agentsPage = (pid, header, r) => {
    let h = baseAgents(pid, header, r); if (!X('lastverdict') || !r.parts[3]) return h;
    const aid = r.parts[3];
    h = h.replace(/(<table class="tbl tbl-click ag-vers">[\s\S]*?<th scope="col">Aliases<\/th>)/, '$1<th scope="col" class="ev-extra">Last eval</th>');
    h = h.replace(/(<tr tabindex="0" data-href="[^"]*?(?:versions\/|ver=)(\d+)"[^>]*>[\s\S]*?<td class="ag-c-al">[\s\S]*?<\/td>)/g, (m, all, v) => `${all}<td class="ev-c-e8 ev-extra">${verdictCell(aid, Number(v), pid)}</td>`);
    const vm = (r.parts[4] === 'versions' && r.parts[5]) || C.route().query.get('ver');
    if (vm && !C.route().query.get('compare')) h = h.replace('<div class="kv"><dt>Model</dt>', `<div class="kv ev-extra"><dt>Last eval</dt><dd>${verdictCell(aid, Number(vm), pid)}</dd></div><div class="kv"><dt>Model</dt>`);
    return h;
  };

  // ------------------------------------------------------------------ strip states + dialog opening
  K.add('runs', [['ev-only', 'only eval runs (hidden)'], ['ev-runs-cap', '1,000+ eval runs hidden']]);
  K.add('errors', [['ev-runs-cap', '1,000+ eval runs hidden']]);
  K.add('system', [['ev-purge', 'eval purge running'], ['ev-purge-off', 'eval purge: jobs off'], ['ev-purge-err', 'eval purge: last batch failed']]);
  K.add('project', [['ev-delete-project', 'dialog: delete project (eval counts)'], ['ev-new-key', 'dialog: create key (scope)']]);
  C.SCREENS.push(['Evals (phase 8) elsewhere', [['#/p/support-bot/runs?eval=1', 'Runs: eval runs included'], ['#/p/support-bot/errors', 'Errors: eval toggle'], ['#/admin/audit', 'Audit: gate rows'], ['#/admin/projects/support-bot', 'Project: key scope'], ['#/admin/system', 'System: eval purge'], ['#/p/support-bot/agents/support-bot', 'Agent page: last eval (E8)']]]);
  const openState = () => {
    const x = st(); const r = C.route(); if (document.querySelector('.dlg-backdrop')) return;
    if (r.parts[2] === 'evals' && r.parts[3] && !r.parts[4]) {
      if (x.startsWith('ev-gate') && !['ev-gate-saved', 'ev-gate-cleared', 'ev-gate-noagent'].includes(x)) setTimeout(x === 'ev-gate-clear' ? clearDialog : gateDialog, 0);
      if (x.startsWith('ev-delete')) setTimeout(deleteDialog, 0);
    }
    if (r.parts[0] === 'admin' && r.parts[1] === 'projects' && r.parts[2] === 'support-bot') {
      if (x === 'ev-delete-project') setTimeout(() => C.actions['delete-project']({ dataset: { project: 'support-bot' } }), 0);
      if (x === 'ev-new-key') setTimeout(() => C.actions['new-key']({ dataset: { project: 'support-bot' } }), 0);
    }
  };
  window.addEventListener('hashchange', () => setTimeout(openState, 0));
  const setMock = C.setMock; C.setMock = (k, v) => { setMock(k, v); if (k === 'state' || k === 'v8') openState(); };
  setTimeout(openState, 0);
})();
