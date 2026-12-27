/** G6 captures (plan §10.8): the built screens at the sketch's shot sizes, named like `sketches/console/shots/a-*.png`,
 *  written to test-results/g6/ for the vision review against the sketch (claims confirmed by DOM rects and texts, see
 *  `rects.json`). G5 (stage 3.3): `toHaveScreenshot` of every screen's normal state at 1280 × 800 in both themes (and
 *  the main screens at 375), with the values that move with the clock masked (relative and absolute times, running
 *  durations, the chart's day labels, key ids). The baselines live in e2e/__screenshots__/<platform>/. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { SCREENS, baseFor, pathOf, storageFor } from './fixtures/screens.ts';
import { expect, test } from './fixtures/test.ts';

const SHOTS: [string, string, number, 'light' | 'dark'][] = [
  ['setup', 'setup', 1280, 'light'], ['setup', 'setup', 1280, 'dark'],
  ['login', 'login', 1280, 'light'], ['login', 'login', 1280, 'dark'], ['login', 'login', 375, 'light'],
  ['project', 'project', 1280, 'light'], ['project', 'project', 1280, 'dark'], ['project', 'project', 375, 'light'],
  ['project-key-created', 'project-key-created', 1280, 'light'],
  ['users', 'users', 1280, 'light'], ['users', 'users', 1280, 'dark'], ['users-member', 'users-member', 1280, 'light'],
  ['audit', 'audit', 1280, 'light'], ['audit', 'audit', 1280, 'dark'],
  ['projects', 'projects', 1280, 'light'], ['projects-off', 'projects-off', 1280, 'light'],
  // stage 3.3 (sketches/console/shots/a-<screen>-<width>-<theme>.png)
  ['runs', 'runs', 1600, 'light'], ['runs', 'runs', 1600, 'dark'], ['runs', 'runs', 1280, 'light'], ['runs', 'runs', 1280, 'dark'],
  ['runs', 'runs', 760, 'light'], ['runs', 'runs', 760, 'dark'], ['runs', 'runs', 375, 'light'], ['runs', 'runs', 375, 'dark'],
  ['runs-empty', 'runs-empty', 1280, 'light'], ['runs-error', 'runs-error', 1280, 'light'], ['runs-loading', 'runs-loading', 1280, 'light'],
  ['run-peek', 'run-peek-featured', 1280, 'light'], ['run-peek', 'run-peek-featured', 1280, 'dark'],
  ['trace', 'trace', 1600, 'light'], ['trace', 'trace', 1600, 'dark'], ['trace', 'trace', 1280, 'light'], ['trace', 'trace', 1280, 'dark'],
  ['trace', 'trace', 760, 'light'], ['trace', 'trace', 760, 'dark'], ['trace', 'trace', 375, 'light'], ['trace', 'trace', 375, 'dark'],
  ['trace-abandoned', 'trace-abandoned', 1280, 'light'], ['trace-span', 'trace-span', 1280, 'light'], ['trace-span', 'trace-span', 1280, 'dark'],
  ['sessions', 'sessions', 1280, 'light'], ['sessions', 'sessions', 1280, 'dark'],
  ['errors', 'errors', 1280, 'light'], ['errors', 'errors', 1280, 'dark'],
  ['usage', 'usage', 1280, 'light'], ['usage', 'usage', 1280, 'dark'], ['usage', 'usage', 375, 'light'],
  ['system', 'system', 1280, 'light'], ['system', 'system', 1280, 'dark'], ['system', 'system', 375, 'light'], ['system-degraded', 'system-degraded', 1280, 'light'],
  // states the sketch draws without a shot of its own (compared with the sketch re-rendered in that state)
  ['runs-live-lost', 'runs-live-lost', 1280, 'light'], ['runs-filtered-empty', 'runs-filtered-empty', 1280, 'light'], ['trace-running', 'trace-running', 1280, 'light'],
  ['usage-all-unpriced', 'usage-all-unpriced', 1280, 'light'], ['system-off', 'system-off', 1280, 'light'], ['session', 'session', 1280, 'light'], ['runs-member', 'runs-member', 1280, 'light'],
  // stage 4.3: the A1 content screens, named like sketches/console/shots/a4-a1-*.png and a4-shared-*.png
  ...(['1600', '1280', '760', '375'] as const).flatMap((w) => (['light', 'dark'] as const).flatMap((t) => [
    [`a4-content-model`, 'content-model', Number(w), t], [`a4-content-tool`, 'content-tool', Number(w), t], [`a4-project`, 'project-content', Number(w), t],
  ] as [string, string, number, 'light' | 'dark'][])),
  ['a4-content-cut', 'content-cut', 1280, 'light'], ['a4-content-hostile', 'content-hostile', 1280, 'light'], ['a4-content-hostile', 'content-hostile', 1280, 'dark'],
  ['a4-content-sanitized', 'content-sanitized', 1280, 'light'], ['a4-content-denied', 'content-denied', 1280, 'light'], ['a4-content-model-member', 'content-member', 1280, 'light'],
  ['a4-content-model-c-more', 'content-more', 1280, 'light'], ['a4-content-model-c-off', 'content-c-off', 1280, 'light'], ['a4-content-model-c-kept', 'content-c-kept', 1280, 'light'],
  ['a4-content-model-c-expired', 'content-c-expired', 1280, 'light'], ['a4-content-model-c-deleted', 'content-c-deleted', 1280, 'light'], ['a4-content-model-c-loading', 'content-c-loading', 1280, 'light'],
  ['a4-content-model-c-error', 'content-c-error', 1280, 'light'], ['a4-shared-details-error', 'details-error', 1280, 'light'],
  ['a4-shared-peek', 'run-peek-featured', 1280, 'light'], ['a4-shared-peek', 'run-peek-featured', 1280, 'dark'], ['a4-shared-peek', 'run-peek-featured', 375, 'light'], ['a4-shared-peek-member', 'peek-member', 1280, 'light'],
  ['a4-shared-peek-delete-run', 'peek-delete-run', 1280, 'light'], ['a4-shared-peek-delete-run', 'peek-delete-run', 1280, 'dark'], ['a4-shared-peek-delete-run', 'peek-delete-run', 375, 'light'],
  ['a4-shared-session', 'session', 1280, 'light'], ['a4-shared-session-delete-session', 'session-delete', 1280, 'light'],
  ['a4-project-member', 'project-content-member', 1280, 'light'], ['a4-project-rule-failing', 'project-rule-failing', 1280, 'light'], ['a4-project-rule-failing', 'project-rule-failing', 1280, 'dark'],
  ['a4-project-rule-failing', 'project-rule-failing', 375, 'light'], ['a4-project-c-errors', 'project-c-errors', 1280, 'light'], ['a4-project-c-errors', 'project-c-errors', 375, 'light'],
  ['a4-shared-project-dlg-switch-confirm', 'project-switch-confirm', 1280, 'light'], ['a4-shared-project-dlg-purge', 'project-purge', 1280, 'light'], ['a4-shared-project-dlg-purge', 'project-purge', 1280, 'dark'],
  ['a4-shared-project-dlg-purge', 'project-purge', 375, 'light'], ['a4-shared-system-redaction-limited', 'system-redaction-limited', 1280, 'light'], ['a4-shared-system-redaction-limited', 'system-redaction-limited', 1280, 'dark'],
  ['a4-shared-system-redaction-limited', 'system-redaction-limited', 375, 'light'], ['a4-shared-audit', 'audit', 1280, 'light'],
  // stage 5.3: the B1 budget screens, named like sketches/console/shots/a5-b1-*.png
  ...([1600, 1280, 760, 375] as const).flatMap((w) => (['light', 'dark'] as const).map((t) => ['a5-b1-budget-normal', 'budget-normal', w, t] as [string, string, number, 'light' | 'dark'])),
  ...(['budget-member', 'budget-b-none', 'budget-b-hard', 'budget-b-410', 'budget-b-key-missing', 'runs-b-soft-banner', 'runs-b-hard-banner', 'system-b-410'] as const)
    .map((id) => [`a5-b1-${id}`, id, 1280, 'light'] as [string, string, number, 'light' | 'dark']),
];

/** G5: every screen's normal state at 1280 × 800, both themes; the main screens also at 375 × 812 */
const G5: [string, number, 'light' | 'dark'][] = [
  ...['setup', 'login', 'invite', 'reset', 'logins-off-card', 'projects', 'project', 'users', 'audit', 'not-found',
    'runs', 'run-peek-featured', 'trace', 'trace-span', 'sessions', 'session', 'errors', 'usage', 'system'].flatMap((id) => [[id, 1280, 'light'], [id, 1280, 'dark']] as [string, number, 'light' | 'dark'][]),
  ['runs', 375, 'light'], ['trace', 375, 'light'], ['project', 375, 'light'], ['usage', 375, 'light'],
  // stage 4.3: the content screens
  ...['content-model', 'content-tool', 'project-content'].flatMap((id) => [[id, 1280, 'light'], [id, 1280, 'dark']] as [string, number, 'light' | 'dark'][]),
  ['content-model', 375, 'light'], ['project-content', 375, 'light'], ['peek-delete-run', 1280, 'light'],
  // stage 5.3: the budget screens (stubbed answers, budgets.js sample data)
  ...['budget-normal', 'budget-b-410', 'runs-b-hard-banner'].flatMap((id) => [[id, 1280, 'light'], [id, 1280, 'dark']] as [string, number, 'light' | 'dark'][]),
  ['budget-normal', 375, 'light'], ['budget-member', 1280, 'light'], ['budget-b-none', 1280, 'light'], ['budget-b-key-missing', 1280, 'light'], ['runs-b-soft-banner', 1280, 'light'], ['system-b-410', 1280, 'light'],
  // stage 6.3: the A1 approvals screens (stubbed answers, approvals.js sample data, times relative to the stub's own clock, so
  // History's "12 min ago" holds; the ticking countdowns and waited durations are masked: [data-ap-left], [data-elapsed])
  ...['ap-normal', 'ap-x-1', 'ap-approve'].flatMap((id) => [[id, 1280, 'light'], [id, 1280, 'dark']] as [string, number, 'light' | 'dark'][]),
  ['ap-normal', 375, 'light'], ['ap-x-1', 375, 'light'], ['ap-member', 1280, 'light'], ['ap-empty', 1280, 'light'], ['ap-edit-invalid', 1280, 'light'],
  ['ap-trace-waiting', 1280, 'light'], ['ap-system-polls-full', 1280, 'light'], ['ap-events', 1280, 'light'],
  // stage 7.3: the A1 agents screens (stubbed answers, agents.js sample data, times relative to the stub's clock)
  ...['ag-list', 'ag-agent', 'ag-version', 'ag-diff', 'ag-move'].flatMap((id) => [[id, 1280, 'light'], [id, 1280, 'dark'], [id, 375, 'light']] as [string, number, 'light' | 'dark'][]),
  // stage 8.3: the E1 eval screens (the sketch's evals-e1-* shots)
  ...['ev-list', 'ev-suite', 'ev-run', 'ev-case', 'ev-gate'].flatMap((id) => [[id, 1280, 'light'], [id, 1280, 'dark'], [id, 375, 'light']] as [string, number, 'light' | 'dark'][]),
  // stage 8.3: the released screens with eval runs (stubbed counts over the seed's answers) and the System purge row
  ...['runs-ev', 'runs-ev-on', 'runs-ev-cap', 'runs-ev-only', 'errors-ev', 'system-purge-idle', 'system-purge-running', 'system-purge-off', 'system-purge-err']
    .map((id) => [id, 1280, 'light'] as [string, number, 'light' | 'dark']),
  ['runs-ev', 1280, 'dark'], ['system-purge-err', 375, 'light'],
  ['ev-dense', 1280, 'light'], ['ev-dense', 375, 'light'], ['ev-nogate', 1280, 'light'], ['ev-run-pass', 1280, 'light'], ['ev-run-none', 1280, 'light'],
  ['ev-run1k', 1280, 'light'], ['ev-run1k', 375, 'light'], ['ev-list-empty', 1280, 'light'], ['ev-list-empty', 375, 'light'],
  ['ev-list-member', 1280, 'light'], ['ev-suite-member', 1280, 'light'], ['ev-run-member', 1280, 'light'],
  ...['ag-list-empty', 'ag-agent-member', 'ag-agent-aliases', 'ag-agent-history', 'ag-create-invalid', 'ag-create-secret', 'ag-move-race', 'ag-alias-limit', 'ag-agent-created', 'ag-diff-big', 'ag-runs-ver']
    .map((id) => [id, 1280, 'light'] as [string, number, 'light' | 'dark']),
  // stage 9.4: the reach screens (stubbed answers, reach.js sample numbers; variant A + X3)
  ...['rc-project', 'rc-runs', 'rc-trace', 'rc-prices', 'rc-import-preview', 'rc-system-otlp', 'rc-errors', 'rc-budget-mixed']
    .flatMap((id) => [[id, 1280, 'light'], [id, 1280, 'dark'], [id, 375, 'light']] as [string, number, 'light' | 'dark'][]),
  // the audit at 1280 only, as the released audit: the capture's fixed table layout (above) squeezes it at 375
  ['rc-audit', 1280, 'light'], ['rc-audit', 1280, 'dark'],
  ...['rc-key-serve', 'rc-trace-error', 'rc-prices-member', 'rc-prices-empty', 'rc-price-add', 'rc-price-err', 'rc-price-del', 'rc-system-purge', 'rc-budget-hard', 'rc-budget-otlp']
    .map((id) => [id, 1280, 'light'] as [string, number, 'light' | 'dark']),
  // the budget deny box (FOLLOW-UPS; budgets.js:160-165): the stopped run's denied model call, with the SDK 0.16.0 note
  // and with an older SDK's (today's callout)
  ['bu-trace-stopped', 1280, 'light'], ['bu-trace-stopped', 1280, 'dark'], ['bu-trace-stopped', 375, 'light'], ['bu-trace-stopped-old', 1280, 'light'],
  // steward serve S5 (screen contract §22; the pick's spec sheets): Linux baselines come from CI's first run
  ...['sv-keys', 'sv-runs', 'sv-run', 'sv-usage', 'sv-edit-err'].flatMap((id) => [[id, 1280, 'light'], [id, 1280, 'dark'], [id, 375, 'light']] as [string, number, 'light' | 'dark'][]),
  ...['sv-keys-member', 'sv-edit', 'sv-edit-empty', 'sv-edit-race', 'sv-edit-busy', 'sv-runs-filtered', 'sv-run-nocaller']
    .map((id) => [id, 1280, 'light'] as [string, number, 'light' | 'dark']),
];
/** what moves with the clock or the seed's random ids (masked in G5); the chart's plot is masked whole: the seed's recent runs split
 *  between today and yesterday (UTC) by the hour the suite runs, and the tallest bar scales every bar (monitor.spec checks the chart); the audit details carry dates ("valid until …") */
const MASK = 'time, [data-move-race] strong, [data-move-now], [data-elapsed], [data-ago], [data-checked], [data-abs], [data-chart-svg], [data-table="keys"] .mono:not([data-scope]), [data-table="audit"] .mono, [data-table="audit"] td:last-child, [data-table="key-health"] .mono, [data-table="users"] td:last-child, [data-copy], [data-ap-left], [data-ap-dialog-left]';

/** 9.4 (re-mint of the released baselines, remint-58.md): screens whose captures read the wall clock or the live
 *  server outside the masks (eval stub times read at capture: "25 min ago", "24 06:20:29", "36m 03s"; System's p95 and
 *  the backup file's date; the project's "Revoked <date>"; an agent "created 2 s ago"). On these screens, leaf text that
 *  looks like a clock value is marked `data-clock` before the capture and masked with the rest. */
const CLOCKED = /^(ev-|system|ap-system-polls-full|project|ag-agent-created|ag-create-)/;
const CLOCK_TEXT = String.raw`\b\d+ (s|min|h|d) ago\b|\b\d{1,2}:\d{2}(:\d{2})?\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{8}\b|\b\d+m \d{2}s\b|\blast \d+ (s|min|h|d)\b|^\d+ (s|min|h|d)$`;
async function markClock(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate((src) => {
    const re = new RegExp(src);
    // the p95 tile reads the live server (its "51 ms"); other "N ms" values (key health's clock skew) are seed data
    for (const e of document.querySelectorAll('[data-tile="p95"] .kpi-value')) e.setAttribute('data-clock', '');
    for (const e of document.querySelectorAll('main *, [data-dialog] *')) {
      const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? '').join('').trim();
      if (own && re.test(own)) e.setAttribute('data-clock', '');
    }
  }, CLOCK_TEXT);
}

// one file per capture: the workers run in parallel, so a shared afterAll would keep only the last worker's rects
const rects: Record<string, unknown> = {};

for (const [name, screenId, width, theme] of SHOTS) {
  test(`G6 a-${name}-${width}-${theme}`, async ({ browser }) => {
    const s = SCREENS.find((x) => x.id === screenId)!;
    const storage = storageFor(s.role);
    const ctx = await browser.newContext({ baseURL: baseFor(s.role), viewport: { width, height: width === 375 ? 812 : width === 1600 ? 1000 : 800 }, colorScheme: theme, ...(storage ? { storageState: storage } : {}) });
    const page = await ctx.newPage();
    // the sketch's state: support-bot is the remembered project (sketch variant-a.js:15, data.js:31)
    await page.addInitScript(() => { localStorage.setItem('steward-last-project', 'support-bot'); });
    await s.before?.(page);
    await page.goto(pathOf(s));
    await s.after?.(page);
    await page.locator('h1, [data-dialog]').first().waitFor();
    await page.waitForTimeout(400);
    if (!screenId.endsWith('-loading')) await expect(page.locator('.skel')).toHaveCount(0);
    mkdirSync('test-results/g6', { recursive: true });
    await page.screenshot({ path: `test-results/g6/a-${name}-${width}-${theme}.png` });
    rects[`a-${name}-${width}-${theme}`] = await page.evaluate(() => {
      const r = (sel: string): { x: number; y: number; w: number; h: number } | null => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
      const cs = (sel: string, p: string): string | null => { const e = document.querySelector(sel); return e ? getComputedStyle(e).getPropertyValue(p) : null; };
      return {
        sidebar: r('aside[data-shell-sidebar]'), topbar: r('[data-topbar]'), h1: r('h1'), h1Font: cs('h1', 'font-size'), h1Weight: cs('h1', 'font-weight'),
        firstRow: r('tbody tr'), rowHeight: r('tbody tr')?.h ?? null, card: r('.auth-card'), dialog: r('[data-dialog]'), bodyBg: cs('body', 'background-color'), sideBg: cs('.a-side', 'background-color'),
        active: (() => { const el = document.activeElement as HTMLElement | null; return el ? `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 20)} focus-visible=${el.matches(':focus-visible')}` : null; })(), topbarText: document.querySelector('[data-topbar]')?.textContent?.trim() ?? null, bodyFont: cs('body', 'font-family'), bodySize: cs('body', 'font-size'), navCurrent: r('[aria-current="page"]'), navCurrentBg: cs('[aria-current="page"]', 'background-color'),
        // stage 3.3: numeric parity (rows above the fold, plan §11.2 item 5) and the texts the sketch's DOM is compared on
        finishedAboveFold: [...document.querySelectorAll('[data-finished] tr[data-run]')].filter((e) => e.getBoundingClientRect().bottom <= window.innerHeight).length,
        runningRows: document.querySelectorAll('[data-running] tr[data-run]').length,
        nav: [...document.querySelectorAll('[data-nav]')].map((e) => (e.textContent ?? '').trim()),
        heads: [...document.querySelectorAll('main thead th, main [role="columnheader"]')].map((e) => (e.textContent ?? '').trim()),
        h1Text: document.querySelector('main h1')?.textContent?.trim() ?? null,
        sub: document.querySelector('main .a-sub')?.textContent?.trim() ?? null,
        kpis: [...document.querySelectorAll('.kpi-label')].map((e) => (e.textContent ?? '').trim()),
        ticks: [...document.querySelectorAll('[data-chart-svg] text')].map((e) => (e.textContent ?? '').trim()),
        legend: (document.querySelector('[data-legend]')?.textContent ?? '').trim() || null,
        banners: [...document.querySelectorAll('[data-banner] strong')].map((e) => (e.textContent ?? '').trim()),
        drawer: r('[data-drawer]'), detail: r('[data-detail]'), treeRow: r('[data-span-row]'),
      };
    });
    mkdirSync('test-results/g6/rects', { recursive: true });
    writeFileSync(`test-results/g6/rects/a-${name}-${width}-${theme}.json`, JSON.stringify(rects[`a-${name}-${width}-${theme}`], null, 1));
    await ctx.close();
  });
}

// steward serve S5: G5 captures the viewport only (1280 × 800, 375 × 812), so a state whose subject sits below the fold or
// in a table scrolled sideways would pass with nothing of it in the picture. Each state with `shows` must show, for each
// selector, at least one element whole: inside the viewport and inside every scrolling box around it.
for (const [screenId, width, theme] of G5) {
  const s = SCREENS.find((x) => x.id === screenId);
  if (!s?.shows || theme !== 'light') continue;
  test(`G5 coverage ${screenId}-${width}: the capture shows what the state is named for`, async ({ browser }) => {
    const storage = storageFor(s.role);
    const ctx = await browser.newContext({ baseURL: baseFor(s.role), viewport: { width, height: width === 375 ? 812 : 800 }, reducedMotion: 'reduce', ...(storage ? { storageState: storage } : {}) });
    const page = await ctx.newPage();
    await page.addInitScript(() => { localStorage.setItem('steward-last-project', 'support-bot'); });
    await s.before?.(page);
    await page.goto(pathOf(s));
    await s.after?.(page);
    await page.locator('h1, [data-dialog]').first().waitFor();
    await page.waitForTimeout(300);
    const hidden = await page.evaluate((sels) => sels.flatMap((sel) => {
      const els = [...document.querySelectorAll(sel)];
      if (!els.length) return [`${sel}: missing`];
      const off = els.flatMap((el) => {
        const r = el.getBoundingClientRect();
        const boxes: { l: number; t: number; r: number; b: number }[] = [{ l: 0, t: 0, r: innerWidth, b: innerHeight }];
        for (let p = el.parentElement; p; p = p.parentElement) {
          const cs = getComputedStyle(p);
          if (/(auto|scroll|hidden)/.test(cs.overflowX + cs.overflowY) && p !== document.body && p !== document.documentElement) { const q = p.getBoundingClientRect(); boxes.push({ l: q.left, t: q.top, r: q.right, b: q.bottom }); }
        }
        const out = boxes.some((x) => r.left < x.l - 0.5 || r.top < x.t - 0.5 || r.right > x.r + 0.5 || r.bottom > x.b + 0.5);
        return out ? [`${sel}: at ${Math.round(r.left)},${Math.round(r.top)}–${Math.round(r.right)},${Math.round(r.bottom)}`] : [];
      });
      return off.length === els.length ? off.slice(0, 1) : [];
    }), (width === 375 && s.showsNarrow) || s.shows!);
    expect(hidden, `${screenId}-${width}: outside the capture`).toEqual([]);
    await ctx.close();
  });
}

for (const [screenId, width, theme] of G5) {
  test(`G5 ${screenId}-${width}-${theme}`, async ({ browser }, info) => {
    const file = `${screenId}-${width}-${theme}.png`;
    // a platform without baselines yet (the first Linux CI run): skip with a note and attach the capture, which
    // becomes the baseline once reviewed; a platform with baselines compares every screen
    const missing = !existsSync(info.snapshotPath(file));
    const s = SCREENS.find((x) => x.id === screenId)!;
    const storage = storageFor(s.role);
    // bypassCSP: the capture's style tag (below) is inline, which the app's CSP blocks (proved by a probe);
    // the CSP itself is gated by the chromium project, which fails on any violation
    const ctx = await browser.newContext({ bypassCSP: true, baseURL: baseFor(s.role), viewport: { width, height: width === 375 ? 812 : 800 }, colorScheme: theme, reducedMotion: 'reduce', ...(storage ? { storageState: storage } : {}) });
    const page = await ctx.newPage();
    await page.addInitScript(() => { localStorage.setItem('steward-last-project', 'support-bot'); });
    await s.before?.(page);
    await page.goto(pathOf(s));
    await s.after?.(page);
    await page.locator('h1, [data-dialog]').first().waitFor();
    await expect(page.locator('.skel')).toHaveCount(0);
    await page.waitForTimeout(300);
    // the audit table sizes its columns from content: masked times ("8 s ago" vs "12 s ago") and the rows below the
    // fold, which tests running alongside add to, moved every column (G5 audit broke run to run). For the capture only,
    // its times get one width and its columns a fixed layout (on the `table`: data-table sits on the wrapper div). It
    // goes in as a style tag: toHaveScreenshot's `style` option did not hold, and only bypassCSP lets either through.
    await page.addStyleTag({ content: '[data-table="audit"] table { table-layout: fixed; } [data-table="audit"] time { display: inline-block; width: 6.5em; white-space: nowrap; overflow: hidden; vertical-align: bottom; }' });
    if (CLOCKED.test(screenId)) await markClock(page);
    const opts = { mask: [page.locator(`${MASK}, [data-clock]`)], maxDiffPixelRatio: 0.02, animations: 'disabled' as const, caret: 'hide' as const };
    const box = s.clip ? await page.locator(s.clip).boundingBox() : null;
    if (s.clip && !box) throw new Error(`G5 ${screenId}: clip ${s.clip} has no box`);
    if (box) Object.assign(opts, { clip: { x: box.x, y: box.y, width: Math.ceil(box.width), height: Math.ceil(box.height) } });
    if (missing && info.config.updateSnapshots === 'none') {
      await info.attach(file, { body: await page.screenshot(opts), contentType: 'image/png' });
      await ctx.close();
      test.skip(true, `no G5 baseline for ${process.platform} yet: the capture is attached`);
      return;
    }
    await expect(page).toHaveScreenshot(file, opts);
    await ctx.close();
  });
}
