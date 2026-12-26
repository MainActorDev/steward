/** steward serve S5 vision pairs (not a gate: runs only with VISION=1). For each spec-sheet state of the owner's pick
 *  (research/20261226-steward-serve-premises/build-s0/pick/), the sketch (variant-a.html with `v10=a` and the state) and
 *  the built app in the same state (stubbed with the sketch's sample data, fixtures/serve-screens.ts) at the same width
 *  and theme, both full page: the viewport grows to the content's full height before the shot, dialogs included (the
 *  same growth on both sides). Writes `<OUT>/<pair>.{sketch,built}.png`; OUT defaults to `test-results/serve-pairs`
 *  (pairs are review evidence, not committed). The runs pairs feed the built page the sketch's own rows (sketchRuns).
 *  `ONLY=<regex>` re-shoots a subset. */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, type Page } from '@playwright/test';
import { SCREENS, baseFor, pathOf, storageFor } from './fixtures/screens.ts';

const REPO = resolve(import.meta.dirname, '../../..');
const SKETCH = `file://${REPO}/sketches/console/variant-a.html`;
const OUT = process.env['PAIRS_OUT'] ?? resolve(import.meta.dirname, '../test-results/serve-pairs');

type Pair = [name: string, screen: string, state: string, hash: string, role: 'admin' | 'member', theme: 'light' | 'dark', width: number];
const KEYS = '#/admin/projects/support-bot';
const P = (name: string, screen: string, state: string, hash: string, o: { role?: 'admin' | 'member'; theme?: 'light' | 'dark'; width?: number } = {}): Pair =>
  [`${name}-${o.width ?? 1280}-${o.theme ?? 'light'}`, screen, state, hash, o.role ?? 'admin', o.theme ?? 'light', o.width ?? 1280];
// the pick's sheets: keys, keys-member, keys-375, keys-dark, dlg-sv-edit(-empty, -err, -err-375, -err-dark, -race,
// -race-375, -busy), runs, runs-filtered, run, run-nocaller, usage
const PAIRS: Pair[] = [
  P('keys', 'sv-keys', 'normal', KEYS), P('keys', 'sv-keys', 'normal', KEYS, { width: 375 }), P('keys', 'sv-keys', 'normal', KEYS, { theme: 'dark' }),
  P('keys-member', 'sv-keys-member', 'normal', KEYS, { role: 'member' }),
  P('dlg-sv-edit', 'sv-edit', 'sv-edit', KEYS), P('dlg-sv-edit-empty', 'sv-edit-empty', 'sv-edit-empty', KEYS),
  P('dlg-sv-edit-err', 'sv-edit-err', 'sv-edit-err', KEYS), P('dlg-sv-edit-err', 'sv-edit-err', 'sv-edit-err', KEYS, { width: 375 }), P('dlg-sv-edit-err', 'sv-edit-err', 'sv-edit-err', KEYS, { theme: 'dark' }),
  P('dlg-sv-edit-race', 'sv-edit-race', 'sv-edit-race', KEYS), P('dlg-sv-edit-race', 'sv-edit-race', 'sv-edit-race', KEYS, { width: 375 }),
  P('dlg-sv-edit-busy', 'sv-edit-busy', 'sv-edit-busy', KEYS),
  P('runs', 'sv-runs', 'normal', '#/p/support-bot/runs'), P('runs-filtered', 'sv-runs-filtered', 'normal', '#/p/support-bot/runs?caller=c7e2a90d14b6f358'),
  P('run', 'sv-run', 'normal', '#/p/support-bot/runs/FEATURED'), P('run-nocaller', 'sv-run-nocaller', 'normal', '#/p/support-bot/runs/NOCALLER'),
  P('usage', 'sv-usage', 'normal', '#/p/support-bot/usage'),
];

type J = Record<string, unknown>;
/** the runs pairs: the sketch's own rows (its D.runs with the OTLP rows phase 9 splices in, its callers and phase 7's
 *  versions), mapped to the server's RunRow shape and moved to the real clock, so both sides draw the same rows */
async function sketchRuns(sp: Page): Promise<{ runs: J[]; running: J[] }> {
  return sp.evaluate(() => {
    const w = window as unknown as { SK: { NOW: number; runs: J[] }; SKB: { filteredRuns: () => J[]; running: () => J[]; _svCallerOf: (r: J) => { id: string; label: string } | null } };
    type J = Record<string, unknown>;
    const D = w.SK, B = w.SKB, shift = Date.now() - D.NOW, H = 3_600_000;
    const t = (v: unknown): string | null => (typeof v === 'string' ? new Date(Date.parse(v) + shift).toISOString() : null);
    const started = (r: J): number => Date.parse(String(r['started_at']));
    // agents.js runVersion (phase 7)
    const ver = (r: J): string | null => {
      if (r['featured']) return '3';
      const i = D.runs.indexOf(r);
      if (r['agent_id'] === 'refund-agent') return i === 9 ? 'fallback' : started(r) > D.NOW - 3 * H ? '3' : '2';
      if (r['agent_id'] === 'triage') return started(r) > D.NOW - (40 * H) / 60 ? '312' : '311';
      return null;
    };
    const cur = (c: unknown): J | null => {
      if (typeof c !== 'string') return null;
      const [name, ...rest] = c.split(' ');
      return { kind: name!.startsWith('model') ? 'model' : 'tool', name: name!, label: rest.join(' ') || null, startedAt: new Date().toISOString() };
    };
    const row = (r: J): J => {
      const otlp = r['otlp'] === true, k = B._svCallerOf(r);
      const end = r['ended_at'] ? Date.parse(String(r['ended_at'])) : null;
      return {
        runId: r['run_id'], traceId: r['trace_id'], parentSpanId: null, name: 'agent.run', parentRunId: null, status: r['status'], errorCode: r['error_code'] ?? null,
        agentId: otlp ? null : r['agent_id'], agentVersion: otlp ? null : ver(r), sessionId: r['session_id'] ?? null, startedAt: t(r['started_at']), endedAt: t(r['ended_at']),
        receivedAt: t(r['received_at'] ?? r['ended_at'] ?? r['started_at']), durationMs: end === null ? null : end - started(r), hops: (r['hops'] as number | undefined) ?? 1,
        source: otlp ? 'otlp' : 'steward', serviceName: otlp ? r['source'] : null, serveKey: k ? { id: k.id, label: k.label } : null,
        unpricedModel: otlp && r['unpriced_calls'] ? 'llama-3.3-70b-instruct' : null, modelCalls: r['model_calls'], toolCalls: r['tool_calls'], tokens: r['tokens'],
        costUsd: r['cost_usd'] ?? null, unpricedCalls: (r['unpriced_calls'] as number | undefined) ?? 0, current: cur(r['current']),
      };
    };
    return { runs: B.filteredRuns().filter((r) => r['status'] !== 'running').slice(0, 50).map(row), running: B.running().map(row) };
  });
}

/** grow the viewport to the full content height (the document, the tallest vertical scroller or an open dialog), then
 *  shoot the full page */
async function fullShot(page: Page, path: string): Promise<void> {
  const h = await page.evaluate(() => {
    let max = document.documentElement.scrollHeight;
    for (const el of document.querySelectorAll('body *')) {
      const s = getComputedStyle(el);
      if (['auto', 'scroll'].includes(s.overflowY) && el.scrollHeight > el.clientHeight) max = Math.max(max, el.scrollHeight + el.getBoundingClientRect().top);
    }
    return Math.ceil(max);
  });
  await page.setViewportSize({ width: page.viewportSize()!.width, height: Math.min(Math.max(h, 800), 6000) });
  await page.waitForTimeout(300);
  await page.screenshot({ path, fullPage: true });
}

test.describe('serve vision pairs (VISION=1)', () => {
  test.skip(!process.env['VISION'], 'vision pairs only on request');
  mkdirSync(OUT, { recursive: true });
  const only = process.env['ONLY'] ? new RegExp(process.env['ONLY']) : null;
  for (const [name, id, state, hash, role, theme, width] of PAIRS) {
    if (only && !only.test(name)) continue;
    test(`pair sv-${name}`, async ({ browser }) => {
      // one page at a time: the sketch's context closes before the built one opens
      const sk = await browser.newContext({ viewport: { width, height: 800 }, colorScheme: theme });
      const sp = await sk.newPage();
      const q = new URLSearchParams({ n: '1', theme, v10: 'a', ...(state !== 'normal' ? { state } : {}), ...(role !== 'admin' ? { role } : {}) });
      let h = hash;
      if (/FEATURED|NOCALLER/.test(hash)) { // run ids come from the sketch's own sample data
        await sp.goto(`${SKETCH}?${q}#/p/support-bot/runs`);
        await sp.waitForTimeout(300);
        const ids = await sp.evaluate(() => {
          const w = window as unknown as { SK: { runs: { run_id: string; featured?: boolean; status: string; otlp?: boolean }[] }; SKB: { _svCallerOf: (r: unknown) => unknown } };
          return { f: w.SK.runs.find((r) => r.featured)?.run_id ?? '', n: w.SK.runs.find((r) => r.status === 'ok' && !r.otlp && !r.featured && !w.SKB._svCallerOf(r))?.run_id ?? '' };
        });
        h = hash.replace('FEATURED', ids.f).replace('NOCALLER', ids.n);
      }
      await sp.goto(`${SKETCH}?${q}${h}`);
      await sp.waitForTimeout(600);
      const rows = /^sv-runs/.test(id) ? await sketchRuns(sp) : null;
      await fullShot(sp, `${OUT}/${name}.sketch.png`);
      await sk.close();

      const s = SCREENS.find((x) => x.id === id)!;
      const storage = storageFor(s.role);
      const ctx = await browser.newContext({ baseURL: baseFor(s.role), viewport: { width, height: 800 }, colorScheme: theme, ...(storage ? { storageState: storage } : {}) });
      const page = await ctx.newPage();
      await page.addInitScript(() => { localStorage.setItem('steward-last-project', 'support-bot'); });
      await s.before?.(page);
      if (rows) { // registered after the screen's own stub, so it answers first
        await page.route((u) => u.pathname === '/api/projects/support-bot/runs', (r) => r.fulfill({ json: { ...rows, runningTotal: rows.running.length, next: null, prev: null, evalRuns: { count: 312, capped: false, included: false } } }));
      }
      await page.goto(pathOf(s));
      await s.after?.(page);
      await page.waitForTimeout(300);
      await fullShot(page, `${OUT}/${name}.built.png`);
      await ctx.close();
    });
  }
});
