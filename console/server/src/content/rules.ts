/** Project redaction rules (phase-4 plan K13, D20): `[{ name, pattern, flags }]`, at most 50; `name`
 *  `^[a-z0-9][a-z0-9_-]{0,63}$`, unique; `pattern` 1–512 characters; `flags` `''` or `'i'` (compiled with `gu` added).
 *  Saving checks every rule on the RULE-CHECK worker (never the redaction pool, so a slow rule being saved cannot delay
 *  any project's content): it compiles (`RULE_INVALID` with the engine's message), must not match the empty string
 *  (`RULE_MATCHES_EMPTY`), and must run over a fixed adversarial self-test set within 200 ms (`RULE_TOO_SLOW`; the
 *  main thread terminates a worker stuck past the limit). Patterns are not secret: members see them, the audit log
 *  keeps them (D20). */

import { Worker } from 'node:worker_threads';
import { z } from 'zod';
import { HttpProblem } from '../http/problem.ts';
import type { RuleCheck, WireRule } from './redact.ts';

export const MAX_RULES = 50;
export const RULE_CHECK_LIMIT_MS = 200;
export const RULE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export const RuleSchema = z.object({
  name: z.string().regex(RULE_NAME_RE, 'must be lower-case letters, digits, _ or - (max 64)'),
  pattern: z.string().min(1).max(512),
  flags: z.enum(['', 'i']).default(''),
}).strict();
export const RulesBody = z.object({ rules: z.array(z.unknown()) }).strict();

/** the shape checks (before any worker): count, each rule's fields, unique names */
export function parseRules(body: unknown): WireRule[] {
  const b = RulesBody.safeParse(body);
  if (!b.success) throw new HttpProblem(400, 'INVALID_REQUEST', 'the body must be { rules: [{ name, pattern, flags }] }');
  if (b.data.rules.length > MAX_RULES) throw new HttpProblem(400, 'TOO_MANY_RULES', `at most ${MAX_RULES} rules per project`);
  const out: WireRule[] = [];
  const names = new Set<string>();
  b.data.rules.forEach((raw, i) => {
    const r = RuleSchema.safeParse(raw);
    if (!r.success) throw new HttpProblem(400, 'RULE_INVALID', `rules[${i}]: ${r.error.issues.map((x) => `${x.path.join('.') || 'rule'} ${x.message}`).join('; ')}`);
    if (names.has(r.data.name)) throw new HttpProblem(400, 'RULE_INVALID', `rules[${i}]: the name "${r.data.name}" is used twice`);
    names.add(r.data.name);
    out.push({ name: r.data.name, pattern: r.data.pattern, flags: r.data.flags });
  });
  return out;
}

const WORKER_FILE = new URL('./redact-worker.ts', import.meta.url);

/** The rule-check worker: one rule at a time; a rule that does not answer within the limit (+ a margin for the
 *  message round trip) is `RULE_TOO_SLOW`, and the stuck worker is replaced. */
export class RuleChecker {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private seq = 1;
  private readonly limitMs: number;
  constructor(o: { limitMs?: number } = {}) { this.limitMs = o.limitMs ?? RULE_CHECK_LIMIT_MS; }

  private boot(): Promise<void> {
    if (this.worker && this.ready) return this.ready;
    const w = new Worker(WORKER_FILE, { workerData: { progress: new SharedArrayBuffer(4) } });
    w.unref();
    this.worker = w;
    this.ready = new Promise<void>((resolve, reject) => {
      const onMsg = (m: { type: string }): void => { if (m.type === 'ready') { w.off('message', onMsg); resolve(); } };
      w.on('message', onMsg);
      w.once('error', reject);
    });
    w.once('exit', () => { if (this.worker === w) { this.worker = null; this.ready = null; } });
    return this.ready;
  }

  private checkOne(rule: WireRule): Promise<RuleCheck> {
    return this.boot().then(() => new Promise<RuleCheck>((resolve) => {
      const w = this.worker!;
      const id = this.seq++;
      const tooSlow = (): RuleCheck => ({ ok: false, code: 'RULE_TOO_SLOW', message: `rule "${rule.name}" took longer than ${this.limitMs} ms on the self-test set` });
      const timer = setTimeout(() => {
        w.off('message', onMsg);
        this.worker = null; this.ready = null;
        void w.terminate().catch(() => undefined);
        resolve(tooSlow());
      }, this.limitMs + 100);
      const onMsg = (m: { type: string; id?: number; result?: RuleCheck }): void => {
        if (m.type !== 'checked' || m.id !== id) return;
        clearTimeout(timer);
        w.off('message', onMsg);
        resolve(m.result!);
      };
      w.on('message', onMsg);
      w.postMessage({ type: 'check', id, rule, limitMs: this.limitMs });
    }));
  }

  /** "Test a rule" (4.3): the sample through the built-ins and the given rules on THIS worker (never the redaction
   *  pool); a run past the limit is RULE_TOO_SLOW and the stuck worker is replaced. The sample is never logged. */
  private redactOne(rules: readonly WireRule[], sample: string): Promise<{ text: string; redactions: number } | { code: string; message: string }> {
    return this.boot().then(() => new Promise((resolve) => {
      const w = this.worker!;
      const id = this.seq++;
      const timer = setTimeout(() => {
        w.off('message', onMsg);
        this.worker = null; this.ready = null;
        void w.terminate().catch(() => undefined);
        resolve({ code: 'RULE_TOO_SLOW', message: `the rules took longer than ${this.limitMs} ms on the sample` });
      }, this.limitMs + 100);
      const onMsg = (m: { type: string; id?: number; strings?: string[]; redactions?: number[] }): void => {
        if ((m.type !== 'done' && m.type !== 'failed') || m.id !== id) return;
        clearTimeout(timer);
        w.off('message', onMsg);
        resolve(m.type === 'done' ? { text: m.strings![0]!, redactions: m.redactions![0]! } : { code: 'RULE_INVALID', message: 'the rules could not run on the sample' });
      };
      w.on('message', onMsg);
      w.postMessage({ type: 'redact', id, rules, strings: [sample] });
    }));
  }

  /** checks the rules as a save does, then runs them over the sample; one job at a time with the checks */
  test(rules: readonly WireRule[], sample: string): Promise<{ text: string; redactions: number } | { code: string; message: string }> {
    const run = async (): Promise<{ text: string; redactions: number } | { code: string; message: string }> => {
      for (const r of rules) {
        const c = await this.checkOne(r);
        if (!c.ok) return { code: c.code, message: c.message };
      }
      return this.redactOne(rules, sample);
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  /** the first failing rule's problem, or null when every rule passes; one check at a time */
  check(rules: readonly WireRule[]): Promise<{ code: string; message: string } | null> {
    const run = async (): Promise<{ code: string; message: string } | null> => {
      for (const r of rules) {
        const c = await this.checkOne(r);
        if (!c.ok) return { code: c.code, message: c.message };
      }
      return null;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  async close(): Promise<void> {
    const w = this.worker;
    this.worker = null; this.ready = null;
    if (w) await w.terminate().catch(() => undefined);
  }
}
