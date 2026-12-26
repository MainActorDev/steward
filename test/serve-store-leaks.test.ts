/** steward serve S2 chunk B (plan §7 "Unstored runs", §12b H3; `references/console-pitfalls.md` on logged parameters):
 *  - a marker planted in an unstored run's metadata, answer, events and idempotency answer is in NO byte of the SQLite
 *    file + WAL + SHM and no row of a `pg_dump --data-only` of the serve tables; a stored control run's marker IS found
 *    (the grep can see what it looks for);
 *  - every Postgres content write runs with `log_parameter_max_length_on_error = 0` (a trigger records the setting);
 *  - `openRunStore(spec)` picks the backend from the spec. */

import { describe, expect, it, afterAll, afterEach } from 'vitest';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteRunStore } from '../src/serve/store-sqlite.ts';
import { openRunStore } from '../src/serve/store-factory.ts';
import type { RunStore } from '../src/serve/store.ts';
import { ServeStartupError } from '../src/serve/config.ts';

const T0 = Date.UTC(2026, 11, 26, 12, 0, 0);
const dirs: string[] = [];
const tmp = (): string => { const d = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-leak-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** an unstored run that tries to put `marker` everywhere, and a stored run that puts `control` in its answer */
async function plant(s: RunStore, marker: string, control: string): Promise<void> {
  await s.open('owner', 60_000, T0);
  const un = await s.createRun({ id: 'run_unstored', sessionId: null, agent: 'support', caller: 'static', mode: 'wait', stored: false, inputBytes: 40, metadata: { note: marker }, createdAt: T0 });
  await s.claimIdempotency({ caller: 'static', key: 'idem-1', bodySha256: 'a'.repeat(64), targetId: un.id, stored: false, createdAt: T0 });
  await s.setStatus(un.id, 'running', T0 + 1);
  await expect(s.appendEvents(un.id, [{ seq: 1, type: 'text.delta', data: { delta: marker }, at: T0 + 1 }])).rejects.toThrow();
  await s.finishRun(un.id, { status: 'succeeded', answer: `the answer ${marker}`, usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1 }, costUsd: 0.01, priced: true, endedAt: T0 + 2 });
  await s.completeIdempotency('static', 'idem-1', { id: un.id, status: 'succeeded', answer: `the answer ${marker}`, metadata: { note: marker } });
  const st = await s.createRun({ id: 'run_stored', sessionId: 'sess_a', agent: 'support', caller: 'static', mode: 'wait', stored: true, inputBytes: 40, createdAt: T0 });
  await s.appendEvents(st.id, [{ seq: 1, type: 'text.delta', data: { delta: control }, at: T0 }]);
  await s.finishRun(st.id, { status: 'succeeded', answer: `the answer ${control}`, endedAt: T0 + 3 });
}

describe('unstored runs leave no content (SQLite file + WAL)', () => {
  it('the marker is in no byte of serve.db, -wal or -shm; the stored control is', async () => {
    const marker = `MARKER${randomBytes(8).toString('hex')}`;
    const control = `CONTROL${randomBytes(8).toString('hex')}`;
    const d = tmp();
    const path = join(d, 'serve.db');
    const s = new SqliteRunStore(path);
    await plant(s, marker, control);
    const files = [path, `${path}-wal`, `${path}-shm`].filter((f) => existsSync(f));
    const bytes = Buffer.concat(files.map((f) => readFileSync(f)));
    expect(files.length).toBeGreaterThanOrEqual(2); // the WAL exists while the store is open
    expect(bytes.includes(Buffer.from(control))).toBe(true);
    expect(bytes.includes(Buffer.from(marker))).toBe(false);
    await s.close();
    const after = Buffer.concat([path, `${path}-wal`].filter((f) => existsSync(f)).map((f) => readFileSync(f)));
    expect(after.includes(Buffer.from(marker))).toBe(false);
  });
});

describe('openRunStore', () => {
  it('sqlite:<path> opens a SQLite store relative to cwd; memory works', async () => {
    const d = tmp();
    const s = openRunStore('sqlite:./nested/serve.db', { cwd: d });
    expect(s).toBeInstanceOf(SqliteRunStore);
    await s.open('o', 1_000, T0);
    expect(existsSync(join(d, 'nested', 'serve.db'))).toBe(true);
    await s.close();
    const m = openRunStore('sqlite::memory:', { cwd: d });
    await m.open('o', 1_000, T0);
    await m.close();
  });

  it('anything else refuses with SERVE_CONFIG_INVALID and never echoes credentials', () => {
    for (const spec of ['mysql://u:PLANTEDpw@h/db', 'sqlite:', '', 'file.db']) {
      let err: unknown;
      try { openRunStore(spec, { cwd: '/' }); } catch (e) { err = e; }
      expect(err, spec).toBeInstanceOf(ServeStartupError);
      expect((err as ServeStartupError).code).toBe('SERVE_CONFIG_INVALID');
      expect((err as Error).message).not.toContain('PLANTED');
    }
  });
});

const PG = process.env['STEWARD_TEST_PG'];
const PG_DUMP = process.env['PG_DUMP'] ?? 'pg_dump';
const pgLeg = PG ? describe : describe.skip;

pgLeg('Postgres store: logged parameters and pg_dump (STEWARD_TEST_PG)', () => {
  const made: string[] = [];
  // each case drops the schemas it created (by their exact generated names), as storage-contract.test.ts does
  afterEach(async () => {
    const { Pool } = await import('pg');
    const admin = new Pool({ connectionString: PG, max: 1 });
    try { for (const s of made.splice(0)) await admin.query(`DROP SCHEMA IF EXISTS ${s} CASCADE`); } finally { await admin.end(); }
  });
  async function freshSchema(): Promise<{ schema: string; url: string }> {
    const { Pool } = await import('pg');
    const { pgUrlWithSchema } = await import('../src/serve/store-postgres.ts');
    const schema = `serve_leak_${randomBytes(5).toString('hex')}`;
    const admin = new Pool({ connectionString: PG, max: 1 });
    try { await admin.query(`CREATE SCHEMA ${schema}`); } finally { await admin.end(); }
    made.push(schema);
    return { schema, url: pgUrlWithSchema(PG!, schema) };
  }

  it('openRunStore(postgres://…) opens the Postgres store', async () => {
    const { url } = await freshSchema();
    const { PostgresRunStore } = await import('../src/serve/store-postgres.ts');
    const s = openRunStore(url, { cwd: '/' });
    expect(s).toBeInstanceOf(PostgresRunStore);
    await s.open('o', 1_000, T0);
    await s.close();
  });

  it('an unstored run leaves its marker in no row of pg_dump --data-only; the stored control is there', async () => {
    const { schema, url } = await freshSchema();
    const { PostgresRunStore } = await import('../src/serve/store-postgres.ts');
    const marker = `MARKER${randomBytes(8).toString('hex')}`;
    const control = `CONTROL${randomBytes(8).toString('hex')}`;
    const s = new PostgresRunStore(url);
    try { await plant(s, marker, control); } finally { await s.close(); }
    const dump = execFileSync(PG_DUMP, ['--data-only', '--schema', schema, '--dbname', PG!], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    expect(dump).toContain(control);
    expect(dump).not.toContain(marker);
  });

  it('every content write runs with log_parameter_max_length_on_error = 0 (no bind parameter reaches the PG log)', async () => {
    const { schema, url: base } = await freshSchema();
    const { Pool } = await import('pg');
    const { PostgresRunStore } = await import('../src/serve/store-postgres.ts');
    // an operator who raised the setting (the default 0 would make this test pass on its own)
    const u = new URL(base);
    u.searchParams.set('options', `${u.searchParams.get('options') ?? ''} -c log_parameter_max_length_on_error=-1`);
    const url = u.toString();
    const s = new PostgresRunStore(url);
    await s.open('owner', 60_000, T0);
    const admin = new Pool({ connectionString: url, max: 1 });
    try {
      await admin.query(`CREATE TABLE ${schema}.seen(tbl text, op text, setting text)`);
      await admin.query(`CREATE FUNCTION ${schema}.record_setting() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN INSERT INTO ${schema}.seen VALUES (TG_TABLE_NAME, TG_OP, current_setting('log_parameter_max_length_on_error')); RETURN NEW; END $$`);
      for (const t of ['steward_serve_runs', 'steward_serve_run_events', 'steward_serve_idempotency']) {
        await admin.query(`CREATE TRIGGER rec BEFORE INSERT OR UPDATE ON ${schema}.${t} FOR EACH ROW EXECUTE FUNCTION ${schema}.record_setting()`);
      }
      await plant(s, 'M', 'C'); // plant() opens again: same owner, allowed
      const r = await s.createRun({ id: 'run_x', sessionId: 's', agent: 'a', caller: 'static', mode: 'wait', stored: true, inputBytes: 1, metadata: { a: 'b' }, createdAt: T0 });
      await s.appendEvents(r.id, [{ seq: 1, type: 'text.delta', data: { delta: 'x' }, at: T0 }]);
      await s.finishRun(r.id, { status: 'succeeded', answer: 'y', endedAt: T0 + 1 });
      await s.claimIdempotency({ caller: 'static', key: 'k', bodySha256: 'b'.repeat(64), targetId: r.id, stored: true, createdAt: T0 });
      await s.completeIdempotency('static', 'k', { id: r.id, status: 'succeeded', answer: 'y' });
      const seen = (await admin.query<{ tbl: string; op: string; setting: string }>(`SELECT tbl, op, setting FROM ${schema}.seen`)).rows;
      const tables = new Set(seen.map((x) => x.tbl));
      expect([...tables].sort()).toEqual(['steward_serve_idempotency', 'steward_serve_run_events', 'steward_serve_runs']);
      expect(seen.filter((x) => x.setting !== '0')).toEqual([]);
      // the connection itself carries the raised value: only the store's SET LOCAL brings it to 0
      expect((await admin.query<{ v: string }>(`SELECT current_setting('log_parameter_max_length_on_error') AS v`)).rows[0]?.v).toBe('-1');
    } finally {
      await admin.end();
      await s.close();
    }
  });
});
