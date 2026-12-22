"""Chunk B spot breaks for stage 6.2 (the full break round is chunk E). Each mutation: replace (exactly one match each),
run the covering files, restore in `finally`, hash-check. Results to break-b.json next to this script."""
import hashlib, json, os, re, subprocess, sys

ROOT = sys.argv[1]  # console/server
OUT = sys.argv[2]
FILES = 'test/approvals-waiters.test.ts test/approvals-v1.test.ts'
R = 'src/approvals/routes-v1.ts'
M = [
  ('D18 registered after the first read (also: cap checked after a query)', [
    (R, "    const w = deps.waiters.park(projectId, id);\n    w.arm(waitS * 1000);",
        "    const w0 = await readApproval(deps.pool, projectId, id, { touch: true });\n    const w = deps.waiters.park(projectId, id);\n    w.arm(waitS * 1000);"),
    (R, "      const first = await readApproval(deps.pool, projectId, id, { touch: true });", "      const first = w0;")]),
  ('no preClose answer', [('src/app.ts', " waiters.endAll('shutdown'); });", " });")]),
  ('no per-project cap', [('src/approvals/waiters.ts', "    if ((this.projects.get(projectId) ?? 0) >= this.perProject) throw new ApprovalWaitsFull('project');\n", "")]),
  ('registry keyed by approval id alone', [('src/approvals/waiters.ts', "=> `${projectId}\\u0000${approvalId}`;", "=> approvalId;")]),
  ('closed client re-reads with touch', [(R, "      if (how === 'closed') return reply.code(499).send(); // nobody reads it\n", "")]),
  ('waiter not removed on close', [(R, "const onClose = (): void => { if (!reply.raw.writableFinished) w.end('closed'); };", "const onClose = (): void => undefined;")]),
  ('second poll parks beside the first', [('src/approvals/waiters.ts', "    this.byKey.get(key)?.end('superseded'); // frees its slot synchronously\n", "")]),
  ('cancel does not wake the poll', [(R, "if (r.changed) changed(projectId, id); // a cancel", "if (r.changed) changed(projectId, null); // a cancel")]),
  ('poll timer not capped at the expiry', [(R, "      w.arm(Math.min(waitS * 1000, first.row.expiresAt.getTime() - Date.now() + 50));\n", "")]),
]
env = dict(os.environ, NO_COLOR='1')
results = []
for name, edits in M:
    orig = {}
    try:
        for f, a, b in edits:
            p = os.path.join(ROOT, f)
            s = orig.get(f) or open(p).read()
            orig.setdefault(f, s)
            cur = open(p).read()
            assert cur.count(a) == 1, (name, f, a, cur.count(a))
            open(p, 'w').write(cur.replace(a, b))
        try:
            r = subprocess.run(f'timeout 150 npx vitest run {FILES}', shell=True, cwd=ROOT, env=env, capture_output=True, text=True, timeout=170)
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
