#!/usr/bin/env python3
"""Stage 5.2 break round runner (resumable).

For each entry of mutations.json not yet in break-results.json:
  (a) save the target file's sha256 (and its bytes in .inflight.json, so a killed run is restored on the next start);
  (b) apply the replacement, asserting exactly one match;
  (c) run only the entry's covering test files (`test/<name>.test.ts` tokens in `tests`) under `timeout`
      = max(60 s, 3 x that set's clean run, measured once and cached in break-baselines.json);
  (d) restore in `finally` and assert the hash matches;
  (e) append {id, red, reason, seconds} to break-results.json at once.
Red = failed tests OR failed files OR a non-zero exit OR a timeout ("red by hang").

Run from anywhere: python3 run-breaks.py [--only ID ...] [--repeat N]
Needs STEWARD_TEST_PG (and STEWARD_TEST_PG_LOG for the PG-log legs); Node on PATH.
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
ROOT = HERE.parents[2]  # the repository root
SERVER = ROOT / 'console' / 'server'
MUTATIONS = HERE / 'mutations.json'
RESULTS = HERE / 'break-results.json'
BASELINES = HERE / 'break-baselines.json'
INFLIGHT = HERE / '.inflight.json'
TEST_RE = re.compile(r'test/[\w.-]+\.test\.ts')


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


def run_tests(files, timeout_s):
    env = {**os.environ, 'NO_COLOR': '1', 'CI': 'true'}
    t0 = time.monotonic()
    try:
        p = subprocess.run(['timeout', str(int(timeout_s)), 'npx', 'vitest', 'run', *files], cwd=SERVER, env=env,
                           capture_output=True, text=True, timeout=timeout_s + 30)
        out, code = p.stdout + p.stderr, p.returncode
    except subprocess.TimeoutExpired as e:
        out, code = (e.stdout or b'').decode() if isinstance(e.stdout, bytes) else (e.stdout or ''), 124
    secs = round(time.monotonic() - t0, 1)
    failed_tests = re.search(r'Tests\s+(\d+) failed', out)
    failed_files = re.search(r'Test Files\s+(\d+) failed', out)
    return code, out, secs, (int(failed_tests.group(1)) if failed_tests else 0), (int(failed_files.group(1)) if failed_files else 0)


def baseline(files, baselines):
    key = ' '.join(files)
    if key not in baselines:
        code, out, secs, ft, ff = run_tests(files, 600)
        if code != 0:
            print(out[-3000:])
            raise SystemExit(f'the clean run of {key} is not green (exit {code}); fix that before breaking it')
        baselines[key] = secs
        save(BASELINES, baselines)
    return baselines[key]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--only', nargs='*')
    ap.add_argument('--repeat', type=int, default=1, help='with --only: run each entry N times, appending every run')
    a = ap.parse_args()
    if not os.environ.get('STEWARD_TEST_PG'):
        raise SystemExit('STEWARD_TEST_PG is required')
    restore_inflight()
    muts = json.loads(MUTATIONS.read_text())['mutations']
    results = load(RESULTS, [])
    baselines = load(BASELINES, {})
    done = {r['id'] for r in results}
    todo = [m for m in muts if (a.only and m['id'] in a.only) or (not a.only and m['id'] not in done)]
    for m in todo:
        for _ in range(a.repeat):
            files = sorted(set(TEST_RE.findall(' '.join(m['tests']))))
            if 'find' not in m or not files:
                results.append({'id': m['id'], 'red': None, 'reason': 'not runnable: no find/replace or no covering test file', 'seconds': 0})
                save(RESULTS, results)
                continue
            base = baseline(files, baselines)
            limit = max(60, 3 * base)
            path = ROOT / m['file']
            orig = path.read_bytes()
            h = sha(orig)
            text = orig.decode('utf8')
            assert text.count(m['find']) == 1, f"{m['id']}: find matches {text.count(m['find'])} times"
            save(INFLIGHT, {'id': m['id'], 'file': m['file'], 'sha256': h, 'bytes': orig.hex()})
            try:
                path.write_text(text.replace(m['find'], m['replace']))
                code, out, secs, ft, ff = run_tests(files, limit)
            finally:
                path.write_bytes(orig)
                assert sha(path.read_bytes()) == h, f"{m['id']}: restore failed the hash check"
                INFLIGHT.unlink()
            if code == 124:
                red, reason = True, f'red by hang (timeout {int(limit)} s)'
            elif ft or ff:
                red, reason = True, f'{ft} failed tests, {ff} failed files'
            elif code != 0:
                red, reason = True, f'exit {code} without a failure count'
            else:
                red, reason = False, 'green: every covering test passed'
            results.append({'id': m['id'], 'red': red, 'reason': reason, 'seconds': secs, 'files': files,
                            'failing': [x.strip()[:200] for x in re.findall(r'FAIL\s+(test/\S+ > [^\n]+)', out)][:3]})
            save(RESULTS, results)
            print(f"{m['id']:>4} {'RED  ' if red else 'GREEN'} {secs:>6}s  {reason}  ({', '.join(files)})", flush=True)
    latest = {r['id']: r for r in results}  # a re-run after a test fix supersedes the earlier result
    rs = [r for r in latest.values() if r['red'] is not None]
    print(f"done: {sum(1 for r in rs if r['red'])}/{len(rs)} red (latest result per entry), {len(results)} results for {len(muts)} entries", flush=True)


if __name__ == '__main__':
    sys.exit(main())
