import re, os, sys, difflib
S = os.path.dirname(os.path.abspath(__file__))
def norm(t):
    t = re.sub(r'(rv7_d|p7)_\w+', 'DB', t)
    t = re.sub(r'[0-9a-f]{64}', 'H', t); t = re.sub(r'req-[0-9a-z-]+', 'R', t)
    t = re.sub(r'Execution Time: .*|Planning Time: .*|actual time=[\d.]+\.\.[\d.]+', '', t)
    t = re.sub(r'\d[\d,]*(\.\d+)?\s*(ms|µs|s)\b', 'T', t)
    t = re.sub(r'"[0-9a-f]{32}"', '"E"', t)
    t = re.sub(r'\b\d{13}\b', 'TS', t)
    t = re.sub(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'UUID', t)
    t = re.sub(r'\d{4}-\d\d-\d\dT[\d:.]+Z', 'ISO', t)
    return [l for l in t.splitlines() if not l.startswith('exit ')]
files = sys.argv[1:] or sorted([])
for f in files:
    a = norm(open(S + '/author-out/' + f).read()); b = norm(open(S + '/out/' + f).read())
    d = [x for x in difflib.unified_diff(a, b, lineterm='', n=0) if not x.startswith(('---', '+++', '@@'))]
    print('==', f, 'same' if not d else f'{len(d)} diff lines')
    for x in d[:14]: print('   ', x[:260])
