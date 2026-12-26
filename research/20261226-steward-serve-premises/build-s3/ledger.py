import json, glob, os
S = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'breaks') + os.sep
tot=red=rest=0
rows=[]
for f in sorted(glob.glob(S+'breaks-*.jsonl')):
    items=[]
    for line in open(f):
        line=line.strip()
        if not line: continue
        try: items.append(json.loads(line))
        except Exception: pass
    r=sum(1 for j in items if j.get('red')); h=sum(1 for j in items if j.get('restored'))
    survivors=[j.get('name') for j in items if not j.get('red')]
    rows.append((os.path.basename(f), len(items), r, h, survivors))
    tot+=len(items); red+=r; rest+=h
for row in rows: print(row)
print('TOTAL', tot, 'red', red, 'restored', rest)
