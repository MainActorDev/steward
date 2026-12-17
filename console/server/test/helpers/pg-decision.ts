/** What the test run does about Postgres (plan E16): run against STEWARD_TEST_PG; without it, skip the database suites
 *  with a visible name; with CI set and no STEWARD_TEST_PG, refuse to run (a CI job that silently skips proves nothing). */

export type PgDecision = { kind: 'run'; url: string } | { kind: 'skip' } | { kind: 'fail'; reason: string };

export function pgDecision(env: NodeJS.ProcessEnv): PgDecision {
  const url = env['STEWARD_TEST_PG']?.trim();
  if (url) return { kind: 'run', url };
  const ci = env['CI'];
  if (ci !== undefined && ci !== '' && ci !== '0' && ci.toLowerCase() !== 'false') {
    return { kind: 'fail', reason: 'STEWARD_TEST_PG is not set, and CI is: the Console database tests must run in CI (set STEWARD_TEST_PG to a postgres:// URL of a role that may CREATE DATABASE)' };
  }
  return { kind: 'skip' };
}

/** the same server, another database */
export function urlForDatabase(adminUrl: string, database: string): string {
  const u = new URL(adminUrl);
  u.pathname = `/${database}`;
  return u.toString();
}
