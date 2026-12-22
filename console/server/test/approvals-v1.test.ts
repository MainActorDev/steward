/** `/v1/approvals` (phase-6 plan §6.3, §13 done-when 2, 7, 8, 16, 21 — the `/v1` parts) on the real app:
 *  - the routes sit inside the `/v1` scope: no key → 401, the per-key bucket → 429, the media-type hook passes a
 *    bodyless `DELETE` and refuses a `POST` without JSON (p5: outside the scope none of these run);
 *  - create: 201, a resend → 200 with the same id, another call on the span → 409 `APPROVAL_CONFLICT`, field names
 *    only in a 400, malformed JSON → 400 `APPROVAL_INVALID`, args over 64 KiB → 413, a poisoned matched field → 400;
 *  - redaction (D9): the Console's pass (built-ins + the project's rule) runs before the insert, also with content off
 *    (OQ1 a); planted values never reach `approvals.args`; a scheduler refusal → 503 and no row; the row is stored only
 *    after the scheduler answered;
 *  - read: `expired` past the expiry (D10), `decision` once decided, `wait` bounded 0..25;
 *  - cross-project and malformed ids → 404 on every route, nothing changes (V9, W2);
 *  - `DELETE`: cancel; `?reason=too_late` sets `outcome` on approved/edited only; any other `reason` → 400 and a
 *    pending row stays pending (W3); another project's report → 404, `outcome` stays null. */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { plantedValues } from '../../../test/helpers/planted-secrets.ts';
import type { RedactionScheduler, RedactResult } from '../src/content/scheduler.ts';
import { TokenBucket } from '../src/ingest/bucket.ts';
import { makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { setContent } from './helpers/content.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

/** the forms a value can take when stored: raw, JSON-escaped, and its longest random-looking core (as A8) */
function needles(secret: string): string[] {
  const out = new Set<string>([secret, JSON.stringify(secret).slice(1, -1)]);
  const core = (secret.match(/[A-Za-z0-9+/_]{16,}/g) ?? []).sort((a, b) => b.length - a.length)[0];
  if (core) out.add(core.slice(0, 24));
  return [...out].filter((n) => n.length >= 8);
}

let spanSeq = 0;
const span = (): string => (0x2000000000000 + ++spanSeq).toString(16).padStart(16, '0');
const RUN = 'bbbbbbbbbbbbbbbb';
const body = (over: Record<string, unknown> = {}) => ({
  spanId: span(), runId: RUN, traceId: 'c'.repeat(32), tool: 'send_email', args: '{"to":"a@example.com"}',
  argsRedactions: 0, argsTruncated: false, expiresInMs: 60_000, ...over,
});

function req(app: FastifyInstance, key: string | null, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<LightMyRequestResponse> {
  return app.inject({
    method: method as 'GET', url,
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(payload !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    ...(payload !== undefined ? { payload: typeof payload === 'string' ? payload : JSON.stringify(payload) } : {}),
  });
}

describeDb('/v1/approvals', () => {
  let db: TestDb;
  let t: TestApp;
  let keyA: string;
  let keyB: string;
  const create = async (over: Record<string, unknown> = {}, key = keyA): Promise<{ id: string; spanId: string }> => {
    const b = body(over);
    const r = await req(t.app, key, 'POST', '/v1/approvals', b);
    expect(r.statusCode, r.body).toBe(201);
    return { id: r.json().id as string, spanId: b.spanId };
  };
  const row = async (id: string): Promise<Record<string, unknown>> => (await t.pool.query(`SELECT * FROM approvals WHERE id = $1`, [id])).rows[0];

  beforeAll(async () => {
    db = await createTestDb();
    t = await makeApp(db, {}, { ingestBucket: noLimit() });
    keyA = (await seedKey(t.pool, 'pa')).key;
    keyB = (await seedKey(t.pool, 'pb')).key;
  });
  afterAll(async () => { await t.close(); await db.drop(); });
  beforeEach(async () => { await setContent(t.pool, 'pa', false); });

  it('inside the /v1 scope: no or wrong key → 401 on all three routes; POST without JSON → 415; bodyless DELETE passes', async () => {
    const { id } = await create();
    for (const [m, u, p] of [['POST', '/v1/approvals', body()], ['GET', `/v1/approvals/${id}`, undefined], ['DELETE', `/v1/approvals/${id}`, undefined]] as const) {
      expect((await req(t.app, null, m, u, p)).statusCode).toBe(401);
      expect((await req(t.app, 'stw_0000000000000000_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', m, u, p)).json().code).toBe('KEY_INVALID');
    }
    const noType = await t.app.inject({ method: 'POST', url: '/v1/approvals', headers: { authorization: `Bearer ${keyA}` }, payload: JSON.stringify(body()) });
    expect(noType.statusCode).toBe(415);
    const del = await t.app.inject({ method: 'DELETE', url: `/v1/approvals/${id}`, headers: { authorization: `Bearer ${keyA}` } });
    expect(del.statusCode, del.body).toBe(200);
    expect(del.json()).toEqual({ state: 'cancelled' });
  });

  it('the per-key bucket (shared with ingest) covers the approval routes: 429 + Retry-After', async () => {
    const t2 = await makeApp(db, {}, { ingestBucket: new TokenBucket(() => 0, { ratePerSec: 1, burst: 2 }) });
    try {
      const k = (await seedKey(t2.pool, 'pc')).key;
      const codes: number[] = [];
      for (let i = 0; i < 3; i++) codes.push((await req(t2.app, k, 'GET', '/v1/approvals/00000000-0000-4000-8000-000000000000')).statusCode);
      expect(codes).toEqual([404, 404, 429]);
      const r = await req(t2.app, k, 'POST', '/v1/approvals', body());
      expect(r.statusCode).toBe(429);
      expect(r.headers['retry-after']).toBeDefined();
    } finally { await t2.close(); }
  });

  it('D10: expiry on the database clock — an app whose own clock runs an hour behind still gets now + expiresInMs', async () => {
    const t2 = await makeApp(db, {}, { ingestBucket: noLimit(), now: () => new Date(Date.now() - 3_600_000) });
    try {
      const k = (await seedKey(t2.pool, 'pskew')).key;
      const r = await req(t2.app, k, 'POST', '/v1/approvals', body({ expiresInMs: 60_000 }));
      expect(r.statusCode, r.body).toBe(201);
      const ms = Number((await t2.pool.query(`SELECT extract(epoch FROM expires_at - now()) * 1000 AS ms FROM approvals WHERE id = $1`, [r.json().id])).rows[0].ms);
      expect(ms).toBeGreaterThan(55_000);
      expect(ms).toBeLessThanOrEqual(60_000);
      expect((await req(t2.app, k, 'GET', `/v1/approvals/${r.json().id}`)).json().state).toBe('pending');
    } finally { await t2.close(); }
  });

  it('create → 201 pending with expiresAt; a resend → 200 with the same id; another call on the span → 409', async () => {
    const b = body();
    const first = await req(t.app, keyA, 'POST', '/v1/approvals', b);
    expect(first.statusCode, first.body).toBe(201);
    const a = first.json();
    expect(Object.keys(a).sort()).toEqual(['expiresAt', 'id', 'state']);
    expect(a.state).toBe('pending');
    expect(Date.parse(a.expiresAt) - Date.now()).toBeGreaterThan(55_000);
    const again = await req(t.app, keyA, 'POST', '/v1/approvals', { ...b, expiresInMs: 5_000 });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(a);
    for (const over of [{ args: '{"to":"b@example.com"}' }, { tool: 'delete_repo' }, { runId: 'dddddddddddddddd' }]) {
      const r = await req(t.app, keyA, 'POST', '/v1/approvals', { ...b, ...over });
      expect(r.statusCode).toBe(409);
      expect(r.json().code).toBe('APPROVAL_CONFLICT');
    }
    // the same span id in another project is another approval (the project comes from the key)
    const other = await req(t.app, keyB, 'POST', '/v1/approvals', b);
    expect(other.statusCode).toBe(201);
    expect(other.json().id).not.toBe(a.id);
  });

  it('400 APPROVAL_INVALID names fields, never values; malformed JSON; > 64 KiB args → 413; poisoned matched field → 400', async () => {
    const secret = 'SECRETVALUE-4f1c9e2a7b';
    const r = await req(t.app, keyA, 'POST', '/v1/approvals', { ...body(), spanId: secret, tool: 7, expiresInMs: -1 });
    expect(r.statusCode).toBe(400);
    expect(r.json().code).toBe('APPROVAL_INVALID');
    expect(r.json().detail).toMatch(/spanId/);
    expect(r.json().detail).toMatch(/tool/);
    expect(r.json().detail).toMatch(/expiresInMs/);
    expect(r.body).not.toContain(secret);
    const noArgs: Record<string, unknown> = body();
    delete noArgs['args'];
    expect((await req(t.app, keyA, 'POST', '/v1/approvals', noArgs)).json().detail).toMatch(/args/);
    const bad = await req(t.app, keyA, 'POST', '/v1/approvals', '{"spanId": ');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe('APPROVAL_INVALID');
    const big = await req(t.app, keyA, 'POST', '/v1/approvals', body({ args: 'x'.repeat(65_537) }));
    expect(big.statusCode).toBe(413);
    expect(big.json().code).toBe('APPROVAL_INVALID');
    for (const field of ['tool', 'sessionId']) {
      const p = await req(t.app, keyA, 'POST', '/v1/approvals', body({ [field]: 'a\u0000b' }));
      expect(p.statusCode).toBe(400);
      expect(p.json().detail).toBe(`invalid field(s): ${field}`);
    }
    // free text is sanitised and stored
    const { id } = await create({ args: '{"note":"a\u0000b\ud800c"}' });
    expect((await row(id)).args).toBe('{"note":"a\ufffdb\ufffdc"}');
    expect((await t.pool.query(`SELECT count(*)::int AS n FROM approvals WHERE tool <> 'send_email'`)).rows[0].n).toBe(0);
  });

  it('D9 + OQ1 (a): the Console redacts again (built-ins + project rule) with content off; planted values never stored', async () => {
    await setContent(t.pool, 'pa', false, [{ name: 'customer', pattern: 'CUST-[0-9]{6}', flags: '' }]);
    const pgLog = process.env['STEWARD_TEST_PG_LOG'];
    const pgStart = pgLog && existsSync(pgLog) ? statSync(pgLog).size : 0;
    const planted = plantedValues();
    const args = JSON.stringify({ customer: 'CUST-123456', notes: planted.map((p) => p.text) });
    const { id } = await create({ args, argsRedactions: 2 });
    const r = await row(id);
    for (const p of planted) for (const n of needles(p.secret)) expect(r['args'] as string, p.name).not.toContain(n);
    expect(r['args']).not.toContain('CUST-123456');
    expect(r['args']).toContain('[REDACTED:rule:customer]');
    expect(r['args_redactions'] as number).toBeGreaterThan(2 + 1); // SDK's 2 + the rule + the built-ins (adjacent values can share a marker)
    expect(r['args_bytes']).toBe(Buffer.byteLength(r['args'] as string));
    expect(r['args_truncated']).toBe(false);
    // DW 7: nor in the PostgreSQL log (the cluster's log file, when the run names it)
    if (pgLog && existsSync(pgLog)) {
      const text = readFileSync(pgLog).subarray(pgStart).toString('utf8');
      for (const p of planted) for (const n of needles(p.secret)) expect(text, `PG log: ${p.name}`).not.toContain(n);
      expect(text).not.toContain('CUST-123456');
    } else {
      process.stdout.write('DW 7: NOTE the PG-log leg did not run: set STEWARD_TEST_PG_LOG to the cluster log file\n');
    }
  });

  it('D9: the row is stored only after the scheduler answered; a refusal → 503 with Retry-After and no row', async () => {
    let release: (r: RedactResult) => void = () => undefined;
    let mode: 'hold' | 'busy' | 'failed' = 'hold';
    const fake = {
      submit: (_p: string, _r: unknown, strings: string[]): Promise<RedactResult> => {
        if (mode === 'busy') return Promise.resolve({ ok: false, code: 'REDACTION_BUSY', rule: null, blame: [null] });
        if (mode === 'failed') return Promise.resolve({ ok: false, code: 'REDACTION_FAILED', rule: 'customer' });
        return new Promise((resolve) => { release = () => resolve({ ok: true, strings: strings.map((s) => s.replace('a@example.com', '[REDACTED:rule:x]')), redactions: strings.map(() => 1), workerMs: 1 }); });
      },
      close: async () => undefined,
    } as unknown as RedactionScheduler;
    const t3 = await makeApp(db, {}, { ingestBucket: noLimit(), redaction: fake });
    try {
      const b = body();
      const pending = req(t3.app, keyA, 'POST', '/v1/approvals', b);
      await new Promise((r) => setTimeout(r, 200));
      expect((await t3.pool.query(`SELECT count(*)::int AS n FROM approvals WHERE span_id = $1`, [b.spanId])).rows[0].n).toBe(0);
      release({ ok: true, strings: [], redactions: [], workerMs: 0 });
      const r = await pending;
      expect(r.statusCode, r.body).toBe(201);
      expect((await row(r.json().id)).args).toBe('{"to":"[REDACTED:rule:x]"}');
      for (const m of ['busy', 'failed'] as const) {
        mode = m;
        const s = body();
        const refused = await req(t3.app, keyA, 'POST', '/v1/approvals', s);
        expect(refused.statusCode).toBe(503);
        expect(refused.json().code).toBe(m === 'busy' ? 'REDACTION_BUSY' : 'REDACTION_FAILED');
        expect(refused.headers['retry-after']).toBe('2');
        expect((await t3.pool.query(`SELECT count(*)::int AS n FROM approvals WHERE span_id = $1`, [s.spanId])).rows[0].n).toBe(0);
      }
    } finally { await t3.close(); }
  });

  it('GET: pending, expired past the expiry (D10), the decision once decided; wait bounded to 0..25', async () => {
    const { id } = await create();
    const g = await req(t.app, keyA, 'GET', `/v1/approvals/${id}?wait=0`);
    expect(g.statusCode).toBe(200);
    expect(g.json()).toEqual({ id, state: 'pending', expiresAt: expect.any(String) });
    expect((await row(id)).last_polled_at).toBeInstanceOf(Date);
    for (const w of ['26', 'abc', '-1', '']) {
      const r = await req(t.app, keyA, 'GET', `/v1/approvals/${id}?wait=${w}`);
      expect(r.statusCode, w).toBe(400);
      expect(r.json().code).toBe('APPROVAL_INVALID');
    }
    await t.pool.query(`UPDATE approvals SET state = 'denied', decided_at = now(), decider_label = 'Ann <ann@example.com>', reason = 'not today' WHERE id = $1`, [id]);
    expect((await req(t.app, keyA, 'GET', `/v1/approvals/${id}?wait=25`)).json()).toMatchObject({ state: 'denied', decision: { by: 'Ann <ann@example.com>', reason: 'not today' } });
    const late = await create();
    await t.pool.query(`UPDATE approvals SET expires_at = now() - interval '1 second' WHERE id = $1`, [late.id]);
    expect((await req(t.app, keyA, 'GET', `/v1/approvals/${late.id}`)).json().state).toBe('expired');
    expect((await row(late.id)).state).toBe('expired');
  });

  it('V9 + W2: another project\'s id and malformed ids → 404 on GET and DELETE, never 500; nothing changes', async () => {
    const { id } = await create();
    for (const [m, u] of [['GET', `/v1/approvals/${id}`], ['DELETE', `/v1/approvals/${id}`], ['DELETE', `/v1/approvals/${id}?reason=too_late`]] as const) {
      const r = await req(t.app, keyB, m, u);
      expect(r.statusCode, `${m} ${u}`).toBe(404);
      expect(r.json().code).toBe('NOT_FOUND');
    }
    expect(await row(id)).toMatchObject({ state: 'pending', last_polled_at: null, outcome: null });
    for (const bad of ['abc', '1', `${id}x`, 'not-a-uuid-at-all-0000000000000000', "'; SELECT 1 --"]) {
      for (const m of ['GET', 'DELETE']) {
        const r = await req(t.app, keyA, m, `/v1/approvals/${encodeURIComponent(bad)}`);
        expect(r.statusCode, `${m} ${bad}`).toBe(404);
      }
    }
  });

  it('DELETE: cancel; `reason` is an enum (W3); the too-late report sets outcome on approved/edited only (D19)', async () => {
    const pending = await create();
    for (const q of ['?reason=too-late', '?reason=x', '?reason=', '?reason', '?reason=too_late&reason=too_late']) {
      const r = await req(t.app, keyA, 'DELETE', `/v1/approvals/${pending.id}${q}`);
      expect(r.statusCode, q).toBe(400);
      expect(r.json().code).toBe('APPROVAL_INVALID');
    }
    expect((await row(pending.id)).state).toBe('pending');
    expect((await req(t.app, keyA, 'DELETE', `/v1/approvals/${pending.id}?reason=too_late`)).json()).toEqual({ state: 'pending' });
    expect(await row(pending.id)).toMatchObject({ state: 'pending', outcome: null });
    expect((await req(t.app, keyA, 'DELETE', `/v1/approvals/${pending.id}`)).json()).toEqual({ state: 'cancelled' });
    expect((await req(t.app, keyA, 'GET', `/v1/approvals/${pending.id}`)).json().state).toBe('cancelled');

    const approved = await create();
    await t.pool.query(`UPDATE approvals SET state = 'approved', decided_at = now(), decider_label = 'Ann' WHERE id = $1`, [approved.id]);
    expect((await req(t.app, keyB, 'DELETE', `/v1/approvals/${approved.id}?reason=too_late`)).statusCode).toBe(404);
    expect((await row(approved.id)).outcome).toBeNull();
    expect((await req(t.app, keyA, 'DELETE', `/v1/approvals/${approved.id}`)).json()).toEqual({ state: 'approved' });
    for (let i = 0; i < 2; i++) expect((await req(t.app, keyA, 'DELETE', `/v1/approvals/${approved.id}?reason=too_late`)).json()).toEqual({ state: 'approved' });
    expect(await row(approved.id)).toMatchObject({ state: 'approved', outcome: 'too_late', decider_label: 'Ann' });
  });
});
