/** The secret box (phase-5 plan D7, D8, N2, R14; §13 done-when 5 and 21, box parts): round trip, AAD binding (other
 *  project, swapped column, re-created project), unknown key id, tamper and tag truncation, the `…_PREVIOUS` list, the
 *  AAD built from SQL epoch microseconds equal in every session time zone, and config parsing that never echoes a key. */

import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { ConfigError, loadConfig, readSecretKeys } from '../src/config.ts';
import { BoxError, boxKeyId, createdUsSql, keyId, open, seal, SecretKeys, webhookAad } from '../src/webhooks/box.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const k1 = randomBytes(32);
const k2 = randomBytes(32);
const k3 = randomBytes(32);
const SECRET = 'whsec_' + randomBytes(32).toString('base64');
const CREATED = '1766300000123456';

describe('secret box', () => {
  const keys = new SecretKeys(k1);
  const aad = webhookAad('pa', 'secret_box', CREATED);

  it('round trip; the box names the key id and holds no plaintext', () => {
    const box = seal(keys, SECRET, aad);
    expect(open(keys, box, aad)).toBe(SECRET);
    expect(boxKeyId(box)).toBe(keyId(k1));
    expect(box).toMatch(/^v1\.[0-9a-f]{8}\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(box).not.toContain(SECRET.slice(6, 20));
    expect(seal(keys, SECRET, aad)).not.toBe(box); // fresh IV
  });

  it('R14: another project, the other column, or a re-created project (other created_at) refuses', () => {
    const box = seal(keys, SECRET, aad);
    for (const other of [webhookAad('pb', 'secret_box', CREATED), webhookAad('pa', 'url_box', CREATED), webhookAad('pa', 'secret_box', '1766300000123457')]) {
      expect(() => open(keys, box, other)).toThrow(BoxError);
      try { open(keys, box, other); } catch (e) { expect((e as BoxError).code).toBe('BOX_INVALID'); }
    }
  });

  it('unknown key id → UNKNOWN_KEY_ID; a previous key in the list opens it', () => {
    const box = seal(keys, SECRET, aad);
    try { open(new SecretKeys(k2), box, aad); expect.unreachable(); } catch (e) { expect((e as BoxError).code).toBe('UNKNOWN_KEY_ID'); }
    expect(open(new SecretKeys(k3, [k2, k1]), box, aad)).toBe(SECRET);
    expect(new SecretKeys(k3, [k2, k1]).previousIds).toEqual([keyId(k2), keyId(k1)]);
  });

  it('a flipped ciphertext bit, a truncated tag and a malformed box refuse', () => {
    const p = seal(keys, SECRET, aad).split('.');
    const ct = Buffer.from(p[3]!, 'base64url'); ct[0]! ^= 1;
    expect(() => open(keys, [p[0], p[1], p[2], ct.toString('base64url'), p[4]].join('.'), aad)).toThrow(BoxError);
    const short = Buffer.from(p[4]!, 'base64url').subarray(0, 4).toString('base64url');
    expect(() => open(keys, [p[0], p[1], p[2], p[3], short].join('.'), aad)).toThrow(BoxError);
    expect(() => open(keys, 'v2.x.y', aad)).toThrow(BoxError);
  });

  it('webhookAad takes only epoch microseconds', () => {
    expect(webhookAad('pa', 'url_box', CREATED)).toBe(`project_webhooks:pa:url_box:${CREATED}`);
    expect(() => webhookAad('pa', 'url_box', '2026-12-21T10:00:00.123Z')).toThrow();
  });

  it('SecretKeys never prints its bytes', () => {
    const s = new SecretKeys(k1, [k2]);
    for (const out of [JSON.stringify({ s }), inspect(s), inspect({ config: { secrets: s } }, { depth: 5 }), String(JSON.stringify(s))]) {
      expect(out).not.toContain(k1.toString('base64'));
      expect(out).not.toContain(k1.toString('hex'));
      expect(out).not.toContain(k2.toString('base64'));
    }
  });
});

describe('STEWARD_CONSOLE_SECRET_KEY config', () => {
  const DB = 'postgres://u:p@127.0.0.1:5432/d';
  it('missing → no secrets (webhooks off, D12); set → current + previous list', () => {
    expect(loadConfig({ DATABASE_URL: DB }).secrets).toBeUndefined();
    expect('secrets' in loadConfig({ DATABASE_URL: DB, STEWARD_CONSOLE_SECRET_KEY: '' })).toBe(false);
    const s = readSecretKeys({ STEWARD_CONSOLE_SECRET_KEY: k1.toString('base64'), STEWARD_CONSOLE_SECRET_KEY_PREVIOUS: `${k2.toString('base64')}, ${k3.toString('base64')}` })!;
    expect(s.currentId).toBe(keyId(k1));
    expect(s.previousIds).toEqual([keyId(k2), keyId(k3)]);
    expect(loadConfig({ DATABASE_URL: DB, STEWARD_CONSOLE_SECRET_KEY: k1.toString('base64') }).secrets?.currentId).toBe(keyId(k1));
  });

  it('an invalid key refuses to start, naming the variable and never echoing the value', () => {
    const bad = [randomBytes(31).toString('base64'), randomBytes(32).toString('hex'), 'not-a-key-but-a-long-secret-looking-value-xyz', randomBytes(33).toString('base64')];
    for (const v of bad) {
      try { readSecretKeys({ STEWARD_CONSOLE_SECRET_KEY: v }); expect.unreachable(); } catch (e) {
        expect(e).toBeInstanceOf(ConfigError);
        expect((e as ConfigError).variable).toBe('STEWARD_CONSOLE_SECRET_KEY');
        expect((e as Error).message).not.toContain(v);
      }
      try { readSecretKeys({ STEWARD_CONSOLE_SECRET_KEY: k1.toString('base64'), STEWARD_CONSOLE_SECRET_KEY_PREVIOUS: v }); expect.unreachable(); } catch (e) {
        expect((e as ConfigError).variable).toBe('STEWARD_CONSOLE_SECRET_KEY_PREVIOUS');
        expect((e as Error).message).not.toContain(v);
      }
    }
    const five = Array.from({ length: 5 }, () => randomBytes(32).toString('base64')).join(',');
    expect(() => readSecretKeys({ STEWARD_CONSOLE_SECRET_KEY: k1.toString('base64'), STEWARD_CONSOLE_SECRET_KEY_PREVIOUS: five })).toThrow(/at most 4/);
    expect(() => readSecretKeys({ STEWARD_CONSOLE_SECRET_KEY_PREVIOUS: k2.toString('base64') })).toThrow(ConfigError);
  });
});

describeDb('AAD from SQL epoch microseconds (N2)', () => {
  let db: TestDb;
  let pool: Pool;
  beforeAll(async () => { db = await createTestDb(); pool = createPool(db.url, { max: 2 }); });
  afterAll(async () => { await pool.end(); await db.drop(); });

  it('a created_at with non-zero microseconds gives byte-equal AAD in UTC and Asia/Jakarta sessions; toISOString would not', async () => {
    await pool.query(`INSERT INTO projects (id, name, created_at) VALUES ('pa', 'A', '2026-12-21T10:11:12.345678Z')`);
    const read = async (tz: string): Promise<string> => {
      const c = await pool.connect();
      try {
        await c.query(`SET TIME ZONE '${tz}'`);
        return (await c.query(`SELECT ${createdUsSql()} AS us FROM projects WHERE id = 'pa'`)).rows[0].us as string;
      } finally { await c.query('RESET TIME ZONE'); c.release(); }
    };
    const utc = await read('UTC');
    const jkt = await read('Asia/Jakarta');
    expect(utc).toBe(String(Date.UTC(2026, 11, 21, 10, 11, 12, 345) * 1000 + 678));
    expect(jkt).toBe(utc);
    const box = seal(new SecretKeys(k1), SECRET, webhookAad('pa', 'url_box', utc));
    expect(open(new SecretKeys(k1), box, webhookAad('pa', 'url_box', jkt))).toBe(SECRET);
    const viaJs = String(((await pool.query(`SELECT created_at FROM projects WHERE id = 'pa'`)).rows[0].created_at as Date).getTime() * 1000);
    expect(viaJs).not.toBe(utc); // node-pg's Date drops the microseconds: the fragment is load-bearing
  });
});
