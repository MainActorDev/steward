#!/usr/bin/env python3
"""Stage 8.3 break round runner (the 7.3 runner + the 8.2 rule: red only when a NAMED test fails).

For each entry of mutations.json not yet in break-results.json: save the target files' bytes and sha256, apply the edits
(each `find` must match exactly once), run only the covering tests — `web`: vitest in console/web (--maxWorkers=2);
`e2e`: `npm run build`, then Playwright on the built app (one worker, --no-deps, the entry's --grep) — restore in
`finally` and assert every hash, append {id, red, reason, seconds, failing} at once. Red = an `expect` name is among the
failing tests (a failure of other tests only is recorded as red: false with `other`, a finding).

    python3 run-breaks.py [--only ID ...]
Needs WEB_NODE_BIN and SERVER_NODE_BIN (Node bin dirs) and STEWARD_TEST_PG (e2e entries).
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
WEB = ROOT / 'console' / 'web'
MUT = HERE / 'mutations.json'
RES = HERE / 'break-results.json'


def sha(b):
    return hashlib.sha256(b).hexdigest()


def run(cmd, env, timeout):
    t = time.time()
    try:
        p = subprocess.run(cmd, cwd=WEB, env=env, capture_output=True, text=True, timeout=timeout)
        return p.returncode, p.stdout + p.stderr, time.time() - t, False
    except subprocess.TimeoutExpired as e:
        return -1, str(e.stdout or '') + str(e.stderr or ''), time.time() - t, True


def failing_names(out, pkg):
    if pkg == 'web':
        return sorted(set(re.findall(r'^\s*(?:FAIL|×)\s+(.*?)(?:\s+\d+ms)?$', out, re.M)))
    return sorted(set(re.findall(r'^\s+\d+\) \[[^\]]+\] › (.*?)\s*─*$', out, re.M)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', nargs='*')
    a = ap.parse_args()
    muts = json.loads(MUT.read_text())['mutations']
    res = json.loads(RES.read_text()) if RES.exists() else []
    done = {r['id'] for r in res}
    web_env = dict(os.environ, NO_COLOR='1', PATH=os.environ['WEB_NODE_BIN'] + ':' + os.environ['PATH'])
    e2e_env = dict(os.environ, NO_COLOR='1', PATH=os.environ['SERVER_NODE_BIN'] + ':' + os.environ['PATH'])
    for m in muts:
        if a.only and m['id'] not in a.only:
            continue
        if not a.only and m['id'] in done:
            continue
        files = sorted({e['file'] for e in m['edits']})
        orig = {f: (ROOT / f).read_bytes() for f in files}
        try:
            cur = {f: orig[f].decode() for f in files}
            for e in m['edits']:
                assert cur[e['file']].count(e['find']) == 1, (m['id'], e['file'], e['find'][:60])
                cur[e['file']] = cur[e['file']].replace(e['find'], e['replace'])
            for f in files:
                (ROOT / f).write_text(cur[f])
            if m['pkg'] == 'web':
                code, out, secs, hung = run(['npx', 'vitest', 'run', '--maxWorkers=2', *m['tests']], web_env, 300)
            else:
                b, bout, _, _ = run(['npm', 'run', 'build'], web_env, 300)
                assert b == 0, bout[-2000:]
                code, out, secs, hung = run(['npx', 'playwright', 'test', *m['tests'], '--no-deps', '--workers=1', '--reporter=line', '--grep', m['grep']], e2e_env, 400)
        finally:
            for f in files:
                (ROOT / f).write_bytes(orig[f])
            for f in files:
                assert sha((ROOT / f).read_bytes()) == sha(orig[f]), f
        fail = failing_names(out, m['pkg'])
        named = [n for n in fail if any(x in n for x in m['expect'])]
        r = {'id': m['id'], 'name': m['name'], 'red': bool(named), 'reason': 'red by hang' if hung else f'exit {code}, {len(fail)} failing',
             'seconds': round(secs, 1), 'named': named, 'other': [n for n in fail if n not in named]}
        res = [x for x in res if x['id'] != m['id']] + [r]
        RES.write_text(json.dumps(res, indent=1, ensure_ascii=False) + '\n')
        print(m['id'], 'RED' if r['red'] else 'GREEN', r['reason'], named[:2])
    if any(m['pkg'] == 'e2e' for m in muts):  # leave the built app as the tree builds it
        run(['npm', 'run', 'build'], web_env, 300)
    print(f"done: {sum(1 for x in res if x['red'])}/{len(res)} red")


if __name__ == '__main__':
    main()
