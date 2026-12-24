// r4-a (R5, R6, R8b): (1) the r4 schema `z.number().nonnegative().refine(isCostUsd).nullable()` vs the released
// `z.number().nonnegative().nullable()`: same accepted set, same refusal code/message, same JSON Schema?
// (2) the OTLP step-1 bound: isKeptOtlpCost = isCostUsd && <= 1,000,000 USD per call.
// (3) the OTLP session-id rule: non-Steward scope + `eval:` prefix -> `otlp:` + value; any stored value > 256 code points
// -> first 239 code points + '~' + 16 hex of SHA-256(original); Steward scope keeps the value as sent (the released
// /v1/events bound, 256, applies as on /v1/events). Checked against the released event schema's sessionId bound and
// the released production filter text `session_id NOT LIKE 'eval:%'`.
// Usage: STEWARD_REPO=<checkout> node --experimental-strip-types r4-a-rules.mts
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
const R = process.env.STEWARD_REPO;
const require = createRequire(`${R}/console/server/package.json`);
const { z } = require('zod');
const S = await import(`${R}/console/server/src/ingest/schema.ts`);
const isCostUsd = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const released = z.object({ usd: z.number().nonnegative().nullable() });
const r4 = z.object({ usd: z.number().nonnegative().refine(isCostUsd).nullable() });
const vals: [string, unknown][] = [['0.0012', 0.0012], ['0', 0], ['-0', -0], ['-0.0001', -0.0001], ['NaN', NaN], ['Infinity', Infinity], ['1e300', 1e300], ['MAX_VALUE', Number.MAX_VALUE], ['"0.5"', '0.5'], ['null', null], ['true', true]];
const msg = (r: any) => (r.success ? 'ok' : `${r.error.issues[0].code}: ${r.error.issues[0].message}`);
let same = 0;
for (const [n, v] of vals) {
  const a = msg(released.safeParse({ usd: v })); const b = msg(r4.safeParse({ usd: v }));
  if (a === b) same++;
  console.log(`(1) ${n.padEnd(10)} released ${a.padEnd(66)} r4 ${b}${a === b ? '' : '   <-- DIFFERS'}`);
}
console.log(`(1) identical result and message: ${same}/${vals.length}`);
const js = (s: any) => JSON.stringify(z.toJSONSchema(s).properties);
console.log(`(1) JSON Schema released ${js(released)}\n    JSON Schema r4       ${js(r4)}  same: ${js(released) === js(r4)}`);
// (2)
const MAX_KEPT = 1_000_000;
const isKeptOtlpCost = (v: unknown) => isCostUsd(v) && v <= MAX_KEPT;
for (const v of [0.0012, 999_999.99, 1_000_000, 1_000_000.01, 1e300, Number.MAX_VALUE, -1, NaN]) console.log(`(2) steward.cost.usd ${String(v).padEnd(24)} kept: ${isKeptOtlpCost(v)}`);
console.log(`(2) worst month for one project at the r3 cap (20,000 spans/day x 31 days, every span at the bound): ${(20_000 * 31 * MAX_KEPT).toExponential(2)} USD; usd() handles numeric text of that size: ${(await import(`${R}/console/server/src/budget/spend.ts`)).usd((20_000n * 31n * 1_000_000n).toString())}`);
// (3)
const cp = (s: string) => [...s];
function storedSession(raw: string | undefined, stewardScope: boolean): string | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  let v = !stewardScope && raw.startsWith('eval:') ? `otlp:${raw}` : raw;
  if (cp(v).length > 256) v = cp(v).slice(0, 239).join('') + '~' + createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 16);
  return v;
}
const sessionOk = (s: string) => S.schemaFor('run.start', 1).safeParse({ v: 1, type: 'run.start', ts: 1, projectId: 'p', traceId: '0'.repeat(31) + '1', spanId: '0'.repeat(15) + '1', runId: '0'.repeat(15) + '1', name: 'x', sessionId: s }).success;
const prodVisible = (s: string | undefined) => s === undefined || !s.startsWith('eval:'); // the released filter text
const long = 'eval:' + 'x'.repeat(300); const emoji = 'eval:' + '😀'.repeat(300);
for (const [label, raw, steward] of [
  ['non-Steward eval:abc', 'eval:abc', false], ['Steward-scope eval:abc (eval run)', 'eval:abc', true], ['non-Steward plain s-1', 's-1', false],
  ['non-Steward eval: + 300 chars', long, false], ['non-Steward eval: + 300 emoji', emoji, false], ['non-Steward 251-char eval:', 'eval:' + 'y'.repeat(251), false],
  ['two long ids, same first 239 chars', long.slice(0, 280) + 'A', false], ['', long.slice(0, 280) + 'B', false],
] as const) {
  const st = storedSession(raw, steward)!;
  console.log(`(3) ${label.padEnd(36)} stored ${cp(st).length.toString().padStart(3)} cp, released sessionId bound ok: ${sessionOk(st)}, visible in production lists: ${prodVisible(st)}, ${st.length > 40 ? st.slice(0, 18) + '…' + st.slice(-18) : st}`);
}
console.log('node', process.version);
