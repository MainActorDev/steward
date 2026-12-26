/** Boot through the real bin (done-when 1 and the full start), the SIGTERM-during-migration edge case, and the Node
 *  floor warning. */

import { afterEach, describe, expect, it } from 'vitest';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { Client } from 'pg';
import { LOOPBACK_ONLY } from '../src/config.ts';
import { nodeVersionWarning } from '../src/main.ts';
import { closedPort } from './helpers/net.ts';
import { createTestDb, describeDb } from './helpers/pg.ts';

const CWD = fileURLToPath(new URL('..', import.meta.url));
const BIN = ['--import', 'tsx', 'bin/steward-console.ts'];
const HEX = 'a3f09c2b7e5d41f6a3f09c2b7e5d41f6a3f09c2b7e5d41f6a3f09c2b7e5d41f6';
const baseEnv = (over: Record<string, string>): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? '', ...over };
  return env;
};

async function run(args: string[], env: NodeJS.ProcessEnv): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [...BIN, ...args], { cwd: CWD, env, timeout: 15_000 });
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof e.code === 'number' ? e.code : -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

const children: ChildProcess[] = [];
afterEach(() => { for (const c of children.splice(0)) if (c.exitCode === null) c.kill('SIGKILL'); });

describe('boot refuses unsafe or invalid configuration (A3 boot half)', () => {
  it.each(['0.0.0.0', '::', '192.168.1.10'])('logins off on %s → exit 1 with the reason, before touching the database', async (host) => {
    // the database port is closed: the refusal must come first
    const r = await run([], baseEnv({ DATABASE_URL: `postgres://u:${HEX}@127.0.0.1:${await closedPort()}/x`, STEWARD_CONSOLE_LOGINS: 'off', STEWARD_CONSOLE_HOST: host }));
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(LOOPBACK_ONLY);
  });

  it('a missing DATABASE_URL → exit 1 naming it', async () => {
    const r = await run(['serve'], baseEnv({}));
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/DATABASE_URL: is required/);
  });

  it('a DATABASE_URL that node-postgres would misread → exit 1, password not printed', async () => {
    const r = await run([], baseEnv({ DATABASE_URL: 'postgres://u:p@ss&word:/x@127.0.0.1:5432/steward' }));
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/^steward-console: DATABASE_URL: /);
    expect(r.stderr + r.stdout).not.toContain('ss&word');
  });

  it('an unknown command → exit 2 with usage; --help → 0', async () => {
    const bad = await run(['frobnicate'], baseEnv({}));
    expect(bad.code).toBe(2);
    expect(bad.stderr).toMatch(/unknown command: frobnicate/);
    const help = await run(['--help'], baseEnv({}));
    expect(help.code).toBe(0);
    expect(help.stdout).toMatch(/usage: steward-console/);
  });
});

describe('the Node floor warning (E1)', () => {
  it.each([['v24.12.0', true], ['v24.15.9', true], ['v24.16.0', false], ['v24.24.0', false], ['v26.5.0', false], ['v22.20.0', true]])('%s → warn %s', (v, warn) => {
    expect(nodeVersionWarning(v) !== null).toBe(warn);
  });
});

describeDb('boot against Postgres', () => {
  it('starts: migrates, listens, /healthz and /readyz 200; SIGTERM drains and exits 0', async () => {
    const db = await createTestDb({ migrated: false });
    try {
      const child = spawn(process.execPath, [...BIN, 'serve'], { cwd: CWD, env: baseEnv({ DATABASE_URL: db.url, STEWARD_CONSOLE_PORT: '0' }), stdio: ['ignore', 'pipe', 'pipe'] });
      children.push(child);
      let out = '';
      child.stdout!.on('data', (b: Buffer) => { out += b.toString(); });
      child.stderr!.on('data', (b: Buffer) => { out += b.toString(); });
      const t0 = Date.now();
      while (!/Server listening at (http:\/\/127\.0\.0\.1:\d+)/.test(out) && Date.now() - t0 < 15_000 && child.exitCode === null) await new Promise((r) => setTimeout(r, 50));
      const base = /Server listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(out)?.[1];
      expect(base, out).toBeDefined();
      expect(out).toContain('applied migrations 0001_accounts_projects, 0002_telemetry, 0003_jobs');
      expect(out).toMatch(/"argon2Ms":\d+,"msg":"password hashing \(Argon2id\) timed at boot"/);
      expect(out).not.toContain('CLAIM TOKEN'); // logins off: no claim
      expect(out).toContain('backups are off (STEWARD_CONSOLE_BACKUP_DIR is not set)');
      expect((await fetch(`${base}/healthz`)).status).toBe(200);
      const ready = await fetch(`${base}/readyz`);
      expect(ready.status).toBe(200);
      expect(await ready.json()).toEqual({ status: 'ready', migrations: 11 });
      const exited = new Promise<number | null>((r) => child.once('exit', (code) => r(code)));
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
      expect(out).toMatch(/SIGTERM: draining/);
    } finally {
      await db.drop();
    }
  });

  it('stage 5.2 (D8, N5): a start with STEWARD_CONSOLE_SECRET_KEY records its key id in console_settings; /readyz and the log never show it', async () => {
    const db = await createTestDb({ migrated: false });
    const key = Buffer.from(HEX, 'hex');
    const kid = createHash('sha256').update(key).digest('hex').slice(0, 8);
    try {
      const child = spawn(process.execPath, [...BIN, 'serve'], { cwd: CWD, env: baseEnv({ DATABASE_URL: db.url, STEWARD_CONSOLE_PORT: '0', STEWARD_CONSOLE_SECRET_KEY: key.toString('base64') }), stdio: ['ignore', 'pipe', 'pipe'] });
      children.push(child);
      let out = '';
      child.stdout!.on('data', (b: Buffer) => { out += b.toString(); });
      child.stderr!.on('data', (b: Buffer) => { out += b.toString(); });
      const t0 = Date.now();
      while (!/Server listening at (http:\/\/127\.0\.0\.1:\d+)/.test(out) && Date.now() - t0 < 15_000 && child.exitCode === null) await new Promise((r) => setTimeout(r, 50));
      const base = /Server listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(out)?.[1];
      expect(base, out).toBeDefined();
      const c = new Client({ connectionString: db.url });
      await c.connect();
      try {
        expect((await c.query(`SELECT current_key_id FROM console_settings WHERE singleton`)).rows).toEqual([{ current_key_id: kid }]);
      } finally { await c.end(); }
      const ready = await fetch(`${base}/readyz`);
      const body = await ready.text();
      expect(JSON.parse(body)).toEqual({ status: 'ready', migrations: 11 });
      expect(body).not.toContain(kid);
      expect(out).not.toContain(key.toString('base64'));
      expect(out).not.toContain(kid);
      const exited = new Promise<number | null>((r) => child.once('exit', (code) => r(code)));
      child.kill('SIGTERM');
      expect(await exited).toBe(0);
    } finally {
      await db.drop();
    }
  });

  it('SIGTERM during a migration leaves nothing half-applied', async () => {
    const db = await createTestDb({ migrated: false });
    const dir = mkdtempSync(join(tmpdir(), 'steward-migrations-'));
    writeFileSync(join(dir, '0001_slow.sql'), 'CREATE TABLE slow_one (id integer); SELECT pg_sleep(3); CREATE TABLE slow_two (id integer);');
    const code = [
      "import { createPool } from './src/db/pool.ts';",
      "import { migrate } from './src/db/migrate.ts';",
      `const pool = createPool(${JSON.stringify(db.url)});`,
      `await migrate(pool, ${JSON.stringify(dir)});`,
    ].join('\n');
    const admin = new Client({ connectionString: db.url });
    await admin.connect();
    try {
      const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: CWD, env: baseEnv({}), stdio: 'ignore' });
      children.push(child);
      const t0 = Date.now();
      // wait until the migration is really running (sleeping inside its transaction)
      while (Date.now() - t0 < 15_000) {
        const r = await admin.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND query LIKE '%pg_sleep(3)%' AND pid <> pg_backend_pid()");
        if (r.rows[0].n > 0) break;
        await new Promise((r2) => setTimeout(r2, 50));
      }
      const exited = new Promise<void>((r) => child.once('exit', () => r()));
      child.kill('SIGTERM');
      await exited;
      // uncommitted work is invisible at once; the server notices the dropped connection when pg_sleep returns and
      // rolls the transaction back (wait for that backend to be gone, then look again)
      let state: Record<string, unknown> = {};
      for (let i = 0; i < 300; i++) {
        state = (await admin.query("SELECT to_regclass('slow_one') AS one, to_regclass('slow_two') AS two, to_regclass('schema_migrations') AS m, (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()) AS others")).rows[0];
        if (state['others'] === 0) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(state).toEqual({ one: null, two: null, m: null, others: 0 });
    } finally {
      await admin.end();
      await db.drop();
    }
  });
});
