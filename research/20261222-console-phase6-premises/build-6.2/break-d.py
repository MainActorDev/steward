"""Chunk D spot breaks for stage 6.2 (the full break round is chunk E). Same runner as break-b/-c: exact-one-match
replacements, covering files only, restore in `finally` with a hash check. argv: <console/server> <out.json> [name filter]."""
import hashlib, json, os, re, subprocess, sys

ROOT = sys.argv[1]
OUT = sys.argv[2]
FILES = 'test/approvals-webhook.test.ts test/approvals-api.test.ts test/webhook-api.test.ts test/migrate-0007.test.ts'
S = 'src/approvals/store.ts'
W = 'src/webhooks/routes.ts'
M = [
  ('the alert writer ignores events (the released join, p10)', [('src/budget/alerts.ts', " AND w.enabled AND 'budget' = ANY(w.events)", " AND w.enabled")]),
  ('an approval delivery queued for a {budget}-only webhook', [(S, "AND w.enabled AND 'approval' = ANY(w.events)", "AND w.enabled")]),
  ('an approval delivery queued for a disabled webhook', [(S, "ON w.project_id = a.project_id AND w.enabled AND 'approval'", "ON w.project_id = a.project_id AND 'approval'")]),
  ('a resent create queues a second delivery', [(S, "WHERE a.created AND $13::text IS NOT NULL", "WHERE $13::text IS NOT NULL")]),
  ('args in the approval.requested body', [(S, "'tool', a.tool, 'runId'", "'tool', a.tool, 'args', a.args, 'runId'")]),
  ('empty events accepted by the route (left to the CHECK)', [(W, "if (!Array.isArray(v) || v.length === 0 || v.length > 10) throw bad();", "if (!Array.isArray(v) || v.length > 10) throw bad();")]),
  ('unknown event names accepted by the route', [(W, "  for (const e of v) if (typeof e !== 'string' || !(WEBHOOK_EVENTS as readonly string[]).includes(e)) throw bad();\n", "")]),
  ('the test button filtered by events', [(W, "SELECT url_host, enabled FROM project_webhooks WHERE project_id = $1`", "SELECT url_host, enabled FROM project_webhooks WHERE project_id = $1 AND 'budget' = ANY(events)`")]),
  ('CHECK without cardinality(events) >= 1', [('migrations/0007_approvals.sql', "CHECK (cardinality(events) >= 1 AND events <@ '{budget,approval}')", "CHECK (events <@ '{budget,approval}')")]),
  ('the sender is not woken after a queued approval message', [('src/approvals/routes-v1.ts', "    if (out.deliveryId !== null) deps.wakeSender?.(); // OQ2 (c): an `approval.requested` message was queued with the row\n", "")]),
  ('saving the URL again resets the events', [(W, ": await c.query(`SELECT events FROM project_webhooks WHERE project_id = $1`, [id])", ": await c.query(`UPDATE project_webhooks SET events = '{budget}' WHERE project_id = $1 RETURNING events`, [id])")]),
  ('inbox total counts the page, not every pending row', [('src/approvals/routes-api.ts', "total: (r.rows[0] as { total?: number } | undefined)?.total ?? 0,", "total: r.rows.length,")]),
]
env = dict(os.environ, NO_COLOR='1')
only = sys.argv[3] if len(sys.argv) > 3 else None
if only:
    M = [m for m in M if only in m[0]]
results = []
for name, edits in M:
    orig = {}
    try:
        for f, a, b in edits:
            p = os.path.join(ROOT, f)
            cur = open(p).read()
            orig.setdefault(f, cur)
            assert cur.count(a) == 1, (name, f, a, cur.count(a))
            open(p, 'w').write(cur.replace(a, b))
        try:
            r = subprocess.run(f'timeout 200 npx vitest run {FILES}', shell=True, cwd=ROOT, env=env, capture_output=True, text=True, timeout=220)
            out = r.stdout + r.stderr
            ft = re.search(r'Test Files\s+(\d+) failed', out); tt = re.search(r'Tests\s+(\d+) failed', out)
            red = r.returncode != 0 and (ft is not None or tt is not None or r.returncode == 124)
            results.append({'name': name, 'exit': r.returncode, 'red': red, 'files_failed': ft.group(1) if ft else '0', 'tests_failed': tt.group(1) if tt else '0'})
        except subprocess.TimeoutExpired:
            results.append({'name': name, 'red': True, 'note': 'red by hang'})
    finally:
        for f, s in orig.items():
            p = os.path.join(ROOT, f)
            open(p, 'w').write(s)
            assert hashlib.sha256(open(p).read().encode()).hexdigest() == hashlib.sha256(s.encode()).hexdigest()
    print(json.dumps(results[-1]), flush=True)
json.dump(results, open(OUT, 'w'), indent=1)
