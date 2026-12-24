// rv3-c1: (a) switching the released `/v1/events` cost rule from `z.number().nonnegative().nullable()` to
// `z.number().refine(isCostUsd).nullable()` — same accepted set? same issue code/message (ingest rejection text)?
// same JSON Schema (z.toJSONSchema)? (b) what a "huge but valid" cost (1e300, Number.MAX_VALUE) does after storage:
// the released `usd()` (budget/spend.ts) on PostgreSQL's numeric sum text, and the released read schema's `money`.
// Usage: STEWARD_REPO=<checkout> node --experimental-strip-types rv3-c1-cost-switch.mts
import { createRequire } from 'node:module';
const R = process.env.STEWARD_REPO;
const require = createRequire(`${R}/console/server/package.json`);
const { z } = require('zod');
const { usd } = await import(`${R}/console/server/src/budget/spend.ts`);
const isCostUsd = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const released = z.object({ usd: z.number().nonnegative().nullable() });
const planned = z.object({ usd: z.number().refine(isCostUsd).nullable() });
const vals: [string, unknown][] = [['0.0012', 0.0012], ['0', 0], ['-0', -0], ['-0.0001', -0.0001], ['NaN', NaN], ['Infinity', Infinity], ['1e300', 1e300], ['MAX_VALUE', Number.MAX_VALUE], ['"0.5"', '0.5'], ['null', null], ['true', true]];
for (const [n, v] of vals) {
  const a = released.safeParse({ usd: v }); const b = planned.safeParse({ usd: v });
  const msg = (r: any) => (r.success ? 'ok' : `${r.error.issues[0].code}: ${r.error.issues[0].message}`);
  console.log(`${n.padEnd(10)} released ${msg(a).padEnd(60)} planned ${msg(b)}${a.success === b.success ? '' : '   <-- ACCEPTANCE DIFFERS'}`);
}
console.log('JSON Schema released:', JSON.stringify(z.toJSONSchema(released).properties));
try { console.log('JSON Schema planned :', JSON.stringify(z.toJSONSchema(planned).properties)); } catch (e: any) { console.log('JSON Schema planned threw:', e.message.slice(0, 120)); }
// (b) storage and read-back
const money = z.number().nonnegative().nullable();
for (const [label, text] of [['one 1e300 row (numeric text)', '1' + '0'.repeat(300)], ['two MAX_VALUE rows summed (numeric text)', (2n * BigInt(Number.MAX_VALUE)).toString()]] as const) {
  let u: number | string; try { u = usd(text); } catch (e: any) { u = 'threw ' + e.message; }
  const ok = typeof u === 'number' ? money.safeParse(u) : null;
  console.log(`${label}: usd() -> ${u}; read schema money -> ${ok ? (ok.success ? 'ok' : 'REFUSED ' + ok.error.issues[0].message) : 'n/a'}`);
}
console.log(`node ${process.version}`);
