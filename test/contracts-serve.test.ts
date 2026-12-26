/** Console phase 9, stage 9.1 (D13, §6.4, V12): the `POST /v1/serve/authorize` contract fixture. The Console route (9.3)
 *  is tested against `contracts/serve/v1/authorize.json`; this file pins its shape, keeps its `budget` block readable by
 *  the SDK's own budget parser (incl. the optional `allSpentUsd` of OQ6 c), and checks that the README states the cache
 *  rules the plan puts there instead of in HTTP headers. */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseBudgetBlock } from '../src/console/budget.ts';
import { findBuiltins } from '../src/console/redact.ts';

const DIR = fileURLToPath(new URL('../contracts/serve/v1/', import.meta.url));
const RAW = readFileSync(DIR + 'authorize.json', 'utf8');
const C = JSON.parse(RAW) as {
  route: Record<string, unknown>;
  request: { headers: Record<string, string>; body: { key: string } };
  answers: Record<string, { status: number; headers: Record<string, string>; body: Record<string, unknown> }>;
  inactiveWhen: string[];
  invalidBodies: unknown[];
};
const README = readFileSync(DIR + 'README.md', 'utf8');
const KEY_FORMAT = /^stw_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/;

describe('contracts/serve/v1/authorize.json', () => {
  it('names the route, the two key roles and the 1 KiB body bound', () => {
    expect(C.route).toEqual({
      method: 'POST', path: '/v1/serve/authorize', callerKeyScope: 'ingest', checkedKeyScope: 'serve',
      requestContentType: 'application/json', requestMaxBytes: 1024,
    });
    expect(Object.keys(C.request.body)).toEqual(['key']);
    expect(Buffer.byteLength(JSON.stringify(C.request.body))).toBeLessThanOrEqual(1024);
    expect(C.request.headers['content-type']).toBe('application/json');
  });

  it('its keys have the real key format but are placeholders, not secrets', () => {
    const caller = C.request.headers['authorization']!.replace(/^Bearer /, '');
    for (const k of [caller, C.request.body.key]) {
      expect(k).toMatch(KEY_FORMAT);
      expect(k).toContain('EXAMPLE');
    }
    expect(caller).not.toBe(C.request.body.key);
    expect(C.answers['active']!.body['keyId']).toBe(C.request.body.key.slice(4, 20));
  });

  it('active: projectId, keyId and a budget block the SDK budget parser accepts, with allSpentUsd kept', () => {
    const a = C.answers['active']!;
    expect(a.status).toBe(200);
    expect(a.headers['cache-control']).toBe('private, max-age=60');
    expect(Object.keys(a.body)).toEqual(['active', 'projectId', 'keyId', 'budget', 'keyBudget', 'limits']);
    expect(a.body['active']).toBe(true);
    const budget = parseBudgetBlock(a.body['budget']);
    expect(budget).toEqual(a.body['budget']);
    // the OQ6 (c) split: soft counts all spend (110 ≥ 50), hard counts only Steward spend (40 < 100)
    expect(budget).toMatchObject({ state: 'soft', spentUsd: 40, allSpentUsd: 110, softUsd: 50, hardUsd: 100 });
  });

  it('S4 (Console 0.9.0, additive): keyBudget is a budget block the SDK parser reads, limits only holds set positive integers', () => {
    for (const name of ['active', 'activeAtKeyHardLimit']) {
      const a = C.answers[name]!;
      expect(a.status, name).toBe(200);
      expect(Object.keys(a.body), name).toEqual(['active', 'projectId', 'keyId', 'budget', 'keyBudget', 'limits']);
      const kb = a.body['keyBudget'] as Record<string, unknown>;
      const { refusedUntil, ...block } = kb;
      expect(parseBudgetBlock(kb), name).toEqual(block);
      // refusedUntil exactly while hard, and then the period end (the start of the next budget month, UTC)
      expect(refusedUntil, name).toBe(kb['state'] === 'hard' ? kb['periodEnd'] : undefined);
      const lim = a.body['limits'] as Record<string, unknown>;
      for (const [k, v] of Object.entries(lim)) {
        expect(['runsPerMinute', 'concurrentRuns'], name).toContain(k);
        expect(Number.isInteger(v) && (v as number) >= 1, `${name} ${k}`).toBe(true);
      }
    }
    expect(C.answers['activeAtKeyHardLimit']!.body['keyBudget']).toMatchObject({ state: 'hard', spentUsd: 20.25, hardUsd: 20 });
    expect(C.answers['activeAtKeyHardLimit']!.body['limits']).toEqual({});
  });

  it('inactive: one body for every reason, cached at most 5 s', () => {
    const i = C.answers['inactive']!;
    expect(i.status).toBe(200);
    expect(i.body).toEqual({ active: false });
    expect(i.headers['cache-control']).toBe('private, max-age=5');
    // research p11: the seven refusal cases that must give this one body
    expect(C.inactiveWhen).toEqual([
      'unknown key id', 'wrong secret', 'malformed key', 'revoked serve key', 'a key of scope ingest', 'a key of scope evals',
      'a serve key of another project',
    ]);
  });

  it('errors are problem JSON about the request or the caller key, with the released codes', () => {
    const codes = Object.fromEntries(Object.entries(C.answers).filter(([, a]) => a.status !== 200).map(([k, a]) => [k, [a.status, a.body['code']]]));
    expect(codes).toEqual({
      invalidBody: [400, 'SERVE_INVALID'], bodyTooLarge: [413, 'BODY_TOO_LARGE'], callerKeyInvalid: [401, 'KEY_INVALID'],
      callerKeyScope: [403, 'KEY_SCOPE'], rateLimited: [429, 'RATE_LIMITED'],
    });
    for (const [name, a] of Object.entries(C.answers)) {
      if (a.status === 200) continue;
      expect(a.headers['content-type'], name).toBe('application/problem+json');
      expect(a.body, name).toMatchObject({ type: 'about:blank', status: a.status });
      expect(typeof a.body['title'], name).toBe('string');
    }
    expect(C.answers['callerKeyInvalid']!.headers['www-authenticate']).toBe('Bearer');
    expect(C.answers['rateLimited']!.headers['retry-after']).toMatch(/^\d+$/);
  });

  it('invalid bodies are shapes, never keys', () => {
    expect(C.invalidBodies.length).toBeGreaterThanOrEqual(5);
    for (const b of C.invalidBodies) {
      const ok = b !== null && typeof b === 'object' && !Array.isArray(b) && typeof (b as { key?: unknown }).key === 'string';
      expect(ok, JSON.stringify(b)).toBe(false);
    }
  });

  it('the redaction rules see its keys (so a fixture key can never pass as a harmless string in a log test)', () => {
    expect(findBuiltins(C.request.body.key).length).toBeGreaterThan(0);
  });
});

describe('contracts/serve/v1/README.md (D13 cache rules)', () => {
  it.each([
    ['positive answers ≤ 60 s', /`active: true` answer for \*\*at most 60 seconds\*\*/],
    ['negative answers ≤ 5 s', /`active: false` answer for \*\*at most 5 seconds\*\*/],
    ['cache keyed by SHA-256 of the key', /\*\*SHA-256 of the presented key\*\*, never by the key itself/],
    ['never log either key', /never log either key/],
    ['budget staleness next to fail open', /up to 60 seconds old[\s\S]{0,200}"fail open"/],
    ['Cache-Control is only a hint', /only a hint/],
    ['RFC 7662 as the model', /RFC 7662/],
    ['one body for every reason', /one body for every reason/],
    ['keyBudget and limits from 0.9.0, absent before', /## The key's own budget and limits \(Console 0\.9\.0\)\n[\s\S]{0,200}Console 0\.9\.0[\s\S]{0,1500}without\s+`keyBudget`/],
    ['refusedUntil is the next budget month', /`refusedUntil`[\s\S]{0,200}start of the next budget month/],
  ])('states: %s', (_label, re) => {
    expect(README).toMatch(re);
  });
});

describe('parseBudgetBlock and allSpentUsd (OQ6 c, additive)', () => {
  const base = { state: 'ok', spentUsd: 1, softUsd: null, hardUsd: 100, periodStart: '2026-12-01T00:00:00.000Z', periodEnd: '2027-01-01T00:00:00.000Z' };

  it('a block from an older Console (no allSpentUsd) reads exactly as before', () => {
    expect(parseBudgetBlock(base)).toEqual(base);
    expect(Object.hasOwn(parseBudgetBlock(base)!, 'allSpentUsd')).toBe(false);
  });

  it('an unreadable allSpentUsd is left out; the block stays usable (fail open)', () => {
    for (const v of ['110', -1, NaN, Infinity, null, true]) {
      const b = parseBudgetBlock({ ...base, allSpentUsd: v });
      expect(b, String(v)).toEqual(base);
    }
    expect(parseBudgetBlock({ ...base, allSpentUsd: 0 })).toEqual({ ...base, allSpentUsd: 0 });
  });
});
