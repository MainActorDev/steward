#!/usr/bin/env python3
"""Rewrite console/8.3-web-evals onto the folded 8.2 with git plumbing only (no checkout): every new commit gets the
original commit's tree plus the folds that now land earlier, the original author/committer/dates and message (plus a
note on what was folded in). Prints old -> new hashes. Run from the 8.3 worktree; it only writes objects and prints the
new head (the caller moves the branch)."""
import os
import subprocess
import sys

TMP_INDEX = sys.argv[1]
W = 'console/web/'


def g(*a, env=None, inp=None):
    return subprocess.run(['git', *a], check=True, capture_output=True, text=True, env=env, input=inp).stdout.strip()


def full(h):
    return g('rev-parse', h)


def blob(commit, path):
    return g('rev-parse', f'{commit}:{path}')


def write_blob(text):
    return g('hash-object', '-w', '--stdin', inp=text)


base = full('ee45052')
head = full('HEAD')
chain = g('rev-list', '--first-parent', '--reverse', f'{base}..{head}').split()
short = {full(x): x for x in ['ab2ada8', '24559e2', 'c07698d', '650dbcd', '8f74b98', '727fd0d', '4c93dc5', '4220618', 'ad64181', 'f506326',
                              'f94f4c2', 'b571a0b', '9efceed', '5b7cea2', '2bdbd77', 'f5f883a', 'c03ed75']}
S = {v: k for k, v in short.items()}
MERGE_MAP = {full('e9cae49'): full('c410d2b'), full('3f7e522'): full('34c5c9e'), full('c485451'): full('c485451'), full('3c4be24'): full('3c4be24')}
DROP = {S['ab2ada8'], S['24559e2'], S['c07698d']}
# ranges (inclusive) in first-parent order where a fold's content is added on top of the original tree
idx = {c: i for i, c in enumerate(chain)}


def between(a, b, c):
    return idx[S[a]] <= idx[c] <= idx[S[b]]


env_idx = dict(os.environ, GIT_INDEX_FILE=TMP_INDEX)
CSS = W + 'src/styles/app.css'
E8_OLD = '  .ev-c-e8 { max-width: 280px; }\n'
E8_NEW = ('  .ev-c-e8 { max-width: 220px; }\n'
          '  /* E8 beside the phase-7 E1 Last run column: the note gives up the room the extra column takes (fit at 1280) */\n'
          '  .ag-vers:has(.ev-c-e8) .ag-c-note { max-width: 190px; }\n')
AG_PNGS = [p for p in g('ls-tree', '-r', '--name-only', S['f506326'], W + 'e2e/__screenshots__/darwin/').split('\n') if '/ag-agent' in p or '/ag-version' in p]
AG_CHANGED = [p for p in g('diff', '--name-only', S['ad64181'], S['f506326'], '--', W + 'e2e/__screenshots__/darwin/').split('\n') if '/ag-' in p]
OLD_REASON = """toHaveText("pass rate 0.7 is below the gate's 0.9");"""
NEW_REASON = """toHaveText('pass rate 70% is below the minimum 90%');"""

new = {}
prev = base
log = []
for c in chain:
    if c in DROP:
        new[c] = prev
        log.append((c[:7], 'folded', prev[:7]))
        continue
    src_tree_commit = S['ab2ada8'] if c == S['650dbcd'] else c
    g('read-tree', src_tree_commit, env=env_idx)
    notes = []

    def put(path, sha):
        g('update-index', '--cacheinfo', f'100644,{sha},{path}', env=env_idx)

    def put_text(path, text):
        put(path, write_blob(text))

    if between('8f74b98', '727fd0d', c):  # 24559e2 (the keys e2e reads Scope) into the commit that added the column
        put(W + 'e2e/keys.spec.ts', blob(S['24559e2'], W + 'e2e/keys.spec.ts'))
    if between('727fd0d', 'ad64181', c):  # f506326's agents stub + E8 fit CSS into the commit that added E8
        put(W + 'e2e/fixtures/agents-screens.ts', blob(S['f506326'], W + 'e2e/fixtures/agents-screens.ts'))
        css_text = subprocess.run(['git', 'cat-file', '-p', g('ls-files', '-s', CSS, env=env_idx).split()[1]], check=True, capture_output=True, text=True).stdout
        assert css_text.count(E8_OLD) == 1, c
        put_text(CSS, css_text.replace(E8_OLD, E8_NEW))
    if c == S['ad64181']:  # the agent captures minted from the fixed stub (as f506326 re-minted them)
        for p in AG_CHANGED:
            put(p, blob(S['f506326'], p))
    if between('9efceed', 'c03ed75', c):  # c07698d (the elapsed rule scoped to runs rows) into the commit that added it
        for p in (W + 'src/components/RunRowCells.vue', CSS):
            put(p, blob(S['c07698d'], p))
    if c == S['f94f4c2']:  # the e2e reason line in the merge that brought the server's new wording
        p = W + 'e2e/evals.spec.ts'
        t = subprocess.run(['git', 'cat-file', '-p', blob(c, p)], check=True, capture_output=True, text=True).stdout
        assert t.count(OLD_REASON) == 1
        put_text(p, t.replace(OLD_REASON, NEW_REASON))
    tree = g('write-tree', env=env_idx)
    parents = g('rev-list', '--parents', '-n', '1', c).split()[1:]
    newparents = [prev] + [MERGE_MAP[p] for p in parents[1:]]
    msg = g('log', '-1', '--format=%B', c)
    if c == S['650dbcd']:
        msg += '\n\nFolded in (the web side of the merged evalRuns, so this merge type-checks on its own):\n\n' + g('log', '-1', '--format=%B', S['ab2ada8'])
    if c == S['8f74b98']:
        msg += '\n\nFolded in: ' + g('log', '-1', '--format=%B', S['24559e2'])
    if c == S['727fd0d']:
        msg += ('\n\nFolded in (from the later fit fix): the agents e2e stub answers carry lastEvals (the E8 cell threw without '
                'them), and the note column gives up the room E8 takes at 1280.')
    if c == S['ad64181']:
        msg += '\n\nThe agent captures are minted from the fixed agents stub (folded into the E8 commit).'
    if c == S['f506326']:
        msg = msg.replace('; the agents stub answers carry lastEvals', '')
    if c == S['f94f4c2']:
        msg += '\n\nFolded in: the e2e run page reads the server reason in the design\'s wording (the merged 8.2 verdict text).'
    if c == S['9efceed']:
        msg += '\n\nFolded in: ' + g('log', '-1', '--format=%B', S['c07698d'])
    fmt = g('log', '-1', '--format=%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI', c).split('\x00')
    env = dict(os.environ, GIT_AUTHOR_NAME=fmt[0], GIT_AUTHOR_EMAIL=fmt[1], GIT_AUTHOR_DATE=fmt[2], GIT_COMMITTER_NAME=fmt[3], GIT_COMMITTER_EMAIL=fmt[4], GIT_COMMITTER_DATE=fmt[5])
    args = ['commit-tree', tree]
    for p in newparents:
        args += ['-p', p]
    nc = subprocess.run(['git', *args], check=True, capture_output=True, text=True, env=env, input=msg + '\n').stdout.strip()
    new[c] = nc
    prev = nc
    log.append((c[:7], 'rewritten', nc[:7]))
for a, kind, b in log:
    print(a, kind, b)
print('NEWHEAD', prev)
print('AG_CHANGED', len(AG_CHANGED))
