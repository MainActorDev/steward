/** Secret-key rotation and the backup leak checks (phase-5 plan D8, N2, N4, N5, R14, R17, §15; §13 done-when 5, 10,
 *  21, 22), through the real bin (`execFile`):
 *  - the server records its key id in `console_settings` at start; `/readyz` answers exactly as in 0.2.0;
 *  - `secrets rotate` refuses with ROTATE_SERVER_KEY_MISMATCH (exit 2) until the server runs with the same key;
 *  - it re-seals under the current key, prints counts only, is idempotent, exits 1 on an unknown key id;
 *  - boxes it re-seals open in the server and the reverse, with the CLI in another session time zone (byte-equal AAD);
 *  - two rotations later a dump from before the first still opens with the `_PREVIOUS` list, and with only the new key
 *    restores to "unknown key" (System row, webhook GET) without a crash;
 *  - a plain dump holds no secret key, webhook secret, URL path or ingest key; the server and PG logs neither. */

import { execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { call, makeApp, SAME_ORIGIN, type TestApp } from './helpers/app.ts';
import { noLimit, postEvents, seedKey, genEvents } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { keyId, SecretKeys } from '../src/webhooks/box.ts';
import { openWebhook, saveWebhook, WEBHOOK_ROW_SQL, type WebhookRow } from '../src/webhooks/store.ts';
import { recordKeyId, rotateSecrets, RotateError } from '../src/webhooks/rotate.ts';
import { senderStatus } from '../src/jobs/webhooks.ts';
import { pgEnv as serverPgEnv } from '../src/jobs/pg-tools.ts';

const SERVER_DIR = fileURLToPath(new URL('../', import.meta.url));
/** pg_dump/pg_restore 17: Homebrew's keg on a Mac when present, else whatever PATH holds (CI installs 17) */
const PG17 = '/opt/homebrew/opt/postgresql@17/bin';
const PG_LOG = process.env['STEWARD_TEST_PG_LOG'];
const k1 = randomBytes(32); const k2 = randomBytes(32); const k3 = randomBytes(32); const k9 = randomBytes(32);
const b64 = (k: Buffer): string => k.toString('base64');
const PATH_TOKEN = 'PATHTOKEN' + randomBytes(6).toString('hex');

function bin(env: Record<string, string>): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => execFile(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'secrets', 'rotate'],
    { cwd: SERVER_DIR, env: { PATH: process.env['PATH'] ?? '', HOME: process.env['HOME'] ?? '', ...env }, timeout: 60_000 },
    (err, out, e) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 99) : 0, out, err: e })));
}

/** the server's own client-tool env (host, port, user, password, database, TLS params; CI's Postgres has a password),
 *  with Homebrew's pg 17 keg first on PATH on a Mac */
const pgEnv = (url: string): NodeJS.ProcessEnv => {
  const env = serverPgEnv(url);
  return { ...env, PATH: existsSync(PG17) ? `${PG17}:${env['PATH'] ?? ''}` : env['PATH'] ?? '' };
};

describeDb('secrets rotate and backups (D8)', () => {
  let db: TestDb;
  let pool: Pool;
  let dir: string;
  let secretP1 = '';
  const logs: string[] = [];
  let pgLogStart = 0;
  let ingestKey = '';
  beforeAll(async () => {
    db = await createTestDb();
    pool = createPool(db.url, { max: 3 });
    dir = mkdtempSync(join(tmpdir(), 'steward-rotate-'));
    if (PG_LOG && existsSync(PG_LOG)) pgLogStart = statSync(PG_LOG).size;
    // a project with non-zero created_at microseconds; its webhook saved under k1 by a k1 server
    await pool.query(`INSERT INTO projects (id, name, created_at) VALUES ('p1', 'One', '2026-12-01T01:02:03.456789Z'), ('p9', 'Nine', now())`);
    const t = await makeApp(db, { logins: false, secrets: new SecretKeys(k1), logLevel: 'trace' }, {
      ingestBucket: noLimit(), logStream: { write: (l: string) => { logs.push(l); } },
      webhookSend: { resolver: async () => [{ address: '93.184.215.14', family: 4 }] },
    });
    try {
      await recordKeyId(pool, new SecretKeys(k1));
      const put = await call(t.app, 'PUT', '/api/projects/p1/webhook', { body: { url: `https://hooks.example.com/services/${PATH_TOKEN}` }, headers: SAME_ORIGIN, cookie: null });
      expect(put.statusCode, put.body).toBe(200);
      secretP1 = put.json().secret;
      const k = await seedKey(pool, 'p1');
      ingestKey = k.key;
      expect((await postEvents(t.app, k.key, await genEvents(1, 2, 'p1'))).statusCode).toBe(200);
      expect((await t.app.inject({ method: 'GET', url: '/v1/budget', headers: { authorization: `Bearer ${k.key}` } })).statusCode).toBe(200);
      const ready = await t.app.inject({ method: 'GET', url: '/readyz' });
      expect(ready.json()).toEqual({ status: 'ready', migrations: 10 }); // 0.2.0's shape: no key id
    } finally { await t.close(); }
    await saveWebhook(pool, new SecretKeys(k9), 'p9', new URL('https://hooks.example.com/nine'));
  }, 120_000);
  afterAll(async () => { await pool.end(); await db.drop(); rmSync(dir, { recursive: true, force: true }); });

  const row = async (p: string) => (await pool.query(`${WEBHOOK_ROW_SQL} WHERE w.project_id = $1`, [p])).rows[0] as WebhookRow;

  it('DW 22: rotate refuses with ROTATE_SERVER_KEY_MISMATCH until the server recorded the same current key', async () => {
    await expect(rotateSecrets(pool, new SecretKeys(k2, [k1]))).rejects.toBeInstanceOf(RotateError);
    const r = await bin({ DATABASE_URL: db.url, STEWARD_CONSOLE_SECRET_KEY: b64(k2), STEWARD_CONSOLE_SECRET_KEY_PREVIOUS: b64(k1) });
    expect(r.code).toBe(2);
    expect(r.err).toContain('ROTATE_SERVER_KEY_MISMATCH');
    for (const k of [k1, k2]) { expect(r.out + r.err).not.toContain(b64(k)); expect(r.out + r.err).not.toContain(keyId(k)); }
    expect((await row('p1')).key_id).toBe(keyId(k1));
    // a second instance still on k1 after the server moved to k2 (with k1 listed) is fine; one holding neither warns
    expect(await recordKeyId(pool, new SecretKeys(k2, [k1]))).toBeNull();
    expect(await recordKeyId(pool, new SecretKeys(k3))).toMatch(/instances disagree/);
    expect(await recordKeyId(pool, new SecretKeys(k2, [k1]))).toMatch(/instances disagree/); // k3 is not in its list either
  });

  it('DW 5/21: the pre-rotation dump; rotate re-seals (counts only), exits 1 on an unknown key id, is idempotent; CLI in another time zone, server opens it', async () => {
    execFileSync('pg_dump', ['--format=custom', '--file', join(dir, 'before.dump')], { env: pgEnv(db.url) });
    const env = { DATABASE_URL: db.url, STEWARD_CONSOLE_SECRET_KEY: b64(k2), STEWARD_CONSOLE_SECRET_KEY_PREVIOUS: b64(k1), PGTZ: 'Asia/Jakarta' };
    const a = await bin(env);
    expect(a.out).toBe('secrets rotate: 1 re-sealed, 0 already under the current key, 1 under an unknown key id\n');
    expect(a.code).toBe(1); // p9 is under k9
    const b = await bin(env);
    expect(b.out).toBe('secrets rotate: 0 re-sealed, 1 already under the current key, 1 under an unknown key id\n');
    await pool.query(`DELETE FROM project_webhooks WHERE project_id = 'p9'`);
    const c = await bin(env);
    expect(c).toMatchObject({ code: 0, out: 'secrets rotate: 0 re-sealed, 1 already under the current key, 0 under an unknown key id\n' });
    // the server (UTC session, current key only) opens what the CLI (Asia/Jakarta session) sealed
    const w = openWebhook(new SecretKeys(k2), await row('p1'));
    expect(w).toMatchObject({ url: `https://hooks.example.com/services/${PATH_TOKEN}`, secret: secretP1 });
    // and the reverse: a box the server seals under k2 is left alone by rotate and opens for it
    await saveWebhook(pool, new SecretKeys(k2), 'p1', new URL(w.url), secretP1);
    expect((await bin(env)).out).toContain('0 re-sealed, 1 already');
    const audits = (await pool.query(`SELECT actor_label, detail FROM audit_log WHERE action = 'secrets_rotated' ORDER BY id`)).rows;
    expect(audits[0]).toEqual({ actor_label: 'cli', detail: { resealed: 1, current: 0, unknown: 1 } });
  }, 120_000);

  it('DW 22: a second rotation in the keep window; the dump from before the first opens with the _PREVIOUS list, and with only the new key reads as unknown', async () => {
    await recordKeyId(pool, new SecretKeys(k3, [k2, k1]));
    const r = await bin({ DATABASE_URL: db.url, STEWARD_CONSOLE_SECRET_KEY: b64(k3), STEWARD_CONSOLE_SECRET_KEY_PREVIOUS: `${b64(k2)},${b64(k1)}` });
    expect(r).toMatchObject({ code: 0, out: 'secrets rotate: 1 re-sealed, 0 already under the current key, 0 under an unknown key id\n' });
    const restored = await createTestDb({ migrated: false });
    const rp = createPool(restored.url, { max: 2 });
    try {
      execFileSync('pg_restore', ['--no-owner', '--exit-on-error', '--dbname', new URL(restored.url).pathname.slice(1), join(dir, 'before.dump')], { env: pgEnv(restored.url) });
      const old = (await rp.query(`${WEBHOOK_ROW_SQL} WHERE w.project_id = 'p1'`)).rows[0] as WebhookRow;
      expect(old.key_id).toBe(keyId(k1));
      expect(openWebhook(new SecretKeys(k3, [k2, k1]), old).secret).toBe(secretP1);
      expect(() => openWebhook(new SecretKeys(k3, [k2]), old)).toThrow(); // `…_PREVIOUS` read as a single key loses it
      // only the new key: no crash, the System row and the webhook GET say "unknown key"
      await rp.query(`INSERT INTO webhook_deliveries (id, project_id, status, next_attempt_at, body) VALUES (gen_random_uuid(), 'p1', 'pending', now(), '{}')`);
      expect(await senderStatus(rp, null, new SecretKeys(k3))).toMatchObject({ pendingUnknownKey: 1 });
      const t = await makeApp(restored, { logins: false, secrets: new SecretKeys(k3) });
      try {
        const g = await call(t.app, 'GET', '/api/projects/p1/webhook', { headers: SAME_ORIGIN, cookie: null });
        expect(g.json().webhook).toMatchObject({ host: 'hooks.example.com', keyKnown: false });
      } finally { await t.close(); }
      // the same environment through config parsing (`…_PREVIOUS` as a list): rotate opens the k1 box and re-seals it
      await recordKeyId(rp, new SecretKeys(k3, [k2, k1]));
      const r2 = await bin({ DATABASE_URL: restored.url, STEWARD_CONSOLE_SECRET_KEY: b64(k3), STEWARD_CONSOLE_SECRET_KEY_PREVIOUS: `${b64(k2)},${b64(k1)}` });
      // p9 (under k9) is in this older dump: counted as unknown, exit 1
      expect(r2).toMatchObject({ code: 1, out: 'secrets rotate: 1 re-sealed, 0 already under the current key, 1 under an unknown key id\n' });
      expect(openWebhook(new SecretKeys(k3), (await rp.query(`${WEBHOOK_ROW_SQL} WHERE w.project_id = 'p1'`)).rows[0] as WebhookRow).secret).toBe(secretP1);
    } finally { await rp.end(); await restored.drop(); }
  }, 120_000);

  it('DW 10: a plain dump holds no secret key, webhook secret, URL path or ingest key; neither do the server and PG logs', async () => {
    const plain = execFileSync('pg_dump', ['--format=plain'], { env: pgEnv(db.url), maxBuffer: 256 * 1024 * 1024 }).toString('utf8');
    expect(plain).toContain('project_webhooks');
    expect(plain).toContain('v1.' + keyId(k3)); // boxes stay sealed
    const planted = [b64(k1), b64(k2), b64(k3), k1.toString('hex'), secretP1, secretP1.slice(6), PATH_TOKEN, ingestKey];
    for (const p of planted) expect(plain, 'dump').not.toContain(p);
    const serverLog = logs.join('\n');
    expect(logs.length).toBeGreaterThan(3);
    for (const p of planted) expect(serverLog, 'server log').not.toContain(p);
    if (PG_LOG && existsSync(PG_LOG)) {
      const tail = readFileSync(PG_LOG).subarray(pgLogStart).toString('utf8');
      for (const p of planted) expect(tail, 'PG log').not.toContain(p);
      process.stdout.write(`DW 10: PG log checked (${tail.length} new bytes)\n`);
    } else {
      process.stdout.write('DW 10: NOTE the PG-log leg did not run: set STEWARD_TEST_PG_LOG to the cluster log file\n');
    }
  }, 60_000);
});
