// r3-q1: V1. (a) the released /v1/events cost rule, taken from the released ingest schema itself (validateEvent on a
// model.end event, nothing restated), against hostile `usd` values; (b) the candidate SDK helper the plan puts on the
// existing `./telemetry/events` subpath (isCostUsd = finite number >= 0) must accept and refuse exactly the same values.
// (c) what the JSON wire can carry at all: JSON has no NaN/Infinity, 1e400 parses to Infinity, -0 parses to -0.
// Usage: STEWARD_REPO=<checkout> node --experimental-strip-types r3-q1-cost-rule.mts
const S = await import(`${process.env.STEWARD_REPO}/console/server/src/ingest/schema.ts`);
console.log('schema exports:', Object.keys(S).join(', '));
const isCostUsd = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0; // the plan's helper
const ev = (usd: unknown) => ({ v: 1, type: 'model.end', ts: 1798000000123, projectId: 'demo', traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331', runId: '00f067aa0ba902b7', name: 'model', ms: 1, status: 'ok', hop: 1, requestedModel: 'm', cost: { usd, priced: usd !== null } });
const check = (e: unknown) => (S as any).schemaFor('model.end', 1).safeParse(e);
const cases: Array<[string, unknown]> = [['0.0012', 0.0012], ['0', 0], ['-0', -0], ['-0.0001', -0.0001], ['-1e300', -1e300], ['NaN', NaN], ['Infinity', Infinity], ['-Infinity', -Infinity], ['1e300', 1e300], ['Number.MAX_VALUE', Number.MAX_VALUE], ['5e-324', 5e-324], ['"0.5" (string)', '0.5'], ['null', null]];
let agree = 0;
for (const [name, usd] of cases) {
  let released: string;
  try { const r = check(ev(usd)); released = r && (r.ok === false || r.success === false || r.error) ? 'refused' : 'accepted'; } catch { released = 'refused'; }
  const helper = usd === null ? 'n/a (unpriced)' : isCostUsd(usd) ? 'accepted' : 'refused';
  if (usd === null || helper === released) agree++;
  console.log(`${name.padEnd(18)} released schema: ${released.padEnd(9)} helper: ${helper}`);
}
console.log(`agree on ${agree}/${cases.length}`);
console.log('JSON.parse("1e400") =', JSON.parse('1e400'), '; JSON.parse("-0") is -0:', Object.is(JSON.parse('-0'), -0));
console.log('node', process.version);
