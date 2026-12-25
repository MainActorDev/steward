/** OTLP leak paths (phase-9 plan §3 item 6, D8, D9, §15; stage 9.2) and a decoder fuzz.
 *  Planted secrets ride in every place an OTLP sender can put text the Console must not keep: attributes outside the
 *  allow-list (`url.full`, `db.query.text`, `http.request.header.*`, unknown keys), `exception.message` /
 *  `exception.stacktrace` span events, the status message, resource attributes, links, the content attributes with the
 *  project's content switch off, and spans the Console refuses (invalid ids, another project's resource). Then
 *  `spans.attrs`, `usage`, `unknown_events`, `ingest_rejections`, `otlp_daily`, `audit_log`, every captured log line
 *  (trace level), every response of the test (incl. System's metrics) and a `pg_dump --data-only` are scanned: 0 hits.
 *  The PG log: the writer's statements run with `log_parameter_max_length_on_error = 0` (a trigger records the setting
 *  the INSERT saw), so a failing statement logs no parameter value. Local evidence (not a test, CI cannot read the
 *  server log): `research/…/build-9.2/probe-pg-log.md` forced the OTLP INSERT to fail on the scratch cluster with a
 *  planted value in the span name, session, an allow-listed attribute and the resource — 0 hits in the server log,
 *  while a positive control with the setting at -1 showed its value (1 hit). It also notes that operator-enabled
 *  statement logging (`log_statement`, `log_min_duration_statement`) logs parameters in full on success unless
 *  `log_parameter_max_length` (superuser-only) is set.
 *  Fuzz: 1,000 seeded mutations of the recorded A12 bodies (JSON and protobuf) and deep bodies never get a 5xx, never
 *  echo input, and leave the app answering. */

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Pool } from 'pg';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import { call, testConfig } from './helpers/app.ts';
import { noLimit, seedKey } from './helpers/ingest.ts';
import { createTestDb, describeDb, type TestDb } from './helpers/pg.ts';

const DIR = new URL('../../../contracts/otlp/v1/', import.meta.url);
const ns = (msAgo: number): string => String(BigInt(Date.now() - msAgo) * 1_000_000n);
const secret = (): string => `S3CR3T${randomBytes(12).toString('hex')}`;
const str = (key: string, v: string) => ({ key, value: { stringValue: v } });

describeDb('OTLP leaks and fuzz', () => {
  let db: TestDb;
  let pool: Pool;
  let app: FastifyInstance;
  let key: string;
  const lines: string[] = [];
  const responses: string[] = [];
  const planted: string[] = [];
  const keep = (r: LightMyRequestResponse): LightMyRequestResponse => { responses.push(r.body); return r; };
  const post = (payload: string | Buffer, type = 'application/json') => app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': type, authorization: `Bearer ${key}` }, payload });

  beforeAll(async () => {
    db = await createTestDb();
    // the database default is the dangerous value, so only the writer's own SET LOCAL can make the INSERT see 0
    { const a = createPool(db.url, { max: 1 }); try { await a.query(`ALTER DATABASE ${new URL(db.url).pathname.slice(1)} SET log_parameter_max_length_on_error = -1`); } finally { await a.end(); } }
    pool = createPool(db.url, { max: 5 });
    app = buildApp({ config: testConfig(db, { logins: false, logLevel: 'trace' }), pool, ingestBucket: noLimit(), logStream: { write: (l: string) => { lines.push(l); } } });
    await app.ready();
    key = (await seedKey(pool, 'pa')).key;
    await pool.query(`CREATE TABLE b92_param_setting (v text)`);
    await pool.query(`CREATE FUNCTION b92_seen() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      INSERT INTO b92_param_setting VALUES (current_setting('log_parameter_max_length_on_error')); RETURN NEW; END $$`);
    await pool.query(`CREATE TRIGGER b92_seen BEFORE INSERT ON spans FOR EACH STATEMENT EXECUTE FUNCTION b92_seen()`);
  }, 60_000);
  afterAll(async () => { await app.close(); await pool.end(); await db.drop(); });

  it('planted secrets in every leak path are stored nowhere', async () => {
    const p = () => { const s = secret(); planted.push(s); return s; };
    const span = (id: string, extra: object = {}) => ({
      traceId: 'ab'.repeat(16), spanId: id, name: 'GET /orders', startTimeUnixNano: ns(2_000), endTimeUnixNano: ns(1_000),
      attributes: [
        str('url.full', `https://shop.example/orders?token=${p()}`), str('db.query.text', `SELECT * FROM users WHERE pw = '${p()}'`),
        str('http.request.header.authorization', `Bearer ${p()}`), str('app.customer.email', `${p()}@example.com`),
        str('gen_ai.input.messages', `[{"role":"user","content":"${p()}"}]`), str('gen_ai.output.messages', p()), str('gen_ai.system_instructions', p()),
        str('gen_ai.prompt', p()), str('gen_ai.input.messages_ref', `s3://bucket/${p()}`),
        { key: 'app.nested', value: { kvlistValue: { values: [str('deep', p())] } } }, { key: 'app.list', value: { arrayValue: { values: [{ stringValue: p() }] } } },
        str('gen_ai.operation.name', 'chat'), str('gen_ai.response.model', 'm'), { key: 'gen_ai.usage.input_tokens', value: { intValue: 3 } },
      ],
      events: [{ name: 'exception', timeUnixNano: ns(1_500), attributes: [str('exception.type', 'ValueError'), str('exception.message', p()), str('exception.stacktrace', `at ${p()}`)] },
        { name: 'log', timeUnixNano: ns(1_500), attributes: [str('message', p())] }],
      links: [{ traceId: 'cd'.repeat(16), spanId: '00000000000000c1', attributes: [str('link.note', p())] }],
      status: { code: 2, message: p() },
      ...extra,
    });
    const body = { resourceSpans: [
      { resource: { attributes: [str('service.name', 'shop'), str('host.name', p()), str('process.command_line', `node app.js --password ${p()}`)] },
        scopeSpans: [{ scope: { name: 'app', attributes: [str('scope.secret', p())] }, spans: [span('00000000000000a1'), span('0000000000000000') /* invalid id: refused */] }] },
      // another project's resource: refused PROJECT_MISMATCH (hashed only)
      { resource: { attributes: [str('steward.project.id', 'pb'), str('service.name', p())] }, scopeSpans: [{ scope: { name: 'app' }, spans: [span('00000000000000b1')] }] },
    ] };
    const r = keep(await post(JSON.stringify(body)));
    expect(r.statusCode).toBe(200);
    expect(JSON.parse(r.body).partialSuccess.rejectedSpans).toBe('2');
    expect(Number((await pool.query(`SELECT count(*) AS n FROM spans`)).rows[0].n)).toBe(1);
    // an oversized, a malformed and an unauthenticated request carrying secrets
    keep(await post(`{"resourceSpans": [${JSON.stringify(p())}`));
    keep(await app.inject({ method: 'POST', url: '/otlp/v1/traces', headers: { 'content-type': 'application/json', authorization: `Bearer stw_${p()}` }, payload: '{}' }));
    keep(await call(app, 'GET', '/api/system'));
    keep(await call(app, 'GET', '/api/projects/pa'));
    keep(await call(app, 'GET', '/api/projects/pa/runs'));
    keep(await call(app, 'GET', `/api/projects/pa/runs/00000000000000a1`));
    keep(await call(app, 'GET', '/api/projects/pa/errors'));

    expect((await pool.query(`SELECT DISTINCT v FROM b92_param_setting`)).rows).toEqual([{ v: '0' }]);
    const tables = (await pool.query(`SELECT
        (SELECT coalesce(string_agg(name || attrs::text || coalesce(error_code, '') || coalesce(session_id, ''), '|'), '') FROM spans) AS spans,
        (SELECT coalesce(string_agg(model || coalesce(provider, ''), '|'), '') FROM usage) AS usage,
        (SELECT coalesce(string_agg(raw::text, '|'), '') FROM unknown_events) AS unknown,
        (SELECT coalesce(string_agg(encode(item_sha256, 'hex') || code, '|'), '') FROM ingest_rejections) AS rejections,
        (SELECT coalesce(string_agg(detail::text, '|'), '') FROM audit_log) AS audit`)).rows[0] as Record<string, string>;
    const dump = await new Promise<string>((resolve, reject) => execFile('pg_dump', ['--data-only', '--no-owner', `--dbname=${db.url}`], { maxBuffer: 256 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out))));
    expect(dump).toContain('COPY public.spans');
    expect(lines.length).toBeGreaterThan(5);
    const haystacks: Record<string, string> = { ...tables, logs: lines.join('\n'), responses: responses.join('\n'), dump };
    const hits: string[] = [];
    for (const s of planted) for (const [where, text] of Object.entries(haystacks)) if (text.includes(s)) hits.push(`${where}: ${s.slice(0, 10)}…`);
    expect(planted.length).toBeGreaterThan(40);
    expect(hits).toEqual([]);
  }, 60_000);

  it('fuzz: 1,000 seeded mutations of the recorded bodies and deep bodies: never 5xx, never an echo, still answering', async () => {
    const json = readFileSync(new URL('traces.json', DIR));
    const pb = readFileSync(new URL('traces.pb', DIR));
    let seed = 0x2545f491;
    const rnd = (n: number): number => { seed = (seed * 1_103_515_245 + 12_345) >>> 0; return seed % n; };
    const statuses = new Map<number, number>();
    const bad: string[] = [];
    for (let i = 0; i < 1_000; i++) {
      const src = i % 2 === 0 ? json : pb;
      const b = Buffer.from(src);
      const flips = 1 + rnd(8);
      for (let k = 0; k < flips; k++) {
        const at = rnd(b.length);
        const op = rnd(3);
        if (op === 0) b[at] = rnd(256); else if (op === 1) b[at] = 0x7b; else b[at] = b[(at + 1) % b.length]!;
      }
      const cut = rnd(10) === 0 ? b.subarray(0, rnd(b.length)) : b;
      const r = await post(cut, i % 2 === 0 ? 'application/json' : 'application/x-protobuf');
      statuses.set(r.statusCode, (statuses.get(r.statusCode) ?? 0) + 1);
      if (r.statusCode >= 500) bad.push(`#${i}: ${r.statusCode}`);
      if (r.body.length > 300) bad.push(`#${i}: long answer ${r.body.length}`);
    }
    for (const depth of [33, 1_000, 100_000]) {
      const deep = `{"resourceSpans":[{"scopeSpans":[{"spans":[{"traceId":"${'ab'.repeat(16)}","spanId":"00000000000000e1","name":"d","startTimeUnixNano":"${ns(2_000)}","endTimeUnixNano":"${ns(1_000)}","attributes":[{"key":"k","value":${'{"kvlistValue":{"values":[{"key":"k","value":'.repeat(depth)}{"stringValue":"x"}${'}]}}'.repeat(depth)}}]}]}]}]}`;
      const r = await post(deep);
      if (r.statusCode >= 500) bad.push(`deep ${depth}: ${r.statusCode}`);
    }
    process.stdout.write(`otlp fuzz statuses: ${JSON.stringify(Object.fromEntries([...statuses].sort()))}\n`);
    expect(bad).toEqual([]);
    const ok = await post(readFileSync(new URL('traces.json', DIR)));
    expect(ok.statusCode).toBe(200);
  }, 120_000);
});
