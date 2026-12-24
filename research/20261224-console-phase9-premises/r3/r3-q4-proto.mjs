// r3-q4: (a) @bufbuild/protobuf 2.17.0's default decode recursion limit, measured on a self-recursive message
// (google.protobuf.Value -> ListValue -> Value, from @bufbuild/protobuf/wkt) nested 50, 99, 101 and 20,000 levels;
// (b) what the OFFICIAL OTel JS proto exporter (0.303.0) does with a protobuf ExportTraceServiceResponse carrying
// partial_success {rejected_spans: 3, error_message}, encoded with @bufbuild/protobuf's BinaryWriter
// (ExportTraceServiceResponse.partial_success = field 1; ExportTracePartialSuccess.rejected_spans = field 1 int64,
// error_message = field 2 string; opentelemetry-proto collector/trace/v1/trace_service.proto).
// Usage: OTEL_DIR=<folder with the OTel packages> node r3-q4-proto.mjs   (run from the folder with @bufbuild/protobuf)
import http from 'node:http';
import { createRequire } from 'node:module';
import { fromBinary } from '@bufbuild/protobuf';
import { BinaryWriter, BinaryReader, WireType } from '@bufbuild/protobuf/wire';
import { ValueSchema } from '@bufbuild/protobuf/wkt';

// (a) depth: Value{list_value(6): ListValue{values(1): Value{...}}}, innermost Value{number_value(2)=1}
function deepValue(n) {
  let inner = new BinaryWriter().tag(2, WireType.Bit64).double(1).finish();
  for (let i = 0; i < n; i++) {
    const list = new BinaryWriter().tag(1, WireType.LengthDelimited).bytes(inner).finish();
    inner = new BinaryWriter().tag(6, WireType.LengthDelimited).bytes(list).finish();
  }
  return inner;
}
for (const n of [20, 49, 50, 20000]) {
  const bytes = deepValue(n);
  try { fromBinary(ValueSchema, bytes); console.log(`depth ${n} (Value+ListValue levels ${2 * n + 1}), ${bytes.length} B: decoded`); }
  catch (e) { console.log(`depth ${n} (Value+ListValue levels ${2 * n + 1}), ${bytes.length} B: ${e.constructor.name}: ${e.message}`); }
}

// (b) partial success over protobuf
const ps = new BinaryWriter().tag(1, WireType.Varint).int64(3).tag(2, WireType.LengthDelimited).string('3 spans rejected: invalid ids (3)').finish();
const resp = new BinaryWriter().tag(1, WireType.LengthDelimited).bytes(ps).finish();
{ // self-check: decode it back with BinaryReader
  const r = new BinaryReader(resp); const [f] = r.tag(); const inner = new BinaryReader(r.bytes()); const t1 = inner.tag(); const rej = inner.int64(); const t2 = inner.tag(); const msg = inner.string();
  console.log(`response bytes ${resp.length}: field ${f} -> {field ${t1[0]}: ${rej}, field ${t2[0]}: "${msg}"}`);
}
const require = createRequire(`${process.env.OTEL_DIR}/package.json`);
let requests = 0;
const srv = http.createServer((req, res) => { req.resume(); req.on('end', () => { requests++; res.writeHead(200, { 'content-type': 'application/x-protobuf' }); res.end(Buffer.from(resp)); }); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const { TracerProvider, BatchSpanProcessor } = require('@opentelemetry/sdk-trace');
const { diag, DiagLogLevel } = require('@opentelemetry/api');
const lines = [];
diag.setLogger({ error: (...a) => lines.push('E ' + a.join(' ')), warn: (...a) => lines.push('W ' + a.join(' ')), info: () => {}, debug: () => {}, verbose: () => {} }, DiagLogLevel.WARN);
const P = require('@opentelemetry/exporter-trace-otlp-proto');
const exporter = new P.OTLPTraceExporter({ url: `http://127.0.0.1:${srv.address().port}/otlp/v1/traces` });
const p = new TracerProvider({ spanProcessors: [new BatchSpanProcessor({ exporter })] });
const tr = p.getTracer('demo');
for (let i = 0; i < 10; i++) tr.startSpan('s').end();
let flush = 'ok';
try { await p.forceFlush(); } catch (e) { flush = `rejected: ${e.message}`; }
await p.shutdown(); srv.close();
console.log(`proto exporter: requests ${requests}, flush ${flush}`);
for (const l of lines) console.log('  diag ' + l.slice(0, 300));
console.log('node', process.version);
