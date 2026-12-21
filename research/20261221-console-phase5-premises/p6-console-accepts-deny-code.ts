// p6: does the released Console ingest validator (main = 0.2.0) accept a model.end carrying errorCode BUDGET_EXCEEDED
// and decisions[] with an extra `code` field, and is the field kept in the validated event? Also: what node-pg returns
// for a `numeric` column (the ack's spentUsd source).
// Run from console/server: node --import tsx ../../research/20261221-console-phase5-premises/p6-console-accepts-deny-code.ts
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { validate } from '../../console/server/src/ingest/validate.ts';
const lines = readFileSync(new URL('../../contracts/events/v1/' + 'denied.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const me = lines.find((e) => e.type === 'model.end' && e.status === 'denied') ?? lines.find((e) => e.type === 'model.end');
if (!me) throw new Error('no model.end in fixture');
const base = { ...me, projectId: 'p' };
const denied = { ...base, status: 'denied', errorCode: 'BUDGET_EXCEEDED', decisions: [{ hook: 'steward.budget', action: 'deny', reason: 'monthly hard limit reached', code: 'BUDGET_EXCEEDED' }] };
for (const [label, ev] of [['plain model.end', base], ['denied + code', denied]] as const) {
  const v = validate([ev], 'p');
  console.log(label, '→ valid', v.valid.length, 'unknown', v.unknown.length, 'rejected', JSON.stringify(v.rejected.map((r) => r.code)));
  if (v.valid[0]) { const x = v.valid[0] as Record<string, unknown>; console.log('   kept errorCode:', x.errorCode, '| kept decisions:', JSON.stringify(x.decisions)); }
}
console.log('node-pg numeric (OID 1700) parser on "116.196600":', JSON.stringify(pg.types.getTypeParser(1700, 'text')('116.196600')), typeof pg.types.getTypeParser(1700, 'text')('1'));
