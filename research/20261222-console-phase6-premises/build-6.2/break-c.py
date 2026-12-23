"""Chunk C spot breaks for stage 6.2 (the full break round is chunk E). Same runner as break-b.py: exact-one-match
replacements, covering files only, restore in `finally` with a hash check. Results to break-c.json."""
import hashlib, json, os, re, subprocess, sys

ROOT = sys.argv[1]  # console/server
OUT = sys.argv[2]
FILES = 'test/approvals-api.test.ts test/roles-matrix.test.ts'
A = 'src/approvals/routes-api.ts'
M = [
  ('history filtered on decided_at only (unread expired rows missing)', [(A, "WHERE project_id = $1 AND (state <> 'pending' OR expires_at <= now())", "WHERE project_id = $1 AND decided_at IS NOT NULL")]),
  ('decision UPDATE without state = pending', [(A, "WHERE id = $1 AND project_id = $2 AND state = 'pending' AND expires_at > now()\n            AND ($3", "WHERE id = $1 AND project_id = $2 AND expires_at > now()\n            AND ($3")]),
  ('decision without expires_at > now() (p6 1b)', [(A, "AND state = 'pending' AND expires_at > now()\n            AND ($3", "AND state = 'pending'\n            AND ($3")]),
  ('wake before the commit', [(A, "      if (!r.rows[0]) return null;\n      const row = toRow(r.rows[0]);", "      if (!r.rows[0]) return null;\n      ctx.waiters.wake(projectId, id); await new Promise((res) => setTimeout(res, 50));\n      const row = toRow(r.rows[0]);")]),
  ('edit allowed on redacted or cut args', [
    (A, "if (b.decision === 'edit' && cur.row.state === 'pending' && !editable(cur.row)) {", "if (false && b.decision === 'edit' && cur.row.state === 'pending' && !editable(cur.row)) {"),
    (A, "AND ($3 <> 'edited' OR (args_redactions = 0 AND NOT args_truncated))", "AND true")]),
  ('edited args not checked for secrets', [(A, "if (redactText(text,", "if (false && redactText(text,")]),
  ('edited args sent to SQL unchecked for U+0000 / lone surrogates', [(A, "if (bad !== null) throw", "if (false && bad !== null) throw")]),
  ('publisher ignores readable() for the approvals event', [('src/live/publisher.ts', "      if (!s.stream.readable(projectId)) continue;\n      s.approvals.add(projectId);", "      s.approvals.add(projectId);")]),
  ('trace read without the approvals join', [('src/read/trace.ts', "        ...(approvals.has(s.span_id) ? { approval: approvals.get(s.span_id)! } : {}),\n", "")]),
  ('approvals queried once per tool span', [
    ('src/read/trace.ts', "  if (toolIds.length) {\n    const a = await db.query", "  for (const one of toolIds) {\n    const a = await db.query"),
    ('src/read/trace.ts', "[projectId, toolIds]);", "[projectId, [one]]);")]),
  ('appGone from last_polled_at alone', [(A, "appGone(ctx.waiters.isParked(projectId, x.id), ", "appGone(false, ")]),
  ('members may decide', [(A, "{ config: { role: 'admin' } }, async (req) => {\n    const actor", "{ config: { role: 'member' } }, async (req) => {\n    const actor")]),
  ('a repeat by the same admin answers 409', [(A, "if (r.state === state && sameActor(r, actor)", "if (false && r.state === state && sameActor(r, actor)")]),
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
