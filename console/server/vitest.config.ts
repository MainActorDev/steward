import { defineConfig } from 'vitest/config';

// Console server tests run against a real PostgreSQL named by STEWARD_TEST_PG (plan E16). Without it the database
// suites are skipped with a visible "SKIPPED" name; with CI set, global-setup refuses to run instead.
// Two workers at most: the developer machine hangs on uncapped runs, and every file clones a database.
// `pnpm test` runs test/content-scheduler.test.ts alone, after the rest: its latency targets (warm p99 < 100 ms) are
// about the scheduler, and a file running beside it (other redaction workers spinning on catastrophic rules) steals
// the CPU and stalls every project at once (CI: queue wait <= 2 ms while acks hit 317 ms).
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    maxWorkers: 2,
    testTimeout: 20_000,
    hookTimeout: 30_000,
    globalSetup: ['test/helpers/global-setup.ts'],
  },
});
