/** steward serve S2 chunk B (plan D13, §7, OQ2, D11): the run store contract. One suite, run against SQLite always and
 *  against PostgreSQL when `STEWARD_TEST_PG` holds a connection string (a fresh schema per case, dropped after it). */

import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { hostname } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { SqliteRunStore } from '../src/serve/store-sqlite.ts';
import { canonicalSha256, type RunStore, type NewRun } from '../src/serve/store.ts';
import { ServeStartupError } from '../src/serve/config.ts';
import { plantedValues } from './helpers/planted-secrets.ts';

const H = 3_600_000;
const T0 = Date.UTC(2026, 11, 26, 12, 0, 0);
let seq = 0;
const rid = (): string => `run_${(++seq).toString().padStart(26, '0')}`;
const newRun = (o: Partial<NewRun> = {}): NewRun => ({
  id: rid(), sessionId: 'sess_a', agent: 'support', caller: 'key:0123456789abcdef', mode: 'wait', stored: true,
  inputBytes: 12, createdAt: T0, ...o,
});

/** `make` opens a store on a fresh database; `another` opens a second handle on the SAME database (a second process) */
export interface StoreLeg {
  store: RunStore; another(): Promise<RunStore>; dispose(): Promise<void>;
  /** one raw SQL statement on the same database (rows for a query) — to set up an older schema */
  query(sql: string): Promise<unknown[]>;
}

export function storeSuite(name: string, make: () => Promise<StoreLeg>): void {
  describe(`RunStore contract — ${name}`, () => {
    let leg: StoreLeg;
    let s: RunStore;
    beforeEach(async () => { leg = await make(); s = leg.store; await s.open('owner-a', 60_000, T0); });
    afterEach(async () => { await leg.dispose(); });

    it('creates a queued run and reads it back', async () => {
      const r = newRun({ metadata: { ticket: 'T-1' }, agentVersion: 'v3' });
      const row = await s.createRun(r);
      expect(row).toMatchObject({ id: r.id, sessionId: 'sess_a', agent: 'support', agentVersion: 'v3', caller: r.caller, status: 'queued',
        mode: 'wait', stored: true, inputBytes: 12, answer: null, redactions: 0, errorCode: null, metadata: { ticket: 'T-1' },
        createdAt: T0, startedAt: null, endedAt: null, inputMessageId: null });
      expect(await s.getRun(r.id)).toEqual(row);
      expect(await s.getRun('run_missing')).toBeNull();
    });

    it('status moves queued → running → waiting_approval → running and a terminal status is final', async () => {
      const r = await s.createRun(newRun());
      expect((await s.setStatus(r.id, 'running', T0 + 1))?.startedAt).toBe(T0 + 1);
      expect((await s.setStatus(r.id, 'waiting_approval', T0 + 2))?.status).toBe('waiting_approval');
      expect((await s.setStatus(r.id, 'running', T0 + 3))?.startedAt).toBe(T0 + 1);
      const end = await s.finishRun(r.id, { status: 'succeeded', answer: 'done', usage: { input: 10, cacheRead: 2, cacheWrite: 0, output: 5 }, costUsd: 0.0012, priced: true, hops: 2, endedAt: T0 + 4 });
      expect(end).toMatchObject({ status: 'succeeded', answer: 'done', usage: { input: 10, cacheRead: 2, cacheWrite: 0, output: 5 }, costUsd: 0.0012, priced: true, hops: 2, endedAt: T0 + 4 });
      // the fence: a second finish or a status change after the end changes nothing
      expect(await s.finishRun(r.id, { status: 'cancelled', endedAt: T0 + 5 })).toBeNull();
      expect(await s.setStatus(r.id, 'running', T0 + 6)).toBeNull();
      expect((await s.getRun(r.id))?.status).toBe('succeeded');
    });

    it('a failed run keeps the error code only (never a message)', async () => {
      const r = await s.createRun(newRun());
      const end = await s.finishRun(r.id, { status: 'failed', errorCode: 'PROVIDER_ERROR', endedAt: T0 + 1 });
      expect(end).toMatchObject({ status: 'failed', errorCode: 'PROVIDER_ERROR', answer: null });
      expect(Object.keys(end ?? {})).not.toContain('errorMessage');
    });

    it('redaction: a stored answer with a planted key is stored redacted with the count; the app function runs after', async () => {
      const sk = plantedValues().find((v) => v.name === 'openai sk-')!;
      const r = await s.createRun(newRun());
      const end = await s.finishRun(r.id, { status: 'succeeded', answer: `here: ${sk.text} MARKER-APP`, endedAt: T0 + 1 });
      expect(end?.answer).not.toContain(sk.secret);
      expect(end?.answer).toContain('[REDACTED:api_key]');
      expect(end?.redactions).toBe(1);
      expect(end?.answer).toContain('[APP]');
    });

    it('events: append in order and replay after a sequence number; text is redacted', async () => {
      const sk = plantedValues().find((v) => v.name === 'openai sk-')!;
      const r = await s.createRun(newRun());
      await s.appendEvents(r.id, [
        { seq: 1, type: 'run.start', data: { runId: r.id }, at: T0 },
        { seq: 2, type: 'text.delta', data: { delta: `a ${sk.text}` }, at: T0 + 1 },
        { seq: 3, type: 'text.delta', data: { delta: 'b' }, at: T0 + 2 },
      ]);
      const all = await s.readEvents(r.id, 0, 100);
      expect(all.map((e) => [e.seq, e.type])).toEqual([[1, 'run.start'], [2, 'text.delta'], [3, 'text.delta']]);
      expect(JSON.stringify(all)).not.toContain(sk.secret);
      expect(await s.readEvents(r.id, 2, 100)).toEqual([all[2]]);
      expect(await s.readEvents(r.id, 0, 1)).toEqual([all[0]]);
      expect((await s.getRun(r.id))?.redactions).toBe(1);
    });

    describe('unstored runs (store: false, §7)', () => {
      it('keep metadata only: no metadata, no answer, no events; the idempotency answer is { id, status }', async () => {
        const marker = `MARKER-${randomBytes(6).toString('hex')}`;
        const r = await s.createRun(newRun({ stored: false, sessionId: null, metadata: { note: marker } }));
        expect(r).toMatchObject({ stored: false, sessionId: null, metadata: null });
        await expect(s.appendEvents(r.id, [{ seq: 1, type: 'text.delta', data: { delta: marker }, at: T0 }])).rejects.toThrow(/unstored/);
        const end = await s.finishRun(r.id, { status: 'succeeded', answer: `answer ${marker}`, usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 1 }, costUsd: 0.5, priced: true, endedAt: T0 + 1 });
        expect(end).toMatchObject({ answer: null, status: 'succeeded', costUsd: 0.5 });
        const claim = await s.claimIdempotency({ caller: r.caller, key: 'k1', bodySha256: 'a'.repeat(64), targetId: r.id, stored: false, createdAt: T0 });
        expect(claim.created).toBe(true);
        await s.completeIdempotency(r.caller, 'k1', { id: r.id, status: 'succeeded', answer: marker, metadata: { note: marker } });
        const again = await s.claimIdempotency({ caller: r.caller, key: 'k1', bodySha256: 'a'.repeat(64), targetId: rid(), stored: false, createdAt: T0 });
        expect(again).toMatchObject({ created: false, targetId: r.id, bodyMatches: true, answer: { id: r.id, status: 'succeeded' } });
        expect(JSON.stringify(await s.dumpRows())).not.toContain(marker);
      });
    });

    describe('idempotency (D11)', () => {
      it('the first claim wins; a replay sees the first run and whether its body hash matches', async () => {
        const a = await s.claimIdempotency({ caller: 'static', key: 'K', bodySha256: 'b'.repeat(64), targetId: 'run_1', stored: true, createdAt: T0 });
        expect(a).toMatchObject({ created: true, targetId: 'run_1', bodyMatches: true, answer: null });
        const b = await s.claimIdempotency({ caller: 'static', key: 'K', bodySha256: 'b'.repeat(64), targetId: 'run_2', stored: true, createdAt: T0 });
        expect(b).toMatchObject({ created: false, targetId: 'run_1', bodyMatches: true });
        const c = await s.claimIdempotency({ caller: 'static', key: 'K', bodySha256: 'c'.repeat(64), targetId: 'run_3', stored: true, createdAt: T0 });
        expect(c).toMatchObject({ created: false, targetId: 'run_1', bodyMatches: false });
        // keys are per caller
        const d = await s.claimIdempotency({ caller: 'key:fedcba9876543210', key: 'K', bodySha256: 'c'.repeat(64), targetId: 'run_4', stored: true, createdAt: T0 });
        expect(d.created).toBe(true);
        await s.completeIdempotency('static', 'K', { id: 'run_1', status: 'succeeded', answer: 'hi' });
        expect((await s.claimIdempotency({ caller: 'static', key: 'K', bodySha256: 'b'.repeat(64), targetId: 'x', stored: true, createdAt: T0 })).answer).toEqual({ id: 'run_1', status: 'succeeded', answer: 'hi' });
      });

      it('stopReason: written by finishRun, interruptRun and restart recovery; null until the run stops', async () => {
        const a = await s.createRun(newRun());
        expect((await s.getRun(a.id))?.stopReason).toBeNull();
        expect((await s.finishRun(a.id, { status: 'failed', errorCode: 'BUDGET_EXCEEDED', stopReason: 'budget-wall', endedAt: T0 + 1 }))?.stopReason).toBe('budget-wall');
        const b = await s.createRun(newRun());
        await s.setStatus(b.id, 'running', T0);
        expect((await s.interruptRun(b.id, 'SERVE_RESTARTED'))?.stopReason).toBe('restarted');
        expect((await s.setStatus(b.id, 'running', T0 + 2))?.stopReason).toBeNull(); // resumed: no longer stopped
        const c = await s.createRun(newRun());
        await s.setStatus(c.id, 'running', T0);
        const u = await s.createRun(newRun({ stored: false, sessionId: null }));
        const rec = await s.recoverAfterRestart(T0 + 3);
        expect(rec.interrupted.find((r) => r.id === c.id)?.stopReason).toBe('restarted');
        expect(rec.failedUnstored.find((r) => r.id === u.id)?.stopReason).toBe('restarted');
      });

      it('schema 1 → 2: opening a schema-1 store adds stop_reason, keeps its rows (stopReason null) and records schema 2', async () => {
        const old = await s.createRun(newRun());
        await s.finishRun(old.id, { status: 'succeeded', answer: 'kept', endedAt: T0 + 1 });
        // the schema-1 tables are today's minus stop_reason and the sessions index (the migrations are additive)
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN stop_reason');
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN input_message_id');
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN previous_response_id');
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN resumable_stream');
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN applied_json');
        await leg.query('DROP TABLE steward_serve_sessions');
        await leg.query(`UPDATE steward_serve_meta SET value = '1' WHERE key = 'schema'`);
        const b = await leg.another();
        await b.open('owner-a', 60_000, T0 + 2);
        expect(await leg.query(`SELECT value FROM steward_serve_meta WHERE key = 'schema'`)).toEqual([{ value: '9' }]);
        expect(await b.getRun(old.id)).toMatchObject({ status: 'succeeded', answer: 'kept', stopReason: null });
        await b.recordSession({ id: 'sess_m', caller: 'key:m', agent: 'support', createdAt: T0 });
        expect((await b.listSessions('key:m', { limit: 5 })).total).toBe(1);
        const n2 = await b.createRun(newRun());
        expect((await b.finishRun(n2.id, { status: 'cancelled', stopReason: 'cancelled', endedAt: T0 + 3 }))?.stopReason).toBe('cancelled');
        // a second open is a no-op (the migration runs once)
        const c = await leg.another();
        await c.open('owner-a', 60_000, T0 + 4);
        expect(await leg.query(`SELECT value FROM steward_serve_meta WHERE key = 'schema'`)).toEqual([{ value: '9' }]);
      });

      it('session idle TTL (review round 2): last activity, idle sessions without open runs, a compare-and-set claim, forget', async () => {
        await s.recordSession({ id: 'sess_idle', caller: 'key:t', agent: 'support', createdAt: T0 });
        await s.recordSession({ id: 'sess_touched', caller: 'key:t', agent: 'support', createdAt: T0 });
        await s.recordSession({ id: 'sess_interrupted', caller: 'key:t', agent: 'support', createdAt: T0 });
        await s.recordSession({ id: 'sess_ended', caller: 'key:t', agent: 'support', createdAt: T0 + 1 });
        await s.endSession('sess_ended', T0 + 2);
        await s.touchSession('sess_touched', T0 + 1_000);
        await s.touchSession('sess_touched', T0 + 500); // never moves back
        const r = await s.createRun(newRun({ sessionId: 'sess_interrupted' }));
        await s.setStatus(r.id, 'running', T0 + 1);
        await s.interruptRun(r.id, 'SERVE_RESTARTED');
        expect(await s.idleSessions(T0 + 1_000, 10)).toEqual(['sess_idle', 'sess_ended']);
        expect(await s.idleSessions(T0 + 1_001, 10)).toEqual(['sess_idle', 'sess_ended', 'sess_touched']);
        expect(await s.idleSessions(T0 + 1_001, 1)).toEqual(['sess_idle']);
        expect(await s.claimIdleSession('sess_touched', T0 + 1_000, T0 + 2_000)).toBe(false); // active at the cutoff
        expect(await s.claimIdleSession('sess_interrupted', T0 + 5_000, T0 + 5_000)).toBe(false); // an open run
        expect(await s.claimIdleSession('sess_idle', T0 + 1_000, T0 + 2_000)).toBe(true);
        expect((await s.listSessions('key:t', { limit: 10 })).sessions.map((x) => x.id).sort()).toEqual(['sess_interrupted', 'sess_touched']);
        await s.forgetSession('sess_idle');
        expect(await s.idleSessions(T0 + 1_001, 10)).toEqual(['sess_ended', 'sess_touched']);
        await s.finishRun(r.id, { status: 'cancelled', stopReason: 'cancelled', endedAt: T0 + 3 });
        expect(await s.idleSessions(T0 + 1_001, 10)).toEqual(['sess_interrupted', 'sess_ended', 'sess_touched']); // oldest activity first
      });

      it('S3 review M6: deleteRun removes the run, its events and the idempotency keys naming it, and nothing else', async () => {
        const a = await s.createRun(newRun());
        const b = await s.createRun(newRun());
        await s.appendEvents(a.id, [{ seq: 1, type: 'text.delta', data: { delta: 'x' }, at: T0 }]);
        await s.appendEvents(b.id, [{ seq: 1, type: 'text.delta', data: { delta: 'y' }, at: T0 }]);
        await s.claimIdempotency({ caller: 'key:0123456789abcdef', key: 'k-a', bodySha256: 'h', targetId: a.id, stored: true, createdAt: T0 });
        await s.claimIdempotency({ caller: 'key:0123456789abcdef', key: 'k-b', bodySha256: 'h', targetId: b.id, stored: true, createdAt: T0 });
        expect(await s.deleteRun(a.id)).toBe(true);
        expect([await s.getRun(a.id), await s.readEvents(a.id, 0, 10)]).toEqual([null, []]);
        expect((await s.claimIdempotency({ caller: 'key:0123456789abcdef', key: 'k-a', bodySha256: 'h2', targetId: 'run_new', stored: true, createdAt: T0 })).created).toBe(true);
        expect((await s.getRun(b.id))?.id).toBe(b.id);
        expect(await s.readEvents(b.id, 0, 10)).toHaveLength(1);
        expect((await s.claimIdempotency({ caller: 'key:0123456789abcdef', key: 'k-b', bodySha256: 'h', targetId: 'run_other', stored: true, createdAt: T0 })).created).toBe(false);
        expect(await s.deleteRun(a.id)).toBe(false);
      });

      it('S3 review L1: a stored run keeps what reached the model (params, instructions); an unstored one keeps nothing', async () => {
        const a = await s.createRun(newRun({ applied: { params: { temperature: 0.7, max_tokens: 32 }, instructions: 'INSTR' } }));
        const u = await s.createRun(newRun({ stored: false, sessionId: null, applied: { params: { temperature: 0.7 }, instructions: 'INSTR' } }));
        const b = await s.createRun(newRun());
        expect((await s.getRun(a.id))?.applied).toEqual({ params: { temperature: 0.7, max_tokens: 32 }, instructions: 'INSTR' });
        expect([(await s.getRun(u.id))?.applied, (await s.getRun(b.id))?.applied]).toEqual([null, null]);
      });

      it('S3: a run keeps previous_response_id and the resumable-stream flag (stored runs only)', async () => {
        const a = await s.createRun(newRun({ previousResponseId: 'run_prev', resumableStream: true }));
        const b = await s.createRun(newRun());
        const u = await s.createRun(newRun({ stored: false, sessionId: null, previousResponseId: 'run_prev', resumableStream: true }));
        expect([(await s.getRun(a.id))?.previousResponseId, (await s.getRun(a.id))?.resumableStream]).toEqual(['run_prev', true]);
        expect([(await s.getRun(b.id))?.previousResponseId, (await s.getRun(b.id))?.resumableStream]).toEqual([null, false]);
        expect([(await s.getRun(u.id))?.previousResponseId, (await s.getRun(u.id))?.resumableStream]).toEqual([null, false]);
      });

      it('S3: a session\'s metadata is kept in the index, replaced whole, {} when none', async () => {
        await s.recordSession({ id: 'sess_meta', caller: 'key:m', agent: '', createdAt: T0, metadata: { a: '1', b: '2' } });
        await s.recordSession({ id: 'sess_plain', caller: 'key:m', agent: 'support', createdAt: T0 });
        expect(await s.sessionMetadata('sess_meta')).toEqual({ a: '1', b: '2' });
        expect(await s.sessionMetadata('sess_plain')).toEqual({});
        expect(await s.sessionMetadata('sess_none')).toBeNull();
        expect(await s.setSessionMetadata('sess_meta', { c: '3' })).toBe(true);
        expect(await s.sessionMetadata('sess_meta')).toEqual({ c: '3' });
        expect(await s.setSessionMetadata('sess_none', { c: '3' })).toBe(false);
      });

      it('sessions index: listSessions pages a caller\'s own sessions newest first; ended sessions drop out; schema 3', async () => {
        for (let i = 0; i < 3; i++) await s.recordSession({ id: `sess_${String(i).padStart(26, '0')}`, caller: 'key:aaaa', agent: 'support', createdAt: T0 + i });
        await s.recordSession({ id: `sess_${'9'.padStart(26, '0')}`, caller: 'key:bbbb', agent: 'support', createdAt: T0 + 5 });
        const p1 = await s.listSessions('key:aaaa', { limit: 2 });
        expect([p1.sessions.map((x) => x.id.slice(-1)), p1.total]).toEqual([['2', '1'], 3]);
        expect(p1.sessions[0]).toEqual({ id: `sess_${'2'.padStart(26, '0')}`, caller: 'key:aaaa', agent: 'support', createdAt: T0 + 2 });
        const p2 = await s.listSessions('key:aaaa', { limit: 2, cursor: p1.nextCursor! });
        expect([p2.sessions.map((x) => x.id.slice(-1)), p2.nextCursor]).toEqual([['0'], null]);
        await s.endSession(`sess_${'1'.padStart(26, '0')}`, T0 + 9);
        const p3 = await s.listSessions('key:aaaa', { limit: 10 });
        expect([p3.sessions.map((x) => x.id.slice(-1)), p3.total]).toEqual([['2', '0'], 2]);
        expect((await s.listSessions('key:bbbb', { limit: 10 })).sessions).toHaveLength(1);
        expect(await leg.query(`SELECT value FROM steward_serve_meta WHERE key = 'schema'`)).toEqual([{ value: '9' }]);
        // sessions created in the same millisecond page by id: none lost, none repeated
        for (const x of ['a', 'b', 'c']) await s.recordSession({ id: `sess_t${x}`, caller: 'key:tie', agent: 'support', createdAt: T0 });
        const seen: string[] = [];
        let cursor: string | undefined;
        do {
          const p = await s.listSessions('key:tie', { limit: 1, ...(cursor !== undefined ? { cursor } : {}) });
          seen.push(...p.sessions.map((x) => x.id));
          cursor = p.nextCursor ?? undefined;
        } while (cursor !== undefined);
        expect(seen).toEqual(['sess_tc', 'sess_tb', 'sess_ta']);
      });

      it('schema 3 → 6 (review H1, round 2, S3): a schema-3 store gains input_message_id, the sessions\' last_active_at and previous_response_id; old rows read null, new rows keep theirs', async () => {
        const old = await s.createRun(newRun());
        await s.recordSession({ id: 'sess_old', caller: 'key:o', agent: 'support', createdAt: T0 });
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN input_message_id');
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN previous_response_id');
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN resumable_stream');
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN applied_json');
        await leg.query('ALTER TABLE steward_serve_sessions DROP COLUMN last_active_at');
        await leg.query('ALTER TABLE steward_serve_sessions DROP COLUMN metadata_json');
        await leg.query(`UPDATE steward_serve_meta SET value = '3' WHERE key = 'schema'`);
        const b = await leg.another();
        await b.open('owner-a', 60_000, T0 + 2);
        expect(await leg.query(`SELECT value FROM steward_serve_meta WHERE key = 'schema'`)).toEqual([{ value: '9' }]);
        expect((await b.getRun(old.id))?.inputMessageId).toBeNull();
        const n = await b.createRun(newRun({ inputMessageId: 'msg_1' }));
        expect((await b.getRun(n.id))?.inputMessageId).toBe('msg_1');
        expect(await b.idleSessions(T0 + 1, 5)).toEqual(['sess_old']); // no last activity: idle since creation
        await b.touchSession('sess_old', T0 + 10);
        expect(await b.idleSessions(T0 + 1, 5)).toEqual([]);
      });

      it('schema 2 → 3: a schema-2 store gains the sessions index', async () => {
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN input_message_id');
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN previous_response_id');
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN resumable_stream');
        await leg.query('ALTER TABLE steward_serve_runs DROP COLUMN applied_json');
        await leg.query('DROP TABLE steward_serve_sessions');
        await leg.query(`UPDATE steward_serve_meta SET value = '2' WHERE key = 'schema'`);
        const b = await leg.another();
        await b.open('owner-a', 60_000, T0 + 2);
        await b.recordSession({ id: 'sess_x', caller: 'key:x', agent: 'support', createdAt: T0 });
        expect((await b.listSessions('key:x', { limit: 5 })).total).toBe(1);
        expect(await leg.query(`SELECT value FROM steward_serve_meta WHERE key = 'schema'`)).toEqual([{ value: '9' }]);
      });

      it('interruptRun: an open stored run becomes interrupted with the code (resumable); an ended or unstored run is left alone', async () => {
        const a = await s.createRun(newRun());
        await s.setStatus(a.id, 'running', T0 + 1);
        expect(await s.interruptRun(a.id, 'SERVE_RESTARTED')).toMatchObject({ id: a.id, status: 'interrupted', errorCode: 'SERVE_RESTARTED', endedAt: null });
        expect((await s.setStatus(a.id, 'running', T0 + 2))?.status).toBe('running'); // resumable
        const b = await s.createRun(newRun());
        await s.finishRun(b.id, { status: 'succeeded', answer: 'x', endedAt: T0 + 3 });
        expect(await s.interruptRun(b.id, 'SERVE_RESTARTED')).toBeNull();
        expect((await s.getRun(b.id))?.status).toBe('succeeded');
        const u = await s.createRun(newRun({ stored: false, sessionId: null }));
        expect(await s.interruptRun(u.id, 'SERVE_RESTARTED')).toBeNull();
        expect(await s.interruptRun('run_missing', 'SERVE_RESTARTED')).toBeNull();
      });

      it('releaseIdempotency frees a key only for the target that claimed it', async () => {
        await s.claimIdempotency({ caller: 'static', key: 'R', bodySha256: 'b'.repeat(64), targetId: 'run_a', stored: true, createdAt: T0 });
        await s.releaseIdempotency('static', 'R', 'run_other');
        expect((await s.claimIdempotency({ caller: 'static', key: 'R', bodySha256: 'b'.repeat(64), targetId: 'run_b', stored: true, createdAt: T0 })).created).toBe(false);
        await s.releaseIdempotency('static', 'R', 'run_a');
        expect((await s.claimIdempotency({ caller: 'static', key: 'R', bodySha256: 'b'.repeat(64), targetId: 'run_c', stored: true, createdAt: T0 })).created).toBe(true);
      });

      it('50 concurrent claims of one key: exactly one created, the other 49 attach to the same run', async () => {
        const rs = await Promise.all(Array.from({ length: 50 }, (_, i) => s.claimIdempotency({ caller: 'static', key: 'race', bodySha256: 'd'.repeat(64), targetId: `run_r${i}`, stored: true, createdAt: T0 })));
        const winner = rs.find((r) => r.created);
        expect(rs.filter((r) => r.created)).toHaveLength(1);
        expect(rs.filter((r) => !r.created && r.targetId === winner?.targetId && r.bodyMatches)).toHaveLength(49);
      });

      it('canonicalSha256 ignores key order and differs on any value change', () => {
        expect(canonicalSha256({ b: 1, a: { y: [1, 2], x: 'z' } })).toBe(canonicalSha256({ a: { x: 'z', y: [1, 2] }, b: 1 }));
        expect(canonicalSha256({ a: 1 })).not.toBe(canonicalSha256({ a: 2 }));
        expect(canonicalSha256({ a: [1, 2] })).not.toBe(canonicalSha256({ a: [2, 1] }));
        expect(canonicalSha256({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
      });
    });

    it('lists a caller\'s runs newest first with a keyset cursor and the total; other callers see none of them', async () => {
      for (let i = 0; i < 5; i++) await s.createRun(newRun({ id: `run_l${i}`, createdAt: T0 + i }));
      await s.createRun(newRun({ id: 'run_other', caller: 'static', createdAt: T0 + 10 }));
      const p1 = await s.listRuns('key:0123456789abcdef', { limit: 2 });
      expect(p1.runs.map((r) => r.id)).toEqual(['run_l4', 'run_l3']);
      expect(p1.total).toBe(5);
      const p2 = await s.listRuns('key:0123456789abcdef', { limit: 2, cursor: p1.nextCursor! });
      expect(p2.runs.map((r) => r.id)).toEqual(['run_l2', 'run_l1']);
      const p3 = await s.listRuns('key:0123456789abcdef', { limit: 2, cursor: p2.nextCursor! });
      expect(p3.runs.map((r) => r.id)).toEqual(['run_l0']);
      expect(p3.nextCursor).toBeNull();
      expect((await s.listRuns('static', { limit: 10 })).runs.map((r) => r.id)).toEqual(['run_other']);
    });

    it('lease: a second process is refused (SERVE_STORE_LEASED); an expired lease is taken over', async () => {
      const other = await leg.another();
      try {
        await expect(other.open('owner-b', 60_000, T0 + 1_000)).rejects.toBeInstanceOf(ServeStartupError);
        await expect(other.open('owner-b', 60_000, T0 + 1_000)).rejects.toMatchObject({ code: 'SERVE_STORE_LEASED' });
        await s.renewLease(T0 + 30_000);
        await expect(other.open('owner-b', 60_000, T0 + 80_000)).rejects.toMatchObject({ code: 'SERVE_STORE_LEASED' });
        await expect(other.open('owner-b', 60_000, T0 + 90_001)).resolves.toBeUndefined();
      } finally { await other.close(); }
    });

    it('review L2: a lease held by a pid gone on this host is taken over at once (kill -9); otherwise the refusal names the holder and its expiry', async () => {
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      await new Promise((r) => child.once('spawn', r));
      const at = T0 + 200_000; // past the leg's own lease
      const holder = await leg.another();
      const other = await leg.another();
      try {
        await holder.open(`${hostname()}:${child.pid}:held`, 60_000, at);
        const refused = await other.open('owner-b', 60_000, at + 1).then(() => null, (e: unknown) => e as ServeStartupError);
        expect(refused?.code).toBe('SERVE_STORE_LEASED');
        expect(refused?.message).toContain(`held by ${hostname()}:${child.pid}`);
        expect(refused?.message).toContain(new Date(at + 60_000).toISOString());
        child.kill('SIGKILL');
        await new Promise((r) => child.once('exit', r));
        await expect(other.open('owner-b', 60_000, at + 2)).resolves.toBeUndefined();
        // a holder on another host is never judged by pid (the same dead pid): refused until its lease ends
        const far = await leg.another();
        const third = await leg.another();
        try {
          await far.open(`elsewhere:${child.pid}:x`, 60_000, at + 100_000); // owner-b's lease has ended
          await expect(third.open('owner-c', 60_000, at + 100_001)).rejects.toMatchObject({ code: 'SERVE_STORE_LEASED' });
          await expect(third.open('owner-c', 60_000, at + 160_001)).resolves.toBeUndefined();
        } finally { await far.close(); await third.close(); }
      } finally { child.kill('SIGKILL'); await holder.close(); await other.close(); }
    });

    it('review L7: the purge awaits between its batches (one turn of the event loop by default)', async () => {
      for (let i = 0; i < 5; i++) await s.createRun(newRun({ createdAt: T0 - 40 * 86_400_000 }));
      let between = 0;
      const r = await s.purge({ now: T0, batch: 2, between: async () => { between += 1; } });
      expect(r.runs).toBe(5);
      expect(between).toBeGreaterThanOrEqual(2); // 2 + 2 + 1 runs: two full batches, each followed by a yield
    });

    it('restart (OQ2): queued runs stay queued to start again; running/waiting become interrupted; unstored runs fail', async () => {
      const q = await s.createRun(newRun());
      const run = await s.createRun(newRun()); await s.setStatus(run.id, 'running', T0 + 1);
      const wait = await s.createRun(newRun()); await s.setStatus(wait.id, 'waiting_approval', T0 + 1);
      const un = await s.createRun(newRun({ stored: false, sessionId: null })); await s.setStatus(un.id, 'running', T0 + 1);
      const unq = await s.createRun(newRun({ stored: false, sessionId: null }));
      const done = await s.createRun(newRun()); await s.finishRun(done.id, { status: 'succeeded', endedAt: T0 + 2 });
      const rec = await s.recoverAfterRestart(T0 + 100);
      expect(rec.requeued.map((r) => r.id)).toEqual([q.id]);
      expect(rec.interrupted.map((r) => r.id).sort()).toEqual([run.id, wait.id].sort());
      expect(rec.failedUnstored.map((r) => r.id).sort()).toEqual([un.id, unq.id].sort());
      expect(await s.getRun(run.id)).toMatchObject({ status: 'interrupted', errorCode: 'SERVE_RESTARTED', endedAt: null });
      expect(await s.getRun(un.id)).toMatchObject({ status: 'failed', errorCode: 'SERVE_RESTARTED', endedAt: T0 + 100 });
      expect(await s.getRun(q.id)).toMatchObject({ status: 'queued' });
      expect(await s.getRun(done.id)).toMatchObject({ status: 'succeeded' });
      // an interrupted run can run again (resume) and finish
      expect((await s.setStatus(run.id, 'running', T0 + 200))?.status).toBe('running');
    });

    it('retention: events 24 h after the run ends, runs 30 days, idempotency rows 24 h, in batches', async () => {
      const old = await s.createRun(newRun({ createdAt: T0 }));
      await s.appendEvents(old.id, [{ seq: 1, type: 'run.start', data: {}, at: T0 }, { seq: 2, type: 'run.end', data: {}, at: T0 }]);
      await s.finishRun(old.id, { status: 'succeeded', endedAt: T0 + 1 });
      const live = await s.createRun(newRun({ createdAt: T0 })); // never ends: its events stay
      await s.appendEvents(live.id, [{ seq: 1, type: 'run.start', data: {}, at: T0 }]);
      await s.claimIdempotency({ caller: 'static', key: 'old', bodySha256: 'e'.repeat(64), targetId: old.id, stored: true, createdAt: T0 });
      const p1 = await s.purge({ now: T0 + 24 * H, batch: 1 }); // exactly 24 h: nothing is past it yet
      expect(p1).toEqual({ events: 0, runs: 0, idempotency: 0 });
      const p2 = await s.purge({ now: T0 + 24 * H + 2, batch: 1 });
      expect(p2).toEqual({ events: 2, runs: 0, idempotency: 1 });
      expect(await s.readEvents(old.id, 0, 10)).toEqual([]);
      expect(await s.readEvents(live.id, 0, 10)).toHaveLength(1);
      expect(await s.getRun(old.id)).not.toBeNull();
      const p3 = await s.purge({ now: T0 + 30 * 24 * H + 2, batch: 1 });
      expect(p3.runs).toBe(2);
      expect(await s.getRun(old.id)).toBeNull();
    });
  });
}

const redact = (t: string): string => t.replace('MARKER-APP', '[APP]');
storeSuite('sqlite (file + WAL)', async () => {
  const dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-store-'));
  const path = join(dir, 'serve.db');
  const handles: SqliteRunStore[] = [new SqliteRunStore(path, { redact })];
  return {
    store: handles[0]!,
    another: async () => { const h = new SqliteRunStore(path, { redact }); handles.push(h); return h; },
    query: async (sql) => {
      const db = new Database(path);
      try { const st = db.prepare(sql); return st.reader ? st.all() : (st.run(), []); } finally { db.close(); }
    },
    dispose: async () => { for (const h of handles) await h.close(); rmSync(dir, { recursive: true, force: true }); },
  };
});

// postgres leg — only with STEWARD_TEST_PG (a maintenance URL). Each case gets a fresh schema in that database and
// drops it (by its exact generated name) when the case ends.
const PG = process.env['STEWARD_TEST_PG'];
if (PG) {
  storeSuite('postgres', async () => {
    const { PostgresRunStore, pgUrlWithSchema } = await import('../src/serve/store-postgres.ts');
    const { Pool } = await import('pg');
    const schema = `serve_store_${randomBytes(5).toString('hex')}`;
    const admin = new Pool({ connectionString: PG, max: 1 });
    try { await admin.query(`CREATE SCHEMA ${schema}`); } finally { await admin.end(); }
    const url = pgUrlWithSchema(PG, schema);
    const handles = [new PostgresRunStore(url, { redact })];
    return {
      store: handles[0]!,
      another: async () => { const h = new PostgresRunStore(url, { redact }); handles.push(h); return h; },
      query: async (sql) => {
        const p = new Pool({ connectionString: url, max: 1 });
        try { return (await p.query(sql)).rows; } finally { await p.end(); }
      },
      dispose: async () => {
        for (const h of handles) await h.close();
        // each case drops the schema it created (by its exact generated name), as storage-contract.test.ts does
        const drop = new Pool({ connectionString: PG, max: 1 });
        try { await drop.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); } finally { await drop.end(); }
      },
    };
  });
} else {
  describe.skip('RunStore contract — postgres (SKIPPED: set STEWARD_TEST_PG to run this leg)', () => { it('needs STEWARD_TEST_PG', () => {}); });
}
