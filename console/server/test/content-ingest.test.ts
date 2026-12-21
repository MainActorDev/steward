/** Content ingest (phase-4 plan §12.2 done-when 2, K10, K11, D11, D14, D17, L8, M5, N8c): the body's `content` array
 *  through `POST /v1/events` on a real database — content-only bodies, the codes, sanitising, Console redaction, the
 *  re-cut, de-duplication and lock order, replays, the ack, the live publisher, and every tombstone rule (run and session
 *  deletes, late children and grandchildren, backlogs, delete and switch races). */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { consoleExporter, createTelemetry, MockProvider, runLoop } from '@mainactordev/steward';
import { call, makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey, ack } from './helpers/ingest.ts';
import { contentHash, contentRows, id16, item, modelEnd, post, runStart, setContent, toolStart, type Env } from './helpers/content.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';
import { DEFAULT_REDACT } from '../src/config.ts';
import { RedactionScheduler, type RedactResult } from '../src/content/scheduler.ts';
import { contentRows as statementRows, type StoreRow } from '../src/content/write.ts';
import type { WireRule } from '../src/content/redact.ts';

/** a scheduler whose next batches wait for `open()` (to interleave a delete or a switch deterministically) */
class GatedScheduler extends RedactionScheduler {
  private gate: Promise<void> | null = null;
  private release: (() => void) | null = null;
  waiting = 0;
  close_(): void { this.gate = new Promise((r) => { this.release = r; }); }
  open(): void { this.release?.(); this.gate = null; this.release = null; }
  override async submit(p: string, rules: WireRule[], strings: string[]): Promise<RedactResult> {
    if (this.gate) { this.waiting += 1; await this.gate; this.waiting -= 1; }
    return super.submit(p, rules, strings);
  }
}

const until = async (f: () => boolean, ms = 5_000): Promise<void> => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 5)); } };

describeDb('content ingest', () => {
  let db: TestDb;
  let t: TestApp;
  let gated: GatedScheduler;
  beforeAll(async () => {
    db = await createTestDb();
    gated = new GatedScheduler(DEFAULT_REDACT);
    t = await makeApp(db, { logins: false }, { ingestBucket: noLimit(), redaction: gated });
  });
  afterAll(async () => { await t.close(); await db.drop(); });

  let n = 0;
  const project = async (on = true, rules: WireRule[] = []): Promise<{ p: string; key: string; keyId: string; e: Env }> => {
    const p = `ci${++n}`;
    const k = await seedKey(t.pool, p);
    await setContent(t.pool, p, on, rules);
    return { p, ...k, e: { projectId: p } };
  };
  const q = async (sql: string, args: unknown[] = []) => (await t.pool.query(sql, args)).rows;
  const count = async (sql: string, args: unknown[] = []) => Number((await q(sql, args))[0].n);
  const del = (p: string, what: string, idv: string) => call(t.app, 'DELETE', `/api/projects/${p}/${what}/${encodeURIComponent(idv)}/content`, { body: { confirm: idv } });

  describe('the body and the codes', () => {
    it('events: [] with content stores the content and creates no spans or usage', async () => {
      const { p, key, e } = await project();
      const r = await post(t.app, key, [], [item(e, id16(1), id16(1))]);
      expect(r.statusCode, r.body).toBe(200);
      expect(ack(r.json())).toEqual({ accepted: 0, rejected: [], contentRejected: [], content: 'on' });
      expect(await count('SELECT count(*) AS n FROM spans WHERE project_id = $1', [p])).toBe(0);
      expect(await count('SELECT count(*) AS n FROM usage WHERE project_id = $1', [p])).toBe(0);
      expect((await contentRows(t.pool, p)).map((x) => x.text)).toEqual(['hello']);
    });

    it('a content item inside `events` → CONTENT_UNSUPPORTED, nothing in unknown_events or content', async () => {
      const { p, key, e } = await project();
      const r = await post(t.app, key, [item(e, id16(1), id16(1)), runStart(e, id16(1))]);
      expect(ack(r.json())).toEqual({ accepted: 1, rejected: [{ index: 0, code: 'CONTENT_UNSUPPORTED' }], contentRejected: [], content: 'on' });
      expect(await count('SELECT count(*) AS n FROM unknown_events WHERE project_id = $1', [p])).toBe(0);
      expect(await count('SELECT count(*) AS n FROM content WHERE project_id = $1', [p])).toBe(0);
    });

    it('U+0000 and a lone surrogate in text and toolCalls[].arguments → 200, stored as U+FFFD, sanitized counted, spans stored', async () => {
      const { p, key, e } = await project();
      const before = t.app.ingestMetrics.summary().total.sanitized;
      const r = await post(t.app, key, [runStart(e, id16(1))], [
        item(e, id16(2), id16(1), { text: 'a\u0000b\ud800c', toolCalls: [{ id: 'c\u00001', name: 'f\ud800', arguments: '{"x":"\u0000\udc00"}' }] }),
      ]);
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json().contentRejected).toEqual([]);
      const rows = await contentRows(t.pool, p);
      expect(rows[0]!.text).toBe('a\uFFFDb\uFFFDc');
      expect(rows[0]!.tool_calls).toEqual([{ id: 'c\uFFFD1', name: 'f\uFFFD', arguments: '{"x":"\uFFFD\uFFFD"}' }]);
      expect(await count('SELECT count(*) AS n FROM spans WHERE project_id = $1', [p])).toBe(1);
      expect(t.app.ingestMetrics.summary().total.sanitized).toBe(before + 1);
    });

    it('content on → stored with the Console\'s redactions (built-ins and the project rules)', async () => {
      const { p, key, e } = await project(true, [{ name: 'order', pattern: 'ORD-\\d{6}', flags: '' }]);
      const key1 = `sk-ant-${'Q'.repeat(30)}`;
      const r = await post(t.app, key, [], [item(e, id16(1), id16(1), { text: `use ${key1} for ORD-123456`, toolCalls: [{ id: 'c', name: 'f', arguments: '{"o":"ORD-654321"}' }] })]);
      expect(r.json().contentRejected).toEqual([]);
      const [row] = await contentRows(t.pool, p);
      expect(row!.text).toBe('use [REDACTED:api_key] for [REDACTED:rule:order]');
      expect(row!.tool_calls).toEqual([{ id: 'c', name: 'f', arguments: '{"o":"[REDACTED:rule:order]"}' }]);
      expect(row!.redactions_console).toBe(3);
    });

    it('off → every item CONTENT_OFF, nothing stored, one ingest_rejections row per distinct item; a resend raises rejected_total by 0', async () => {
      const { p, key, keyId, e } = await project(false);
      const same = item(e, id16(1), id16(1)); // one object sent twice: two calls to item() can land on different ms (ts)
      const items = [same, same, item(e, id16(2), id16(1), { seq: 1 })];
      const r = await post(t.app, key, [], items);
      expect(ack(r.json())).toEqual({ accepted: 0, rejected: [], contentRejected: [0, 1, 2].map((index) => ({ index, code: 'CONTENT_OFF' })), content: 'off' });
      expect(await count('SELECT count(*) AS n FROM content WHERE project_id = $1', [p])).toBe(0);
      expect(await count(`SELECT count(*) AS n FROM ingest_rejections WHERE key_id = $1 AND code = 'CONTENT_OFF'`, [keyId])).toBe(2);
      const total = await count('SELECT rejected_total AS n FROM project_keys WHERE id = $1', [keyId]);
      expect(total).toBe(2);
      await post(t.app, key, [], items);
      expect(await count('SELECT rejected_total AS n FROM project_keys WHERE id = $1', [keyId])).toBe(2);
    });

    it('an unknown content `v` → CONTENT_UNSUPPORTED, nothing in unknown_events (D11)', async () => {
      const { p, key, e } = await project();
      const r = await post(t.app, key, [], [{ ...item(e, id16(1), id16(1)), v: 2 }]);
      expect(r.json().contentRejected).toEqual([{ index: 0, code: 'CONTENT_UNSUPPORTED' }]);
      expect(await count('SELECT count(*) AS n FROM unknown_events WHERE project_id = $1', [p])).toBe(0);
      expect(await count('SELECT count(*) AS n FROM content WHERE project_id = $1', [p])).toBe(0);
    });

    it('a 65,537-byte item → TOO_LARGE; an item naming another project → PROJECT_MISMATCH', async () => {
      const { key, e } = await project();
      let len = 65_000;
      let big = item(e, id16(1), id16(1), { text: 'x'.repeat(len) });
      for (let i = 0; i < 5; i++) { len += 65_537 - Buffer.byteLength(JSON.stringify(big)); big = item(e, id16(1), id16(1), { text: 'x'.repeat(len) }); }
      expect(Buffer.byteLength(JSON.stringify(big))).toBe(65_537);
      const r = await post(t.app, key, [], [big, item({ projectId: 'other' }, id16(2), id16(2))]);
      expect(r.json().contentRejected).toEqual([{ index: 0, code: 'TOO_LARGE' }, { index: 1, code: 'PROJECT_MISMATCH' }]);
    });

    it('a rule whose markers grow a text past 65,536 bytes → stored cut and truncated', async () => {
      const { p, key, e } = await project(true, [{ name: 'a', pattern: 'a', flags: '' }]);
      const r = await post(t.app, key, [], [item(e, id16(1), id16(1), { text: 'a '.repeat(20_000) })]);
      expect(r.json().contentRejected).toEqual([]);
      const [row] = await contentRows(t.pool, p);
      expect(Buffer.byteLength(row!.text)).toBeLessThanOrEqual(65_536);
      expect(Buffer.byteLength(row!.text)).toBeGreaterThan(60_000);
      expect(row!.truncated).toBe(true);
      expect(row!.text).toMatch(/^(\[REDACTED:rule:a\] )+\[REDACTED:rule:a\]$|^(\[REDACTED:rule:a\] )+$/);
    });

    it('the same (span_id, kind, seq) twice in one batch → one row (the first), no 21000', async () => {
      const { p, key, e } = await project();
      const r = await post(t.app, key, [], [item(e, id16(1), id16(1), { text: 'first' }), item(e, id16(1), id16(1), { text: 'second' })]);
      expect(r.statusCode, r.body).toBe(200);
      expect((await contentRows(t.pool, p)).map((x) => x.text)).toEqual(['first']);
    });

    it('two concurrent opposite-order batches with overlapping content keys, 30 rounds → 0 deadlocks', async () => {
      const { p, key, e } = await project();
      for (let round = 0; round < 30; round++) {
        const items = Array.from({ length: 40 }, (_, i) => item(e, id16(round * 100 + i), id16(round), { seq: i % 3, text: `r${round} i${i}` }));
        const [a, b] = await Promise.all([post(t.app, key, [], items), post(t.app, key, [], [...items].reverse())]);
        expect([a.statusCode, b.statusCode], `${a.body} ${b.body}`).toEqual([200, 200]);
      }
      expect(await count('SELECT count(*) AS n FROM content WHERE project_id = $1', [p])).toBe(30 * 40);
    });

    it('replaying every batch leaves content byte-identical (received_at included); every ack carries `content`', async () => {
      const { key, e } = await project();
      const bodies = [0, 1, 2].map((b) => [runStart(e, id16(b + 1))].concat([]) as unknown[]).map((ev, b) => ({ ev, c: [item(e, id16(100 + b), id16(b + 1), { text: `batch ${b}` })] }));
      for (const x of bodies) expect((await post(t.app, key, x.ev, x.c)).json().content).toBe('on');
      const h = await contentHash(t.pool);
      await new Promise((r) => setTimeout(r, 20));
      for (const x of bodies) expect((await post(t.app, key, x.ev, x.c)).json()).toMatchObject({ content: 'on', contentRejected: [] });
      expect(await contentHash(t.pool)).toBe(h);
      expect((await post(t.app, key, [runStart(e, id16(9))])).json()).toMatchObject({ content: 'on' });
    });

    it('the SDK exporter against this Console: the ack\'s `content` turns its state on and the content is stored (compat contract)', async () => {
      const { p, key } = await project();
      const fetchImpl = (async (_u: unknown, init?: { body?: unknown; headers?: Record<string, string> }) => {
        const r = await t.app.inject({ method: 'POST', url: '/v1/events', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, payload: String(init?.body) });
        return new Response(r.body, { status: r.statusCode, headers: { 'content-type': 'application/json' } });
      }) as unknown as typeof fetch;
      const exp = consoleExporter({ url: 'http://console.test/v1/events', key, fetchImpl, flushMs: 60_000, log: () => undefined, content: true });
      const telemetry = createTelemetry({ projectId: p, observers: [exp.observe], interceptors: [...exp.interceptors] });
      await runLoop('system prompt', 'first question', { provider: new MockProvider([{ kind: 'assistant', content: 'one' }]), tools: [], telemetry } as never);
      await exp.flush();
      expect(exp.stats().contentState).toBe('on');
      await runLoop('system prompt', 'second question', { provider: new MockProvider([{ kind: 'assistant', content: 'two' }]), tools: [], telemetry } as never);
      await exp.close();
      const texts = (await contentRows(t.pool, p)).map((x) => x.text);
      expect(texts).toEqual(expect.arrayContaining(['second question', 'two']));
    });

    it('the live publisher gets the content\'s run ids after commit', async () => {
      const { p, key, e } = await project();
      const spy = vi.spyOn(t.app.live, 'publish');
      await post(t.app, key, [], [item(e, id16(5), id16(77))]);
      expect(spy).toHaveBeenCalledWith(p, [id16(77)]);
      spy.mockRestore();
    });
  });

  describe('deletes stay deleted (D14)', () => {
    it('after a run delete, a replay of its earlier batch and a new item of the run → CONTENT_DELETED, nothing stored', async () => {
      const { p, key, e } = await project();
      const R = id16(1);
      const first = { ev: [runStart(e, R)], c: [item(e, id16(2), R, { text: 'early' })] };
      await post(t.app, key, first.ev, first.c);
      expect((await del(p, 'runs', R)).statusCode).toBe(200);
      expect((await post(t.app, key, first.ev, first.c)).json().contentRejected).toEqual([{ index: 0, code: 'CONTENT_DELETED' }]);
      expect((await post(t.app, key, [], [item(e, id16(3), R, { text: 'late' })])).json().contentRejected).toEqual([{ index: 0, code: 'CONTENT_DELETED' }]);
      expect(await count('SELECT count(*) AS n FROM content WHERE project_id = $1', [p])).toBe(0);
    });

    it('after a session delete, a run of the session whose content had not arrived is refused; a run started after it is stored', async () => {
      const { p, key } = await project();
      const e: Env = { projectId: p, sessionId: 'sess-1' };
      const now = Date.now();
      await post(t.app, key, [runStart({ ...e, ts: now - 60_000 }, id16(1))], [item({ ...e, ts: now - 60_000 }, id16(2), id16(1))]);
      expect((await del(p, 'sessions', 'sess-1')).json()).toMatchObject({ items: 1, runs: 1 });
      // a run of the session that started before the delete, whose spans and content arrive only now (a backlog)
      const old = await post(t.app, key, [runStart({ ...e, ts: now - 30_000 }, id16(3))], [item({ ...e, ts: now - 30_000 }, id16(4), id16(3))]);
      expect(old.json().contentRejected).toEqual([{ index: 0, code: 'CONTENT_DELETED' }]);
      // its content alone, before its run span
      const lone = await post(t.app, key, [], [item({ ...e, ts: now - 20_000 }, id16(6), id16(5))]);
      expect(lone.json().contentRejected).toEqual([{ index: 0, code: 'CONTENT_DELETED' }]);
      // a new run of the session, started after the delete
      await new Promise((r) => setTimeout(r, 5));
      const later = Date.now() + 1_000;
      const fresh = await post(t.app, key, [runStart({ ...e, ts: later }, id16(7))], [item({ ...e, ts: later }, id16(8), id16(7), { text: 'new run' })]);
      expect(fresh.json().contentRejected).toEqual([]);
      expect((await contentRows(t.pool, p)).map((x) => x.text)).toEqual(['new run']);
    });

    it('delete a running run; a child\'s run.start (parent = its tool span) and the child\'s content → CONTENT_DELETED, nothing stored', async () => {
      const { p, key, e } = await project();
      const R = id16(1); const T = id16(2); const C = id16(3);
      await post(t.app, key, [runStart(e, R), toolStart(e, T, R)]);
      await del(p, 'runs', R);
      const r = await post(t.app, key, [runStart(e, C, T)], [item(e, id16(4), C)]);
      expect(r.json().contentRejected).toEqual([{ index: 0, code: 'CONTENT_DELETED' }]);
      expect(await count('SELECT count(*) AS n FROM content WHERE project_id = $1', [p])).toBe(0);
      expect(await count('SELECT count(*) AS n FROM content_tombstones WHERE project_id = $1 AND run_id = $2', [p, C])).toBe(1);
    });

    it('the child\'s content first, its run.start after → the content is deleted when the run span arrives', async () => {
      const { p, key, e } = await project();
      const R = id16(1); const T = id16(2); const C = id16(3);
      await post(t.app, key, [runStart(e, R), toolStart(e, T, R)]);
      await del(p, 'runs', R);
      expect((await post(t.app, key, [], [item(e, id16(4), C)])).json().contentRejected).toEqual([]);
      expect(await count('SELECT count(*) AS n FROM content WHERE project_id = $1', [p])).toBe(1);
      await post(t.app, key, [runStart(e, C, T)]);
      expect(await count('SELECT count(*) AS n FROM content WHERE project_id = $1', [p])).toBe(0);
    });

    it.each(['child first', 'grandchild first'])('child and grandchild run.start and both runs\' content in ONE batch (%s), root deleted → both refused and tombstoned (N8c)', async (order) => {
      const { p, key, e } = await project();
      const R = id16(1); const T = id16(2); const CT = id16(4);
      // the grandchild's span id sorts first in the second case, so the spans come back from the database grandchild
      // first too: one pass in that order would miss it (N8c)
      const [C, G] = order === 'child first' ? [id16(3), id16(5)] : [id16(5), id16(3)];
      await post(t.app, key, [runStart(e, R), toolStart(e, T, R)]);
      await del(p, 'runs', R);
      const child = [runStart(e, C, T), toolStart(e, CT, C)];
      const grand = [runStart(e, G, CT)];
      const events = order === 'child first' ? [...child, ...grand] : [...grand, ...child];
      const items = order === 'child first' ? [item(e, id16(6), C), item(e, id16(7), G)] : [item(e, id16(7), G), item(e, id16(6), C)];
      const r = await post(t.app, key, events, items);
      expect(r.json().contentRejected).toEqual([{ index: 0, code: 'CONTENT_DELETED' }, { index: 1, code: 'CONTENT_DELETED' }]);
      expect(await count('SELECT count(*) AS n FROM content WHERE project_id = $1', [p])).toBe(0);
      expect((await q('SELECT run_id FROM content_tombstones WHERE project_id = $1 ORDER BY 1', [p])).map((x) => x.run_id)).toEqual([R, C, G].sort());
    });

    it('a session delete while the exporter holds a backlog of an earlier run of it: the backlog delivered later stores nothing', async () => {
      const { p, key } = await project();
      const e: Env = { projectId: p, sessionId: 's-backlog', ts: Date.now() - 120_000 };
      await post(t.app, key, [runStart(e, id16(1))]);
      await del(p, 'sessions', 's-backlog');
      const backlog = await post(t.app, key, [runStart(e, id16(2)), modelEnd(e, id16(3), id16(2))], [item(e, id16(3), id16(2)), item(e, id16(3), id16(2), { kind: 'model.input', seq: 0, role: 'user' })]);
      expect(backlog.json().contentRejected.map((x: { code: string }) => x.code)).toEqual(['CONTENT_DELETED', 'CONTENT_DELETED']);
      expect(await count('SELECT count(*) AS n FROM content WHERE project_id = $1', [p])).toBe(0);
      expect(await count('SELECT count(*) AS n FROM usage WHERE project_id = $1', [p])).toBe(1); // telemetry is kept
    });

    it('a delete and an ingest of the same run raced 30 times leave no content of the run (K11 lock)', async () => {
      const { p, key, e } = await project();
      for (let i = 0; i < 30; i++) {
        const R = id16(1000 + i);
        await post(t.app, key, [runStart(e, R)]);
        const gate = i % 2 === 0;
        if (gate) gated.close_();
        const ing = post(t.app, key, [], [item(e, id16(5000 + i), R)]);
        if (gate) await until(() => gated.waiting > 0);
        const d = del(p, 'runs', R);
        if (gate) { await d; gated.open(); }
        const [ir, dr] = await Promise.all([ing, d]);
        expect([ir.statusCode, dr.statusCode]).toEqual([200, 200]);
        expect(await count('SELECT count(*) AS n FROM content WHERE project_id = $1 AND run_id = $2', [p, R])).toBe(0);
      }
    });

    it('PATCH contentEnabled: false raced with content ingests 30 times → nothing stored once the switch is off (L8)', async () => {
      const { p, key, e } = await project();
      for (let i = 0; i < 30; i++) {
        await setContent(t.pool, p, true);
        const gate = i % 2 === 0;
        if (gate) gated.close_();
        const ing = post(t.app, key, [], [item(e, id16(9000 + i), id16(1))]);
        if (gate) await until(() => gated.waiting > 0);
        const patch = call(t.app, 'PATCH', `/api/projects/${p}`, { body: { contentEnabled: false } });
        if (gate) { await patch; gated.open(); }
        const [ir, pr] = await Promise.all([ing, patch]);
        expect(pr.statusCode).toBe(200);
        const stored = await count('SELECT count(*) AS n FROM content WHERE project_id = $1 AND span_id = $2', [p, id16(9000 + i)]);
        const refused = ir.json().contentRejected as { code: string }[];
        if (gate) { expect(refused).toEqual([{ index: 0, code: 'CONTENT_OFF' }]); expect(stored).toBe(0); }
        else expect(stored === 1 ? refused.length === 0 : refused[0]?.code === 'CONTENT_OFF').toBe(true);
      }
    });
  });
});

describe('the content insert\'s rows (no database)', () => {
  it('one row per (span, kind, seq), the first in the batch kept, sorted by key: a statement never names a key twice (21000 if it ever updates) and locks keys in one order', () => {
    const row = (spanId: string, kind: string, seq: number, text: string): StoreRow => ({
      index: 0, sha256: Buffer.alloc(32), item: { spanId, kind, seq } as StoreRow['item'], text, toolCalls: null, consoleRedactions: 0, truncated: false, storedBytes: text.length,
    });
    const out = statementRows([row('b', 'tool.result', 0, 'first b'), row('a', 'model.output', 2, 'a2'), row('b', 'tool.result', 0, 'second b'), row('a', 'model.output', 10, 'a10'), row('a', 'model.input', 0, 'a0')]);
    expect(out.map((r) => [r.item.spanId, r.item.kind, r.item.seq, r.text])).toEqual([
      ['a', 'model.input', 0, 'a0'], ['a', 'model.output', 2, 'a2'], ['a', 'model.output', 10, 'a10'], ['b', 'tool.result', 0, 'first b'],
    ]);
  });
});
