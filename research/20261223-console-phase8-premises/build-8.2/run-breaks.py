#!/usr/bin/env python3
"""Stage 8.2 break round runner (the 7.2 runner; vitest with --maxWorkers=2).

Red counts only when one of the entry's `expect` names is among the failing tests (a NAMED test); a failure of
other tests only is recorded as `red: false, other: [...]` (a finding: the named test does not see the break).
Every `find` is checked to match once before any file is touched. Pass STEWARD_TEST_PG_LOG through for the PG-log legs.

For each entry of mutations.json not yet in break-results.json:
  (a) save every target file's bytes and sha256 in .inflight.json (a killed run is restored on the next start);
  (b) apply the edits in order, asserting exactly one match each;
  (c) run only the entry's covering test files under `timeout` = max(90 s, 3 x that set's clean run, measured once
      and cached in break-baselines.json);
  (d) restore in `finally` and assert every hash matches;
  (e) append {id, red, reason, seconds, files, failing} to break-results.json at once.
Red = failed tests OR failed files OR a non-zero exit OR a timeout ("red by hang").

    python3 run-breaks.py [--only ID ...]
Needs STEWARD_TEST_PG; Node on PATH.
"""

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
SERVER = ROOT / 'console' / 'server'
MUTATIONS = HERE / 'mutations.json'
RESULTS = HERE / 'break-results.json'
BASELINES = HERE / 'break-baselines.json'
INFLIGHT = HERE / '.inflight.json'


def load(p, default):
    return json.loads(p.read_text()) if p.exists() else default


def save(p, v):
    p.write_text(json.dumps(v, indent=1, ensure_ascii=False) + '\n')


def sha(b):
    return hashlib.sha256(b).hexdigest()


def restore(files):
    for f, (h, hexbytes) in files.items():
        p = ROOT / f
        p.write_bytes(bytes.fromhex(hexbytes))
        assert sha(p.read_bytes()) == h, f'restore of {f} failed the hash check'


def run_tests(files, timeout_s):
    env = {**os.environ, 'NO_COLOR': '1', 'CI': 'true'}
    t0 = time.monotonic()
    try:
        p = subprocess.run(['timeout', str(int(timeout_s)), 'npx', 'vitest', 'run', '--maxWorkers=2', *files], cwd=SERVER, env=env,
                           capture_output=True, text=True, timeout=timeout_s + 30)
        out, code = p.stdout + p.stderr, p.returncode
    except subprocess.TimeoutExpired as e:
        out, code = (e.stdout or b'').decode() if isinstance(e.stdout, bytes) else (e.stdout or ''), 124
    secs = round(time.monotonic() - t0, 1)
    ft = re.search(r'Tests\s+(\d+) failed', out)
    ff = re.search(r'Test Files\s+(\d+) failed', out)
    return code, out, secs, (int(ft.group(1)) if ft else 0), (int(ff.group(1)) if ff else 0)


def baseline(files, baselines):
    key = ' '.join(files)
    if key not in baselines:
        code, out, secs, _, _ = run_tests(files, 600)
        if code != 0:
            print(out[-3000:])
            raise SystemExit(f'the clean run of {key} is not green (exit {code}); fix that before breaking it')
        baselines[key] = secs
        save(BASELINES, baselines)
    return baselines[key]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', nargs='*')
    a = ap.parse_args()
    if not os.environ.get('STEWARD_TEST_PG'):
        raise SystemExit('STEWARD_TEST_PG is required')
    if INFLIGHT.exists():
        f = json.loads(INFLIGHT.read_text())
        restore(f['files'])
        INFLIGHT.unlink()
        print(f"restored files left mutated by an interrupted run ({f['id']})", flush=True)
    muts = json.loads(MUTATIONS.read_text())['mutations']
    results = load(RESULTS, [])
    baselines = load(BASELINES, {})
    done = {r['id'] for r in results}
    todo = [m for m in muts if (a.only and m['id'] in a.only) or (not a.only and m['id'] not in done)]
    for m in todo:  # dry check: every find matches exactly once before any file is touched
        for ed in m['edits']:
            n = (ROOT / ed['file']).read_text().count(ed['find'])
            assert n == 1 or sum(1 for e in m['edits'] if e['file'] == ed['file']) > 1, f"{m['id']}: find matches {n} times in {ed['file']}"
    for m in todo:
        files = sorted(set(m['tests']))
        base = baseline(files, baselines)
        limit = max(90, 3 * base)
        saved = {}
        for ed in m['edits']:
            if ed['file'] not in saved:
                b = (ROOT / ed['file']).read_bytes()
                saved[ed['file']] = (sha(b), b.hex())
        save(INFLIGHT, {'id': m['id'], 'files': saved})
        try:
            texts = {f: bytes.fromhex(hx).decode('utf8') for f, (_, hx) in saved.items()}
            for ed in m['edits']:
                n = texts[ed['file']].count(ed['find'])
                assert n == 1, f"{m['id']}: find matches {n} times in {ed['file']}"
                texts[ed['file']] = texts[ed['file']].replace(ed['find'], ed['replace'])
            for f, t in texts.items():
                (ROOT / f).write_text(t)
            code, out, secs, ft, ff = run_tests(files, limit)
        finally:
            restore(saved)
            INFLIGHT.unlink()
        if code == 124:
            red, reason = True, f'red by hang (timeout {int(limit)} s)'
        elif ft or ff:
            red, reason = True, f'{ft} failed tests, {ff} failed files'
        elif code != 0:
            red, reason = True, f'exit {code} without a failure count'
        else:
            red, reason = False, 'green: every covering test passed'
        failing = sorted({x.strip()[:220] for x in re.findall(r'FAIL\s+(test/\S+ > [^\n]+)', out)})
        named = [f for f in failing if any(e in f for e in m['expect'])]
        if red and code != 124 and not named:
            red, reason = False, f'{reason}, but none of the expected tests ({", ".join(m["expect"])}) failed'
        results.append({'id': m['id'], 'name': m['name'], 'dw': m['dw'], 'red': red, 'reason': reason, 'seconds': secs, 'files': files,
                        'named': named[:4], 'other': [f for f in failing if f not in named][:4]})
        save(RESULTS, results)
        print(f"{m['id']:>4} {'RED  ' if red else 'GREEN'} {secs:>6}s  {reason}  {m['name']}", flush=True)
    latest = {r['id']: r for r in results}
    rs = list(latest.values())
    print(f"done: {sum(1 for r in rs if r['red'])}/{len(rs)} red (latest result per entry) of {len(muts)} entries", flush=True)


if __name__ == '__main__':
    sys.exit(main())
