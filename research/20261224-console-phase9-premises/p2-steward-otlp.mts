// p2: what Steward's own OTLP exporter emits for a model.end (ids, numbers, attributes)
// run with STEWARD_REPO=<steward checkout>
const { toOtlpSpan, otlpBody } = await import(`${process.env.STEWARD_REPO}/src/telemetry/sinks/otlp.ts`);
const ev = { v: 1, type: 'model.end', ts: 1798000000123, projectId: 'demo', traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331', parentSpanId: '00f067aa0ba902b7', runId: '00f067aa0ba902b7', sessionId: 's1', agent: { id: 'writer', version: '3' }, name: 'model', ms: 1234, status: 'ok', requestedModel: 'gpt-x', served: { model: 'gpt-x', kind: 'openai', provider: 'p', modelId: 'm' }, usage: { input: 100, cacheRead: 20, cacheWrite: 0, output: 50 }, cost: { usd: 0.0012, priced: true }, hop: 1 } as any;
const s = toOtlpSpan(ev);
console.log(JSON.stringify(otlpBody([{ projectId: 'demo', span: s! }], '0.14.0'), null, 1));
