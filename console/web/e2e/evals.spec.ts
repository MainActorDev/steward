/** Stage 8.3 eval journeys (phase-8 plan §13b Done-when, §18; screen contract §20, owner pick E1) on the built app served
 *  by the Console, on a project of their own (`evals-e2e`, created through the HTTP API as an admin would). Runs are
 *  posted by the REAL SDK: the `steward-eval post` bin as a child process with an `evals` key, as CI runs it. The case
 *  runs arrive through `/v1/events` with an ingest key in `eval:` sessions, as the eval runner sends them. Journeys:
 *  post → the suite appears; add a gate (If-Match with the null gate's ETag); a run fails the gate (the bin exits 1); the trend and its
 *  text table; the run page's verdict; a case's "Open run" reaches the trace; Runs hides the eval run behind the
 *  toggle. In the `live` project (it writes): after every capture and list check. */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ON_URL } from './fixtures/env.ts';
import { axe, AS_ADMIN, expect, settled, test } from './fixtures/test.ts';

const P = 'evals-e2e';
const SUITE = 'support-replies';
const S = `/p/${P}/evals/${SUITE}`;
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const headers = { origin: ON_URL };
const hex = (n: number): string => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

/** `steward-eval post <file>` with the evals key: the exit code and its output */
function postWithSdk(dir: string, key: string, runs: unknown[]): Promise<{ code: number; out: string }> {
  const file = join(dir, `results-${hex(6)}.json`);
  writeFileSync(file, JSON.stringify({ stewardEvalResults: 1, runs }));
  return new Promise((resolve) => {
    execFile(process.execPath, ['--import', 'tsx', 'bin/steward-eval.ts', 'post', file], { cwd: ROOT, env: { PATH: process.env['PATH'] ?? '', STEWARD_CONSOLE_URL: ON_URL, STEWARD_CONSOLE_KEY: key }, timeout: 60_000 },
      (err, stdout, stderr) => resolve({ code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1) : 0, out: stdout + stderr }));
  });
}

test.describe.serial('evals (§18 journeys, E1)', () => {
  test.use(AS_ADMIN);
  let evalsKey = '';
  let dir = '';
  const caseRun = hex(16);
  const caseTrace = hex(32);
  const run = (key: string, failing: number) => ({
    runKey: key, suite: SUITE, git: { sha: 'abcdef1234567', ref: 'refs/heads/main' }, agent: { id: 'support-bot', version: '7' },
    cases: Array.from({ length: 10 }, (_, i) => ({
      id: `refund/case-${String(i + 1).padStart(2, '0')}`, pass: i >= failing, scores: { helpfulness: i >= failing ? 0.9 : 0.5 },
      ...(i < failing ? { metric: 'judge: policy', detail: 'Promised a full refund after 30 days' } : {}),
      ...(i === 0 ? { traceId: caseTrace, runId: caseRun } : {}),
    })),
  });

  test.beforeAll(async ({ browser }) => {
    dir = mkdtempSync(join(tmpdir(), 'steward-e2e-evals-'));
    const ctx = await browser.newContext(AS_ADMIN);
    const r = ctx.request;
    expect((await r.post('/api/projects', { headers, data: { id: P, name: 'Evals (e2e)', retentionSpansDays: 365, retentionUsageDays: null } })).status()).toBe(201);
    const ingest = ((await (await r.post(`/api/projects/${P}/keys`, { headers, data: { label: 'eval runner' } })).json()) as { secret: string }).secret;
    const ek = await r.post(`/api/projects/${P}/keys`, { headers, data: { label: 'ci (github actions)', scope: 'evals' } });
    expect(ek.status()).toBe(201);
    evalsKey = ((await ek.json()) as { secret: string }).secret;
    // the first case's agent run, in its eval session (hidden on Runs by default)
    const now = Date.now();
    const env = { v: 1, projectId: P, traceId: caseTrace, spanId: caseRun, runId: caseRun, sessionId: `eval:${SUITE}`, agent: { id: 'support-bot', version: '7' } };
    const events = [{ ...env, type: 'run.start', name: 'agent.run', ts: now - 120_000 }, { ...env, type: 'run.end', name: 'agent.run', ts: now - 118_000, ms: 2_000, status: 'ok', hops: 1, stopReason: 'final_answer' }];
    const res = await fetch(`${ON_URL}/v1/events`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${ingest}` }, body: JSON.stringify({ events }) });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    await ctx.close();
  });
  test.afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

  test('the SDK posts a run: the suite appears with "No gate", the key never printed; axe', async ({ page }) => {
    const r = await postWithSdk(dir, evalsKey, [run('e2e-run-0001', 1)]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toContain(evalsKey.slice(4));
    await page.goto(`/p/${P}/evals`);
    await settled(page);
    await expect(page.locator('[data-nav="evals"]')).toHaveAttribute('aria-current', 'page');
    const row = page.locator(`tr[data-suite="${SUITE}"]`);
    await expect(row).toBeVisible();
    await expect(row).toContainText('No gate');
    await axe(page, 'evals list');
  });

  test('add a gate: the first gate dialog, "Add gate", the card reads the rule and who set it', async ({ page }) => {
    await page.goto(S);
    await settled(page);
    await page.locator('[data-ev-add-gate]').click();
    const d = page.locator('[data-dialog]');
    await expect(d.locator('h2')).toHaveText(`Add a gate to ${SUITE}`);
    await expect(d.locator('[data-ev-g-min]')).toHaveValue('90');
    await page.waitForTimeout(400); // the dialog's fade-in: axe reads blended colours before it ends
    await axe(page, 'gate dialog (first gate)');
    const put = page.waitForRequest((q) => q.method() === 'PUT' && q.url().endsWith('/gate'));
    await d.locator('[data-ev-g-save]').click();
    // the suite exists (its first run created it): the null gate's ETag, never If-None-Match / If-Match: *
    const h = (await put).headers();
    expect(h['if-match']).toMatch(/^"[0-9a-f]{32}"$/);
    expect(h['if-none-match']).toBeUndefined();
    await expect(page.locator('[data-dialog]')).toHaveCount(0);
    await expect(page.locator('[data-gate-summary]')).toHaveText('pass rate ≥ 90%');
    await expect(page.locator('[data-ev-set]')).toContainText('by Ana Lima');
  });

  test('a run fails the gate: the bin exits 1; the trend, its text table and the runs table show it; axe', async ({ page }) => {
    const r = await postWithSdk(dir, evalsKey, [run('e2e-run-0002', 3)]);
    expect(r.code, r.out).toBe(1);
    await page.goto(S);
    await settled(page);
    await expect(page.locator('[data-pt]')).toHaveCount(2);
    const first = page.locator('[data-table=eval-runs] tbody tr').first();
    await expect(first.locator('td').nth(3)).toHaveText('Fail');
    await expect(first.locator('td').nth(4)).toHaveText('70%');
    await axe(page, 'suite page');
    await page.locator('[data-ev-table]').click();
    await expect(page).toHaveURL(/tbl=1/);
    await expect(page.locator('[data-table=eval-trend] tbody tr')).toHaveCount(2);
    await expect(page.locator('[data-ev-table-count]')).toHaveText('2 of 2 runs · newest first');
    // Test this gate (E2): the server's verdict function on the last run, in the same words as the run page and the bin
    await page.locator('[data-ev-edit-gate]').click();
    const d = page.locator('[data-dialog]');
    await d.locator('[data-ev-g-test] button').click();
    await expect(d.locator('[data-ev-g-res]')).toContainText('pass rate 70% is below the minimum 90%');
    expect(r.out).toContain('  - pass rate 70% is below the minimum 90%');
  });

  test('the run page: the verdict banner and reasons; a case\'s "Open run" reaches its trace; axe', async ({ page }) => {
    await page.goto(S);
    await settled(page);
    await page.locator('[data-table=eval-runs] tbody tr').first().click();
    await expect(page).toHaveURL(new RegExp(`${S}/runs/`));
    await settled(page);
    await expect(page.locator('[data-ev-verdict] strong').first()).toHaveText('Failed the gate · 70% (7 of 10 cases)');
    // the stored reason is the server's own text (the verdict function's, as the bin prints it)
    await expect(page.locator('[data-ev-reasons] li').first()).toHaveText('pass rate 70% is below the minimum 90%');
    await axe(page, 'run page');
    const c1 = page.locator('tr[data-case="refund/case-01"]');
    await expect(c1.locator('[data-ev-trace] a')).toHaveText('Open run');
    await c1.locator('[data-ev-trace] a').click();
    await expect(page).toHaveURL(new RegExp(`/p/${P}/runs/${caseRun}`));
  });

  test('a case\'s history by ?id=: two runs, the strip, newest first', async ({ page }) => {
    await page.goto(`${S}/cases?id=${encodeURIComponent('refund/case-02')}`);
    await settled(page);
    await expect(page.locator('[data-ev-case-sub]')).toHaveText(`Last 2 runs of ${SUITE} · 1 passed`);
    await expect(page.locator('[data-ev-strip] .ev-cell')).toHaveCount(2);
    await axe(page, 'case history');
  });

  test('Runs hides the eval run behind "Include eval runs"; the toggle lives in the URL', async ({ page }) => {
    await page.goto(`/p/${P}/runs`);
    await settled(page);
    await expect(page.locator('[data-runs-eval-only]')).toContainText('This project has only eval runs: 1 is hidden.');
    await expect(page.locator('[data-ev-hidden]')).toHaveText('1 eval run hidden');
    await page.locator('[data-ev-inc] input').check();
    await expect(page).toHaveURL(/includeEval=1/);
    await expect(page.locator(`[data-run="${caseRun}"]`)).toBeVisible();
    await expect(page.locator('[data-ev-hidden]')).toHaveText('including 1 eval run');
  });
});
