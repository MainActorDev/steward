/** The shared redaction contract (Console phase 4, plan 20261219T000000Z-butler-console-v1-phase-4 §6, D4, D5, D17, K4).
 *
 *  `redactText(text, info, appFn?)` is what every layer that shows or stores captured text runs first: the SDK's content
 *  capture (stage 4.1), the Console's redaction workers (4.2, before the project rules) and phase 6's approvals (tool
 *  arguments). Order:
 *    0. sanitise: every U+0000 and every unpaired UTF-16 surrogate becomes U+FFFD (counted in `sanitized`);
 *    1. the built-in classes, on a window of the first W = 73,728 code units: every match is collected on that ORIGINAL
 *       window (overlaps resolved: earliest start, then longest, an overlapping later match is merged in), and the output
 *       is built once from input [0, W − M) plus every marker whose match starts before W − M (M = 4,096). So nothing at
 *       or after W − M is kept, and a secret cut by the window edge cannot leave a fragment: every class is either
 *       bounded (its longest match ≤ M, so a match starting before W − M ends inside the window) or prefix-closed (a
 *       match cut anywhere past its first few characters still matches);
 *    2. the app's function, if any: it cannot turn the built-ins off; a throw or a non-string answer is a `RedactError`
 *       (the caller drops the item — never sends the unredacted text); its answer is sanitised again.
 *  Markers: `[REDACTED:<class>]` (`private_key`, `bearer`, `api_key`, `jwt`, `credential`, `card`); the Console adds
 *  `[REDACTED:rule:<name>]`. `cutText` cuts a redacted text on a code-point boundary, never inside a marker, backing off
 *  to whitespace within 256 code units.
 *
 *  ERASABLE TypeScript only, and no imports at all (N8b, M4): the Console's worker loads this file with plain type
 *  stripping (no tsx), so no enum, namespace, parameter property or other construct with runtime semantics, and nothing
 *  from `src/provider/` (whose parameter properties type stripping refuses). `test/console-redact-erasable.test.ts`
 *  imports it with `node` alone. */

/** the window of the built-in pass, in UTF-16 code units (64 KiB + 8 KiB) */
export const REDACT_WINDOW = 73_728;
/** the window's margin: nothing at or after W − M is kept, so a secret cut at W leaves no fragment */
export const REDACT_MARGIN = 4_096;
/** a credential value longer than this is not matched (keeps the class bounded by M) */
export const CREDENTIAL_VALUE_MAX = 1_024;
/** how far the size cut backs off to whitespace */
export const CUT_WHITESPACE_BACKOFF = 256;

export type BuiltinClass = 'private_key' | 'bearer' | 'api_key' | 'jwt' | 'credential' | 'card';

/** What the text is, for the app's function (and the Console's logs, which never print the text itself). */
export interface ContentInfo {
  /** `model.input` | `model.output` | `tool.args` | `tool.result` (or a caller's own kind, e.g. phase 6 approvals) */
  kind: string;
  role?: string;
  tool?: string;
  runId: string;
  spanId: string;
}

/** The app's own redaction: gets the text after the built-ins, returns the text to keep. */
export type RedactFn = (text: string, info: ContentInfo) => string;

export interface RedactResult {
  text: string;
  /** built-in matches replaced by a marker */
  redactions: number;
  /** characters replaced by U+FFFD (NUL, unpaired surrogates) */
  sanitized: number;
}

/** The app's function threw or answered with something other than a string: the item must be dropped. */
export class RedactError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RedactError';
  }
}

const POISON = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** U+0000 and unpaired surrogates → U+FFFD (D17); the length in code units never changes. */
export function sanitizeText(text: string): { text: string; sanitized: number } {
  let n = 0;
  const out = text.replace(POISON, () => { n += 1; return '\uFFFD'; });
  return { text: n === 0 ? text : out, sanitized: n };
}

const luhn = (d: string): boolean => {
  let s = 0;
  for (let i = 0; i < d.length; i++) {
    let n = d.charCodeAt(d.length - 1 - i) - 48;
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    s += n;
  }
  return s % 10 === 0;
};
const CARD_PREFIX = /^(?:4|5[1-5]|2[2-7]|3[47]|6(?:011|5|4[4-9])|35|30[0-5]|36|38)/;

/** A built-in class. `bounded`: its longest match ≤ REDACT_MARGIN; otherwise it is prefix-closed (a match cut after
 *  its first few characters still matches, to the cut). `check` filters a raw match (the card class). */
export interface BuiltinPattern {
  cls: BuiltinClass;
  re: RegExp;
  bounded: boolean;
  check?: (match: string) => boolean;
}

/** The D4 classes. Every pattern is linear on adversarial input: no unbounded run is followed by a required
 *  character it could also match, and runs that may start anywhere are anchored by a look-behind. */
export const BUILTIN_PATTERNS: readonly BuiltinPattern[] = [
  // PEM private keys, terminated or running to the end of the text (a key cut by any cut still matches)
  { cls: 'private_key', bounded: false, re: /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----|(?![\s\S]))/g },
  // `Bearer` / `Basic` credentials
  { cls: 'bearer', bounded: false, re: /\b(?:Bearer|Basic)[ \t]{1,16}[A-Za-z0-9\-._~+/]{16,}=*/gi },
  // API keys by known prefix: OpenAI/Anthropic, Stripe, AWS, GitHub, Slack, Google, GitLab, npm, Hugging Face, Steward
  { cls: 'api_key', bounded: false, re: /(?<![A-Za-z0-9_-])(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|rk_live_[A-Za-z0-9]{16,}|A(?:KIA|SIA)[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,}|xox[abposr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36}|hf_[A-Za-z0-9]{30,}|stw_[0-9a-f]{16}_[A-Za-z0-9_-]{43})/g },
  // JWTs; at the end of the text any prefix of one (header, a dot, part of the payload or signature) still matches
  { cls: 'jwt', bounded: false, re: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}(?:\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|(?:\.(?:e|ey|eyJ[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]*)?)?)?(?![\s\S]))/g },
  // quoted credential assignments: "password": "…", api_key: '…' (value 6–1,024 characters)
  { cls: 'credential', bounded: true, re: /(["']?)(?:password|passwd|pwd|secret|client_secret|api[_-]?key|access[_-]?token|auth[_-]?token)\1[ \t]{0,16}[:=][ \t]{0,16}(["'])(?!\$\{)[^"'\s]{6,1024}\2/gi },
  // ENV_STYLE_SECRET=… lines (not `=${VAR}` references)
  { cls: 'credential', bounded: true, re: /^[A-Z0-9_]{0,64}(?:PASSWORD|SECRET|TOKEN|API_KEY|APIKEY)[A-Z0-9_]{0,64}=(?!\$)\S{6,1024}$/gm },
  // card numbers: 13–19 digits (spaces or dashes allowed) with a card-network prefix AND a valid Luhn check
  {
    cls: 'card', bounded: true, re: /\b(?:\d[ -]?){12,18}\d\b/g,
    check: (m) => { const d = m.replace(/[ -]/g, ''); return d.length >= 13 && d.length <= 19 && CARD_PREFIX.test(d) && luhn(d); },
  },
];

export interface BuiltinMatch { start: number; end: number; cls: BuiltinClass }

function matchAll(text: string, into: BuiltinMatch[], map?: { start: Int32Array; end: Int32Array }): void {
  for (const p of BUILTIN_PATTERNS) {
    p.re.lastIndex = 0;
    for (const m of text.matchAll(p.re)) {
      if (m[0].length === 0) continue;
      if (p.check !== undefined && !p.check(m[0])) continue;
      const end = m.index + m[0].length;
      into.push(map === undefined ? { start: m.index, end, cls: p.cls } : { start: map.start[m.index]!, end: map.end[end - 1]!, cls: p.cls });
    }
  }
}

const UNESCAPE: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '"': '"', "'": "'", '\\': '\\', '/': '/' };

/** One level of JSON-style string escapes undone (`\n`, `\"`, `\\`, …; two-character escapes only, so a match in the
 *  view is at most twice as long in the text and the M bound holds), with each view character's span in `text`. */
export function unescapedView(text: string): { view: string; start: Int32Array; end: Int32Array } {
  const start = new Int32Array(text.length);
  const end = new Int32Array(text.length);
  let view = '';
  let k = 0;
  for (let i = 0; i < text.length; k++) {
    const u = text.charCodeAt(i) === 0x5c && i + 1 < text.length ? UNESCAPE[text[i + 1]!] : undefined;
    start[k] = i;
    if (u !== undefined) { view += u; i += 2; } else { view += text[i]!; i += 1; }
    end[k] = i;
  }
  return { view, start: start.subarray(0, k), end: end.subarray(0, k) };
}

/** Every built-in match in `text`, sorted, with overlaps resolved (earliest start, then longest; a later match that
 *  overlaps a kept one and runs past it extends the kept one, so no tail is left in the clear). Text that holds a
 *  backslash is also searched with one level of string escapes undone (tool-call arguments and tool args are JSON: a
 *  value right after `\n` or inside `\"…\"` is glued to the escape otherwise), and both sets of matches are kept. */
export function findBuiltins(text: string): BuiltinMatch[] {
  const all: BuiltinMatch[] = [];
  matchAll(text, all);
  if (text.includes('\\')) {
    const u = unescapedView(text);
    if (u.view.length !== text.length) matchAll(u.view, all, u);
  }
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: BuiltinMatch[] = [];
  for (const m of all) {
    const last = kept[kept.length - 1];
    if (last !== undefined && m.start < last.end) {
      if (m.end > last.end) last.end = m.end;
      continue;
    }
    kept.push({ ...m });
  }
  return kept;
}

const isHighSurrogate = (c: number): boolean => c >= 0xd800 && c <= 0xdbff;

/** Step 1 alone (D5): the built-ins on the window, output built from input [0, W − M) plus markers starting there.
 *  `windowed` is true when the text was longer than the window (the caller marks the item `truncated`). */
export function redactBuiltins(text: string): { text: string; redactions: number; windowed: boolean } {
  const windowed = text.length > REDACT_WINDOW;
  const win = windowed ? text.slice(0, REDACT_WINDOW) : text;
  let limit = windowed ? REDACT_WINDOW - REDACT_MARGIN : win.length;
  if (windowed && isHighSurrogate(win.charCodeAt(limit - 1))) limit -= 1; // keep a pair whole (drop its first half)
  let out = '';
  let at = 0;
  let n = 0;
  for (const m of findBuiltins(win)) {
    if (m.start >= limit) break;
    out += `${win.slice(at, m.start)}[REDACTED:${m.cls}]`;
    at = m.end;
    n += 1;
  }
  if (at < limit) out += win.slice(at, limit);
  return { text: out, redactions: n, windowed };
}

/** The whole contract: sanitise → built-ins on the window, cut at W − M → the app's function (sanitised again).
 *  Throws `RedactError` when `appFn` throws or answers with a non-string: the caller drops the item. */
export function redactText(text: string, info: ContentInfo, appFn?: RedactFn): RedactResult {
  const clean = sanitizeText(text);
  const built = redactBuiltins(clean.text);
  let out = built.text;
  let sanitized = clean.sanitized;
  if (appFn !== undefined) {
    let answer: unknown;
    try {
      answer = appFn(out, info);
    } catch {
      throw new RedactError(`the app's redact function threw (${info.kind})`); // never the text, never its message
    }
    if (typeof answer !== 'string') throw new RedactError(`the app's redact function returned ${answer === null ? 'null' : typeof answer} (${info.kind})`);
    const again = sanitizeText(answer);
    out = again.text;
    sanitized += again.sanitized;
  }
  return { text: out, redactions: built.redactions, sanitized };
}

/** a redaction marker as shown in text (built-in classes and the Console's `rule:<name>`) */
export const MARKER_RE = /\[REDACTED:[a-z0-9_:-]{1,80}\]/g;

const isSpace = (c: number): boolean => c === 0x20 || c === 0x0a || c === 0x09 || c === 0x0d || c === 0x0c || c === 0x0b;

/** The longest prefix of `text` with at most `units` code units that ends on a code-point boundary, not inside a
 *  marker (a cut inside one moves to the marker's start), and backed off to the last whitespace within 256 units. */
export function cutText(text: string, units: number): string {
  if (units >= text.length) return text;
  let at = Math.max(0, Math.floor(units));
  if (at > 0 && isHighSurrogate(text.charCodeAt(at - 1))) at -= 1;
  MARKER_RE.lastIndex = 0;
  for (const m of text.matchAll(MARKER_RE)) {
    if (m.index >= at) break;
    if (at < m.index + m[0].length) { at = m.index; break; }
  }
  for (let i = at; i > 0 && i >= at - CUT_WHITESPACE_BACKOFF; i--) {
    if (isSpace(text.charCodeAt(i))) { at = i; break; }
  }
  if (at > 0 && isHighSurrogate(text.charCodeAt(at - 1))) at -= 1;
  return text.slice(0, at);
}
