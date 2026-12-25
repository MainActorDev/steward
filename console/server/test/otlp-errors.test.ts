/** Error groups count failed OTLP `span` rows (phase-9 plan §2 read check, §13 break "drop 'span' from the
 *  error-group query"; stage 9.2): an HTTP call that errored (status code 2, `error.type = TimeoutError`) under an
 *  OTLP run shows as a group of kind `span` with its code; the released model/tool/run groups are unchanged. */

import { afterAll, beforeAll, expect, it } from 'vitest';
import { call, makeApp, type TestApp } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);

describeDb('error groups: OTLP span errors', () => {
  let db: TestDb;
  let t: TestApp;
  beforeAll(async () => { db = await createTestDb(); t = await makeApp(db, { logins: false }, { ingestBucket: noLimit() }); }, 60_000);
  afterAll(async () => { await t.close(); await db.drop(); });

  it('a failed OTLP span is its own group (kind span, its error.type)', async () => {
    const { key } = await seedKey(t.pool, 'pa');
    const body = JSON.stringify({ resourceSpans: [{ scopeSpans: [{ scope: { name: 'app' }, spans: [
      { traceId: 'ab'.repeat(16), spanId: '00000000000000a1', name: 'GET /checkout', startTimeUnixNano: ns(3_000), endTimeUnixNano: ns(1_000), status: { code: 2 } },
      { traceId: 'ab'.repeat(16), spanId: '00000000000000b1', parentSpanId: '00000000000000a1', name: 'GET payments', startTimeUnixNano: ns(2_500), endTimeUnixNano: ns(1_500),
        status: { code: 2, message: 'card 4242 declined' }, attributes: [{ key: 'error.type', value: { stringValue: 'TimeoutError' } }] },
    ] }] }] });
    const r = await t.app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, payload: body });
    expect(r.statusCode).toBe(200);
    const g = JSON.parse((await call(t.app, 'GET', '/api/projects/pa/errors')).body) as { groups: { kind: string; name: string; errorCode: string | null; count: number; source: string }[] };
    expect(g.groups.find((x) => x.kind === 'span')).toMatchObject({ kind: 'span', name: 'GET payments', errorCode: 'TimeoutError', count: 1, source: 'otlp' });
    // 9.4 (contract §21.9): the failed OTLP root is a run group marked otlp too
    expect(g.groups.filter((x) => x.kind === 'run').map((x) => x.source)).toEqual(['otlp']);
    expect(JSON.stringify(g)).not.toContain('4242');
  });

  it('a Steward span and an OTLP span with the same kind, name and code are two groups (source steward / otlp)', async () => {
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, error_code, started_at, ended_at, received_at, attrs)
      VALUES ('pa', '00000000000000c1', '${'cd'.repeat(16)}', '00000000000000c1', 'run', 'GET /checkout', 'ok', NULL, now(), now(), now(), '{}'),
             ('pa', '00000000000000c2', '${'cd'.repeat(16)}', '00000000000000c1', 'span', 'GET payments', 'error', 'TimeoutError', now(), now(), now(), '{}')`);
    const g = JSON.parse((await call(t.app, 'GET', '/api/projects/pa/errors')).body) as { groups: { kind: string; name: string; source: string; count: number }[] };
    expect(g.groups.filter((x) => x.name === 'GET payments').map((x) => [x.source, x.count]).sort()).toEqual([['otlp', 1], ['steward', 1]]);
  });

  it('a failed Steward run and a failed OTLP run with the same name and code are two run groups', async () => {
    // the OTLP root of the first test failed; a Steward run with its name and code joins no group of the other source
    const root = (await t.pool.query(`SELECT error_code FROM spans WHERE project_id = 'pa' AND span_id = '00000000000000a1'`)).rows[0] as { error_code: string | null };
    await t.pool.query(`INSERT INTO spans (project_id, span_id, trace_id, run_id, kind, name, status, error_code, started_at, ended_at, received_at, attrs)
      VALUES ('pa', '00000000000000e1', '${'ef'.repeat(16)}', '00000000000000e1', 'run', 'GET /checkout', 'error', $1, now(), now(), now(), '{}')`, [root.error_code]);
    const g = JSON.parse((await call(t.app, 'GET', '/api/projects/pa/errors')).body) as { groups: { kind: string; name: string; source: string; count: number }[] };
    expect(g.groups.filter((x) => x.kind === 'run' && x.name === 'GET /checkout').map((x) => [x.source, x.count]).sort()).toEqual([['otlp', 1], ['steward', 1]]);
  });
});
