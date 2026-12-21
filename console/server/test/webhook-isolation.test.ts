/** Sender isolation (phase-5 plan D14, R3; §13 done-when 12): at most one send in flight per project, cap 16. With
 *  cap − 1 = 15 hanging receivers queued first, a healthy project's delivery leaves within 1 s; with 17 hanging
 *  (cap + 1) it leaves within one deadline (≤ 6 s). */

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createPool } from '../src/db/pool.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { startReceiver, type Receiver } from './helpers/receiver.ts';
import { SecretKeys } from '../src/webhooks/box.ts';
import { saveWebhook } from '../src/webhooks/store.ts';
import { createWebhookSender } from '../src/jobs/webhooks.ts';

const KEYS = new SecretKeys(randomBytes(32));

describeDb('webhook sender isolation (D14)', () => {
  let db: TestDb;
  let pool: Pool;
  let rx: Receiver;
  beforeAll(async () => { db = await createTestDb(); pool = createPool(db.url, { max: 10 }); rx = await startReceiver(); });
  afterAll(async () => { await rx.close(); await pool.end(); await db.drop(); });

  async function run(tag: string, hanging: number): Promise<number> {
    for (let i = 0; i < hanging; i++) {
      const id = `${tag}h${i}`;
      await pool.query(`INSERT INTO projects (id, name) VALUES ($1, $1)`, [id]);
      await saveWebhook(pool, KEYS, id, rx.url(`/hang/${id}`));
      await pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, next_attempt_at, body) VALUES (gen_random_uuid(), $1, 'pending', now() - interval '1 minute' + make_interval(secs => $2), '{}')`, [id, i]);
    }
    const ok = `${tag}ok`;
    await pool.query(`INSERT INTO projects (id, name) VALUES ($1, $1)`, [ok]);
    await saveWebhook(pool, KEYS, ok, rx.url(`/ok/${ok}`));
    await pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, next_attempt_at, body) VALUES (gen_random_uuid(), $1, 'pending', now(), '{}')`, [ok]);
    const s = createWebhookSender({ pool, keys: KEYS, send: rx.send, pollMs: 100 });
    const t0 = Date.now();
    s.start();
    const until = Date.now() + 8_000;
    while (!rx.got.some((g) => g.path === `/ok/${ok}`) && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
    const hit = rx.got.find((g) => g.path === `/ok/${ok}`);
    const inFlight = s.inFlight();
    await s.stop();
    expect(hit, `${tag}: the healthy delivery never left`).toBeDefined();
    const ms = hit!.at - t0;
    process.stdout.write(`DW 12: ${hanging} hanging receivers → the healthy delivery left after ${ms} ms (in flight at the end: ${inFlight})\n`);
    return ms;
  }

  it('15 hanging (cap − 1) → the healthy delivery leaves within 1 s', async () => {
    expect(await run('a', 15)).toBeLessThan(1_000);
  }, 20_000);

  it('17 hanging (cap + 1) → within one deadline (≤ 6 s)', async () => {
    expect(await run('b', 17)).toBeLessThanOrEqual(6_000);
  }, 20_000);
});
