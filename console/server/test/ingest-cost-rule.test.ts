/** `/v1/events` cost rule (phase-9 §5.1 D7, r4 R5; 9.2): `cost.usd` is `z.number().nonnegative().refine(isCostUsd)
 *  .nullable()`, the SDK's one cost rule through its `./telemetry/events` subpath, never restated. Pins (r4-a (1)):
 *  every value gets the released verdict AND the released refusal text, and `z.toJSONSchema` is unchanged, so no
 *  released client sees a different answer. r3-q1's values, incl. −0, the smallest subnormal and MAX_VALUE. */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { isCostUsd } from '@mainactordev/steward/telemetry/events';
import { costUsd, schemaFor } from '../src/ingest/schema.ts';

/** the released (0.6.0) rule, kept here only as the comparison baseline */
const released = z.number().nonnegative().nullable();

const VALUES: unknown[] = [0, -0, 5e-324, 0.0012, 1, 1e300, Number.MAX_VALUE, -0.0001, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '0.5', null];

const outcome = (s: z.ZodType, v: unknown) => {
  const r = s.safeParse(v);
  return r.success ? { ok: true } : { ok: false, issues: r.error.issues.map((i) => ({ code: i.code, message: i.message })) };
};

describe('cost.usd on /v1/events', () => {
  it.each(VALUES.map((v) => [String(v), v]))('%s: same verdict and refusal text as the released rule', (_n, v) => {
    expect(outcome(costUsd, v)).toEqual(outcome(released, v));
  });

  it('refusal texts are pinned (a client reading them sees the released words)', () => {
    expect(outcome(costUsd, -0.0001)).toEqual({ ok: false, issues: [{ code: 'too_small', message: 'Too small: expected number to be >=0' }] });
    expect(outcome(costUsd, '0.5')).toEqual({ ok: false, issues: [{ code: 'invalid_type', message: 'Invalid input: expected number, received string' }] });
  });

  it('the JSON Schema is the released one', () => {
    expect(z.toJSONSchema(costUsd)).toEqual(z.toJSONSchema(released));
    expect(z.toJSONSchema(costUsd)).toMatchObject({ anyOf: [{ type: 'number', minimum: 0 }, { type: 'null' }] });
  });

  it('the refine IS the SDK function (same object, never a restated copy), after the released bound', () => {
    // Zod 4 already refuses NaN and ±Infinity, so no value tells the rule and the released schema apart (r3-q1);
    // the wiring is pinned on the schema's own check list instead
    const checks = (costUsd.unwrap() as unknown as { _zod: { def: { checks: { _zod: { def: { check: string; fn?: unknown } } }[] } } })._zod.def.checks;
    expect(checks.map((c) => c._zod.def.check)).toEqual(['greater_than', 'custom']);
    expect(checks[1]!._zod.def.fn).toBe(isCostUsd);
  });

  it('every accepted number passes isCostUsd, and model.end uses this rule', () => {
    for (const v of VALUES) if (costUsd.safeParse(v).success && v !== null) expect(isCostUsd(v)).toBe(true);
    const ev = { v: 1, type: 'model.end', ts: 1, projectId: 'p', traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), runId: 'c'.repeat(16), name: 'm', ms: 1, status: 'ok', hop: 0, requestedModel: 'x' };
    const s = schemaFor('model.end', 1)!;
    expect(s.safeParse({ ...ev, cost: { usd: 0.5, priced: true } }).success).toBe(true);
    expect(s.safeParse({ ...ev, cost: { usd: -1, priced: true } }).success).toBe(false);
    expect(s.safeParse({ ...ev, cost: { usd: null, priced: false } }).success).toBe(true);
  });
});
