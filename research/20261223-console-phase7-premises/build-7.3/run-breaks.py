"""Break round for one chunk (mutations-<x>.json → break-<x>-results.json): apply each mutation (every edit must match exactly once), run only its covering test files,
restore in `finally`, hash-check. Red = failed tests OR failed files OR a timeout (red by hang). Usage:
python3 run-breaks.py <worktree> <web node bin> <server node bin> <pg url> [b|c|…]"""
import hashlib, json, os, re, subprocess, sys
root, web_node, srv_node, pg = sys.argv[1:5]
letter = sys.argv[5] if len(sys.argv) > 5 else 'e'
here = os.path.dirname(os.path.abspath(__file__))
muts = json.load(open(os.path.join(here, f'mutations-{letter}.json')))  # e: the round; e2: the re-run of its greens
results = []
for m in muts:
    files = sorted({e[0] for e in m['edits']})
    orig = {f: open(os.path.join(root, f)).read() for f in files}
    sha = {f: hashlib.sha256(orig[f].encode()).hexdigest() for f in files}
    try:
        cur = dict(orig)
        for f, a, b in m['edits']:
            assert cur[f].count(a) == 1, (m['id'], f, a)
            cur[f] = cur[f].replace(a, b)
        for f in files: open(os.path.join(root, f), 'w').write(cur[f])
        cwd = os.path.join(root, 'console', m['pkg'])
        env = dict(os.environ, NO_COLOR='1', PATH=(web_node if m['pkg'] == 'web' else srv_node) + ':' + os.environ['PATH'])
        if m['pkg'] == 'server': env['STEWARD_TEST_PG'] = pg
        try:
            p = subprocess.run(['npx', 'vitest', 'run', '--maxWorkers=2', *m['tests']], cwd=cwd, env=env, capture_output=True, text=True, timeout=240)
            out = p.stdout + p.stderr
            ft = re.search(r'Tests\s+(\d+) failed', out); ff = re.search(r'Test Files\s+(\d+) failed', out)
            red = bool(ft or ff) or p.returncode != 0
            note = (ft.group(0) if ft else '') + (' / ' + ff.group(0) if ff else '')
        except subprocess.TimeoutExpired:
            red, note = True, 'red by hang (timeout 240 s)'
    finally:
        for f in files: open(os.path.join(root, f), 'w').write(orig[f])
        for f in files: assert hashlib.sha256(open(os.path.join(root, f)).read().encode()).hexdigest() == sha[f]
    results.append({'id': m['id'], 'what': m['what'], 'red': red, 'note': note})
    print(m['id'], 'RED' if red else 'GREEN', note, flush=True)
json.dump(results, open(os.path.join(here, 'break-results.json' if letter == 'e' else f'break-{letter}-results.json'), 'w'), indent=1)
