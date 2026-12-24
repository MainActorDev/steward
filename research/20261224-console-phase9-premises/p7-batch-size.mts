// p7: JSON body size of a 512-span OTLP batch (OTel JS BatchSpanProcessor default maxExportBatchSize = 512), shaped like Steward's own spans
// run with STEWARD_REPO=<steward checkout>
const { toOtlpSpan, otlpBody } = await import(`${process.env.STEWARD_REPO}/src/telemetry/sinks/otlp.ts`);
import zlib from 'node:zlib';
const hex = (n: number, i: number) => i.toString(16).padStart(n, '0');
for (const extraAttrs of [0, 10]) {
  const batch = [] as any[];
  for (let i = 0; i < 512; i++) {
    const ev = { v: 1, type: 'model.end', ts: 1798000000123 + i, projectId: 'demo', traceId: hex(32, i >> 4), spanId: hex(16, i + 1), parentSpanId: hex(16, 99999), runId: hex(16, 99999), sessionId: 'session-1234', agent: { id: 'writer' }, name: 'model', ms: 1234, status: 'ok', requestedModel: 'gpt-4o-mini-2024-07-18', served: { model: 'gpt-4o-mini-2024-07-18', kind: 'openai', provider: 'openai-main', modelId: 'mini', attempts: 1 }, usage: { input: 1000, cacheRead: 200, cacheWrite: 0, output: 500 }, cost: { usd: 0.0012, priced: true }, hop: 3 } as any;
    const s = toOtlpSpan(ev)!;
    for (let k = 0; k < extraAttrs; k++) s.attributes.push({ key: `http.request.header.x-extra-${k}`, value: { stringValue: 'v'.repeat(40) } });
    batch.push({ projectId: 'demo', span: s });
  }
  const body = Buffer.from(JSON.stringify(otlpBody(batch, '0.14.0')));
  console.log(`512 spans, +${extraAttrs} extra 40-char attrs: JSON ${body.length} B (${(body.length / 1048576).toFixed(2)} MiB), gzip ${zlib.gzipSync(body).length} B, per span ${Math.round(body.length / 512)} B`);
}
