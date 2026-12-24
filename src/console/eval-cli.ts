/** `steward-eval` logic (Console phase 8, stage 8.1; D7, D8, D22, D23). The bin (`bin/steward-eval.ts`) is a thin
 *  wrapper: it hands this module the real argv, env, streams and fetch, and sets `process.exitCode` from the result
 *  (never `process.exit()`, which cuts piped output at 64 KiB; p4).
 *
 *    steward-eval post <results.json> [--url <base>] [--key-env STEWARD_CONSOLE_KEY] [--json <file|->]
 *                      [--junit <file>] [--junit-detail full|none] [--allow-unreachable]
 *
 *  Exit codes (pytest's numbering): 0 pass or no gate · 1 gate failed · 2 no verdict (Console unreachable, refused,
 *  unsupported, mismatch) · 3 internal error · 4 usage error or unreadable/invalid results file · 5 no cases.
 *  Several suites in one file → the worst code by the order 4 > 3 > 2 > 1 > 5 > 0.
 *
 *  Every output (stderr summary, `--json`, `--junit`, annotations) is built from the fitted, redacted body (`fitBody`)
 *  and the Console's answer; none carries the key or the Console URL (`--json <file>` alone carries the run URL). */

import { parseArgs } from 'node:util';
import {
  EvalConfigError, EvalLocalError, checkRunBody, evalBaseUrl, evalReporter, fitBody, safeSuiteLabel, withCiEnv,
  type EnvLike, type EvalAnswer, type EvalPostOutcome, type EvalRunBody,
} from './evals.ts';

export const EXIT = { PASS: 0, GATE_FAILED: 1, NO_VERDICT: 2, INTERNAL: 3, USAGE: 4, NO_CASES: 5 } as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

/** 4 > 3 > 2 > 1 > 5 > 0 (D7): a usage error beats a crash beats "no verdict" beats a failed gate beats "no cases". */
const RANK: Record<ExitCode, number> = { 0: 0, 5: 1, 1: 2, 2: 3, 3: 4, 4: 5 };
export function worstExit(codes: readonly ExitCode[]): ExitCode {
  let w: ExitCode = EXIT.PASS;
  for (const c of codes) if (RANK[c] > RANK[w]) w = c;
  return w;
}

export interface EvalCliIO {
  argv: readonly string[];
  env: EnvLike;
  /** stdout: `--json -` and (outside `--json -`) GitHub workflow commands */
  out: (s: string) => void;
  /** stderr: the human summary, warnings and errors */
  err: (s: string) => void;
  readFile: (path: string) => Promise<string>;
  writeFile: (path: string, data: string) => Promise<void>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export const EVAL_CLI_USAGE = `usage: steward-eval post <results.json> [--url <console base url>] [--key-env <ENV NAME>]
                          [--json <file|->] [--junit <file>] [--junit-detail full|none] [--allow-unreachable]
  env: STEWARD_CONSOLE_URL, STEWARD_CONSOLE_KEY (or the name given to --key-env), STEWARD_EVAL_GIT_REF,
       STEWARD_EVAL_TRACE_PROJECT, STEWARD_EVAL_ALLOW_UNREACHABLE=1
  exit: 0 pass/no gate, 1 gate failed, 2 no verdict, 3 internal error, 4 usage error, 5 no cases`;

const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const MAX_FAILING_IDS = 20;

interface SuiteRun {
  suite: string;
  /** the fitted body that was (or would have been) posted */
  body?: EvalRunBody;
  bytes?: number;
  shortened?: boolean;
  redactions?: number;
  outcome?: EvalPostOutcome;
  local?: { code: string; message: string };
  exit: ExitCode;
}

/** XML 1.0 text: escape the five specials; drop C0 controls other than tab/LF/CR, U+FFFE/U+FFFF and lone
 *  surrogates (illegal in XML 1.0, D23). */
export function xmlText(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) continue;
    if (c === 0xfffe || c === 0xffff) continue;
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { out += s[i]! + s[i + 1]!; i += 1; }
      continue;
    }
    if (c >= 0xdc00 && c <= 0xdfff) continue;
    const ch = s[i]!;
    out += ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : ch === "'" ? '&apos;' : ch;
  }
  return out;
}

/** JUnit XML: one `testsuite` per eval suite, one `testcase` per case; a failing case gets a `failure` element with
 *  the metric as its message and the (redacted, fitted) detail as its text unless `detail: 'none'`. */
export function junitXml(runs: readonly SuiteRun[], detail: 'full' | 'none'): string {
  const lines: string[] = ['<?xml version="1.0" encoding="UTF-8"?>'];
  const all = runs.filter((r) => r.body !== undefined);
  const total = all.reduce((n, r) => n + r.body!.cases.length, 0);
  const failures = all.reduce((n, r) => n + r.body!.cases.filter((c) => !c.pass).length, 0);
  lines.push(`<testsuites name="steward-eval" tests="${total}" failures="${failures}">`);
  for (const r of all) {
    const b = r.body!;
    const f = b.cases.filter((c) => !c.pass).length;
    lines.push(`  <testsuite name="${xmlText(b.suite)}" tests="${b.cases.length}" failures="${f}" errors="0" skipped="0">`);
    const verdict = r.outcome?.ok ? r.outcome.answer.verdict : 'unknown';
    lines.push('    <properties>');
    lines.push(`      <property name="steward.runKey" value="${xmlText(b.runKey)}"/>`);
    lines.push(`      <property name="steward.verdict" value="${xmlText(verdict)}"/>`);
    if (b.agent !== undefined) lines.push(`      <property name="steward.agent" value="${xmlText(`${b.agent.id}${b.agent.version !== undefined ? `@${b.agent.version}` : ''}`)}"/>`);
    lines.push('    </properties>');
    for (const c of b.cases) {
      const props: string[] = [];
      if (c.traceId !== undefined) props.push(`        <property name="steward.traceId" value="${c.traceId}"/>`);
      if (c.runId !== undefined) props.push(`        <property name="steward.runId" value="${c.runId}"/>`);
      for (const [k, v] of Object.entries(c.scores ?? {})) props.push(`        <property name="score.${xmlText(k)}" value="${v}"/>`);
      const open = `    <testcase classname="${xmlText(b.suite)}" name="${xmlText(c.id)}"`;
      if (c.pass && props.length === 0) { lines.push(`${open}/>`); continue; }
      lines.push(`${open}>`);
      if (props.length > 0) lines.push('      <properties>', ...props, '      </properties>');
      if (!c.pass) {
        const msg = xmlText(c.metric ?? 'failed');
        const text = detail === 'full' && c.detail !== undefined ? xmlText(c.detail) : '';
        lines.push(text === '' ? `      <failure message="${msg}"/>` : `      <failure message="${msg}">${text}</failure>`);
      }
      lines.push('    </testcase>');
    }
    lines.push('  </testsuite>');
  }
  lines.push('</testsuites>');
  return `${lines.join('\n')}\n`;
}

/** GitHub workflow-command data escaping (`%`, CR, LF). */
const ghData = (s: string): string => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/** One log line: C0 controls (CR and LF included), DEL and C1 controls become spaces, so text the Console sends
 *  (reasons, ids) can never start a new line — a forged `::error::` / `::add-mask::` workflow command — or carry a
 *  terminal escape sequence. */
// eslint-disable-next-line no-control-regex
export const oneLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');

function failingIds(b: EvalRunBody): string {
  const ids = b.cases.filter((c) => !c.pass).map((c) => c.id);
  if (ids.length === 0) return '';
  const shown = ids.slice(0, MAX_FAILING_IDS).join(', ');
  return ids.length > MAX_FAILING_IDS ? `${shown} and ${ids.length - MAX_FAILING_IDS} more` : shown;
}

function exitFor(o: EvalPostOutcome, allowUnreachable: boolean): ExitCode {
  if (o.ok) return o.answer.verdict === 'fail' ? EXIT.GATE_FAILED : EXIT.PASS;
  if (o.code === 'EVAL_NO_CASES') return EXIT.NO_CASES;
  if (o.code === 'EVAL_DUPLICATE_CASE' || o.code === 'EVAL_TOO_LARGE' || (o.attempts === 0 && (o.code === 'EVAL_INVALID' || o.code === 'EVAL_SECRET'))) return EXIT.USAGE;
  // only network errors, timeouts, 5xx and 429 (UNREACHABLE) may be waived; a 404 from a Console without /v1/evals never is (D8, D20)
  if (o.code === 'UNREACHABLE' && allowUnreachable) return EXIT.PASS;
  return EXIT.NO_VERDICT;
}

function summary(r: SuiteRun, allowUnreachable: boolean): string[] {
  const lines: string[] = [];
  const b = r.body;
  const counts = b !== undefined ? ` (${b.cases.filter((c) => c.pass).length}/${b.cases.length} cases passed)` : '';
  if (r.local !== undefined) {
    lines.push(`steward-eval: ${r.suite || 'results'}: ${r.local.message}`);
    return lines;
  }
  const o = r.outcome!;
  if (o.ok) {
    const a = o.answer;
    const head = a.verdict === 'pass' ? 'gate passed' : a.verdict === 'fail' ? 'gate FAILED' : 'no gate set (recorded only)';
    lines.push(`steward-eval: ${a.suite}: ${head}; pass rate ${a.passRate}${counts}${a.replayed ? ' [replay of an earlier post: the first verdict stands]' : ''}`);
    for (const reason of a.reasons) lines.push(`  - ${reason}`);
    if (a.baseline !== null) lines.push(`  baseline: run ${a.baseline.runId}${a.baseline.alias !== undefined ? ` (${a.baseline.alias}${a.baseline.version !== undefined ? ` v${a.baseline.version}` : ''})` : ''}, pass rate ${a.baseline.passRate}`);
  } else {
    const waived = o.code === 'UNREACHABLE' && allowUnreachable;
    lines.push(`steward-eval: ${r.suite}: ${waived ? 'WARNING ' : ''}no verdict (${o.code}): ${o.message}${counts}${waived ? '; --allow-unreachable is set, so this suite exits 0' : ''}`);
  }
  if (b !== undefined) {
    const ids = failingIds(b);
    if (ids !== '') lines.push(`  failing cases: ${ids}`);
    if (r.shortened === true) lines.push(`  note: failing case details were shortened to fit the ${'1 MiB'} body limit`);
  }
  return lines;
}

/** Run the CLI; resolves the exit code. Throws only on a bug (the bin maps that to exit 3). */
export async function runEvalCli(io: EvalCliIO): Promise<ExitCode> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: [...io.argv],
      allowPositionals: true,
      strict: true,
      options: {
        url: { type: 'string' },
        'key-env': { type: 'string' },
        json: { type: 'string' },
        junit: { type: 'string' },
        'junit-detail': { type: 'string' },
        'allow-unreachable': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (e) {
    // parseArgs names the flag, never a value from env
    io.err(`steward-eval: ${e instanceof Error ? e.message.split('\n')[0] : 'invalid arguments'}\n${EVAL_CLI_USAGE}\n`);
    return EXIT.USAGE;
  }
  const v = parsed.values as { url?: string; 'key-env'?: string; json?: string; junit?: string; 'junit-detail'?: string; 'allow-unreachable'?: boolean; help?: boolean };
  if (v.help === true) { io.err(`${EVAL_CLI_USAGE}\n`); return EXIT.PASS; }
  const [cmd, file, ...extra] = parsed.positionals;
  if (cmd !== 'post' || file === undefined || extra.length > 0) { io.err(`${EVAL_CLI_USAGE}\n`); return EXIT.USAGE; }
  const junitDetail = v['junit-detail'] ?? 'full';
  if (junitDetail !== 'full' && junitDetail !== 'none') { io.err('steward-eval: --junit-detail must be full or none\n'); return EXIT.USAGE; }
  const keyEnv = v['key-env'] ?? 'STEWARD_CONSOLE_KEY';
  if (!ENV_NAME_RE.test(keyEnv)) { io.err('steward-eval: --key-env must be an environment variable name\n'); return EXIT.USAGE; }
  const allowUnreachable = v['allow-unreachable'] === true || io.env.STEWARD_EVAL_ALLOW_UNREACHABLE === '1' || io.env.STEWARD_EVAL_ALLOW_UNREACHABLE === 'true';
  const urlName = v.url !== undefined ? '--url' : 'STEWARD_CONSOLE_URL';
  const rawUrl = v.url ?? io.env.STEWARD_CONSOLE_URL;
  try {
    evalBaseUrl(rawUrl, urlName);
  } catch (e) {
    io.err(`steward-eval: ${e instanceof EvalConfigError ? e.message : `invalid ${urlName}`}\n`);
    return EXIT.USAGE;
  }
  const key = io.env[keyEnv];
  if (key === undefined || key.trim() === '') { io.err(`steward-eval: missing key: set ${keyEnv}\n`); return EXIT.USAGE; }

  // read + check the whole file before anything is posted: a broken file posts nothing (exit 4)
  let text: string;
  try { text = await io.readFile(file); } catch { io.err('steward-eval: cannot read the results file\n'); return EXIT.USAGE; }
  let rawRuns: unknown[];
  try {
    const o = JSON.parse(text) as { stewardEvalResults?: unknown; runs?: unknown } | null;
    if (typeof o !== 'object' || o === null || o.stewardEvalResults !== 1 || !Array.isArray(o.runs)) throw new Error('shape');
    rawRuns = o.runs;
  } catch {
    io.err('steward-eval: the results file is not a steward eval results file (write it with writeResults)\n');
    return EXIT.USAGE;
  }
  if (rawRuns.length === 0) { io.err('steward-eval: the results hold no cases\n'); return EXIT.NO_CASES; }

  const runs: SuiteRun[] = [];
  const suites = new Set<string>();
  for (const [i, raw] of rawRuns.entries()) {
    const r = raw as EvalRunBody;
    const suite = safeSuiteLabel((raw as { suite?: unknown } | null)?.suite) ?? `runs[${i}]`;
    try {
      checkRunBody(r, `runs[${i}]`);
      if (suites.has(r.suite)) throw new EvalLocalError('EVAL_INVALID', `runs[${i}].suite repeats an earlier run's suite; one run per suite per file`);
      suites.add(r.suite);
      const f = fitBody(withCiEnv(r, io.env));
      runs.push({ suite: r.suite, body: f.body, bytes: f.bytes, shortened: f.shortened, redactions: f.redactions, exit: EXIT.PASS });
    } catch (e) {
      if (!(e instanceof EvalLocalError)) throw e;
      runs.push({ suite, local: { code: e.code, message: e.message }, exit: e.code === 'EVAL_NO_CASES' ? EXIT.NO_CASES : EXIT.USAGE });
    }
  }
  if (runs.some((r) => r.exit === EXIT.USAGE)) {
    for (const r of runs) if (r.local !== undefined) for (const l of summary(r, allowUnreachable)) io.err(`${oneLine(l)}\n`);
    io.err('steward-eval: nothing was posted\n');
    return EXIT.USAGE;
  }

  // D26: warn BEFORE posting when the results carry no agent (a gate's baseline rule cannot resolve without one)
  for (const r of runs) {
    if (r.body !== undefined && r.body.agent === undefined) io.err(`steward-eval: ${r.suite}: note: the results carry no agent, so a gate with a baseline rule cannot resolve its baseline\n`);
  }

  const reporter = evalReporter({
    url: rawUrl!,
    key,
    ...(io.fetchImpl !== undefined ? { fetchImpl: io.fetchImpl } : {}),
    ...(io.sleep !== undefined ? { sleep: io.sleep } : {}),
    log: (l) => io.err(`${oneLine(l)}\n`),
  });
  for (const r of runs) {
    if (r.body === undefined) continue;
    r.outcome = await reporter.postRun(r.body);
    r.exit = exitFor(r.outcome, allowUnreachable);
  }
  const exit = worstExit(runs.map((r) => r.exit));

  // every summary line passes oneLine(): Console text (reasons, ids, details) can never forge a new log line
  for (const r of runs) for (const l of summary(r, allowUnreachable)) io.err(`${oneLine(l)}\n`);

  // GitHub annotations: only inside Actions, one per failed rule, reason lines only (numbers and case ids)
  if (io.env.GITHUB_ACTIONS === 'true') {
    const emit = v.json === '-' ? io.err : io.out;
    for (const r of runs) {
      if (r.outcome?.ok === true && r.outcome.answer.verdict === 'fail') {
        const reasons = r.outcome.answer.reasons.length > 0 ? r.outcome.answer.reasons : ['the gate failed'];
        for (const reason of reasons) emit(`::error title=Eval gate failed::${ghData(oneLine(`${r.suite}: ${reason}`))}\n`);
      }
    }
  }

  let outExit: ExitCode = exit;
  if (v.junit !== undefined) {
    try { await io.writeFile(v.junit, junitXml(runs, junitDetail)); } catch { io.err('steward-eval: cannot write the --junit file\n'); outExit = worstExit([outExit, EXIT.USAGE]); }
  }
  if (v.json !== undefined) {
    const toFile = v.json !== '-';
    const doc = {
      exitCode: outExit,
      runs: runs.map((r) => ({
        suite: r.suite,
        exitCode: r.exit,
        ...(r.body !== undefined ? { runKey: r.body.runKey, local: { cases: r.body.cases.length, passed: r.body.cases.filter((c) => c.pass).length, failing: r.body.cases.filter((c) => !c.pass).map((c) => c.id), bytes: r.bytes, shortened: r.shortened, redactions: r.redactions } } : {}),
        ...(r.local !== undefined ? { error: r.local } : {}),
        ...(r.outcome !== undefined && !r.outcome.ok ? { error: { code: r.outcome.code, message: r.outcome.message, ...(r.outcome.status !== undefined ? { status: r.outcome.status } : {}) } } : {}),
        ...(r.outcome?.ok === true ? { answer: answerFor(r.outcome.answer, toFile) } : {}),
      })),
    };
    const json = `${JSON.stringify(doc, null, 2)}\n`;
    if (toFile) {
      try { await io.writeFile(v.json, json); } catch { io.err('steward-eval: cannot write the --json file\n'); outExit = worstExit([outExit, EXIT.USAGE]); }
    } else {
      io.out(json);
    }
  }
  return outExit;
}

/** `url` reveals the Console host and project: kept only in a `--json` FILE, never on stdout (D23). */
function answerFor(a: EvalAnswer, toFile: boolean): EvalAnswer | Omit<EvalAnswer, 'url'> {
  if (toFile) return a;
  const { url: _u, ...rest } = a;
  return rest;
}
