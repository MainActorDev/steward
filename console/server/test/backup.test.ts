/** The daily backup (done-when 2; E10, E25) run as a non-superuser CREATEDB role whose password holds `@ & : / # ?`
 *  and a quote, plus the libpq environment builder, the scrubber and the failure cases. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { loadConfig } from '../src/config.ts';
import { createPool } from '../src/db/pool.ts';
import { dailyName, runBackup } from '../src/jobs/backup.ts';
import { pgEnv, scrub } from '../src/jobs/pg-tools.ts';
import { recordRun } from '../src/jobs/runs.ts';
import { createRoleDb, HOSTILE_PASSWORD, type RoleDb } from './helpers/role.ts';
import { seedAll } from './helpers/seed.ts';
import { describeDb } from './helpers/pg.ts';

const URL_ = `postgres://steward_console:${encodeURIComponent(HOSTILE_PASSWORD)}@db.example:5433/steward`;

describe('pgEnv and scrub (E25, P2)', () => {
  it('the URL becomes PG* variables, decoded; inherited PG* connection settings are dropped', () => {
    const e = pgEnv(URL_, { PATH: '/bin', PGHOST: 'elsewhere', PGPASSFILE: '/x', PGSERVICE: 'svc' });
    expect(e).toMatchObject({ PATH: '/bin', PGHOST: 'db.example', PGPORT: '5433', PGUSER: 'steward_console', PGPASSWORD: HOSTILE_PASSWORD, PGDATABASE: 'steward' });
    expect(e['PGSERVICE']).toBeUndefined();
    expect(e['PGPASSFILE']).toBeUndefined();
    expect(pgEnv(URL_, {}, 'other')['PGDATABASE']).toBe('other');
  });

  it('?sslmode= and ?sslrootcert= become PGSSLMODE / PGSSLROOTCERT; an inherited PGSSLMODE stays when the URL has none', () => {
    expect(pgEnv(`${URL_}?sslmode=verify-full&sslrootcert=/ca.pem`, {})).toMatchObject({ PGSSLMODE: 'verify-full', PGSSLROOTCERT: '/ca.pem' });
    expect(pgEnv(URL_, { PGSSLMODE: 'require' })['PGSSLMODE']).toBe('require');
    expect(pgEnv(`${URL_}?sslmode=disable`, { PGSSLMODE: 'require' })['PGSSLMODE']).toBe('disable');
  });

  it('scrub removes the URL and the password, raw and decoded', () => {
    const text = `failed for ${URL_} with ${HOSTILE_PASSWORD} and ${encodeURIComponent(HOSTILE_PASSWORD)}`;
    const out = scrub(text, URL_);
    expect(out).toBe('failed for (database url) with (password) and (password)');
  });
});

/** a fake client-tool directory: pg_dump records its arguments, writes part of its output file, prints the password
 *  the way a careless tool might, and fails */
function fakeTools(): { bin: string; argsLog: string } {
  const bin = mkdtempSync(join(tmpdir(), 'steward-fake-pg-'));
  const argsLog = join(bin, 'args.log');
  writeFileSync(join(bin, 'pg_dump'), `#!/bin/sh
printf '%s\\n' "$@" > "$ARGS_LOG"
for a in "$@"; do case "$a" in --file=*) echo partial > "\${a#--file=}";; esac; done
echo "pg_dump: error: could not write to output file: No space left on device (user $PGUSER, password $PGPASSWORD)" >&2
exit 1
`);
  chmodSync(join(bin, 'pg_dump'), 0o755);
  return { bin, argsLog };
}

describeDb('the daily backup as the Console role', () => {
  let rdb: RoleDb;
  let pool: Pool;
  let dir: string;
  const now = new Date('2027-02-03T03:00:00Z');
  beforeAll(async () => {
    rdb = await createRoleDb();
    pool = createPool(rdb.url, { max: 3 });
    await seedAll(pool, 500);
    dir = mkdtempSync(join(tmpdir(), 'steward-backups-'));
  });
  afterAll(async () => { await pool.end(); await rdb.drop(); rmSync(dir, { recursive: true, force: true }); });

  it('the percent-encoded URL passes the DATABASE_URL rule', () => {
    expect(loadConfig({ DATABASE_URL: rdb.url }).databaseUrl).toBe(rdb.url);
  });

  it('writes steward-console.<YYYYMMDD>.dump via .part with counts of every table; keeps 14; drops empty leftovers and .part files', async () => {
    // stage 4.2 (D19): dumps are also pruned by age, so the old ones are 1–16 days before `now`
    for (let d = 1; d <= 16; d++) writeFileSync(join(dir, dailyName(new Date(now.getTime() - d * 86_400_000))), 'old');
    writeFileSync(join(dir, 'steward-console.20261231.dump'), '');
    writeFileSync(join(dir, 'steward-console.20270130.dump.part'), 'crashed');
    const r = await runBackup({ pool, databaseUrl: rdb.url, dir, keep: 14, now });
    expect(r.result, JSON.stringify(r.details)).toBe('ok');
    const file = join(dir, dailyName(now));
    expect(r.details['file']).toBe(file);
    expect(statSync(file).size).toBeGreaterThan(1000);
    const counts = r.details['counts'] as Record<string, number>;
    for (const t of ['users', 'sessions', 'invites', 'reset_tokens', 'setup_tokens', 'audit_log', 'login_events', 'projects', 'project_keys', 'spans', 'usage', 'unknown_events', 'ingest_rejections', 'job_runs', 'schema_migrations']) {
      expect(counts[t], t).toBeGreaterThan(0);
    }
    expect(typeof r.details['freeBytes']).toBe('number');
    const left = readdirSync(dir).sort();
    expect(left.filter((f) => f.endsWith('.part'))).toEqual([]);
    expect(left).toHaveLength(14);
    expect(left).not.toContain('steward-console.20261231.dump');
    expect(left.at(-1)).toBe('steward-console.20270203.dump');
    expect(left[0]).toBe('steward-console.20270121.dump');
  });

  it('keep = 3 keeps 3', async () => {
    const d2 = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    try {
      for (let d = 1; d <= 5; d++) writeFileSync(join(d2, dailyName(new Date(now.getTime() - d * 86_400_000))), 'old');
      expect((await runBackup({ pool, databaseUrl: rdb.url, dir: d2, keep: 3, now })).result).toBe('ok');
      expect(readdirSync(d2).sort()).toEqual(['steward-console.20270201.dump', 'steward-console.20270202.dump', 'steward-console.20270203.dump']);
    } finally { rmSync(d2, { recursive: true, force: true }); }
  });

  it('a failing dump (disk full): the .part file is removed, the error is recorded without the password, the URL never reaches the command line', async () => {
    const fake = fakeTools();
    const d2 = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    try {
      await pool.query('TRUNCATE job_runs');
      const r = await recordRun(pool, 'backup', () => now, () => runBackup({ pool, databaseUrl: rdb.url, dir: d2, keep: 14, now, tools: { bin: fake.bin, env: { ...process.env, ARGS_LOG: fake.argsLog } } }));
      expect(r.result).toBe('failed');
      const row = (await pool.query(`SELECT result, details FROM job_runs WHERE job = 'backup'`)).rows[0];
      expect(row.result).toBe('failed');
      const error = String(row.details.error);
      expect(error).toMatch(/No space left on device/);
      expect(error).toContain('(password)');
      expect(error).not.toContain(HOSTILE_PASSWORD);
      expect(readdirSync(d2)).toEqual([]);
      const args = readFileSync(fake.argsLog, 'utf8');
      expect(args).toMatch(/--snapshot=/);
      expect(args).toContain(`--file=${join(d2, 'steward-console.20270203.dump.part')}`); // written aside, renamed on success
      expect(args).not.toMatch(/postgres(ql)?:\/\//);
      expect(args).not.toContain(encodeURIComponent(HOSTILE_PASSWORD));
    } finally { rmSync(fake.bin, { recursive: true, force: true }); rmSync(d2, { recursive: true, force: true }); }
  });

  it('an unwritable backup directory: the run fails and is recorded; nothing throws', async () => {
    const d2 = mkdtempSync(join(tmpdir(), 'steward-backups-'));
    chmodSync(d2, 0o500);
    try {
      const r = await runBackup({ pool, databaseUrl: rdb.url, dir: join(d2, 'sub'), keep: 14, now });
      expect(r.result).toBe('failed');
      expect(String(r.details['error'])).toMatch(/EACCES|permission denied/i);
      expect(existsSync(join(d2, 'sub'))).toBe(false);
    } finally { chmodSync(d2, 0o700); rmSync(d2, { recursive: true, force: true }); }
  });
});
