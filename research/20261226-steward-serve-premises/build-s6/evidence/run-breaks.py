import hashlib, json, os, re, subprocess, sys, time
W='<worktree>'
S='<scratch>'
env=dict(os.environ, PATH='<local> TMPDIR=S+'/tmp', NO_COLOR='1')
env.pop('CI', None)
# id: (description, file, [(old, new)], test file(s), cwd)
M = json.load(open(sys.argv[1]))
only = sys.argv[2:]
for m in M:
    if only and m['id'] not in only: continue
    saved = {}
    try:
        for f, a, b in m['edits']:
            p = os.path.join(W, f)
            if p not in saved: saved[p] = open(p).read()
            s = open(p).read(); assert s.count(a) >= 1, (m['id'], f, a[:60]); s = s.replace(a, b, 1) if not m.get('all') else s.replace(a, b)
            open(p, 'w').write(s)
        r = subprocess.run(['npx', 'vitest', 'run', *m['tests'], '--maxWorkers=2'], cwd=os.path.join(W, m.get('cwd', '.')), env=env, capture_output=True, text=True, timeout=300)
        out = r.stdout + r.stderr
        t = re.search(r'Tests\s+(.*)', out)
        fails = [l.strip()[:140] for l in out.splitlines() if l.strip().startswith('×')][:3]
        res = {'id': m['id'], 'mutation': m['desc'], 'red': r.returncode != 0, 'tests': t.group(1).strip() if t else '?', 'failing': fails}
    finally:
        for p, s in saved.items(): open(p, 'w').write(s)
        for p, s in saved.items(): assert open(p).read() == s
    print(json.dumps(res), flush=True)
    open(S + '/breaks.jsonl', 'a').write(json.dumps(res) + '\n')
