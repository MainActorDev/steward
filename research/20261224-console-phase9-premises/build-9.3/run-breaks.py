#!/usr/bin/env python3
"""Break round runner (stage 9.3). Usage, from the repo root:
     STEWARD_TEST_PG=… STEWARD_TEST_PG_LOG=… python3 <this file> <mutations.json> <results.json> [id …]
For each mutation: read the file under its `cwd`, check the find text occurs exactly once, apply, run its test files
with vitest in that `cwd` (NO_COLOR, --maxWorkers=2, timeout ≈ 3 × the covering files' normal run; a timeout counts as
red by hang), restore in `finally`, and check the restored file's SHA-256 equals the original. Red = vitest exit status
≠ 0 (failed tests OR failed files)."""
import hashlib, json, os, subprocess, sys, time

muts = json.load(open(sys.argv[1]))
out_path = sys.argv[2]
only = set(sys.argv[3:])
results = json.load(open(out_path)) if os.path.exists(out_path) else {}
env = {**os.environ, 'NO_COLOR': '1'}
for m in muts:
    if only and m['id'] not in only:
        continue
    f = os.path.join(m['cwd'], m['file'])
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
        try:
            r = subprocess.run(['npx', 'vitest', 'run', *m['tests'], '--maxWorkers=2'], cwd=m['cwd'], env=env, capture_output=True, text=True, timeout=m.get('timeout', 240))
            red = r.returncode != 0
            tail = [l.strip() for l in (r.stdout + r.stderr).splitlines() if 'Tests ' in l or 'Test Files' in l][-2:]
            verdict = 'red' if red else 'GREEN'
        except subprocess.TimeoutExpired:
            verdict, tail = 'red (hang)', []
    finally:
        open(f, 'wb').write(orig)
        assert hashlib.sha256(open(f, 'rb').read()).hexdigest() == h0, f'restore failed for {f}'
    results[m['id']] = {'verdict': verdict, 'file': m['file'], 'tests': m['tests'], 'seconds': round(time.time() - t0), 'summary': tail}
    json.dump(results, open(out_path, 'w'), indent=1)
    print(m['id'], verdict, ' | '.join(tail), flush=True)
