import { describe, expect, it } from 'vitest';
import { argBytes, argNote, argPieces, badgeCount, editWhy, isSoon, mmss, serverNow, timeLeft, waitingCount } from './approvals';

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
});
