#!/usr/bin/env python3
"""Stage 8.3 break round: writes mutations.json (plan §13b stage-8.3 deliberate breaks + the owner's additions).
Each entry: id, name, edits [(file, find, replace)] (each `find` must match once), pkg ('web' vitest or 'e2e' Playwright
on the built app), tests (the covering files), expect (NAMED tests: red only when one of them is among the failures)."""
import json
from pathlib import Path

W = 'console/web/'
M = []


def m(i, name, edits, tests, expect, pkg='web', grep=None):
    M.append({'id': i, 'name': name, 'pkg': pkg, 'grep': grep, 'edits': [{'file': f, 'find': a, 'replace': b} for f, a, b in edits],
              'tests': tests, 'expect': expect})


# plan §13b's five
m('W1', 'gate and delete buttons shown to members (suite page)',
  [(W + 'src/pages/EvalSuitePage.vue', "const isAdmin = computed(() => props.me.actor.role === 'admin');", "const isAdmin = computed(() => props.me.actor.role !== 'nobody');")],
  ['src/components/evalSuite.test.ts'], ['member: the note and no admin buttons'])
m('W2', 'trend points ordered by id, not time',
  [(W + 'src/evalTrend.ts', "const sorted = [...points].sort((a, b) => (a.receivedAt === b.receivedAt ? (a.runId < b.runId ? -1 : 1) : a.receivedAt < b.receivedAt ? -1 : 1));",
    "const sorted = [...points].sort((a, b) => (a.runId < b.runId ? -1 : 1));")],
  ['src/evalTrend.test.ts'], ['marks run oldest → newest by time'])
m('W3', '"run not stored" still clickable',
  [(W + 'src/evals.ts', "  if (!c.runStored || traceProject === null) return { kind: 'notstored' };", "  if (traceProject === null) return { kind: 'notstored' };")],
  ['src/components/evalRun.test.ts', 'src/evals.test.ts'], ['Trace cells'])
m('W4', 'failing-first order reversed on the run page',
  [(W + 'src/pages/EvalRunPage.vue', '<tr v-for="c in cases" :key="c.id"', '<tr v-for="c in [...cases].reverse()" :key="c.id"')],
  ['src/components/evalRun.test.ts'], ['cases: filter counts'])
m('W5', 'audit label missing (eval_gate_changed shown raw)',
  [(W + 'src/audit.ts', "eval_gate_changed: 'Changed a gate', ", '')],
  ['src/components/evalsReleased2.test.ts', 'src/audit.test.ts'], ['words, the drawn gate summaries'])
# the owner's additions (8.3)
m('W6', 'If-Match sends *',
  [(W + 'src/api/queries.ts', "export const gateHeaders = (pre: GatePrecondition): Record<string, string> => ({ 'if-match': `\"${pre.etag}\"` });",
    "export const gateHeaders = (_pre: GatePrecondition): Record<string, string> => ({ 'if-match': '*' });")],
  ['src/evals.test.ts', 'src/components/gateDialog.test.ts'], ['sends If-Match', 'never *', 'THEIR ETag'])
m('W7', 'evalRuns text ignores the state (always "hidden")',
  [(W + 'src/evals.ts', "  return h.included ? `including ${evalRunsCount(h)} ${w}` : `${evalRunsCount(h)} ${w} hidden`;", "  return `${evalRunsCount(h)} ${w} hidden`;")],
  ['src/components/evalsReleased.test.ts', 'src/evals.test.ts'], ['including N eval runs', 'including'])
m('W8', 'keys table with Scope overflows at 1280 (health cell unbounded, Created by on one line)',
  [(W + 'src/styles/app.css', '  [data-table="keys"] td.c-health { max-width: 150px; white-space: normal; }\n', ''),
   (W + 'src/styles/app.css', '  [data-table="keys"] td.c-created { white-space: normal; max-width: 112px; }\n', '')],
  ['e2e/fit.spec.ts'], ['tables fit their wrap at 1280: project'], pkg='e2e', grep='fit their wrap at 1280: project')
m('W9', 'the toggle lost on Older / Load more',
  [(W + 'src/pages/RunsPage.vue', "const page = (c: string | null): void => setQuery({ cursor: c, run: null });", "const page = (c: string | null): void => setQuery({ cursor: c, run: null, includeEval: null });")],
  ['src/components/evalsReleased.test.ts'], ['Older keeps it with the cursor'])
m('W10', 'evalRel leaks into the shared formatter ("just now" on every screen)',
  [(W + 'src/format.ts', "  return { text: fut ? `in ${t}` : `${t} ago`, title: abs(iso) };", "  return { text: a < 60_000 ? 'just now' : fut ? `in ${t}` : `${t} ago`, title: abs(iso) };")],
  ['src/evals.test.ts', 'src/format.test.ts'], ['rel itself still says'])

Path(__file__).with_name('mutations.json').write_text(json.dumps({'stage': '8.3', 'note': 'plan §13b stage-8.3 breaks (W1–W5) + the owner additions (W6–W10). Run by run-breaks.py; red only when an expected NAMED test fails.', 'mutations': M}, indent=1, ensure_ascii=False) + '\n')
print(len(M), 'mutations')
