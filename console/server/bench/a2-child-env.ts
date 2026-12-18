/** The A2 bench's child environment (phase-3 plan P25, review H2/N4): built from an allow-list, never from
 *  `process.env`, so a bench started inside the Console's container (where `STEWARD_CONSOLE_BACKUP_DIR=/backups` is
 *  always set) can never write or prune production dumps. The child gets: the scratch database, jobs off, logins on
 *  with a public URL equal to the origin the bench signs in from, a fixed free port on 127.0.0.1, and no backup
 *  directory. `assertChildEnv` checks the result right before the spawn. */

import { createServer } from 'node:net';

/** the only variables copied from the parent environment (none of them is a Console setting) */
export const PASSED_THROUGH = ['PATH', 'TZ', 'LANG', 'NODE_OPTIONS'] as const;

export interface ChildEnvInput { databaseUrl: string; port: number; logLevel?: string }

export function childEnv(i: ChildEnvInput, parent: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const k of PASSED_THROUGH) if (parent[k] !== undefined) env[k] = parent[k];
  return {
    ...env,
    DATABASE_URL: i.databaseUrl,
    STEWARD_CONSOLE_HOST: '127.0.0.1',
    STEWARD_CONSOLE_PORT: String(i.port),
    STEWARD_CONSOLE_PUBLIC_URL: `http://127.0.0.1:${i.port}`,
    STEWARD_CONSOLE_LOGINS: 'on',
    STEWARD_CONSOLE_JOBS: 'off',
    STEWARD_CONSOLE_LOG_LEVEL: i.logLevel ?? 'warn',
  };
}

export class BenchEnvError extends Error {}

/** throws unless the environment is a safe bench child: no backup directory, jobs off, logins on, a public URL equal to
 *  `http://127.0.0.1:<port>` on the loopback host */
export function assertChildEnv(env: NodeJS.ProcessEnv): void {
  const problems: string[] = [];
  if (env['STEWARD_CONSOLE_BACKUP_DIR'] !== undefined) problems.push('STEWARD_CONSOLE_BACKUP_DIR is set (the child would write and prune dumps)');
  if (env['STEWARD_CONSOLE_JOBS'] !== 'off') problems.push('STEWARD_CONSOLE_JOBS is not off');
  if (env['STEWARD_CONSOLE_LOGINS'] !== 'on') problems.push('STEWARD_CONSOLE_LOGINS is not on (the member session would not be measured)');
  if (env['STEWARD_CONSOLE_HOST'] !== '127.0.0.1') problems.push('STEWARD_CONSOLE_HOST is not 127.0.0.1');
  const port = env['STEWARD_CONSOLE_PORT'];
  if (!port || !/^\d+$/.test(port) || port === '0') problems.push('STEWARD_CONSOLE_PORT is not a fixed port');
  if (env['STEWARD_CONSOLE_PUBLIC_URL'] !== `http://127.0.0.1:${port}`) problems.push('STEWARD_CONSOLE_PUBLIC_URL is not the child\'s origin');
  if (!env['DATABASE_URL']) problems.push('DATABASE_URL is missing');
  if (problems.length) throw new BenchEnvError(`refusing to start the bench child: ${problems.join('; ')}`);
}

/** a free TCP port on 127.0.0.1 (bind 0, read, close) */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

/** the bench seeds and reads only `bench-*` projects; any other project means this is not a scratch database */
export function assertBenchProjects(ids: readonly string[]): void {
  const foreign = ids.filter((id) => !id.startsWith('bench-'));
  if (foreign.length) throw new BenchEnvError(`refusing to bench a database holding non-bench projects (${foreign.slice(0, 3).join(', ')}${foreign.length > 3 ? ', …' : ''})`);
}
