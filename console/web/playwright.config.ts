import { defineConfig, devices } from '@playwright/test';
import { ON_URL } from './e2e/fixtures/env.ts';

// The e2e gate (phase-3 plan §10.2 item 6, §10.8 G4/G6). Playwright runs against the BUILT app served by the Console
// (`STEWARD_CONSOLE_WEB_DIR=dist`, P13), never the Vite dev server (Vite safety rule, §17). The global setup creates a
// scratch database on STEWARD_TEST_PG, starts two Console servers (logins on and logins off, both on 127.0.0.1) and
// seeds them through the HTTP API; it reads the claim token from the server's stdout, which Playwright's `webServer`
// cannot hand over, so the setup owns the processes. Chromium only. The four fixed widths and two themes are swept
// inside the specs (a11y, shell, visual), the other specs run at 1280 × 800.
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 2,
  retries: 0,
  forbidOnly: !!process.env['CI'],
  // G5 baselines per platform (fonts render differently on Linux CI and macOS); `--update-snapshots` writes them; a
  // platform without baselines skips G5 with the capture attached (visual.spec.ts)
  snapshotPathTemplate: '{testDir}/__screenshots__/{platform}/{arg}{ext}',
  updateSnapshots: 'none',
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: ON_URL,
    viewport: { width: 1280, height: 800 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  // G6 captures first, on the freshly seeded data (the other specs add people, accept Dana's invite, create projects),
  // so the captures show the sketch's state; then everything else; the live specs last, on their own: they post runs
  // into the seeded projects, and a run landing while another worker walks a list (a11y G4's pill loop) changes it
  // under that test (CI run 50347355515)
  projects: [
    { name: 'g6', testMatch: /visual\.spec\.ts$/ },
    { name: 'chromium', testIgnore: /(visual|live|budget|approvals|agents|evals|reach|serve)\.spec\.ts$/, dependencies: ['g6'] },
    // budget.spec writes limits, a webhook and a 410 into nightly-evals, which System banners and project lists show:
    // it runs with the live specs, after everything else (5.3)
    // approvals.spec (6.3) creates its own project and rows, and adds a webhook: with the writers, after everything else
    { name: 'live', testMatch: /(live|budget|approvals|agents|evals|reach|serve)\.spec\.ts$/, dependencies: ['chromium'] },
  ],
});
