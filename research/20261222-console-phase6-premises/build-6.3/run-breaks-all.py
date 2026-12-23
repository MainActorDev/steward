"""Stage break round: every chunk's list (mutations-b/c/d/e.json, in that order) merged into one round, written to
break-all-results.json after each mutation so an interrupted round resumes where it stopped (ids already recorded are
skipped; --fresh starts over). Each mutation: every edit must match exactly once; only its covering test files run;
the files are restored in `finally` and hash-checked. Red = failed tests OR failed files OR a timeout (red by hang).
Usage: python3 run-breaks-all.py <worktree> <web node bin> <server node bin> <pg url> [--fresh] [--only ID,ID]"""
import hashlib, json, os, re, subprocess, sys

args = [a for a in sys.argv[1:] if not a.startswith('--')]
root, web_node, srv_node, pg = args[:4]
fresh = '--fresh' in sys.argv
only = None
if '--only' in sys.argv:
    only = set(sys.argv[sys.argv.index('--only') + 1].split(','))
here = os.path.dirname(os.path.abspath(__file__))
out_path = os.path.join(here, 'break-all-results.json')

muts = []
for letter in 'bcde':
    p = os.path.join(here, f'mutations-{letter}.json')
    if os.path.exists(p):
        muts += [dict(m, chunk=letter.upper()) for m in json.load(open(p))]
ids = [m['id'] for m in muts]
assert len(ids) == len(set(ids)), 'duplicate mutation ids'

results = [] if fresh or not os.path.exists(out_path) else json.load(open(out_path))
done = {r['id'] for r in results}
if only:
    results = [r for r in results if r['id'] not in only]
    done -= only


def run(m):
    files = sorted({e[0] for e in m['edits']})
    orig = {f: open(os.path.join(root, f)).read() for f in files}
    sha = {f: hashlib.sha256(orig[f].encode()).hexdigest() for f in files}
    try:
        cur = dict(orig)
        for f, a, b in m['edits']:
            assert cur[f].count(a) == 1, (m['id'], f, a)
            cur[f] = cur[f].replace(a, b)
        for f in files:
            open(os.path.join(root, f), 'w').write(cur[f])
        cwd = os.path.join(root, 'console', m['pkg'])
        env = dict(os.environ, NO_COLOR='1', PATH=(web_node if m['pkg'] == 'web' else srv_node) + ':' + os.environ['PATH'])
        if m['pkg'] == 'server':
            env['STEWARD_TEST_PG'] = pg
        try:
            p = subprocess.run(['npx', 'vitest', 'run', *m['tests']], cwd=cwd, env=env, capture_output=True, text=True, timeout=240)
            out = p.stdout + p.stderr
            ft = re.search(r'Tests\s+(\d+) failed', out)
            ff = re.search(r'Test Files\s+(\d+) failed', out)
            red = bool(ft or ff) or p.returncode != 0
            note = (ft.group(0) if ft else '') + (' / ' + ff.group(0) if ff else '')
        except subprocess.TimeoutExpired:
            red, note = True, 'red by hang (timeout 240 s)'
    finally:
        for f in files:
            open(os.path.join(root, f), 'w').write(orig[f])
        for f in files:
            assert hashlib.sha256(open(os.path.join(root, f)).read().encode()).hexdigest() == sha[f]
    return red, note


for m in muts:
    if m['id'] in done or (only and m['id'] not in only):
        continue
    try:
        red, note = run(m)
    except AssertionError as e:  # an anchor that no longer matches: recorded, fixed in the list, re-run with --only
        red, note = None, f'STALE anchor: {e}'
    results.append({'id': m['id'], 'chunk': m['chunk'], 'what': m['what'], 'red': red, 'note': note})
    results.sort(key=lambda r: ids.index(r['id']))
    json.dump(results, open(out_path, 'w'), indent=1)
    print(m['id'], 'RED' if red else 'STALE' if red is None else 'GREEN', note, flush=True)

reds = sum(1 for r in results if r['red'])
print(f'{reds}/{len(results)} red of {len(muts)} listed', flush=True)
