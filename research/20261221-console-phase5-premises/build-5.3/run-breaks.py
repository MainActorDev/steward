#!/usr/bin/env python3
"""Stage 5.3 break round runner (resumable), after build-5.2/run-breaks.py.

For each entry of mutations.json not yet in break-results.json:
  (a) save the target file's sha256 and bytes in .inflight.json (a killed run is restored on the next start);
  (b) apply the replacement, asserting exactly one match;
  (c) run only the entry's covering test files with vitest in their package (console/server or console/web), under
      `timeout` (default 300 s; a timeout counts as "red by hang");
  (d) restore in `finally` and assert the hash matches;
  (e) append {id, red, reason, seconds} to break-results.json at once.
Red = failed tests OR failed files OR a non-zero exit OR a timeout.

Run: python3 run-breaks.py [--only ID ...] [--timeout S]. Server entries need STEWARD_TEST_PG; Node on PATH.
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
MUTATIONS = HERE / 'mutations.json'
RESULTS = HERE / 'break-results.json'
INFLIGHT = HERE / '.inflight.json'


def load(p, default):
    return json.loads(p.read_text()) if p.exists() else default


def save(p, v):
    p.write_text(json.dumps(v, indent=2, ensure_ascii=False) + '\n')


def sha(b):
    return hashlib.sha256(b).hexdigest()


def restore_inflight():
    if not INFLIGHT.exists():
        return
    f = json.loads(INFLIGHT.read_text())
    path = ROOT / f['file']
    path.write_bytes(bytes.fromhex(f['bytes']))
    assert sha(path.read_bytes()) == f['sha256'], f'restore of {path} failed the hash check'
    INFLIGHT.unlink()
    print(f"restored {f['file']} left mutated by an interrupted run ({f['id']})", flush=True)


def run_tests(tests, timeout_s):
    pkg = 'console/server' if tests[0].startswith('console/server/') else 'console/web'
    files = [t[len(pkg) + 1:] for t in tests]
    env = {**os.environ, 'NO_COLOR': '1', 'CI': 'true'}
    t0 = time.monotonic()
    try:
        p = subprocess.run(['timeout', str(int(timeout_s)), 'npx', 'vitest', 'run', *files], cwd=ROOT / pkg, env=env,
                           capture_output=True, text=True, timeout=timeout_s + 30)
        out, code = p.stdout + p.stderr, p.returncode
    except subprocess.TimeoutExpired:
        out, code = '', 124
    secs = round(time.monotonic() - t0, 1)
    ft = re.search(r'Tests\s+(\d+) failed', out)
    ff = re.search(r'Test Files\s+(\d+) failed', out)
    skipped = re.search(r'(\d+) skipped', out)
    return code, out, secs, int(ft.group(1)) if ft else 0, int(ff.group(1)) if ff else 0, int(skipped.group(1)) if skipped else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', nargs='*')
    ap.add_argument('--timeout', type=int, default=300)
    a = ap.parse_args()
    restore_inflight()
    muts = load(MUTATIONS, {})['mutations']
    results = load(RESULTS, [])
    done = {r['id'] for r in results}
    for m in muts:
        if a.only and m['id'] not in a.only:
            continue
        if not a.only and m['id'] in done:
            continue
        path = ROOT / m['file']
        orig = path.read_bytes()
        h = sha(orig)
        text = orig.decode()
        assert text.count(m['find']) == 1, f"{m['id']}: find matches {text.count(m['find'])} times"
        save(INFLIGHT, {'id': m['id'], 'file': m['file'], 'sha256': h, 'bytes': orig.hex()})
        try:
            path.write_text(text.replace(m['find'], m['replace']))
            code, out, secs, ft, ff, sk = run_tests(m['tests'], a.timeout)
        finally:
            path.write_bytes(orig)
            assert sha(path.read_bytes()) == h, f"{m['id']}: restore failed the hash check"
            INFLIGHT.unlink()
        red = code != 0 or ft > 0 or ff > 0
        reason = 'timeout (red by hang)' if code == 124 else f'{ft} failed tests, {ff} failed files, exit {code}' + (f', {sk} skipped' if sk else '')
        results = [r for r in results if r['id'] != m['id']] + [{'id': m['id'], 'red': red, 'reason': reason, 'seconds': secs}]
        save(RESULTS, results)
        print(f"{m['id']}: {'RED' if red else 'GREEN'} ({reason}, {secs} s)", flush=True)


if __name__ == '__main__':
    main()
