/** `steward-console [serve]`, `steward-console admin reset <email>` (stage 1.3), `steward-console restore <file> --yes`
 *  (stage 1.5) and `steward-console bench a2 …` (stage 3.1, phase-3 plan P25). */

import { parseArgs } from 'node:util';
import type { Pool } from 'pg';
import { ConfigError, loadConfig } from './config.ts';
import { createPool } from './db/pool.ts';
import { issueReset } from './accounts/resets.ts';
import { serve } from './main.ts';
import { existsSync } from 'node:fs';
import { countTables } from './jobs/backup.ts';
import { pgTool, scrub, type ToolOptions } from './jobs/pg-tools.ts';
import { RotateError, rotateSecrets } from './webhooks/rotate.ts';
import { MigrateDownError, migrateDown } from './db/migrate-down.ts';

export const USAGE = `usage: steward-console [command]

commands:
  serve                     start the Console (the default)
  admin reset <email>       print a one-time password-reset link (valid 1 hour) for that user
  restore <file> --yes      replace the database's contents with a dump (stop the console service first:
                            docker compose stop console && docker compose run --rm console steward-console restore …)
  secrets rotate            re-seal webhook secrets sealed under a STEWARD_CONSOLE_SECRET_KEY_PREVIOUS key with the current
                            key (after the server restarted with the new key); prints counts only
  migrate --down-to <id> [--dump-to <dir>] [--no-dump] [--force]
                            revert migrations above <id> that ship a down file (only 0009 does: it removes all eval
                            data and every key of scope evals). Stop every Console first; it dumps the database first
                            (to STEWARD_CONSOLE_BACKUP_DIR or --dump-to) and refuses while a Console is connected
  bench a2 [--seed small|full] [options]
                            the A2 read/ingest/live bench on a scratch database (STEWARD_TEST_PG: a role that may
                            CREATE DATABASE); never touches this instance's database or backups (console/server/bench/README.md)

configuration comes from the environment; see console/server/README.md`;

/** `secrets rotate` (phase-5 plan D8): exit 0 when every box is under the current key, 1 when any box is under a key id
 *  this environment does not hold, 2 on `ROTATE_SERVER_KEY_MISMATCH` or a missing key. Counts only on stdout. */
export async function secretsRotate(env: NodeJS.ProcessEnv, out: (s: string) => void = (s) => { process.stdout.write(s); }): Promise<number> {
  let config;
  try { config = loadConfig(env); } catch (err) {
    if (err instanceof ConfigError) { process.stderr.write(`steward-console: ${err.message}\n`); return 2; }
    throw err;
  }
  if (!config.secrets) { process.stderr.write('steward-console: STEWARD_CONSOLE_SECRET_KEY is not set; nothing to rotate to\n'); return 2; }
  const pool = createPool(config.databaseUrl, { max: 1, waitMs: 10_000 });
  try {
    const n = await rotateSecrets(pool, config.secrets);
    out(`secrets rotate: ${n.resealed} re-sealed, ${n.current} already under the current key, ${n.unknown} under an unknown key id\n`);
    if (n.unknown > 0) { process.stderr.write('steward-console: some webhooks are sealed under a key this environment does not hold; add it to STEWARD_CONSOLE_SECRET_KEY_PREVIOUS or save those webhooks again\n'); return 1; }
    return 0;
  } catch (err) {
    if (err instanceof RotateError) { process.stderr.write(`steward-console: ${err.code}: ${err.message}\n`); return 2; }
    throw err;
  } finally {
    await pool.end();
  }
}

/** `admin reset <email>`: run in the container shell; prints the link on stdout. Exit 1 when no user has that email. */
export async function adminReset(email: string, env: NodeJS.ProcessEnv, out: (s: string) => void = (s) => { process.stdout.write(s); }): Promise<number> {
  let config;
  try { config = loadConfig(env); } catch (err) {
    if (err instanceof ConfigError) { process.stderr.write(`steward-console: ${err.message}\n`); return 1; }
    throw err;
  }
  const pool = createPool(config.databaseUrl, { max: 1, waitMs: 10_000 });
  try {
    const link = await issueReset(pool, email, config.publicUrl, new Date());
    if (!link) { process.stderr.write('steward-console: no user has that email\n'); return 1; }
    out(`Password reset link for ${email} (works once, until ${link.expiresAt.toISOString()}):\n${link.url}\n`);
    return 0;
  } finally {
    await pool.end();
  }
}

/** `restore <file> --yes`: `pg_restore --clean --if-exists --no-owner --exit-on-error` into the database of
 *  `DATABASE_URL` (connection by `PG*` variables, E25), then prints the row count of every table. Without `--yes` it
 *  refuses. Run it with the console service stopped: a running Console would write between the restore's statements.
 *
 *  Stage 4.2 (phase-4 plan D19, K24, review N5): content deletes made after the dump was taken are re-applied. Before
 *  the restore the live database's run and session tombstones are read (skipped, with a printed note, when it cannot
 *  be read or predates migration 0005); after it, the content of each tombstoned run is deleted, and of each
 *  tombstoned session only the runs that started at or before that delete (D14: a run of the session started later
 *  keeps its content), and the tombstones are written back. A dump older than 0005 holds no content: nothing to do. */
export async function restoreCommand(file: string, yes: boolean, env: NodeJS.ProcessEnv, out: (s: string) => void = (s) => { process.stdout.write(s); }, tools: ToolOptions = {}): Promise<number> {
  const err = (m: string): number => { process.stderr.write(`steward-console: ${m}\n`); return 1; };
  if (!yes) { process.stderr.write(`steward-console: restore replaces every table of the Console's database with the dump's contents; stop the console service, then run it again with --yes\n`); return 2; }
  if (!existsSync(file)) return err(`no such file: ${file}`);
  let config;
  try { config = loadConfig(env); } catch (e) {
    if (e instanceof ConfigError) return err(e.message);
    throw e;
  }
  const live = await readLiveTombstones(config.databaseUrl);
  try {
    await pgTool('pg_restore', ['--clean', '--if-exists', '--no-owner', '--exit-on-error', `--dbname=${new URL(config.databaseUrl).pathname.slice(1)}`, file], config.databaseUrl, { ...tools, env });
  } catch (e) {
    return err(`restore failed: ${scrub((e as Error).message, config.databaseUrl)}`);
  }
  const pool = createPool(config.databaseUrl, { max: 1, waitMs: 10_000 });
  try {
    const note = await reapplyContentDeletes(pool, live);
    const counts = await countTables(pool);
    out(`restored ${file}\n${Object.entries(counts).map(([t, n]) => `  ${t}: ${n}`).join('\n')}\n${note}\n`);
    return 0;
  } finally {
    await pool.end();
  }
}

export interface LiveTombstones {
  runs: { project_id: string; run_id: string; deleted_at: Date; actor_label: string; scope: string }[];
  sessions: { project_id: string; session_id: string; deleted_at: Date; actor_label: string }[];
}

/** the live database's content tombstones, or a reason they could not be read */
export async function readLiveTombstones(databaseUrl: string): Promise<LiveTombstones | { unreadable: string }> {
  const pool = createPool(databaseUrl, { max: 1, waitMs: 5_000 });
  try {
    const has = (await pool.query<{ t: string | null }>(`SELECT to_regclass('content_tombstones')::text AS t`)).rows[0]!.t;
    if (has === null) return { unreadable: 'the current database has no content tombstones (empty, or older than migration 0005)' };
    const runs = (await pool.query(`SELECT project_id, run_id, deleted_at, actor_label, scope FROM content_tombstones`)).rows;
    const sessions = (await pool.query(`SELECT project_id, session_id, deleted_at, actor_label FROM content_session_tombstones`)).rows;
    return { runs, sessions };
  } catch (e) {
    return { unreadable: `the current database could not be read (${(e as { code?: string }).code ?? 'error'})` };
  } finally {
    await pool.end().catch(() => undefined);
  }
}

/** after the restore: delete the content the live database had deleted, and write its tombstones back */
export async function reapplyContentDeletes(pool: Pool, live: LiveTombstones | { unreadable: string }): Promise<string> {
  const has = (await pool.query<{ t: string | null }>(`SELECT to_regclass('content')::text AS t`)).rows[0]!.t;
  if (has === null) return 'content: the dump predates run content (migration 0005); no content deletes to re-apply';
  if ('unreadable' in live) {
    return `content: ${live.unreadable}, so content deletes made after this dump were NOT re-applied; repeat them from your copy of the audit log (action content_deleted / content_purged)`;
  }
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = live.runs;
    const s = live.sessions;
    // the dump may lack a project the live database had (deleted since): skip those rows (foreign keys)
    await c.query(`INSERT INTO content_tombstones (project_id, run_id, deleted_at, actor_label, scope)
      SELECT p, r, d, a, sc FROM unnest($1::text[], $2::text[], $3::timestamptz[], $4::text[], $5::text[]) AS x (p, r, d, a, sc)
       WHERE EXISTS (SELECT 1 FROM projects WHERE id = x.p AND deleting_at IS NULL) ON CONFLICT DO NOTHING`, // phase-9 D19 (site 7)
    [r.map((x) => x.project_id), r.map((x) => x.run_id), r.map((x) => x.deleted_at), r.map((x) => x.actor_label), r.map((x) => x.scope)]);
    await c.query(`INSERT INTO content_session_tombstones (project_id, session_id, deleted_at, actor_label)
      SELECT p, se, d, a FROM unnest($1::text[], $2::text[], $3::timestamptz[], $4::text[]) AS x (p, se, d, a)
       WHERE EXISTS (SELECT 1 FROM projects WHERE id = x.p AND deleting_at IS NULL)
      ON CONFLICT (project_id, session_id) DO UPDATE SET deleted_at = greatest(content_session_tombstones.deleted_at, excluded.deleted_at), actor_label = excluded.actor_label`,
    [s.map((x) => x.project_id), s.map((x) => x.session_id), s.map((x) => x.deleted_at), s.map((x) => x.actor_label)]);
    const byRun = await c.query(`DELETE FROM content c USING content_tombstones t WHERE t.project_id = c.project_id AND t.run_id = c.run_id`);
    // D14: of a deleted session, only the runs that started at or before its delete (by the run span, else the item)
    const bySession = await c.query(`DELETE FROM content c USING content_session_tombstones st
      WHERE st.project_id = c.project_id AND st.session_id = c.session_id
        AND coalesce((SELECT r.started_at FROM spans r WHERE r.project_id = c.project_id AND r.span_id = c.run_id AND r.kind = 'run'), c.ts) <= st.deleted_at`);
    await c.query('COMMIT');
    return `content: re-applied ${r.length} run and ${s.length} session content deletes from the current database (${(byRun.rowCount ?? 0) + (bySession.rowCount ?? 0)} items removed)`;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

/** `migrate --down-to <id>` (phase-8 plan D21): exit 0 when reverted, 1 when refused or failed (code + message on
 *  stderr; nothing changed), 2 on usage. One summary line on stdout. */
export async function migrateDownCommand(target: string | undefined, o: { dumpTo?: string; noDump: boolean; force: boolean }, env: NodeJS.ProcessEnv, out: (s: string) => void = (s) => { process.stdout.write(s); }): Promise<number> {
  if (target === undefined || !/^\d{1,4}$/.test(target)) { process.stderr.write(`steward-console: migrate needs --down-to <id> (e.g. --down-to 0008)\n${USAGE}\n`); return 2; }
  let config;
  try { config = loadConfig(env); } catch (e) {
    if (e instanceof ConfigError) { process.stderr.write(`steward-console: ${e.message}\n`); return 1; }
    throw e;
  }
  try {
    const r = await migrateDown({
      databaseUrl: config.databaseUrl, target: Number(target), backupDir: config.backupDir, ...(o.dumpTo !== undefined ? { dumpTo: o.dumpTo } : {}), noDump: o.noDump, force: o.force, tools: { env },
      // r4 R4: name each queued purge and its size before the cascade starts (about 4 s per 1 M rows)
      onPurgeList: (ps) => { for (const p of ps) out(`migrate: project ${p.projectId} is queued for deletion; deleting it now (${p.rows} spans + usage + content rows)\n`); },
    });
    if (r.forced.length) process.stderr.write(`steward-console: --force: reverted while ${r.forced.length} other Console session(s) were connected\n`);
    out(`migrate: reverted ${r.reverted.join(', ')} (${String(r.from).padStart(4, '0')} → ${String(r.to).padStart(4, '0')}); dump: ${r.dump ?? 'none (--no-dump)'}; keys of scope evals deleted: ${r.deletedEvalKeys.length ? r.deletedEvalKeys.map((k) => `${k.projectId}/${k.id}`).join(', ') : 'none'}${r.reverted.includes('0010_reach') ? `; keys of scope serve deleted: ${r.deletedServeKeys.length ? r.deletedServeKeys.map((k) => `${k.projectId}/${k.id}`).join(', ') : 'none'}; queued project deletions finished: ${r.purgedProjects.length ? r.purgedProjects.map((p) => p.projectId).join(', ') : 'none'}` : ''}${r.reverted.includes('0011_serve_callers') ? `; serve key limits dropped: ${r.droppedKeyLimits.length ? r.droppedKeyLimits.map((k) => `${k.projectId}/${k.id}`).join(', ') : 'none'}` : ''}\n`);
    return 0;
  } catch (e) {
    if (e instanceof MigrateDownError) { process.stderr.write(`steward-console: ${e.code}: ${e.message}\n`); return 1; }
    process.stderr.write(`steward-console: migrate failed: ${scrub((e as Error).message, config.databaseUrl)}\n`);
    return 1;
  }
}

/** Returns the exit code; `serve` resolves once the server is listening (the process then lives on). */
export async function runCli(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  // the bench parses its own options (loaded only when asked for)
  if (argv[0] === 'bench' && argv[1] === 'a2') {
    const { a2Main } = await import('../bench/a2.ts');
    return a2Main(argv.slice(2), env);
  }
  const options = {
    help: { type: 'boolean', short: 'h' }, yes: { type: 'boolean' },
    'down-to': { type: 'string' }, 'dump-to': { type: 'string' }, 'no-dump': { type: 'boolean' }, force: { type: 'boolean' },
  } as const;
  let parsed: ReturnType<typeof parseArgs<{ allowPositionals: true; options: typeof options }>>;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, options });
  } catch (err) {
    process.stderr.write(`steward-console: ${(err as Error).message}\n${USAGE}\n`);
    return 2;
  }
  if (parsed.values.help) { process.stdout.write(`${USAGE}\n`); return 0; }
  const [command = 'serve', ...rest] = parsed.positionals;
  if (command === 'serve' && rest.length === 0) return serve(env);
  if (command === 'admin' && rest[0] === 'reset' && rest.length === 2) return adminReset(rest[1]!, env);
  if (command === 'secrets' && rest[0] === 'rotate' && rest.length === 1) return secretsRotate(env);
  if (command === 'migrate' && rest.length === 0) {
    const v = parsed.values;
    return migrateDownCommand(v['down-to'], { ...(v['dump-to'] !== undefined ? { dumpTo: v['dump-to'] } : {}), noDump: v['no-dump'] === true, force: v.force === true }, env);
  }
  if (command === 'restore' && rest.length === 1) return restoreCommand(rest[0]!, parsed.values.yes === true, env);
  process.stderr.write(`steward-console: unknown command: ${[command, ...rest].join(' ')}\n${USAGE}\n`);
  return 2;
}
