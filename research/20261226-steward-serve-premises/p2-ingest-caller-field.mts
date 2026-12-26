// p2: the released Console's ingest schema keeps an unknown optional field (a serve caller block) on schema v1 events,
// and the span writer's attrs projection carries it; usage rows have no column for it. Run from console/server.
const { schemaFor } = await import(`${process.env.CONSOLE_SERVER}/src/ingest/schema.ts`) as typeof import('./types-shim.ts');
const ev = {
  v: 1, ts: Date.now(), projectId: 'p_demo', traceId: '0'.repeat(31) + '1', spanId: '0'.repeat(15) + '2', runId: '0'.repeat(15) + '2',
  type: 'run.end', name: 'serve.run', status: 'ok', hops: 1, ms: 12, caller: { keyId: '0123456789abcdef' },
};
const r = schemaFor('run.end', 1)!.safeParse(ev);
const ENVELOPE = new Set(['v', 'ts', 'projectId', 'traceId', 'spanId', 'parentSpanId', 'runId', 'sessionId', 'agent', 'type', 'name', 'status', 'errorCode']);
const attrs = r.success ? Object.fromEntries(Object.entries(r.data as object).filter(([k]) => !ENVELOPE.has(k))) : null;
const bad = schemaFor('run.end', 1)!.safeParse({ ...ev, caller: 'not-an-object' });
console.log(JSON.stringify({ node: process.version, accepted: r.success, keptCaller: (r.data as { caller?: unknown })?.caller ?? null, attrs, wrongTypeAccepted: bad.success }, null, 1));
