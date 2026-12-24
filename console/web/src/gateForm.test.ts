/** The gate dialog's form (screen contract §20.5): defaults, round trip to D5, the field checks, server paths. */
import { describe, expect, it } from 'vitest';
import { checkForm, errorCount, fieldOfPath, formOf, gateInputOf, MSG, serverFieldText } from '@/gateForm';
import { SUPPORT_GATE } from '@/components/evalsSample';

describe('gate form', () => {
  it('an existing gate → the fields as typed → the same gate back (percent ↔ share)', () => {
    const f = formOf(SUPPORT_GATE, ['prod', 'staging']);
    expect(f).toEqual({ minPassRate: '90', scores: [{ name: 'helpfulness', min: '0.80' }], baselineOn: true, alias: 'prod', ref: 'refs/heads/main', maxDrop: '5', noNewFailures: true, onMissing: 'pass' });
    expect(gateInputOf(f)).toEqual({ minPassRate: 0.9, minScores: { helpfulness: 0.8 }, baseline: { alias: 'prod', ref: 'refs/heads/main', maxPassRateDrop: 0.05, noNewFailures: true }, onMissingBaseline: 'pass' });
  });

  it('a first gate: the drawn defaults (90 %, prod on refs/heads/main, 5 pts, no new failures, skip); no aliases → baseline off', () => {
    expect(formOf(null, ['staging', 'prod'])).toMatchObject({ minPassRate: '90', scores: [], baselineOn: true, alias: 'prod', ref: 'refs/heads/main', maxDrop: '5', noNewFailures: true, onMissing: 'pass' });
    expect(formOf(null, ['canary']).alias).toBe('canary');
    expect(formOf(null, []).baselineOn).toBe(false);
    expect(gateInputOf({ ...formOf(null, []), minPassRate: '95' })).toEqual({ minPassRate: 0.95, onMissingBaseline: 'pass' });
  });

  it('checks: pass rate 140 → "Between 0 and 100."; score 1.4 → "A score minimum is between 0 and 1."; two fields counted', () => {
    const f = { ...formOf(SUPPORT_GATE, ['prod']), minPassRate: '140', scores: [{ name: 'helpfulness', min: '1.4' }, { name: 'tone', min: '0.9' }] };
    const e = checkForm(f);
    expect(e.minPassRate).toBe(MSG.pct);
    expect(e.scoreRows).toEqual({ 0: MSG.score });
    expect(errorCount(e)).toBe(2);
    expect(checkForm({ ...f, minPassRate: '', scores: [] })).toEqual({});
    expect(checkForm({ ...formOf(SUPPORT_GATE, ['prod']), ref: 'main' }).ref).toBe(MSG.ref);
    expect(checkForm({ ...formOf(SUPPORT_GATE, ['prod']), ref: 'main', baselineOn: false })).toEqual({});
    expect(checkForm({ ...formOf(SUPPORT_GATE, ['prod']), maxDrop: 'x' }).maxDrop).toBe(MSG.pct);
  });

  it('a 400 GATE_INVALID path marks its field; the server text loses its gate.<path> prefix', () => {
    expect(fieldOfPath('gate.minPassRate')).toBe('minPassRate');
    expect(fieldOfPath('gate.minScores')).toBe('scores');
    expect(fieldOfPath('gate.baseline.ref')).toBe('ref');
    expect(fieldOfPath('gate.baseline.alias')).toBe('alias');
    expect(fieldOfPath('gate')).toBeNull();
    expect(serverFieldText('gate.baseline.alias: an alias name: lower-case letter first')).toBe('an alias name: lower-case letter first');
  });
});
