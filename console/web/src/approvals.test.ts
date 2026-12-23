import { describe, expect, it } from 'vitest';
import { personName, argBytes, argNote, argPieces, badgeCount, checkEdit, editWhy, isSoon, mmss, refusal, serverNow, timeLeft, waitingCount } from './approvals';

const HOUR = 3_600_000;

describe('approvals helpers', () => {
  it('mmss: m:ss, rounded, never negative', () => {
    expect(mmss(48_000)).toBe('0:48');
    expect(mmss(7 * 60_000 + 12_000)).toBe('7:12');
    expect(mmss(21 * 60_000 + 30_400)).toBe('21:30');
    expect(mmss(-5_000)).toBe('0:00');
  });

  it('the countdown runs on the server clock: a browser clock an hour off still shows the minutes the server gives', () => {
    const server = '2026-12-22T10:00:00.000Z';
    const local = Date.parse(server) - HOUR; // the browser is an hour behind
    const a = { expiresAt: '2026-12-22T10:00:48.000Z' };
    expect(mmss(timeLeft(a, serverNow(server, local, local)))).toBe('0:48');
    // 10 s later on the browser's own clock
    expect(mmss(timeLeft(a, serverNow(server, local, local + 10_000)))).toBe('0:38');
    expect(timeLeft(a, serverNow(server, local, local + 60_000))).toBe(0);
    // a browser clock that jumps back never adds time
    expect(mmss(timeLeft(a, serverNow(server, local, local - 30_000)))).toBe('0:48');
  });

  it('under a minute is "soon"', () => {
    expect(isSoon(59_999)).toBe(true);
    expect(isSoon(60_000)).toBe(false);
  });

  it('argNote: redacted count, cut, else the UTF-8 size of the stored text', () => {
    expect(argNote({ args: '{"a":1}', argsRedactions: 2, argsTruncated: false })).toBe('2 redacted');
    expect(argNote({ args: '{"a":1}', argsRedactions: 0, argsTruncated: true })).toBe('cut at 64 KiB');
    expect(argNote({ args: '{"order_id":"ord_88213","amount_usd":42.5,"currency":"USD","reason":"damaged on arrival"}', argsRedactions: 0, argsTruncated: false })).toBe('89 B');
    expect(argBytes('é')).toBe(2);
  });

  it('editWhy: redacted or cut arguments turn Edit off with the reason', () => {
    expect(editWhy({ argsRedactions: 0, argsTruncated: false })).toBeNull();
    expect(editWhy({ argsRedactions: 1, argsTruncated: false })).toMatch(/redacted values/);
    expect(editWhy({ argsRedactions: 0, argsTruncated: true })).toMatch(/cut at 64 KiB/);
  });

  it('argPieces: verbatim text, markers split out; invalid JSON is just text', () => {
    const t = '{"headers":{"Authorization":"[REDACTED:bearer]"},[REDACTED:credential],"body":"Hi"}';
    const p = argPieces(t);
    expect(p.map((x) => x.text).join('')).toBe(t);
    expect(p.filter((x) => x.mark).map((x) => x.text)).toEqual(['[REDACTED:bearer]', '[REDACTED:credential]']);
    expect(argPieces('{"a":')).toEqual([{ mark: false, text: '{"a":' }]);
    expect(argPieces('')).toEqual([]);
  });

  it('waitingCount and the nav badge read the inbox total ("500 of N" past the cap)', () => {
    const rows = (n: number) => Array.from({ length: n }, () => ({}) as never);
    expect(waitingCount({ approvals: rows(4), total: 4 })).toBe('4');
    expect(waitingCount({ approvals: rows(500), total: 812 })).toBe('500 of 812');
    expect(badgeCount({ approvals: rows(500), total: 812 })).toBe(812);
    expect(badgeCount({ approvals: [], total: 0 })).toBeNull();
    expect(badgeCount(undefined)).toBeNull();
  });

  it('personName (D32): the name before " <", the whole label without one; the local actor as is', () => {
    expect(personName('Ana Lima <ana@example.org>')).toBe('Ana Lima');
    expect(personName('Rui Costa')).toBe('Rui Costa');
    expect(personName('local (logins off)')).toBe('local (logins off)');
    expect(personName('<x@example.org>')).toBe('<x@example.org>');
  });

  it('checkEdit: not JSON, not an object, over 64 KiB; a clean object passes', () => {
    const bad = checkEdit('{"order_id":"ord_88213","amount_usd":40,');
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error).toMatch(/^This is not valid JSON: .+\.$/);
    expect(checkEdit('["ord_88213", 40]')).toEqual({ ok: false, error: 'Arguments must be a JSON object ({…}), not an array or a value.' });
    expect(checkEdit('40')).toEqual({ ok: false, error: 'Arguments must be a JSON object ({…}), not an array or a value.' });
    expect(checkEdit('null').ok).toBe(false);
    expect(checkEdit(JSON.stringify({ note: 'x'.repeat(71_300) }))).toEqual({ ok: false, error: 'The edited arguments are 71.3 KB; the limit is 64 KiB.' });
    expect(checkEdit('{"order_id":"ord_88213","amount_usd":40}')).toEqual({ ok: true, args: { order_id: 'ord_88213', amount_usd: 40 } });
  });

  it('refusal: races end in a notice (who and when), edit refusals stay on the field, the rest are alerts', () => {
    const now = Date.parse('2026-12-22T10:00:03.000Z');
    expect(refusal('APPROVAL_ALREADY_DECIDED', 'already approved by Rui Costa', { state: 'approved', decidedBy: 'Rui Costa', decidedAt: '2026-12-22T10:00:00.000Z' }, 'issue_refund', now))
      .toEqual({ kind: 'notice', notice: { tone: 'warning', title: 'Already approved by Rui Costa', body: 'issue_refund was decided 3 s ago, before your answer. The row moved to History.' } });
    expect(refusal('APPROVAL_EXPIRED', null, { state: 'expired' }, 'issue_refund', now)).toEqual({ kind: 'notice', notice: { tone: 'warning', title: 'issue_refund expired while the dialog was open', body: 'Nothing was sent; the app denied the call at its deadline. The row moved to History.' } });
    expect(refusal('APPROVAL_CANCELLED', null, { state: 'cancelled' }, 'send_email', now)).toEqual({ kind: 'notice', notice: { tone: 'info', title: 'send_email was cancelled: the run was stopped', body: 'The app stopped the run while it waited, so there is nothing to decide.' } });
    expect(refusal('APPROVAL_EDIT_SECRET', 'x', {}, 't', now)).toEqual({ kind: 'field', message: expect.stringMatching(/^The edit contains a secret pattern \(APPROVAL_EDIT_SECRET\)\./) });
    expect(refusal('APPROVAL_INVALID', 'args.note: holds U+0000 or an unpaired surrogate', {}, 't', now)).toEqual({ kind: 'field', message: 'Args.note: holds U+0000 or an unpaired surrogate. (APPROVAL_INVALID)' });
    expect(refusal('FORBIDDEN', 'admins only', {}, 't', now)).toEqual({ kind: 'alert' });
  });
});
