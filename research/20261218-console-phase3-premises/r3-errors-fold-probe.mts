// Phase 3 plan r3, review finding M1: the Errors page rule applied to the SDK's own contract fixtures
// (contracts/events/v1/*.jsonl). Pure TypeScript, no database: the fixtures' end events become span rows, then the r2
// rule (every failed span, any kind) and the r3 rule (each failure once, at the span that failed) group them.
// Usage: node --import tsx r3-errors-fold-probe.mts <repo root> [outdir]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const repo = process.argv[2]!;
const outDir = process.argv[3] ?? 'out';
mkdirSync(outDir, { recursive: true });

interface Span { spanId: string; parentSpanId: string | null; runId: string; kind: string; name: string; status: string; errorCode: string | null }
const kindOf = (t: string) => t.split('.')[0]!;

function spansOf(file: string): Span[] {
  const out: Span[] = [];
  for (const line of readFileSync(`${repo}/contracts/events/v1/${file}`, 'utf8').split('\n').filter(Boolean)) {
    const e = JSON.parse(line);
    if (!String(e.type).endsWith('.end')) continue;
    const kind = kindOf(e.type);
    const name = kind === 'tool' ? e.tool : kind === 'model' ? (e.served?.model ?? e.requestedModel) : e.name;
    out.push({ spanId: e.spanId, parentSpanId: e.parentSpanId ?? null, runId: e.runId, kind, name, status: e.status, errorCode: e.errorCode ?? null });
  }
  return out;
}

const key = (s: Span) => `${s.kind} ${s.name} ${s.errorCode}`;
const FAILED = new Set(['error', 'denied']);

function r2(spans: Span[]): string[] {
  return spans.filter((s) => FAILED.has(s.status)).map(key);
}

function r3(spans: Span[]): string[] {
  const byId = new Map(spans.map((s) => [s.spanId, s]));
  // spans: model and tool failures, except a stop the app asked for (ABORTED: shown as the run's "aborted" status)
  const rows = spans.filter((s) => (s.kind === 'model' || s.kind === 'tool') && FAILED.has(s.status) && s.errorCode !== 'ABORTED').map(key);
  // runs and workflows: only when no span of their subtree carries the same code
  const kids = new Map<string, string[]>();
  for (const s of spans) if ((s.kind === 'run') && s.parentSpanId) {
    const parentRun = byId.get(s.parentSpanId)?.runId;
    if (parentRun && parentRun !== s.spanId) kids.set(parentRun, [...(kids.get(parentRun) ?? []), s.spanId]);
  }
  for (const r of spans.filter((s) => (s.kind === 'run' || s.kind === 'workflow') && s.status === 'error')) {
    const sub: string[] = []; const st = [r.spanId];
    while (st.length) { const id = st.pop()!; sub.push(id); st.push(...(kids.get(id) ?? [])); }
    const carried = spans.some((s) => s.spanId !== r.spanId && sub.includes(s.runId) && FAILED.has(s.status) && s.errorCode === r.errorCode);
    if (!carried && r.errorCode !== 'ABORTED') rows.push(key(r));
  }
  return rows;
}

let report = `# r3 errors fold probe (contract fixtures)\n\n| fixture | failures the SDK reports | r2 rows (every failed span) | r3 rows (each failure once) |\n|---|---|---|---|\n`;
const expected: Record<string, string> = {
  'errors.jsonl': 'one provider failure (model), one abort the app asked for, two tool failures',
  'denied.jsonl': 'two denials (one tool, one model); the second also ends its run with HOOK_DENIED',
  'spawn.jsonl': 'none',
};
for (const f of ['errors.jsonl', 'denied.jsonl', 'spawn.jsonl', 'tree.jsonl', 'priced-unpriced.jsonl', 'workflow-pause-resume.jsonl']) {
  const spans = spansOf(f);
  report += `| ${f} | ${expected[f] ?? '—'} | ${r2(spans).join('; ') || '—'} (${r2(spans).length}) | ${r3(spans).join('; ') || '—'} (${r3(spans).length}) |\n`;
}
writeFileSync(`${outDir}/r3-errors-fold.md`, report);
console.log(report);
