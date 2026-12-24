/** Server-wide error mapping added in stage 7.2 (phase-7 plan §6.3 r4 W3, D21; no database needed):
 *  - `frameworkErrors` maps only `FST_ERR_MAX_PARAM_LENGTH` → 404 and `FST_ERR_BAD_URL` → 400; any other Fastify
 *    framework error (here a failing async constraint strategy, which no released route registers) → `500 INTERNAL`,
 *    logged with its code, with `x-request-id` set by the handler itself;
 *  - `toDbProblem` maps a deadlock `40P01` to `503 DB_BUSY` with `retry-after: 2`, like a pool timeout. */

import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { toProblem } from '../src/app.ts';
import { toDbProblem } from '../src/db/pool.ts';
import { MAX_PARAM_LENGTH, ROUTING_OPTIONS } from '../src/http/framework-errors.ts';

describe('frameworkErrors: an unknown framework error code is a server fault', () => {
  it('a failing async constraint → 500 INTERNAL problem with x-request-id, logged by its code', async () => {
    const lines: string[] = [];
    const stream = new Writable({ write(chunk, _e, cb) { lines.push(String(chunk)); cb(); } });
    const app = Fastify({
      logger: { level: 'info', stream },
      ...ROUTING_OPTIONS,
      constraints: {
        tenant: {
          name: 'tenant',
          storage: () => { const m = new Map<string, unknown>(); return { get: (k: string) => (m.get(k) ?? null) as never, set: (k: string, v: unknown) => { m.set(k, v); } }; },
          deriveConstraint: (_req: unknown, _ctx: unknown, done: (e: Error | null, v?: string) => void) => done(new Error('boom')),
          mustMatchWhenDerived: true,
          validate: () => true,
        } as never, // an async strategy (Fastify's types only describe the sync deriveConstraint form)
      },
    });
    app.get('/api/x', { constraints: { tenant: 't' } }, async () => ({ ok: true }));
    await app.ready();
    const r = await app.inject({ method: 'GET', url: '/api/x' });
    expect(r.statusCode).toBe(500);
    expect(r.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(r.json()).toMatchObject({ status: 500, code: 'INTERNAL', requestId: r.headers['x-request-id'] });
    expect(r.headers['cache-control']).toBe('no-store');
    const logged = lines.map((l) => JSON.parse(l) as { level: number; code?: string; msg: string }).filter((l) => l.level >= 50);
    expect(logged).toEqual([expect.objectContaining({ code: 'FST_ERR_ASYNC_CONSTRAINT', msg: 'framework error; request failed' })]);
    await app.close();
  });

  // stage 9.2: 512 = a 256-code-point session id of 4-byte characters (find-my-way measures the decoded UTF-16 length)
  it('the router limit is 512', () => { expect(MAX_PARAM_LENGTH).toBe(512); expect(ROUTING_OPTIONS.routerOptions.maxParamLength).toBe(512); });
});

describe('D21: a deadlock is a transient database condition', () => {
  const pgErr = (code: string) => Object.assign(new Error('deadlock detected'), { code, severity: 'ERROR' });
  it('40P01 → 503 DB_BUSY with retry-after: 2 (toDbProblem and toProblem alike)', () => {
    for (const p of [toDbProblem(pgErr('40P01')), toProblem(pgErr('40P01'))]) {
      expect(p).not.toBeNull();
      expect(p!.status).toBe(503);
      expect(p!.code).toBe('DB_BUSY');
      expect(p!.headers).toEqual({ 'retry-after': '2' });
      // the PostgreSQL message is not echoed
      expect(p!.message).not.toMatch(/deadlock detected/);
    }
  });
  it('other SQLSTATEs keep their mapping: 40001 (serialization) is not mapped here, 23505 → 500', () => {
    expect(toDbProblem(pgErr('40001'))).toBeNull();
    expect(toProblem(pgErr('23505')).status).toBe(500);
  });
});
