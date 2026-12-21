/** Console-side redaction (phase-4 plan D15, K11, K12, K13): the SDK's built-in classes again, then the project's own
 *  rules, then the re-cut of any text the markers grew past the stored limit.
 *
 *  This file runs inside the redaction worker (`redact-worker.ts`) as well as on the main thread (`recut` only). It is
 *  ERASABLE TypeScript only and imports nothing at run time but the SDK's redaction contract (M4, K4): the worker loads
 *  it with plain Node type stripping under Vitest and with `node --import tsx` in the image; `test/content-redact-
 *  worker.test.ts` spawns a plain `node` that loads the worker, so a non-erasable import fails CI, not production. */

import { cutText, redactText } from '@mainactordev/steward/console/redact';

/** a project rule as stored (`projects.redaction_rules`, K13) */
export interface WireRule { name: string; pattern: string; flags: string }
export interface CompiledRule { name: string; re: RegExp }

/** the stored size limit of one item's text plus its tool-call arguments (the SDK's per-item cap, V5) */
export const STORED_MAX_BYTES = 65_536;

/** every rule is compiled with `gu` plus its own flags (`''` or `'i'`) */
export function compileRule(r: WireRule): CompiledRule {
  return { name: r.name, re: new RegExp(r.pattern, `gu${r.flags === 'i' ? 'i' : ''}`) };
}

export const ruleMarker = (name: string): string => `[REDACTED:rule:${name}]`;

/** One string through the Console's layers: sanitise + built-ins (the SDK contract, D15), then each rule in order.
 *  `progress[0]` is set to the index of the rule being run plus one (0 = the built-ins) BEFORE it runs, so the main
 *  thread can name the rule that a stuck worker is in (shared memory: readable while the worker is blocked). */
export function redactString(s: string, rules: readonly CompiledRule[], progress?: Int32Array): { text: string; redactions: number } {
  if (progress) Atomics.store(progress, 0, 0);
  const built = redactText(s, { kind: 'console', runId: '', spanId: '' });
  let text = built.text;
  let n = built.redactions;
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i]!;
    if (progress) Atomics.store(progress, 0, i + 1);
    r.re.lastIndex = 0;
    text = text.replace(r.re, (m: string) => {
      if (m.length === 0) return m; // a rule that matches empty on some input changes nothing there
      n += 1;
      return ruleMarker(r.name);
    });
  }
  return { text, redactions: n };
}

const bytes = (s: string): number => Buffer.byteLength(s, 'utf8');

/** K11 re-cut: markers can grow a text past the limit; cut the text first, then the arguments longest first, each on
 *  a code-point boundary, never inside a marker (the SDK's `cutText`), until text + arguments ≤ `max` bytes. */
export function recut(text: string, args: readonly string[], max = STORED_MAX_BYTES): { text: string; args: string[]; cut: boolean } {
  let t = text;
  const a = [...args];
  const size = (): number => bytes(t) + a.reduce((s, x) => s + bytes(x), 0);
  let over = size() - max;
  let cut = false;
  // cutting `over` code units removes at least `over` bytes (every unit is ≥ 1 byte); cutText may back off further
  while (over > 0) {
    let target = -1; // -1 = the text
    if (t.length === 0) {
      let longest = -1;
      for (let i = 0; i < a.length; i++) if (a[i]!.length > 0 && (longest < 0 || bytes(a[i]!) > bytes(a[longest]!))) longest = i;
      if (longest < 0) break;
      target = longest;
    }
    const cur = target < 0 ? t : a[target]!;
    let next = cutText(cur, Math.max(0, cur.length - over));
    if (next.length >= cur.length) next = cur.slice(0, Math.max(0, cur.length - over - 1)); // cannot happen; never loop
    if (target < 0) t = next; else a[target] = next;
    cut = true;
    over = size() - max;
  }
  return { text: t, args: a, cut };
}

// ------------------------------------------------------------------------------------------------- rule checks (K13)

export type RuleCheck = { ok: true; ms: number } | { ok: false; code: 'RULE_INVALID' | 'RULE_MATCHES_EMPTY' | 'RULE_TOO_SLOW'; message: string };

const SELF_TEST_CHARS = ['a', 'x', 'z', 'A', 'Z', '0', '9', ' ', '\t', '\n', '-', '_', '.', '/', ':', '@', '=', '"', "'", '\\', '+', '\u00e9'];
const SELF_TEST_PAIRS = ['ab', 'a1', 'a ', 'a-', 'a.', 'x=', '0.'];

/** The fixed adversarial self-test set (K13): long runs of one character or one pair, each ended by a character that
 *  rarely completes a match, so nested quantifiers backtrack, plus some ordinary text. */
export const SELF_TEST: readonly string[] = [
  ...SELF_TEST_CHARS.map((c) => `${c.repeat(4096)}!`),
  ...SELF_TEST_PAIRS.map((p) => `${p.repeat(2048)}!`),
  'The quick brown fox jumps over the lazy dog. user@example.com 2026-12-21 +1 555 0100 {"key":"value"}\n'.repeat(40),
];

/** compile → matches empty? → time over the self-test set (inside the rule-check worker; the main thread enforces the
 *  same limit with a timer, since a catastrophic rule never returns) */
export function checkRule(r: WireRule, limitMs: number): RuleCheck {
  let c: CompiledRule;
  try { c = compileRule(r); } catch (err) { return { ok: false, code: 'RULE_INVALID', message: `rule "${r.name}": ${(err as Error).message}` }; }
  c.re.lastIndex = 0;
  if (c.re.test('')) return { ok: false, code: 'RULE_MATCHES_EMPTY', message: `rule "${r.name}" matches the empty string` };
  const t0 = performance.now();
  for (const s of SELF_TEST) {
    c.re.lastIndex = 0;
    for (const m of s.matchAll(c.re)) {
      if (m[0].length === 0) return { ok: false, code: 'RULE_MATCHES_EMPTY', message: `rule "${r.name}" matches the empty string` };
    }
    if (performance.now() - t0 > limitMs) return { ok: false, code: 'RULE_TOO_SLOW', message: `rule "${r.name}" took longer than ${limitMs} ms on the self-test set` };
  }
  return { ok: true, ms: performance.now() - t0 };
}
