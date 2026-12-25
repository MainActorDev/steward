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
    const g = JSON.parse((await call(t.app, 'GET', '/api/projects/pa/errors')).body) as { groups: { kind: string; name: string; errorCode: string | null; count: number }[] };
    expect(g.groups.find((x) => x.kind === 'span')).toMatchObject({ kind: 'span', name: 'GET payments', errorCode: 'TimeoutError', count: 1 });
    expect(JSON.stringify(g)).not.toContain('4242');
  });
});
