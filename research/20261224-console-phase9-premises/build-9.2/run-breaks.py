#!/usr/bin/env python3
"""Break round runner (stage 9.2, chunk E). Usage, from console/server:
     STEWARD_TEST_PG=… python3 <this file> <mutations.json> <results.json> [id …]
For each mutation: back the file up, check the find text occurs exactly once, apply, run its test files with vitest
(--maxWorkers=2, timeout = 3 × the normal run, a timeout counts as red by hang), restore in `finally`, check the
restored file's SHA-256 equals the original. Red = vitest exit status ≠ 0 (failed tests OR failed files)."""
import hashlib, json, os, subprocess, sys, time

muts = json.load(open(sys.argv[1]))
out_path = sys.argv[2]
only = set(sys.argv[3:])
results = json.load(open(out_path)) if os.path.exists(out_path) else {}
for m in muts:
    if only and m['id'] not in only:
        continue
    f = m['file']
    orig = open(f, 'rb').read()
    h0 = hashlib.sha256(orig).hexdigest()
    text = orig.decode('utf8')
    n = text.count(m['find'])
    if n != 1:
        results[m['id']] = {'verdict': 'anchor', 'count': n}
        print(m['id'], 'ANCHOR', n, flush=True)
        continue
    t0 = time.time()
    try:
        open(f, 'w').write(text.replace(m['find'], m['replace']))
        files = [f"test/{t}.test.ts" for t in m['tests']]
        try:
            r = subprocess.run(['npx', 'vitest', 'run', *files, '--maxWorkers=2'], capture_output=True, text=True, timeout=m.get('timeout', 180))
            red = r.returncode != 0
            tail = [l for l in (r.stdout + r.stderr).splitlines() if 'Tests ' in l or 'Test Files' in l][-2:]
            verdict = 'red' if red else 'GREEN'
        except subprocess.TimeoutExpired:
            verdict, tail = 'red (hang)', []
    finally:
        open(f, 'wb').write(orig)
        assert hashlib.sha256(open(f, 'rb').read()).hexdigest() == h0, f'restore failed for {f}'
    results[m['id']] = {'verdict': verdict, 'tests': m['tests'], 'seconds': round(time.time() - t0), 'summary': tail}
    json.dump(results, open(out_path, 'w'), indent=1)
    print(m['id'], verdict, ' | '.join(tail), flush=True)
