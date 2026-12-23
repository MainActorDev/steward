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
    const v = verAt(t); const main = i === 1 || i === 2 || (i > 0 && i % 3 === 0);
    let rate = v === 7 ? 0.945 : v === 6 ? 0.92 + rnd() * 0.03 : v === 5 ? 0.9 + rnd() * 0.04 : 0.86 + rnd() * 0.08;
    if (i === 0) rate = 0.86; if (i === 2) rate = 0.93; if (i === 17) rate = 0.84; if (i === 29) rate = 0.885;
    const passed = Math.round(rate * 200); rate = passed / 200;
    const help = +(0.78 + rate * 0.1 + (rnd() - 0.5) * 0.02).toFixed(2), tone = +(0.88 + (rnd() - 0.5) * 0.04).toFixed(2);
    const verdict = rate < 0.9 || help < 0.8 || i === 0 ? 'fail' : 'pass';
    SUP.push({ id: `er_${(9_312 - i).toString(36)}${sha().slice(0, 4)}`, t, at: ago(t), v, alias: v === 7 ? 'prod' : null, sha: i === 0 ? '5e0c2d9' : sha(), ref: main ? 'refs/heads/main' : i === 0 ? 'refs/pull/412/merge' : `refs/pull/${400 - i}/merge`, cases: 200, passed, rate, scores: { helpfulness: help, tone }, verdict, durMs: 4 * MIN + Math.floor(rnd() * 90_000) });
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
    if (s === 'ev-deleted') return all.filter((x) => x.id !== 'retrieval-kb');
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
    return header('Evals', hint) + memberNote() + (s === 'ev-deleted' ? `<div class="callout callout-info" role="status">${C.icon('info', 16)}<div><strong>Suite retrieval-kb deleted</strong><p>Its 9 runs are gone from every list; about 576 case rows are removed in the background.</p></div></div>` : '') + body;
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
      const banner = `<div class="callout callout-${tone} ev-verdict" role="status">${C.icon(verdict === 'pass' ? 'ok' : verdict === 'fail' ? 'error' : 'info', 16)}<div><strong>${verdict === 'pass' ? 'Passed the gate' : verdict === 'fail' ? 'Failed the gate' : 'No gate: recorded only'} · ${pct(run.rate)} (${C.num(run.passed)} of ${C.num(run.cases)} cases)</strong>${reasons.length ? `<ul class="ev-reasons">${reasons.map((r) => `<li>${e(r)}</li>`).join('')}</ul>` : verdict === 'pass' ? '<p>Every rule held.</p>' : ''}${baselineLine(suite, run, pid)}</div></div>`;
      const sm = Object.entries(run.scores); 
      return cr(C.mid(run.id, 6)) + header(title, sub) + banner + (sm.length ? `<dl class="a-stats ev-stats">${sm.map(([k, v]) => `<div class="a-stat"><dt>${e(k)} mean</dt><dd>${sc(v)}</dd></div>`).join('')}</dl>` : '') +
        `<section class="ev-sec" aria-labelledby="ev-h-c"><h2 id="ev-h-c" class="h-sec">Cases</h2>${filt}<div class="table-wrap"><table class="tbl tbl-click ev-cases"><caption class="sr-only">Cases, failing first</caption>${caseHead(false)}<tbody>${caseRows(suite, run, pid, shown, false)}</tbody></table></div>${pager}</section>`;
    }
    // E2: stats strip + split pane (cases | selected case)
    const stats = [['Verdict', vPill(verdict)], ['Pass rate', `${pct(run.rate)} <span class="muted small">${C.num(run.passed)}/${C.num(run.cases)}</span>`], ...Object.entries(run.scores).map(([k, v]) => [`${e(k)} mean`, sc(v)]), ['Baseline', run.baseline && suite.gate && suite.gate.baseline && s !== 'ev-run-nobase' ? `<a class="link" href="${href(pid, suite.id, 'runs', run.baseline)}">${e(suite.gate.baseline.alias)} v${suite.runs.find((x) => x.id === run.baseline).v}</a>` : '<span class="muted">none</span>']];
    const reasonBox = reasons.length ? `<div class="callout callout-${verdict === 'fail' ? 'danger' : 'info'} ev-why" role="status">${C.icon(verdict === 'fail' ? 'error' : 'info', 16)}<div><strong>${verdict === 'fail' ? 'Why it failed' : 'Note'}</strong><ul class="ev-reasons">${reasons.map((r) => `<li>${e(r)}</li>`).join('')}</ul>${baselineLine(suite, run, pid)}</div></div>` : baselineLine(suite, run, pid);
    const selId = C.route().query.get('case') || (failing[0] || all[0]).id; const sel = all.find((c) => c.id === selId) || all[0];
    return cr(C.mid(run.id, 6)) + header(title, sub) + `<dl class="a-stats">${stats.map(([k, v]) => `<div class="a-stat"><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` + reasonBox +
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

  // ------------------------------------------------------------------ nav: Evals is real in both variants
  const baseNavItem = B.navItem;
  B.navItem = (it) => { const x = baseNavItem ? baseNavItem(it) : it; return x && x[0] === 'evals' ? [x[0], x[1], x[2]] : x; };

  // ------------------------------------------------------------------ sketch strip
  const baseStripExtra = C.stripExtra;
  C.stripExtra = (seg) => {
    const on = C.mock().x8.split(',').filter(Boolean);
    const chk = (k, l) => `<label class="sk-f sk-check"><input type="checkbox" data-x8="${k}" ${on.includes(k) ? 'checked' : ''}><span>${l}</span></label>`;
    return (baseStripExtra ? baseStripExtra(seg) : '') + `<span class="sk-f"><span>Evals</span>${seg('v8', [['e1', 'E1 trend first'], ['e2', 'E2 runs first + split']])}</span><span class="sk-f sk-x5"><span>Extras 8</span>${chk('test', 'E2 test gate')}${chk('lastverdict', 'E8 verdict per version')}</span>`;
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
