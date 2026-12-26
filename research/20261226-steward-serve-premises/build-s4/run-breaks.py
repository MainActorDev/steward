#!/usr/bin/env python3
"""Deliberate-break runner: apply each mutation (exactly one match), run its covering test file, restore in finally,
check the sha256, record red/green. Usage: run-breaks.py <mutations.json> <worktree> [start] [end]"""
import hashlib, json, os, re, subprocess, sys

muts = json.load(open(sys.argv[1]))
wt = sys.argv[2]
start = int(sys.argv[3]) if len(sys.argv) > 3 else 0
end = int(sys.argv[4]) if len(sys.argv) > 4 else len(muts)
out = []
for i, m in enumerate(muts[start:end], start):
    path = os.path.join(wt, m['file'])
    orig = open(path, 'rb').read()
    h0 = hashlib.sha256(orig).hexdigest()
    s = orig.decode()
    assert s.count(m['from']) == 1, (i, m['name'], s.count(m['from']))
    try:
        open(path, 'w').write(s.replace(m['from'], m['to']))
        r = subprocess.run(f"NO_COLOR=1 timeout {m.get('timeout', 180)} npx vitest run {m['tests']} --maxWorkers=2", shell=True, cwd=os.path.join(wt, m.get('cwd', '.')),
                           capture_output=True, text=True)
        txt = r.stdout + r.stderr
        tests = re.search(r'Tests\s+(.*)', txt)
        files = re.search(r'Test Files\s+(.*)', txt)
        # a runner timeout (124) is no verdict: recorded, never counted red
        red = r.returncode not in (0, 124)
        out.append({'i': i, 'name': m['name'], 'red': red, 'tests': tests.group(1).strip() if tests else '', 'files': files.group(1).strip() if files else '', 'rc': r.returncode})
    finally:
        open(path, 'wb').write(orig)
    ok = hashlib.sha256(open(path, 'rb').read()).hexdigest() == h0
    out[-1]['restored'] = ok
    print(json.dumps(out[-1]), flush=True)
