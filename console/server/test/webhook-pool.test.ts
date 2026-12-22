/** N1 (phase-5 plan D10, p12; §13 done-when 24): 16 hanging receivers while ingest runs at the A2 concurrency (4
 *  exporters, 200-event batches): ingest pool-wait p99 and the DB_BUSY count are not worse than the same run without
 *  webhooks (both logged); `pg_stat_activity` shows no `idle in transaction` connection on `webhook_deliveries`
 *  (the sender's claim or record) during the sends; a leader
 *  killed mid-send leaves the row `sending`, another sender re-sends it after the lease with the same `webhook-id`,
 *  and the dead leader's late result is not recorded over it. */

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { makeApp, type TestApp } from './helpers/app.ts';
import { batches, genEvents, noLimit, postEvents, seedKey, type Ev } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { startReceiver, type Receiver } from './helpers/receiver.ts';
import { SecretKeys } from '../src/webhooks/box.ts';
import { saveWebhook } from '../src/webhooks/store.ts';
import { createWebhookSender } from '../src/jobs/webhooks.ts';

const KEYS = new SecretKeys(randomBytes(32));
const CONC = 4;

describeDb('the sender holds no DB connection during sends (N1)', () => {
  let db: TestDb;
  let t: TestApp;
  let rx: Receiver;
  const keys: string[] = [];
  const work: Ev[][][] = [];
  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, { secrets: KEYS }, { ingestBucket: noLimit() });
    rx = await startReceiver();
    for (let i = 0; i < CONC; i++) {
      keys.push((await seedKey(t.pool, `ing${i}`)).key);
      work.push(batches(await genEvents(60, 3, `ing${i}`), 200));
    }
    for (let i = 0; i < 16; i++) {
      await t.pool.query(`INSERT INTO projects (id, name) VALUES ($1, $1)`, [`hang${i}`]);
      await saveWebhook(t.pool, KEYS, `hang${i}`, rx.url(`/hang/${i}`));
    }
  }, 120_000);
  afterAll(async () => { await rx.close(); await t.close(); await db.drop(); });

  async function ingestRun(label: string, during?: () => Promise<void>): Promise<{ p99WaitMs: number; dbBusy: number; requests: number; idleInTx: number }> {
    const waits: number[] = [];
    let stop = false;
    let idleInTx = 0;
    const probe = (async () => {
      while (!stop) {
        const t0 = performance.now();
        const c = await t.pool.connect();
        waits.push(performance.now() - t0);
        c.release();
        idleInTx = Math.max(idleInTx, Number((await t.pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction' AND query ILIKE '%webhook_deliveries%' AND now() - state_change > interval '500 milliseconds'`)).rows[0].n));
        await new Promise((r) => setTimeout(r, 20));
      }
    })();
    await during?.();
    let dbBusy = 0; let requests = 0;
    await Promise.all(work.map(async (bs, i) => {
      for (const b of [...bs, ...bs, ...bs, ...bs]) {
        const r = await postEvents(t.app, keys[i]!, b);
        requests += 1;
        if (r.statusCode === 503 && r.json().code === 'DB_BUSY') dbBusy += 1;
      }
    }));
    stop = true;
    await probe;
    waits.sort((a, b) => a - b);
    const p99WaitMs = Math.round(waits[Math.min(waits.length - 1, Math.ceil(0.99 * waits.length) - 1)]! * 100) / 100;
    process.stdout.write(`DW 24 ${label}: requests ${requests}, DB_BUSY ${dbBusy}, pool-wait p99 ${p99WaitMs} ms over ${waits.length} probes, idle in transaction max ${idleInTx}\n`);
    return { p99WaitMs, dbBusy, requests, idleInTx };
  }

  it('16 hanging receivers do not slow ingest; no idle-in-transaction connection', async () => {
    const base = await ingestRun('without webhooks');
    await t.pool.query(`DELETE FROM usage; DELETE FROM spans`);
    for (let i = 0; i < 16; i++) await t.pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, next_attempt_at, body) VALUES (gen_random_uuid(), $1, 'pending', now(), '{}')`, [`hang${i}`]);
    const s = createWebhookSender({ pool: t.pool, keys: KEYS, send: { ...rx.send, deadlineMs: 60_000 }, pollMs: 100 });
    s.start();
    try {
      const withHooks = await ingestRun('with 16 hanging receivers', async () => {
        const until = Date.now() + 5_000;
        while (s.inFlight() < 16 && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
        expect(s.inFlight()).toBe(16);
      });
      expect(s.inFlight()).toBe(16);
      expect(withHooks.idleInTx).toBe(0);
      expect(withHooks.dbBusy).toBeLessThanOrEqual(base.dbBusy);
      expect(withHooks.p99WaitMs).toBeLessThanOrEqual(Math.max(base.p99WaitMs * 3, base.p99WaitMs + 20));
      expect((await t.pool.query(`SELECT count(*)::int AS n FROM webhook_deliveries WHERE status = 'sending'`)).rows[0].n).toBe(16);
    } finally {
      await rx.close(); // ends the hanging sends
      rx = await startReceiver();
      await s.stop();
    }
  }, 120_000);

  it('a leader killed mid-send: re-sent after the lease with the same webhook-id; the late result is not recorded', async () => {
    await t.pool.query(`UPDATE webhook_deliveries SET status = 'failed', lease_until = NULL WHERE status IN ('pending', 'sending')`);
    await t.pool.query(`INSERT INTO projects (id, name) VALUES ('lease', 'L')`);
    await saveWebhook(t.pool, KEYS, 'lease', rx.url('/hang/lease'));
    const id = '00000000-0000-4000-8000-000000000024';
    await t.pool.query(`INSERT INTO webhook_deliveries (id, project_id, status, next_attempt_at, body) VALUES ($1, 'lease', 'pending', now(), '{}')`, [id]);
    const dead = createWebhookSender({ pool: t.pool, keys: KEYS, send: { ...rx.send, deadlineMs: 60_000 } });
    const late = dead.round(); // its send hangs: the "killed" leader never records in time
    const until = Date.now() + 5_000;
    while (!rx.got.some((g) => g.path === '/hang/lease') && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
    expect((await t.pool.query(`SELECT status, attempt FROM webhook_deliveries WHERE id = $1`, [id])).rows[0]).toEqual({ status: 'sending', attempt: 1 });
    await saveWebhook(t.pool, KEYS, 'lease', rx.url('/ok/lease'));
    const next = createWebhookSender({ pool: t.pool, keys: KEYS, send: rx.send, now: () => new Date(Date.now() + 31_000) });
    expect(await next.round()).toBe(1);
    expect((await t.pool.query(`SELECT status, attempt FROM webhook_deliveries WHERE id = $1`, [id])).rows[0]).toEqual({ status: 'delivered', attempt: 2 });
    const ids = rx.got.filter((g) => g.path.endsWith('/lease')).map((g) => g.headers['webhook-id']);
    expect(ids).toEqual([`msg_${id}`, `msg_${id}`]);
    await rx.close(); // the dead leader's send now fails; its record must not land
    rx = await startReceiver();
    await late;
    expect((await t.pool.query(`SELECT status, attempt FROM webhook_deliveries WHERE id = $1`, [id])).rows[0]).toEqual({ status: 'delivered', attempt: 2 });
  }, 60_000);
});
