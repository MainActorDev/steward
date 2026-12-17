#!/usr/bin/env python3
"""Steward Console design views V1-V7, drawn from the design doc's model.

Run:  python3 gen.py
Reads ../20261216T092837Z-steward-console.md and writes one HTML page per view
plus index.html beside this script.

The doc is the only source. The generator parses the Elements (E..) and
Relations (R..) tables, the View plan, the Data model table, the Security table
(threats with one or more STRIDE letters, and the trust-zone names), the
exporter's status-code bullet and the Operations table; it never retypes an ID.
The build fails (exit 1) when:
  - a drawn node, edge, table or threat ID is not in the model;
  - a view draws other elements (or tables) than the View plan lists;
  - a node name, sublabel, chip, table field or connector-label word is not
    copied from the doc; an element sits in a zone that is not its trust zone;
  - a diagram-design rule breaks: 4px grid, orthogonal connectors, label gaps,
    overlapping routes, shared ports, transit behind a box, masks under later
    nodes, text fit, budgets (9 nodes, 12 arrows, 5 lifelines, 8 ER entities).
It prints, per view, the model IDs the view leaves out (the fidelity note), and
"DOC CHECK" lines for prose/table disagreements it finds in the doc.
"""
import html as _html
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
DOC = HERE.parent / (HERE.name + '.md')
TEXT = DOC.read_text()


class BuildError(Exception):
    pass


def _hook(t, e, tb, _old=sys.excepthook):
    if t is BuildError:
        print('BUILD FAILED:', e, file=sys.stderr)
        sys.exit(1)
    _old(t, e, tb)


sys.excepthook = _hook


def check(cond, msg):
    if not cond:
        raise BuildError(msg)


def num(i):
    return int(re.sub(r'\D', '', i))


def esc(s):
    return _html.escape(s, quote=True)


def plain(s):
    return s.replace('`', '')


# ───────────────────────── model parsing ─────────────────────────

def rows(first_re, text=TEXT):
    out = []
    for ln in text.splitlines():
        if ln.startswith('|'):
            cells = [c.strip() for c in ln.strip()[1:-1].split('|')]
            if re.fullmatch(first_re, cells[0]):
                out.append(cells)
    return out


def section(start, end):
    i = TEXT.index(start)
    return TEXT[i:TEXT.index(end, i)]


E = {r[0]: dict(id=r[0], name=r[1], kind=r[2], tech=r[3], zone=r[4], req=r[5], status=r[6]) for r in rows(r'E\d+')}
R = {r[0]: dict(id=r[0], src=r[1], dst=r[2], intent=r[3], proto=r[4], data=r[5], status=r[6]) for r in rows(r'R\d+')}
check(E and R, 'no design model tables found')
for r in R.values():
    check(r['src'] in E and r['dst'] in E, f"{r['id']} joins an element that is not in the Elements table")

VIEWPLAN = {r[0].split()[0]: dict(title=r[0], type=r[1], shows=r[2], why=r[3]) for r in rows(r'V\d .+')}
ALIAS = {}
for m in re.finditer(r'(E\d+) \(as "([^"]+)"\)', VIEWPLAN['V1']['shows']):
    ALIAS[m.group(1)] = m.group(2)

TABLES = {}
for r in rows(r'`.+', section('### Data model', 'Indexes:')):
    for n in re.findall(r'`([a-z_]+)`', r[0]):
        TABLES[n] = dict(holds=plain(r[1]), key=plain(r[2]), keep=plain(r[3]))

DOC_WARN = []  # prose/table disagreements found while parsing (printed, never fixed here: the doc is the source)

THREATS = {}  # id -> list of rows
MISSING_LETTER = []  # threats the doc gives no STRIDE letter
for r in rows(r'[^-].*', section('## ★ Security', 'Secure defaults')):
    if r[0] == 'Crossing':
        continue
    found = list(re.finditer(r'T(\d+) (?:([STRIDE](?:,[STRIDE])*) )?(.+?)(?= · T\d+ |$)', r[3]))
    parts = [c.strip() for c in r[4].split(';')]
    for m in found:
        tid = 'T' + m.group(1)
        ctrl = r[4] if len(found) == 1 else '; '.join(p for p in parts if re.search(r'\b' + tid + r'\b', p))
        check(ctrl, f'no control found for {tid}')
        if not m.group(2):
            MISSING_LETTER.append(tid)
        THREATS.setdefault(tid, []).append(dict(crossing=r[0], data=r[1], ingress=r[2],
                                                letters=m.group(2).split(',') if m.group(2) else [],
                                                threat=m.group(3).strip(), control=ctrl))
check(THREATS, 'no threats parsed from the Security table')
_tids = sorted(THREATS, key=num)
if _tids != [f'T{i}' for i in range(1, len(_tids) + 1)]:
    DOC_WARN.append(f'threat IDs are not T1..T{len(_tids)} without gaps: {_tids}')
for t in _tids:
    if len(THREATS[t]) > 1:
        DOC_WARN.append(f'{t} is used on {len(THREATS[t])} Security rows')
for t in MISSING_LETTER:
    DOC_WARN.append(f'{t} has no STRIDE letter in the Security table')

# Trust zones: the bold names on the "Trust zones:" line of the Security section
_tz = next(ln for ln in section('## ★ Security', 'Secure defaults').splitlines() if ln.startswith('Trust zones:'))
TRUST_LINE = plain(_tz)
ZONES = re.findall(r'\*\*([^*]+)\*\*', _tz)
check(ZONES, 'no trust zones parsed')
for e in E.values():
    if e['zone'] not in ZONES:
        DOC_WARN.append(f"{e['id']} trust zone {e['zone']!r} is not one of the Security section's zones {ZONES}")

# Index columns must exist in their table's row of the Data model table
_idx = next(ln for ln in TEXT.splitlines() if ln.startswith('Indexes:'))
for m in re.finditer(r'`([a-z_]+) \(([^)]*)\)', _idx):
    t, cols = m.group(1), [c.strip().replace(' DESC', '') for c in m.group(2).split(',')]
    for c in cols:
        if t in TABLES and not re.search(r'\b' + re.escape(c) + r'\b', TABLES[t]['holds'] + ' ' + TABLES[t]['key']):
            DOC_WARN.append(f'index on {t} names column {c!r}, which the Data model row for {t} does not list')

# View plan: element lists per view, and the V6 table split
def plan_ids(vid):
    return set(re.findall(r'E\d+', VIEWPLAN[vid]['shows']))


for vid in VIEWPLAN:
    for i in plan_ids(vid):
        check(i in E, f'View plan {vid} names {i}, which is not in the Elements table')
_v6 = re.search(r'telemetry \(([^)]*)\) / control \(([^)]*)\)', VIEWPLAN['V6']['type'])
check(_v6, 'V6 split not found in the View plan')
V6_TELEMETRY = [s.strip() for s in _v6.group(1).split(',')]
V6_CONTROL = [s.strip() for s in _v6.group(2).split(',')]
for t in V6_TELEMETRY + V6_CONTROL:
    check(t in TABLES, f'View plan V6 names table {t}, which is not in the Data model table')

# Exporter status-code table (the "What each answer means" bullet), copied verbatim
_ans = next(ln for ln in TEXT.splitlines() if ln.startswith('- **What each answer means**:'))
_ans = _ans.split(':', 1)[1].strip()
EXPORTER_ANSWERS = []
_keys = ['network error', '**401/403**', '**413**', 'Other 4xx']
_pos = [_ans.index(k) for k in _keys]
check(_pos == sorted(_pos), 'exporter answers out of the expected order')
for a, b in zip(_pos, _pos[1:] + [len(_ans)]):
    seg = _ans[a:b].strip()
    answer, action = seg.split(' → ', 1)
    EXPORTER_ANSWERS.append((answer.replace('**', ''), action.rstrip('.').replace('**', '')))
DOC_LOWER = plain(TEXT).lower()

OPS = rows(r'New runtime pieces')[0][1]
VOLUMES = re.search(r'3 volumes \(([^)]+)\)', OPS).group(1).split(', ')
JOBS = re.search(r'3 jobs inside the Console \(([^)]+)\)', OPS).group(1)
BUILT = [e for e in E if E[e]['status'] == 'built']
STATUS_EYEBROW = 'PLANNED — NOT BUILT (BUILT TODAY: ' + ', '.join(BUILT) + ')'

# ───────────────────────── skin (style-guide.md, Lion Parcel light) ─────────────────────────
PAPER, INK, MUTED, SOFT, ACCENT, LINK = '#faf6f4', '#1a0505', '#6d5a5a', '#7a6666', '#c81414', '#2e5aa8'
TINT = 'rgba(200,20,20,0.08)'


def ink(a):
    return f'rgba(26,5,5,{a})'


FN = 'Inter, system-ui, sans-serif'
FM = "'Geist Mono', ui-monospace, monospace"
FT = 'Poppins, system-ui, sans-serif'
TREAT = {'focal': (TINT, ACCENT), 'backend': ('#ffffff', INK), 'store': (ink(0.05), MUTED),
         'external': (ink(0.03), ink(0.30)), 'input': ('rgba(109,90,90,0.10)', SOFT)}
KIND_TREAT = {'person': 'input', 'external': 'external', 'container': 'backend', 'component': 'backend'}
NAME_PX, SUB_PX, CALL_PX, LEG_PX = 7.2, 5.6, 8.0, 6.0
RAD = 8


def r4(v):
    return int(-(-v // 4) * 4)


def label_w(t):
    return r4(len(t) * (0.68 + 0.06) * 8 + 12)


def tag_w(t):
    return max(28, r4(len(t) * (0.6 + 0.08) * 7 + 10))


def overlap(a, b, pad=0):
    return a[0] < b[0] + b[2] + pad and b[0] < a[0] + a[2] + pad and a[1] < b[1] + b[3] + pad and b[1] < a[1] + a[3] + pad


def rect_seg_dist(r, s):
    x, y, w, h = r
    sx1, sx2 = sorted((s[0], s[2]))
    sy1, sy2 = sorted((s[1], s[3]))
    dx = max(x - sx2, sx1 - (x + w), 0)
    dy = max(y - sy2, sy1 - (y + h), 0)
    return (dx * dx + dy * dy) ** 0.5


def fmt(v):
    return str(int(v)) if float(v).is_integer() else f'{v:.1f}'


def rounded(pts, r=RAD):
    d = f'M{fmt(pts[0][0])},{fmt(pts[0][1])}'
    for i in range(1, len(pts) - 1):
        a, b, c = pts[i - 1], pts[i], pts[i + 1]

        def toward(p, q, k):  # from q towards p by k
            L = abs(p[0] - q[0]) + abs(p[1] - q[1])
            return (q[0] + (p[0] - q[0]) / L * k, q[1] + (p[1] - q[1]) / L * k)
        p1, p2 = toward(a, b, r), toward(c, b, r)
        d += f' L{fmt(p1[0])},{fmt(p1[1])} Q{fmt(b[0])},{fmt(b[1])} {fmt(p2[0])},{fmt(p2[1])}'
    return d + f' L{fmt(pts[-1][0])},{fmt(pts[-1][1])}'


ARROW_STYLE = {  # key -> (stroke, width, dash, marker)
    'link': (LINK, 1.2, None, 'arrow-link'),
    'muted': (MUTED, 1, None, 'arrow'),
    'return': (MUTED, 1, '5,4', 'arrow'),
    'async': (MUTED, 1, '5,4', 'arrow-open'),
    'accent': (ACCENT, 1.4, None, 'arrow-accent'),
    'accent-return': (ACCENT, 1.4, '5,4', 'arrow-accent'),
    'accent-dash': (ACCENT, 1.4, '5,4', 'arrow-accent'),
    'forbidden': (INK, 1, '3,3', None),
    'er': (MUTED, 1, None, None),
}


# ───────────────────────── figure core ─────────────────────────

class Fig:
    kind = 'architecture'

    def __init__(self, slug, title, desc, W, H, eyebrow, legend_text=None):
        self.slug, self.title, self.desc, self.W, self.H, self.eyebrow = slug, title, desc, W, H, eyebrow
        self.LY = H - 40
        self.nodes, self.paths, self.masks, self.zones, self.free, self.ports = {}, [], [], [], [], []
        self.vlines = []  # extra strokes (lifelines) for label-gap checks
        self.s_zone, self.s_back, self.s_arrow, self.s_label, self.s_node, self.s_top = [], [], [], [], [], []
        self.used_treat, self.used_arrow = [], []
        self.drawn_E, self.folded_E, self.drawn_R = set(), set(), set()
        self.threats_drawn = set()
        self.accents = 0
        self.callouts = 0
        self.legend_text = legend_text or {}
        check(len(eyebrow) * 5.92 <= W - 80, f'{slug}: eyebrow too long')
        self.free.append(((40, 14, len(eyebrow) * 5.92, 14), 'eyebrow'))

    # ── zones ──
    def zone(self, x, y, w, h, label, trust=(), check_label=True, artifacts=False):
        """trust: the Security section's trust-zone names this rect stands for; nodes placed in it must belong to one.
        artifacts: chips in this zone are deployed artifacts (files shipped here), so only the boxes' own elements are zone-checked."""
        for v in (x, y, w, h):
            check(v % 4 == 0, f'{self.slug}: zone {label} off grid')
        for t in trust:
            check(t in ZONES, f'{self.slug}: zone {label} names trust zone {t!r}, which is not in the Security section')
            check(not check_label or t.upper() in label, f'{self.slug}: zone label {label!r} does not name trust zone {t!r}')
        lw = r4(len(label) * 5.6 + 12)
        check(lw <= w - 24, f'{self.slug}: zone label {label!r} wider than its zone')
        self.zones.append(dict(rect=(x, y, w, h), label=label, trust=tuple(trust), artifacts=artifacts))
        self.masks.append(dict(rect=(x + 12, y + 4, lw, 12), text=label, zone=len(self.zones) - 1))
        self.s_zone.append(
            f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="{ink(0.02)}" stroke="{ink(0.22)}" stroke-width="0.8" stroke-dasharray="4,4"/>'
            f'<rect x="{x + 12}" y="{y + 4}" width="{lw}" height="12" rx="2" fill="{PAPER}"/>'
            f'<text x="{x + 12 + lw / 2}" y="{y + 13}" fill="{SOFT}" font-size="7" font-family="{FM}" text-anchor="middle" letter-spacing="0.14em">{esc(label)}</text>')

    # ── nodes ──
    def node(self, key, ids, x, y, w, h, tag, name, sub='', treat=None, absorbs=(), alias=None, badge=(),
             chips=(), replica=None, vocab=None, zone=None):
        for v in (x, y, w, h):
            check(v % 4 == 0, f'{self.slug}: node {key} off grid ({x},{y},{w},{h})')
        for i in list(ids) + list(absorbs):
            check(i in E, f'{self.slug}: node {key} draws {i}, which is not in the model')
        lines = name if isinstance(name, list) else [name]
        full = ' '.join(lines)
        if ids:
            prim = E[ids[0]]
            if alias:
                check(ALIAS.get(ids[0]) == alias, f'{self.slug}: alias {alias!r} for {ids[0]} is not in the View plan')
                check(tag == 'SYSTEM', f'{self.slug}: an aliased L1 system takes the SYSTEM tag')
                check(full == alias, f'{self.slug}: node {key} name {full!r} != alias')
            else:
                check(full == prim['name'], f'{self.slug}: node {key} name {full!r} != model name {prim["name"]!r}')
                check(tag == prim['kind'].upper(), f'{self.slug}: node {key} tag {tag} != model kind {prim["kind"]}')
            for part in [p for p in sub.split(' · ') if p]:
                check(any(part in E[i]['tech'] for i in ids), f'{self.slug}: sublabel part {part!r} of {key} is not in the model technology')
            treat = treat or KIND_TREAT[prim['kind']]
        else:
            check(vocab and full.lower() in vocab.lower(), f'{self.slug}: node {key} has no model ID and its name is not in the doc vocabulary')
            check(not sub or sub.lower() in vocab.lower(), f'{self.slug}: node {key} sublabel {sub!r} is not in the doc vocabulary')
        for c in chips:
            check(c.get('checked'), f'{self.slug}: chip {c.get("name")!r} on {key} was not built with chip() (unchecked label)')
        if zone is not None and self.zones[zone]['trust']:
            for i in list(ids) + ([] if self.zones[zone]['artifacts'] else [c['eid'] for c in chips if c.get('eid')]):
                check(E[i]['zone'] in self.zones[zone]['trust'],
                      f'{self.slug}: {i} (trust zone {E[i]["zone"]!r}) drawn inside zone {self.zones[zone]["label"]!r}')
        if chips and 'chip' not in self.used_arrow:
            self.used_arrow.append('chip')
        for ln in lines:
            check(len(ln) * NAME_PX <= w - 16, f'{self.slug}: name line {ln!r} too long for {w}px')
        check(len(sub) <= (w - 24) / SUB_PX, f'{self.slug}: sublabel {sub!r} too long for {w}px')
        tw = tag_w(tag)
        fill, stroke = TREAT[treat]
        if treat == 'focal':
            self.accents += 1
        if treat not in self.used_treat:
            self.used_treat.append(treat)
        covers = set(ids) | set(absorbs)
        for c in chips:
            if c.get('eid'):
                covers.add(c['eid'])
                self.drawn_E.add(c['eid'])
        self.nodes[key] = dict(rect=(x, y, w, h), ids=list(ids), covers=covers, zone=zone)
        self.drawn_E |= set(ids)
        self.folded_E |= set(absorbs)
        sw = 1.2 if treat == 'focal' else 1
        out = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{PAPER}"/>',
               f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>',
               f'<rect x="{x + 8}" y="{y + 6}" width="{tw}" height="12" rx="2" fill="none" stroke="{stroke}" stroke-opacity="0.45" stroke-width="0.8"/>',
               f'<text x="{x + 8 + tw / 2}" y="{y + 15}" fill="{stroke}" fill-opacity="0.85" font-size="7" font-family="{FM}" text-anchor="middle" letter-spacing="0.08em">{esc(tag)}</text>']
        right_used = x + w - 8
        if badge:
            for t in badge:
                check(t in THREATS, f'{self.slug}: threat badge {t} is not in the Security table')
            self.threats_drawn |= set(badge)
            bt = ' '.join(badge)
            bw = label_w(bt)
            bx = x + w - 8 - bw
            check(x + 8 + tw + 8 <= bx, f'{self.slug}: threat badge on {key} collides with its tag')
            out.append(self._badge_svg(bx, y + 6, bw, bt))
            right_used = bx - 8
        if replica:
            rw = r4(len(replica) * 5.92 + 12)
            rx_ = right_used - rw
            check(x + 8 + tw + 8 <= rx_, f'{self.slug}: replica badge on {key} collides with its tag')
            out.append(f'<rect x="{rx_}" y="{y + 6}" width="{rw}" height="12" rx="2" fill="{PAPER}" stroke="{stroke}" stroke-width="0.8"/>'
                       f'<text x="{rx_ + rw / 2}" y="{y + 15}" fill="{INK}" font-size="8" font-family="{FM}" text-anchor="middle" letter-spacing="0.06em">{esc(replica)}</text>')
        cx = x + w / 2
        if chips:
            yy = y + 36
            for ln in lines:
                out.append(f'<text x="{cx}" y="{yy}" fill="{INK}" font-size="12" font-weight="600" font-family="{FN}" text-anchor="middle">{esc(ln)}</text>')
                yy += 15
            if sub:
                out.append(f'<text x="{cx}" y="{yy - 1}" fill="{MUTED}" font-size="9" font-family="{FM}" text-anchor="middle">{esc(sub)}</text>')
                yy += 14
            cy = r4(yy - 6 - y) + y
            for c in chips:
                cw = w - 16
                check(len(c['name']) * NAME_PX + len(c['ver']) * SUB_PX + 24 <= cw, f'{self.slug}: chip {c["name"]} too long')
                out.append(f'<rect x="{x + 8}" y="{cy}" width="{cw}" height="24" rx="4" fill="{ink(0.05)}" stroke="{MUTED}" stroke-width="0.8"/>'
                           f'<text x="{x + 16}" y="{cy + 16}" fill="{INK}" font-size="12" font-family="{FN}">{esc(c["name"])}</text>'
                           f'<text x="{x + 8 + cw - 8}" y="{cy + 15}" fill="{MUTED}" font-size="9" font-family="{FM}" text-anchor="end">{esc(c["ver"])}</text>')
                cy += 32
            check(cy - 8 + 12 <= y + h, f'{self.slug}: chips overflow node {key} (need h ≥ {cy - 8 + 12 - y})')
        else:
            n = len(lines)
            block = n * 15 + (13 if sub else 0)
            top, bot = y + 20, y + h - 6
            check(bot - top >= block, f'{self.slug}: node {key} too short for its text')
            start = top + (bot - top - block) / 2
            for i, ln in enumerate(lines):
                out.append(f'<text x="{cx}" y="{start + 11 + 15 * i:.1f}" fill="{INK}" font-size="12" font-weight="600" font-family="{FN}" text-anchor="middle">{esc(ln)}</text>')
            if sub:
                out.append(f'<text x="{cx}" y="{start + 15 * n + 10:.1f}" fill="{MUTED}" font-size="9" font-family="{FM}" text-anchor="middle">{esc(sub)}</text>')
        self.s_node.append(''.join(out))
        return key

    def _badge_svg(self, bx, by, bw, text):
        return (f'<rect x="{fmt(bx)}" y="{fmt(by)}" width="{bw}" height="12" rx="2" fill="{PAPER}" stroke="{INK}" stroke-opacity="0.55" stroke-width="0.8"/>'
                f'<text x="{fmt(bx + bw / 2)}" y="{fmt(by + 9)}" fill="{INK}" font-size="8" font-weight="500" font-family="{FM}" text-anchor="middle" letter-spacing="0.06em">{esc(text)}</text>')

    # ── connectors ──
    def path(self, pts, src=None, dst=None, rels=(), via=(), style='muted', reverse=False, threats=(), internal_of=None, legend=None):
        segs = []
        for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
            check((x1 == x2) != (y1 == y2), f'{self.slug}: connector {pts} has a diagonal or empty segment')
            segs.append((x1, y1, x2, y2))
        for a, b in zip(segs, segs[1:]):
            check((a[0] == a[2]) != (b[0] == b[2]), f'{self.slug}: consecutive segments not perpendicular in {pts}')
        stroke, sw, dash, marker = ARROW_STYLE[style]
        n = len(segs)
        for i, sg in enumerate(segs):
            L = abs(sg[2] - sg[0]) + abs(sg[3] - sg[1])
            need = (RAD if i > 0 else 0) + (RAD if i < n - 1 else 0) + (8 if (i == n - 1 and marker) else 0) + 8
            check(L >= need, f'{self.slug}: segment {sg} shorter than its corners + arrowhead ({L} < {need})')
        for r in rels:
            check(r in R, f'{self.slug}: edge draws {r}, which is not in the model')
        for v in via:
            check(v in E, f'{self.slug}: edge passes via {v}, which is not in the model')
        for t in threats:
            check(t in THREATS, f'{self.slug}: forbidden path cites {t}, not in the Security table')
        if rels:
            sc = self.nodes[src]['covers'] if src else set()
            dc = self.nodes[dst]['covers'] if dst else set()
            if reverse:
                sc, dc = dc, sc
            allowed = sc | dc | set(via)
            for r in rels:
                if src and dst:
                    check(R[r]['src'] in allowed and R[r]['dst'] in allowed,
                          f'{self.slug}: {r} ({R[r]["src"]}→{R[r]["dst"]}) does not join the drawn ends {src}/{dst}')
                elif dst or src:
                    check((R[r]['dst'] in dc) if dc else (R[r]['src'] in sc), f'{self.slug}: {r} does not reach the drawn end')
            if src and dst:
                check(any(R[r]['src'] in sc for r in rels) and any(R[r]['dst'] in dc for r in rels),
                      f'{self.slug}: relations {rels} do not run from {src} to {dst}')
            self.drawn_R |= set(rels)
            self.folded_E |= set(via)
        else:
            check(threats or internal_of or style == 'er' or (src is None and dst is None),
                  f'{self.slug}: connector {src}->{dst} carries no model relation')
            if internal_of:
                check(internal_of in self.nodes[src]['covers'] and internal_of in self.nodes[dst]['covers'],
                      f'{self.slug}: internal path not inside {internal_of}')
        if src:
            self._port(src, pts[0], pts[1], 'out')
        if dst:
            self._port(dst, pts[-1], pts[-2], 'in')
        if style.startswith('accent'):
            self.accents += 1
        key = legend or style
        if key not in self.used_arrow:
            self.used_arrow.append(key)
        da = f' stroke-dasharray="{dash}"' if dash else ''
        mk = f' marker-end="url(#{self.slug}-{marker})"' if marker else ''
        svg = f'<path d="{rounded(pts)}" fill="none" stroke="{stroke}" stroke-width="{sw}"{da}{mk}/>'
        if style == 'forbidden':
            (ex, ey), (px, py) = pts[-1], pts[-2]
            if ex == px:
                svg += f'<line x1="{ex - 8}" y1="{ey}" x2="{ex + 8}" y2="{ey}" stroke="{INK}" stroke-width="2"/>'
            else:
                svg += f'<line x1="{ex}" y1="{ey - 8}" x2="{ex}" y2="{ey + 8}" stroke="{INK}" stroke-width="2"/>'
            sx, sy = pts[0]
            svg += f'<circle cx="{sx}" cy="{sy}" r="3" fill="{PAPER}" stroke="{INK}" stroke-width="1"/>'
            self.threats_drawn |= set(threats)
        self.s_arrow.append(svg)
        self.paths.append(dict(pts=pts, segs=segs, src=src, dst=dst, style=style))
        return len(self.paths) - 1

    def _port(self, key, p, q, way):
        x, y, w, h = self.nodes[key]['rect']
        px, py = p
        if px == x or px == x + w:
            edge = 'L' if px == x else 'R'
            check(y + 8 <= py <= y + h - 8, f'{self.slug}: port {p} on {key} is within 8px of a corner')
            check(q[1] == py, f'{self.slug}: connector at {p} leaves {key} along its side edge')
            outward = (q[0] < px) if edge == 'L' else (q[0] > px)
            coord = py
        elif py == y or py == y + h:
            edge = 'T' if py == y else 'B'
            check(x + 8 <= px <= x + w - 8, f'{self.slug}: port {p} on {key} is within 8px of a corner')
            check(q[0] == px, f'{self.slug}: connector at {p} leaves {key} along its top/bottom edge')
            outward = (q[1] < py) if edge == 'T' else (q[1] > py)
            coord = px
        else:
            raise BuildError(f'{self.slug}: connector end {p} is not on the edge of {key} {self.nodes[key]["rect"]}')
        check(outward, f'{self.slug}: connector at {p} runs into {key} instead of away from it')
        self.ports.append((key, edge, coord, way))

    # ── labels and badges on connectors ──
    def _place(self, pi, si, w, side, at):
        x1, y1, x2, y2 = self.paths[pi]['segs'][si]
        if y1 == y2:
            lo, hi = sorted((x1, x2))
            cx = at if at is not None else (lo + hi) / 2
            check(lo + 4 <= cx - w / 2 and cx + w / 2 <= hi - 4, f'{self.slug}: label of width {w} does not fit its segment {lo}-{hi}')
            my = y1 - 19 if side == 'above' else y1 + 7
            return (cx - w / 2, my, w, 12)
        lo, hi = sorted((y1, y2))
        cy = at if at is not None else (lo + hi) / 2
        check(lo + 4 <= cy - 6 and cy + 6 <= hi - 4, f'{self.slug}: side label does not fit its vertical segment {lo}-{hi}')
        mx = x1 + 7 if side == 'right' else x1 - 7 - w
        return (mx, cy - 6, w, 12)

    def label(self, text, pi, si=0, side='above', at=None):
        check(len(text) <= 14 and text == text.upper(), f'{self.slug}: arrow label {text!r} must be ≤14 chars, all caps')
        if self.paths[pi]['style'] != 'er':  # every word of a connector label is a word of the doc (labels are claims)
            for tok in text.replace('·', ' ').split():
                tok = tok.strip(':').lower()
                check(tok in DOC_LOWER, f'{self.slug}: arrow label {text!r} uses {tok!r}, which the doc never says')
        rect = self._place(pi, si, label_w(text), side, at)
        self.masks.append(dict(rect=rect, text=text))
        x, y, w, h = rect
        self.s_label.append(f'<rect x="{fmt(x)}" y="{fmt(y)}" width="{w}" height="12" rx="2" fill="{PAPER}"/>'
                            f'<text x="{fmt(x + w / 2)}" y="{fmt(y + 9)}" fill="{SOFT}" font-size="8" font-family="{FM}" text-anchor="middle" letter-spacing="0.06em">{esc(text)}</text>')

    def badge(self, ids, pi, si=0, side='below', at=None):
        for t in ids:
            check(t in THREATS, f'{self.slug}: threat badge {t} is not in the Security table')
        self.threats_drawn |= set(ids)
        text = ' '.join(ids)
        rect = self._place(pi, si, label_w(text), side, at)
        self.masks.append(dict(rect=rect, text=text))
        if 'badge' not in self.used_arrow:
            self.used_arrow.append('badge')
        self.s_label.append(self._badge_svg(rect[0], rect[1], rect[2], text))

    # ── free text ──
    def callout(self, lines, x, y, leader, accent=False):
        self.callouts += 1
        col = ACCENT if accent else INK
        for i, ln in enumerate(lines):
            w = len(ln) * CALL_PX
            check(x + w <= self.W - 16, f'{self.slug}: callout line {ln!r} runs off the canvas')
            self.free.append(((x, y + i * 20 - 12, w, 16), f'callout {ln!r}'))
            self.s_top.append(f'<text x="{x}" y="{y + i * 20}" fill="{col}" font-size="14" font-style="italic" font-weight="500" font-family="{FT}">{esc(ln)}</text>')
        stroke = 'rgba(200,20,20,0.50)' if accent else ink(0.40)
        (ax, ay), (qx, qy), (bx, by) = leader
        self.s_top.append(f'<path d="M{ax},{ay} Q{qx},{qy} {bx},{by}" fill="none" stroke="{stroke}" stroke-width="1" stroke-dasharray="4,3"/>'
                          f'<circle cx="{bx}" cy="{by}" r="2" fill="{col}"/>')
        if accent:
            self.accents += 1

    def text(self, x, y, s, size=7, color=SOFT, spacing='0.14em'):
        self.free.append(((x, y - 9, len(s) * (0.6 + 0.14) * size, 12), f'text {s!r}'))
        self.s_top.append(f'<text x="{x}" y="{y}" fill="{color}" font-size="{size}" font-family="{FM}" letter-spacing="{spacing}">{esc(s)}</text>')

    # ── checks ──
    def all_segments(self):
        for i, p in enumerate(self.paths):
            for s in p['segs']:
                yield i, s

    def zone_edges(self, zi):
        x, y, w, h = self.zones[zi]['rect']
        return [(x, y, x + w, y), (x, y + h, x + w, y + h), (x, y, x, y + h), (x + w, y, x + w, y + h)]

    def final_checks(self):
        W, LY = self.W, self.LY
        nodes = self.nodes
        node_budget = 9
        check(len(nodes) <= node_budget, f'{self.slug}: {len(nodes)} nodes > {node_budget}')
        arrows = [p for p in self.paths if p['style'] != 'er']
        check(len(arrows) <= 12, f'{self.slug}: {len(arrows)} arrows > 12')
        check(self.accents <= 2, f'{self.slug}: {self.accents} accent elements > 2')
        check(self.callouts <= 2, f'{self.slug}: {self.callouts} callouts > 2')
        keys = list(nodes)
        for i, a in enumerate(keys):
            ra = nodes[a]['rect']
            check(ra[0] >= 40 and ra[0] + ra[2] <= W - 40 and ra[1] >= 40 and ra[1] + ra[3] <= LY - 24,
                  f'{self.slug}: node {a} outside the 40px margin / legend strip')
            for b in keys[i + 1:]:
                check(not overlap(ra, nodes[b]['rect'], 16), f'{self.slug}: nodes {a} and {b} are closer than 16px')
            if nodes[a]['zone'] is not None:
                zx, zy, zw, zh = self.zones[nodes[a]['zone']]['rect']
                check(zx + 16 <= ra[0] and ra[0] + ra[2] <= zx + zw - 16 and zy + 32 <= ra[1] and ra[1] + ra[3] <= zy + zh - 16,
                      f'{self.slug}: node {a} not inside its zone with 16px padding / 32px header')
        # rule 5: no transit behind a non-endpoint box
        for pi, p in enumerate(self.paths):
            for si, s in enumerate(p['segs']):
                for k, n in nodes.items():
                    x, y, w, h = n['rect']
                    hit = rect_seg_dist((x, y, w, h), s) == 0
                    if not hit:
                        continue
                    first, last = si == 0 and k == p['src'], si == len(p['segs']) - 1 and k == p['dst']
                    check(first or last, f'{self.slug}: connector {p["pts"]} passes behind node {k}')
        # rule 3: no overlapping or crossing connectors
        segs = list(self.all_segments())
        for i, (pa, a) in enumerate(segs):
            for pb, b in segs[i + 1:]:
                if pa == pb:
                    continue
                ah, bh = a[1] == a[3], b[1] == b[3]
                if ah == bh:
                    if ah:
                        lo = max(min(a[0], a[2]), min(b[0], b[2]))
                        hi = min(max(a[0], a[2]), max(b[0], b[2]))
                        check(not (hi > lo and abs(a[1] - b[1]) < 12), f'{self.slug}: parallel routes {a} and {b} closer than 12px')
                    else:
                        lo = max(min(a[1], a[3]), min(b[1], b[3]))
                        hi = min(max(a[1], a[3]), max(b[1], b[3]))
                        check(not (hi > lo and abs(a[0] - b[0]) < 12), f'{self.slug}: parallel routes {a} and {b} closer than 12px')
                else:
                    hs, vs = (a, b) if ah else (b, a)
                    cross = min(hs[0], hs[2]) <= vs[0] <= max(hs[0], hs[2]) and min(vs[1], vs[3]) <= hs[1] <= max(vs[1], vs[3])
                    check(not cross, f'{self.slug}: connectors {a} and {b} cross (no hop drawn)')
        # rule 4: ports on one edge ≥12px apart
        for i, (k, e, c, _) in enumerate(self.ports):
            for k2, e2, c2, _ in self.ports[i + 1:]:
                if k == k2 and e == e2:
                    check(abs(c - c2) >= 12, f'{self.slug}: two connectors share a port on {k} edge {e}')
        # labels / masks
        allsegs = [s for _, s in segs] + self.vlines
        for mi, m in enumerate(self.masks):
            r = m['rect']
            check(r[0] >= 0 and r[0] + r[2] <= W and r[1] >= 0 and r[1] + r[3] <= LY - 16, f'{self.slug}: mask {m["text"]} outside canvas')
            for k, n in nodes.items():
                check(not overlap(r, n['rect']), f'{self.slug}: label {m["text"]!r} overlaps node {k} (drawn after it)')
            if 'zone' in m:
                continue
            for s in allsegs:
                check(rect_seg_dist(r, s) >= 6, f'{self.slug}: label {m["text"]!r} closer than 6px to a stroke {s}')
            for zi in range(len(self.zones)):
                for s in self.zone_edges(zi):
                    check(rect_seg_dist(r, s) >= 6, f'{self.slug}: label {m["text"]!r} sits on the edge of zone {self.zones[zi]["label"]}')
            for m2 in self.masks[mi + 1:]:
                check(not overlap(r, m2['rect'], 2), f'{self.slug}: labels {m["text"]!r} and {m2["text"]!r} collide')
        for r, what in self.free:
            check(r[0] >= 16 and r[0] + r[2] <= W - 16 and r[1] >= 0 and r[1] + r[3] <= LY - 16, f'{self.slug}: {what} outside canvas')
            for k, n in nodes.items():
                check(not overlap(r, n['rect'], 4), f'{self.slug}: {what} overlaps node {k}')
            for m in self.masks:
                check(not overlap(r, m['rect'], 4), f'{self.slug}: {what} overlaps label {m["text"]!r}')
            for s in allsegs:
                check(rect_seg_dist(r, s) >= 4, f'{self.slug}: {what} touches a stroke {s}')
            for zi in range(len(self.zones)):
                for s in self.zone_edges(zi):
                    check(rect_seg_dist(r, s) >= 4, f'{self.slug}: {what} touches zone edge {self.zones[zi]["label"]}')

    # ── legend + output ──
    LEGEND_DEFAULT = {
        'focal': 'Focal: the Console', 'backend': 'Container / component', 'store': 'Data store',
        'external': 'Outside the Console', 'input': 'Person',
        'link': 'HTTPS / API call', 'muted': 'In-process / internal', 'return': 'Return',
        'async': 'Async (SSE)', 'accent': 'Headline', 'accent-return': 'Headline return',
        'accent-dash': 'Headline (async)', 'forbidden': 'Forbidden: stops at the boundary', 'badge': 'Threat ID (table below)',
        'er': 'Relationship (cardinality at ends)', 'chip': 'Deployed artifact',
    }

    def legend(self):
        LY, W = self.LY, self.W
        out = [f'<line x1="40" y1="{LY - 12}" x2="{W - 40}" y2="{LY - 12}" stroke="{ink(0.10)}" stroke-width="0.8"/>',
               f'<text x="40" y="{LY + 8}" fill="{MUTED}" font-size="8" font-family="{FM}" letter-spacing="0.14em">LEGEND</text>']
        x = 112
        items = [(t, 'node') for t in self.used_treat] + [(a, 'arrow') for a in self.used_arrow]
        for key, what in items:
            text = self.legend_text.get(key, self.LEGEND_DEFAULT[key])
            if what == 'node':
                fill, stroke = TREAT[key]
                out.append(f'<rect x="{x}" y="{LY - 2}" width="20" height="12" rx="3" fill="{fill}" stroke="{stroke}" stroke-width="1"/>')
                x += 28
            elif key == 'badge':
                out.append(self._badge_svg(x, LY - 2, 24, 'T1'))
                x += 32
            elif key == 'chip':
                out.append(f'<rect x="{x}" y="{LY - 2}" width="24" height="12" rx="3" fill="{ink(0.05)}" stroke="{MUTED}" stroke-width="0.8"/>')
                x += 32
            else:
                stroke, sw, dash, marker = ARROW_STYLE[key]
                da = f' stroke-dasharray="{dash}"' if dash else ''
                mk = f' marker-end="url(#{self.slug}-{marker})"' if marker else ''
                out.append(f'<path d="M{x},{LY + 4} H{x + 32}" fill="none" stroke="{stroke}" stroke-width="{sw}"{da}{mk}/>')
                if key == 'forbidden':
                    out.append(f'<line x1="{x + 32}" y1="{LY - 4}" x2="{x + 32}" y2="{LY + 12}" stroke="{INK}" stroke-width="2"/>')
                x += 40
            out.append(f'<text x="{x}" y="{LY + 8}" fill="{INK}" font-size="10" font-family="{FN}">{esc(text)}</text>')
            x += int(len(text) * LEG_PX) + 24
        check(x - 24 <= W - 40, f'{self.slug}: legend is {x - 24}px wide, past the right margin')
        return ''.join(out)

    def extra_back(self):
        return ''

    def svg(self):
        self.final_checks()
        mk = lambda n, c: f'<marker id="{self.slug}-{n}" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="{c}"/></marker>'
        mko = (f'<marker id="{self.slug}-arrow-open" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">'
               f'<polyline points="0 0, 8 3, 0 6" fill="none" stroke="{MUTED}" stroke-width="1.2"/></marker>')
        return (f'<svg viewBox="0 0 {self.W} {self.H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="{self.slug}-title {self.slug}-desc">'
                f'<title id="{self.slug}-title">{esc(self.title)}</title><desc id="{self.slug}-desc">{esc(self.desc)}</desc>'
                f'<defs>{mk("arrow", MUTED)}{mk("arrow-accent", ACCENT)}{mk("arrow-link", LINK)}{mko}</defs>'
                f'<rect width="100%" height="100%" fill="{PAPER}"/>'
                f'<text x="40" y="24" fill="{MUTED}" font-size="8" font-family="{FM}" letter-spacing="0.14em">{esc(self.eyebrow)}</text>\n'
                + '\n'.join(self.s_zone) + '\n' + self.extra_back() + '\n'.join(self.s_back) + '\n'
                + '\n'.join(self.s_arrow) + '\n' + '\n'.join(self.s_label) + '\n' + '\n'.join(self.s_node) + '\n'
                + '\n'.join(self.s_top) + '\n' + self.legend() + '</svg>')

    # ── fidelity ──
    def fidelity(self):
        shown = self.drawn_E
        folded = self.folded_E - shown
        left_E = sorted(set(E) - shown - folded, key=num)
        folded_R = set()
        for r in R.values():
            if r['id'] in self.drawn_R:
                continue
            for n in self.nodes.values():
                if r['src'] in n['covers'] and r['dst'] in n['covers']:
                    folded_R.add(r['id'])
        left_R = sorted(set(R) - self.drawn_R - folded_R, key=num)
        j = lambda s: ', '.join(sorted(s, key=num)) or 'none'
        note = (f'Shows {j(shown)}; folded into a drawn box or arrow: {j(folded)}. Relations drawn: {j(self.drawn_R)}'
                + (f'; inside one box: {j(folded_R)}' if folded_R else '') + f'. Left out: {j(left_E)}; {j(left_R)}.')
        return note, dict(shown=sorted(shown, key=num), folded=sorted(folded, key=num), left_E=left_E,
                          drawn_R=sorted(self.drawn_R, key=num), folded_R=sorted(folded_R, key=num), left_R=left_R)


# ───────────────────────── sequence ─────────────────────────

class Seq(Fig):
    kind = 'sequence'

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.life = {}  # actor key -> x
        self.order = []
        self.msgs = 0

    def actor(self, key, eid, cx, w, h, y, name, sub, focal=False, bottom=None):
        x = cx - w // 2
        self.node(key, [eid], x, y, w, h, E[eid]['kind'].upper(), name, sub, treat='focal' if focal else None)
        self.life[key] = cx
        self.order.append(key)
        self.vlines.append((cx, y + h, cx, bottom))
        self.s_back.append(f'<line x1="{cx}" y1="{y + h}" x2="{cx}" y2="{bottom}" stroke="{ink(0.20)}" stroke-width="1" stroke-dasharray="3,3"/>')

    def msg(self, a, b, y, text, rels=(), via=(), style='link', reverse=False):
        xa, xb = self.life[a], self.life[b]
        between = [k for k in self.order if min(xa, xb) < self.life[k] < max(xa, xb)]
        check(not between, f'{self.slug}: message {a}->{b} crosses lifelines {between}; keep messages between neighbours')
        check(y % 4 == 0, f'{self.slug}: message y {y} off grid')
        self.msgs += 1
        pi = self.path([(xa, y), (xb, y)], rels=rels, via=via, style=style)
        p = self.paths[pi]
        p['src'], p['dst'] = None, None
        if rels:  # model check against the actors' covers
            sc, dc = self.nodes[a]['covers'], self.nodes[b]['covers']
            if reverse:
                sc, dc = dc, sc
            allowed = sc | dc | set(via)
            for r in rels:
                check(R[r]['src'] in allowed and R[r]['dst'] in allowed, f'{self.slug}: {r} does not join {a}/{b}')
            check(any(R[r]['src'] in sc for r in rels) and any(R[r]['dst'] in dc for r in rels),
                  f'{self.slug}: relations {rels} do not run from {a} to {b}')
        self.label(text, pi, 0, 'above')
        return pi

    def self_msg(self, a, y, text):
        x = self.life[a]
        self.msgs += 1
        pi = self.path([(x, y), (x + 40, y), (x + 40, y + 28), (x, y + 28)], style='muted')
        self.paths[pi]['src'] = self.paths[pi]['dst'] = None
        self.label(text, pi, 1, 'right')

    def frame(self, op, x, y, w, h, guards, divider=None):
        for v in (x, y, w, h):
            check(v % 4 == 0, f'{self.slug}: fragment frame off grid')
        out = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="4" fill="{ink(0.02)}" stroke="{ink(0.22)}" stroke-width="1"/>',
               f'<rect x="{x}" y="{y}" width="40" height="16" rx="2" fill="{PAPER}" stroke="{ink(0.22)}" stroke-width="1"/>',
               f'<text x="{x + 20}" y="{y + 12}" fill="{MUTED}" font-size="8" font-family="{FM}" text-anchor="middle" letter-spacing="0.12em">{op}</text>']
        if divider:
            out.append(f'<line x1="{x + 8}" y1="{divider}" x2="{x + w - 8}" y2="{divider}" stroke="{ink(0.20)}" stroke-width="1" stroke-dasharray="4,3"/>')
            self.vlines.append((x + 8, divider, x + w - 8, divider))
        for gx, gy, g in guards:
            gw = len(g) * 5.12
            for k in self.order:
                lx = self.life[k]
                check(not (gx - 4 <= lx <= gx + gw + 4), f'{self.slug}: guard {g!r} crosses lifeline {k}')
            self.free.append(((gx, gy - 9, gw, 12), f'guard {g!r}'))
            out.append(f'<text x="{gx}" y="{gy}" fill="{MUTED}" font-size="8" font-family="{FM}" letter-spacing="0.04em" '
                       f'style="paint-order: stroke; stroke: {PAPER}; stroke-width: 4px; stroke-linejoin: round">{esc(g)}</text>')
        self.vlines += [(x, y, x + w, y), (x, y + h, x + w, y + h), (x, y, x, y + h), (x + w, y, x + w, y + h)]
        self.s_back.insert(0, ''.join(out))

    def final_checks(self):
        check(len(self.life) <= 5, f'{self.slug}: {len(self.life)} lifelines > 5')
        check(self.msgs <= 12, f'{self.slug}: {self.msgs} messages > 12')
        super().final_checks()


# ───────────────────────── ER ─────────────────────────

class ER(Fig):
    kind = 'er'

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.tables = []

    def entity(self, t, x, y, w, lines, focal=False):
        check(t in TABLES, f'{self.slug}: table {t} is not in the Data model table')
        row = TABLES[t]
        for ln in lines:
            if ln.startswith('keep: '):
                check(ln[6:] in row['keep'], f'{self.slug}: {t} retention {ln!r} not in the model')
            else:
                body = re.sub(r'^[#→ ]+', '', ln)
                for part in body.split(' · '):
                    check(part in row['holds'] or part in row['key'], f'{self.slug}: {t} field {part!r} is not in the model row')
            check(len(ln) <= (w - 24) / SUB_PX, f'{self.slug}: {t} line {ln!r} too long')
        h = r4(28 + 12 + 14 * len(lines))
        for v in (x, y, w, h):
            check(v % 4 == 0, f'{self.slug}: entity {t} off grid')
        tw = tag_w('ENTITY')
        check(8 + tw + 8 + len(t) * NAME_PX <= w - 8, f'{self.slug}: entity name {t} too long')
        treat = 'focal' if focal else 'backend'
        if focal:
            self.accents += 1
        if treat not in self.used_treat:
            self.used_treat.append(treat)
        fill, stroke = TREAT[treat]
        self.nodes[t] = dict(rect=(x, y, w, h), ids=[], covers=set(), zone=None)
        self.tables.append(t)
        out = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{PAPER}"/>',
               f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{fill}" stroke="{stroke}" stroke-width="{1.2 if focal else 1}"/>',
               f'<rect x="{x + 8}" y="{y + 8}" width="{tw}" height="12" rx="2" fill="none" stroke="{stroke}" stroke-opacity="0.45" stroke-width="0.8"/>',
               f'<text x="{x + 8 + tw / 2}" y="{y + 17}" fill="{stroke}" fill-opacity="0.85" font-size="7" font-family="{FM}" text-anchor="middle" letter-spacing="0.08em">ENTITY</text>',
               f'<text x="{x + 8 + tw + 8}" y="{y + 19}" fill="{INK}" font-size="12" font-weight="600" font-family="{FN}">{esc(t)}</text>',
               f'<line x1="{x}" y1="{y + 28}" x2="{x + w}" y2="{y + 28}" stroke="{stroke}" stroke-opacity="0.35" stroke-width="0.8"/>']
        for i, ln in enumerate(lines):
            col = SOFT if ln.startswith('keep: ') else INK
            out.append(f'<text x="{x + 12}" y="{y + 44 + 14 * i}" fill="{col}" font-size="9" font-family="{FM}">{esc(ln)}</text>')
        self.s_node.append(''.join(out))

    def rel(self, pts, a, b, card_a, card_b, basis, pos_a, pos_b):
        """basis: ('key', column) = the child's key holds the parent's id column; ('doc', quote) = quoted from the doc."""
        kind, val = basis
        if kind == 'key':
            check(val in TABLES[b]['key'], f'{self.slug}: {b} key does not hold {val}')
        elif kind == 'holds':  # the child (the N side) holds the parent's id column
            child = a if card_a == 'N' else b
            check(re.search(r'\b' + re.escape(val) + r'\b', TABLES[child]['holds']), f'{self.slug}: {child} row does not hold {val}')
        else:
            check(val in plain(TEXT), f'{self.slug}: relationship {a}–{b} basis {val!r} not found in the doc')
        pi = self.path(pts, a, b, style='er')
        # pos: (seg index, side, at)
        self.label(card_a, pi, *pos_a)
        self.label(card_b, pi, *pos_b)
        return pi

    def fidelity(self):
        left = [t for t in TABLES if t not in self.tables]
        return (f'Shows {", ".join(self.tables)}. Left out of this view: {", ".join(left)}.',
                dict(shown=self.tables, left=left))

    def final_checks(self):
        check(len(self.tables) <= 8, f'{self.slug}: {len(self.tables)} entities > 8 (ER budget)')
        super().final_checks()


# ───────────────────────── views ─────────────────────────
W = 1280


def chip(name, ver, eid=None, of=None, volume=False):
    """An artifact or element chip inside a box. Every chip label is copied from the doc:
    eid    -> name is that element's model name, ver a piece of its technology;
    of     -> name is a word of element `of`'s technology, ver a piece of it;
    volume -> name is a volume from the Operations table, ver a phrase of the doc
              (with eid: the volume is that model element, a Docker volume)."""
    if volume:
        ok = name in VOLUMES and ver in TEXT and (not eid or 'Docker volume' in E[eid]['tech'])
    elif eid:
        ok = name == E[eid]['name'] and ver in E[eid]['tech']
    elif of:
        ok = name.lower() in E[of]['tech'].lower() and ver in E[of]['tech']
    else:
        ok = False
    check(ok, f'chip {name}/{ver} is not copied from the model')
    return dict(name=name, ver=ver, eid=eid, checked=True)


def v1():
    f = Fig('v1-context', 'Steward Console: system context', 'C4 level 1: a Console user, apps built on Steward and apps sending OpenTelemetry talk to the Steward Console, which sends signed budget alerts to a webhook receiver and whose daily dumps the operator copies off the server, encrypted.',
            W, 580, 'C4 · L1 CONTEXT · ' + STATUS_EYEBROW, legend_text={'external': 'Outside the Console', 'link': 'HTTPS', 'muted': "Operator's copy tool"})
    f.node('E1', ['E1'], 40, 96, 240, 64, 'PERSON', 'Console user (admin / member)', 'web browser')
    f.node('E2', ['E2'], 40, 240, 240, 64, 'EXTERNAL', 'App or CI job built on Steward', 'Node, @mainactordev/steward', absorbs=['E3', 'E4'])
    f.node('E11', ['E11'], 40, 384, 240, 64, 'EXTERNAL', 'App not built on Steward', 'any OpenTelemetry SDK')
    f.node('C', ['E6'], 520, 208, 240, 128, 'SYSTEM', 'Steward Console', 'Fastify 5, Node 24', treat='focal',
           absorbs=['E5', 'E7', 'E8', 'E9', 'E10'], alias='Steward Console')
    f.node('E14', ['E14'], 1000, 160, 240, 64, 'EXTERNAL', 'Off-server backup copy', 'encrypted (e.g. restic)')
    f.node('E13', ['E13'], 1000, 320, 240, 64, 'EXTERNAL', 'Alert webhook receiver', 'HTTPS endpoint (e.g. a chat webhook)')
    p = f.path([(280, 128), (400, 128), (400, 240), (520, 240)], 'E1', 'C', rels=['R7', 'R8'], style='link')
    f.label('HTTPS · COOKIE', p, 0, 'above', 336)
    p = f.path([(280, 272), (520, 272)], 'E2', 'C', rels=['R3', 'R4'], style='link')
    f.label('HTTPS · KEY', p, 0, 'above', 340)
    p = f.path([(280, 416), (440, 416), (440, 304), (520, 304)], 'E11', 'C', rels=['R11'], style='link')
    f.label('OTLP · KEY', p, 0, 'above', 340)
    p = f.path([(760, 240), (880, 240), (880, 192), (1000, 192)], 'C', 'E14', rels=['R14'], style='muted')
    f.label('ENCRYPTED COPY', p, 0, 'above', 816)
    p = f.path([(760, 304), (920, 304), (920, 352), (1000, 352)], 'C', 'E13', rels=['R13'], style='link')
    f.label('SIGNED WEBHOOK', p, 0, 'above', 836)
    f.callout(['one program: the Vue UI, the API', 'and the ingest endpoints'], 488, 388, ((640, 370), (640, 356), (640, 337)))
    return f


def v2():
    f = Fig('v2-containers', 'Steward Console: containers', 'C4 level 2: apps reach Caddy with a project or serve key and the browser app with a session cookie; Caddy forwards to the Console server, whose background jobs write daily dumps to the backup volume, which the operator copies off the server, encrypted.',
            W, 640, 'C4 · L2 CONTAINER · ' + STATUS_EYEBROW, legend_text={'link': 'HTTPS', 'muted': 'In-process / internal', 'chip': 'Component inside its container'})
    f.zone(40, 48, 248, 384, 'TRUST · APP HOST', trust=['app host'])
    f.zone(328, 176, 888, 264, 'TRUST · SERVER EDGE + SERVER INTERNAL', trust=['server edge', 'server internal'])
    f.zone(672, 472, 272, 112, 'TRUST · OFF-SERVER BACKUP', trust=['off-server backup'])
    f.node('E2', ['E2'], 64, 80, 200, 80, 'EXTERNAL', ['App or CI job built', 'on Steward'], 'Node, @mainactordev/steward', absorbs=['E3'], zone=0)
    f.node('E4', ['E4'], 64, 208, 200, 64, 'COMPONENT', 'Console client in the SDK', 'exporter · budget guard', zone=0)
    f.node('E12', ['E12'], 64, 352, 200, 64, 'CONTAINER', 'steward serve', 'Steward SDK over HTTP', zone=0)
    f.node('E7', ['E7'], 416, 48, 160, 64, 'CONTAINER', 'Console web app', 'Vue 3 SPA, served by E6')
    f.text(592, 84, 'TRUST · ' + E['E7']['zone'].upper() + ' (BROWSER)')
    f.node('E5', ['E5'], 424, 208, 144, 64, 'CONTAINER', 'Caddy', 'automatic HTTPS', zone=1)
    f.node('E6', ['E6'], 688, 208, 240, 96, 'CONTAINER', 'Console server', 'Fastify 5, Node 24', treat='focal', zone=1,
           chips=[chip('Background jobs', 'advisory-lock', eid='E9')])
    f.node('E8', ['E8'], 1000, 208, 200, 64, 'CONTAINER', 'PostgreSQL 17', 'postgres:17, port not published', treat='store', zone=1)
    f.node('E10', ['E10'], 688, 352, 240, 64, 'CONTAINER', 'Backup volume', 'pg_dump files, 14 kept', treat='store', zone=1)
    f.node('E14', ['E14'], 688, 504, 240, 64, 'EXTERNAL', 'Off-server backup copy', 'encrypted (e.g. restic)', zone=2)
    f.path([(164, 160), (164, 208)], 'E2', 'E4', rels=['R2'], style='muted')
    p = f.path([(264, 240), (424, 240)], 'E4', 'E5', rels=['R3', 'R4'], style='link')
    f.label('HTTPS · KEY', p, 0, 'above', 376)
    p = f.path([(264, 384), (496, 384), (496, 272)], 'E12', 'E5', rels=['R12'], style='link')
    f.label('HTTPS · SERVE', p, 0, 'above', 384)
    p = f.path([(496, 112), (496, 208)], 'E7', 'E5', rels=['R8'], style='link')
    f.label('HTTPS · COOKIE', p, 0, 'right', 144)
    p = f.path([(568, 240), (688, 240)], 'E5', 'E6', rels=['R5'], style='muted')
    f.label('HTTP · COMPOSE', p, 0, 'above')
    p = f.path([(928, 240), (1000, 240)], 'E6', 'E8', rels=['R6', 'R9'], style='muted')
    f.label('SQL · PG', p, 0, 'above')
    p = f.path([(808, 304), (808, 352)], 'E6', 'E10', rels=['R10'], style='muted')
    f.label('DAILY DUMP', p, 0, 'right', 328)
    p = f.path([(808, 416), (808, 504)], 'E10', 'E14', rels=['R14'], style='muted')
    f.label('ENCRYPTED COPY', p, 0, 'right', 456)
    return f


def v3():
    f = Seq('v3-ingest-sequence', 'Ingest with retry: one event batch', "Sequence for Q1: the Console client posts an event batch through Caddy; the Console validates every item before any SQL; if Postgres is down or the pool is full it answers 503 and the client keeps the batch and backs off, otherwise the batch is de-duplicated and written in one transaction and the ack carries the budget state.",
            W, 780, 'SEQUENCE · Q1 INGEST WITH RETRY · ' + STATUS_EYEBROW, legend_text={'link': 'HTTPS call', 'muted': 'SQL call / self step', 'accent-return': 'Headline: stored, acked'})
    bottom = 716
    f.actor('E4', 'E4', 180, 216, 64, 72, 'Console client in the SDK', 'exporter', bottom=bottom)
    f.actor('E5', 'E5', 440, 216, 64, 72, 'Caddy', 'Caddy 2, automatic HTTPS', bottom=bottom)
    f.actor('E6', 'E6', 700, 216, 64, 72, 'Console server', 'Fastify 5, Node 24', focal=True, bottom=bottom)
    f.actor('E8', 'E8', 960, 216, 64, 72, 'PostgreSQL 17', 'postgres:17, port not published', bottom=bottom)
    f.frame('ALT', 124, 300, 852, 400, [(196, 314, '[5xx: Postgres down or pool full]'), (196, 480, '[else]')], divider=460)
    f.msg('E4', 'E5', 184, '/V1/EVENTS', rels=['R3'], style='link')
    f.msg('E5', 'E6', 224, 'FORWARD', rels=['R5'], style='muted')
    f.self_msg('E6', 248, 'VALIDATE ITEMS')
    f.msg('E6', 'E5', 344, '503', rels=['R5'], style='return', reverse=True)
    f.msg('E5', 'E4', 384, 'RETRY-AFTER', rels=['R3'], style='return', reverse=True)
    f.self_msg('E4', 408, 'KEEP · BACKOFF')
    f.self_msg('E6', 504, 'DE-DUPLICATE')
    f.msg('E6', 'E8', 560, 'ON CONFLICT', rels=['R6'], style='muted')
    f.msg('E8', 'E6', 600, 'COMMIT', rels=['R6'], style='return', reverse=True)
    f.msg('E6', 'E5', 640, '200 + BUDGET', rels=['R5'], style='return', reverse=True)
    f.msg('E5', 'E4', 680, '200 + BUDGET', rels=['R3'], style='accent-return', reverse=True)
    f.callout(['also retried: network errors,', "408, 429 and Caddy's 502"], 716, 352, ((714, 346), (696, 336), (676, 344)))
    f.callout(['replaying a batch', 'changes nothing'], 1000, 556, ((996, 552), (980, 548), (944, 559)))
    f.extra_html = ('    <h2>Exporter: what each answer means (from the design doc)</h2>\n'
                    '    <table><colgroup><col style="width:36%"><col style="width:64%"></colgroup>'
                    '<thead><tr><th>Answer</th><th>What the exporter does</th></tr></thead><tbody>'
                    + ''.join(f'<tr><td>{md_code(a)}</td><td>{md_code(b)}</td></tr>' for a, b in EXPORTER_ANSWERS)
                    + '</tbody></table>\n')
    return f


def v4():
    f = Seq('v4-approval-sequence', 'Approval: pause, decide, resume', "Sequence for G5: a tool call that needs approval pauses in the app's approvals interceptor, which posts the request to the Console and long-polls it; an admin decides in the web app, the decision is audited and returned and the run resumes; a stopped run cancels its pending approval instead.",
            W, 768, 'SEQUENCE · G5 APPROVAL · ' + STATUS_EYEBROW, legend_text={'focal': 'Focal', 'external': 'Outside', 'backend': 'Container', 'input': 'Person', 'link': 'HTTPS', 'muted': 'In-process', 'async': 'SSE', 'accent-return': 'Headline'})
    bottom = 704
    f.actor('E2', 'E2', 160, 200, 80, 64, ['App or CI job built', 'on Steward'], 'Node, @mainactordev/steward', bottom=bottom)
    f.actor('E4', 'E4', 400, 200, 80, 64, 'Console client in the SDK', 'approvals', bottom=bottom)
    f.actor('E6', 'E6', 640, 200, 80, 64, 'Console server', 'Fastify 5, Node 24', focal=True, bottom=bottom)
    f.actor('E7', 'E7', 880, 200, 80, 64, 'Console web app', 'Vue 3 SPA, served by E6', bottom=bottom)
    f.actor('E1', 'E1', 1120, 200, 80, 64, ['Console user', '(admin / member)'], 'web browser', bottom=bottom)
    f.frame('ALT', 104, 368, 1032, 328, [(176, 382, '[an admin decides]'), (176, 608, '[run stopped: HookCtx.signal]')], divider=588)
    f.msg('E2', 'E4', 184, 'BEFORETOOLCALL', rels=['R1', 'R2'], via=['E3'], style='muted')
    f.msg('E4', 'E6', 224, 'POST APPROVALS', rels=['R4', 'R5'], via=['E5'], style='link')
    f.msg('E6', 'E7', 264, 'SSE · INBOX', rels=['R8', 'R5'], via=['E5'], style='async', reverse=True)
    f.msg('E4', 'E6', 304, 'GET ?WAIT=25', rels=['R4', 'R5'], via=['E5'], style='link')
    f.msg('E6', 'E4', 344, 'PENDING', rels=['R4', 'R5'], via=['E5'], style='return', reverse=True)
    f.msg('E1', 'E7', 408, 'ADMINS DECIDE', rels=['R7'], style='muted')
    f.msg('E7', 'E6', 448, 'POST DECISION', rels=['R8', 'R5'], via=['E5'], style='link')
    f.self_msg('E6', 472, 'AUDITED')
    f.msg('E6', 'E4', 528, 'DECISION', rels=['R4', 'R5'], via=['E5'], style='accent-return', reverse=True)
    f.msg('E4', 'E2', 568, 'HOOK RESULT', rels=['R1', 'R2'], via=['E3'], style='return', reverse=True)
    f.msg('E2', 'E4', 636, 'STOP · SIGNAL', rels=['R1', 'R2'], via=['E3'], style='muted')
    f.msg('E4', 'E6', 676, 'DELETE', rels=['R4', 'R5'], via=['E5'], style='link')
    f.callout(['re-polled until decided;', 'expires at min(30 min,', 'remaining wall) → deny'], 656, 304, ((654, 338), (636, 330), (616, 343)))
    f.callout(['approve → allow', 'deny → deny + reason', 'edit → modify'], 184, 424, ((300, 470), (340, 520), (356, 566)))
    return f


def v5():
    f = Fig('v5-threat-model', 'Threat model: permitted and forbidden ingress', 'Secure paved road: browsers and app hosts reach the Console only through Caddy on 80/443 with a session or a key; direct SQL to Postgres and an install with logins off on a non-loopback address are refused; dumps leave the server only as the operator\'s encrypted copy, and alerts go out signed.',
            W, 680, 'THREAT MODEL · SECURE PAVED ROAD · ' + STATUS_EYEBROW,
            legend_text={'input': 'Person', 'external': 'Outside', 'backend': 'Container', 'focal': 'Focal', 'store': 'Store', 'chip': 'Part of box',
                         'link': 'Permitted', 'badge': 'Threat ID', 'muted': 'Internal', 'forbidden': 'Forbidden'})
    f.text(40, 76, 'UNTRUSTED · INTERNET + APP HOSTS')
    f.zone(440, 48, 208, 448, 'TRUST · SERVER EDGE · 80/443', trust=['server edge'])
    check('80/443' in TRUST_LINE, 'v5: 80/443 not on the Trust zones line')
    f.zone(688, 160, 376, 272, 'TRUST · SERVER INTERNAL', trust=['server internal'])
    f.zone(888, 472, 176, 128, 'TRUST · OFF-SERVER BACKUP', trust=['off-server backup'])
    f.node('E1', ['E1'], 40, 96, 288, 96, 'PERSON', 'Console user (admin / member)', 'web browser',
           chips=[chip('Console web app', 'Vue 3 SPA', eid='E7')])
    f.node('host', [], 40, 256, 288, 160, 'HOST', 'App host', 'machines that run apps', treat='external', vocab=TRUST_LINE,
           chips=[chip('Console client in the SDK', 'exporter', eid='E4'), chip('App not built on Steward', 'OpenTelemetry', eid='E11'),
                  chip('steward serve', 'Steward SDK over HTTP', eid='E12')])
    f.node('E5', ['E5'], 464, 80, 160, 400, 'CONTAINER', 'Caddy', 'Caddy 2, automatic HTTPS', zone=0)
    f.node('E6', ['E6'], 808, 208, 176, 64, 'CONTAINER', 'Console server', 'Fastify 5, Node 24', treat='focal', absorbs=['E9'], zone=1)
    f.node('E8', ['E8'], 720, 352, 160, 64, 'CONTAINER', 'PostgreSQL 17', 'port not published', treat='store', badge=['T3'], zone=1)
    f.node('E10', ['E10'], 904, 352, 144, 64, 'CONTAINER', 'Backup volume', 'pg_dump files', treat='store', zone=1)
    f.node('E14', ['E14'], 904, 504, 144, 80, 'EXTERNAL', ['Off-server', 'backup copy'], 'encrypted', zone=2)
    f.node('E13', ['E13'], 1096, 80, 144, 80, 'EXTERNAL', ['Alert webhook', 'receiver'], 'HTTPS endpoint', badge=['T8'])
    f.text(1096, 68, 'TRUST · ' + E['E13']['zone'].upper())
    p = f.path([(328, 144), (464, 144)], 'E1', 'E5', rels=['R8'], style='link')
    f.label('HTTPS · COOKIE', p, 0, 'above', 384)
    f.badge(['T5', 'T6', 'T7', 'T10'], p, 0, 'below', 384)
    p = f.path([(328, 328), (464, 328)], 'host', 'E5', rels=['R3', 'R4', 'R11', 'R12'], style='link')
    f.label('HTTPS · KEY', p, 0, 'above', 384)
    f.badge(['T1', 'T2', 'T4'], p, 0, 'below', 384)
    p = f.path([(624, 240), (808, 240)], 'E5', 'E6', rels=['R5'], style='muted')
    f.label('HTTP · COMPOSE', p, 0, 'above', 748)
    f.badge(['T15'], p, 0, 'below', 748)
    f.path([(848, 272), (848, 352)], 'E6', 'E8', rels=['R6', 'R9'], style='muted')
    f.path([(944, 272), (944, 352)], 'E6', 'E10', rels=['R10'], style='muted')
    p = f.path([(984, 224), (1120, 224), (1120, 160)], 'E6', 'E13', rels=['R13'], style='link')
    f.label('SIGNED WEBHOOK', p, 1, 'right', 192)
    p = f.path([(976, 416), (976, 504)], 'E10', 'E14', rels=['R14'], style='muted')
    f.label('ENCRYPTED COPY', p, 0, 'right', 452)
    f.badge(['T13'], p, 0, 'left', 452)
    p = f.path([(328, 536), (800, 536), (800, 440)], threats=['T3'], style='forbidden')
    f.label('DIRECT SQL', p, 0, 'above', 400)
    f.badge(['T3'], p, 0, 'below', 400)
    p = f.path([(1000, 56), (1000, 152)], threats=['T11'], style='forbidden')
    f.label('LOGINS OFF', p, 0, 'right', 84)
    f.badge(['T11'], p, 0, 'right', 112)
    return f


def v6a():
    f = ER('v6a-data-telemetry', 'Data model: telemetry tables', 'ER view of the telemetry tables: a project has many keys and many spans; each span may have one usage row and many content items; every telemetry row is keyed by project first.',
           W, 560, 'ER · TELEMETRY TABLES · ' + STATUS_EYEBROW, legend_text={'focal': 'Aggregate root', 'backend': 'Table'})
    f.entity('projects', 40, 96, 240, ['# id', 'name', 'content on/off', 'redaction rules', 'retention days per class', 'budget soft/hard USD', 'keep: until deleted by an admin'], focal=True)
    f.entity('spans', 480, 96, 240, ['#→ project_id', '# span_id', 'trace_id · parent_span_id', 'run_id · session_id', 'agent id + version', 'kind · name · status · error',
                                     'started_at · ended_at · received_at', 'attrs JSONB', 'keep: run details: 1 year default'])
    f.entity('usage', 1000, 96, 240, ['#→ project_id', '#→ span_id', 'trace_id · run_id · session_id', 'agent id + version', 'provider · model_id · model',
                                      'tokens (4 kinds) · priced', 'cost_usd (numeric, null = unpriced)', 'ts · received_at', 'keep: forever'])
    f.entity('project_keys', 40, 320, 240, ['# id', '→ project_id', 'key id · SHA-256 of secret', 'label · scope · created_by', 'last_used_at · revoked_at',
                                            'dropped and rejected counts', 'clock-skew flag', 'keep: kept (audit)'])
    f.entity('content', 1000, 352, 240, ['#→ project_id', '#→ span_id', '# kind · seq', 'redacted text · bytes', 'truncated · received_at', 'keep: 30 days default'])
    f.rel([(280, 128), (480, 128)], 'projects', 'spans', '1', 'N', ('key', 'project_id'), (0, 'above', 298), (0, 'above', 462))
    f.rel([(160, 236), (160, 320)], 'projects', 'project_keys', '1', 'N', ('holds', 'project_id'), (0, 'right', 252), (0, 'right', 304))
    f.rel([(720, 128), (1000, 128)], 'spans', 'usage', '1', '0..1', ('key', 'span_id'), (0, 'above', 738), (0, 'above', 974))
    f.rel([(600, 264), (600, 400), (1000, 400)], 'spans', 'content', '1', 'N', ('key', 'span_id'), (0, 'right', 282), (1, 'above', 982))
    return f


def v6b():
    f = ER('v6b-data-control', 'Data model: budgets, alerts and approvals', 'ER view of the budget and approval tables: a project has many budget alerts, at most one alert webhook and many approval requests.',
           W, 460, 'ER · CONTROL TABLES (1 OF 2) · ' + STATUS_EYEBROW, legend_text={'focal': 'Aggregate root', 'backend': 'Table'})
    f.entity('projects', 520, 64, 240, ['# id', 'budget soft/hard USD', 'keep: until deleted by an admin'], focal=True)
    f.entity('budget_alerts', 160, 232, 240, ['#→ project_id', '# period', '# threshold', 'keep: forever (small)'])
    f.entity('project_webhooks', 520, 232, 240, ['#→ project_id', 'URL', 'encrypted signing secret', 'keep: until removed'])
    f.entity('approvals', 880, 232, 240, ['# id', '→ project_id', 'run_id · span_id · tool', 'args (redacted)', 'state · expires_at',
                                          'decider · decision · reason', 'edited args', 'keep: 30 days after the decision'])
    f.rel([(560, 148), (560, 192), (280, 192), (280, 232)], 'projects', 'budget_alerts', '1', 'N', ('key', 'project_id'), (0, 'right', 162), (2, 'right', 212))
    f.rel([(640, 148), (640, 232)], 'projects', 'project_webhooks', '1', '0..1', ('key', 'project_id'), (0, 'right', 162), (0, 'right', 216))
    f.rel([(720, 148), (720, 192), (1000, 192), (1000, 232)], 'projects', 'approvals', '1', 'N', ('holds', 'project_id'), (0, 'right', 162), (2, 'right', 212))
    return f


def v6c():
    f = ER('v6c-data-agents-evals', 'Data model: agents and evals', 'ER view of the agent and eval tables: a project has agents with immutable versions and aliases that point at a version, and eval runs with per-case results, each run naming the agent version it tested.',
           W, 580, 'ER · CONTROL TABLES (2 OF 2) · ' + STATUS_EYEBROW, legend_text={'focal': 'Aggregate root', 'backend': 'Table'})
    f.entity('projects', 520, 64, 240, ['# id', 'name', 'keep: until deleted by an admin'], focal=True)
    f.entity('agents', 664, 232, 240, ['#→ project_id', '# agent_id', 'keep: forever'])
    f.entity('eval_runs', 976, 232, 240, ['# id', '→ project_id', 'suite · git SHA', 'agent version · gate verdict', 'keep: forever (small)'])
    f.entity('agent_aliases', 352, 412, 240, ['#→ project_id · agent_id', '# alias', 'agent_aliases.version', 'keep: forever'])
    f.entity('agent_versions', 664, 412, 240, ['#→ project_id · agent_id', '# version', 'immutable versioned configs', 'keep: forever'])
    f.entity('eval_results', 976, 412, 240, ['# id', '→ eval_run_id', 'trace IDs', 'keep: forever (small)'])
    f.rel([(664, 148), (664, 200), (784, 200), (784, 232)], 'projects', 'agents', '1', 'N', ('key', 'project_id'), (0, 'right', 162), (2, 'right', 216))
    f.rel([(712, 148), (712, 176), (1096, 176), (1096, 232)], 'projects', 'eval_runs', '1', 'N', ('holds', 'project_id'), (0, 'right', 162), (2, 'right', 212))
    f.rel([(824, 316), (824, 412)], 'agents', 'agent_versions', '1', 'N', ('key', 'agent_id'), (0, 'right', 330), (0, 'right', 398))
    f.rel([(744, 316), (744, 372), (472, 372), (472, 412)], 'agents', 'agent_aliases', '1', 'N', ('key', 'agent_id'), (0, 'right', 330), (2, 'right', 398))
    f.rel([(592, 464), (664, 464)], 'agent_aliases', 'agent_versions', 'N', '1', ('doc', 'aliases (prod, staging) that point at a version'), (0, 'above', 608), (0, 'above', 650))
    f.rel([(1096, 344), (1096, 412)], 'eval_runs', 'eval_results', '1', 'N', ('holds', 'eval_run_id'), (0, 'right', 358), (0, 'right', 398))
    f.rel([(976, 300), (936, 300), (936, 470), (904, 470)], 'eval_runs', 'agent_versions', 'N', '1', ('holds', 'agent version'), (0, 'above', 956), (2, 'above', 920))
    return f


def v7():
    f = Fig('v7-deployment', "Deployment on the owner's server", "Deployment: one Docker Compose host runs Caddy (the only published ports, 80 and 443), a single Console container serving the API and the built web app, and PostgreSQL 17 with no published port; the operator copies the backups volume off the server, encrypted.",
            W, 600, 'DEPLOYMENT · OWNER\'S SERVER · ' + STATUS_EYEBROW, legend_text={'link': 'Published ingress', 'muted': 'Compose network', 'accent-dash': 'Operator copy (Q5)', 'backend': 'Container', 'external': 'Off the server', 'store': 'Data', 'chip': 'Artifact'})
    server = re.search(r'(\d vCPU / \d+ GB)', TEXT).group(1)
    f.zone(144, 96, 848, 396, f'SERVER · DOCKER COMPOSE · {server.upper()}', trust=['server edge', 'server internal'], check_label=False, artifacts=True)
    f.zone(1024, 340, 216, 144, 'OFF-SERVER BACKUP', trust=['off-server backup'])
    f.node('E5', ['E5'], 168, 128, 200, 96, 'CONTAINER', 'Caddy', 'Caddy 2, automatic HTTPS', chips=[chip('caddy', '2', of='E5')], zone=0)
    f.node('E6', ['E6'], 448, 128, 240, 128, 'CONTAINER', 'Console server', 'Fastify 5, Node 24', treat='focal', absorbs=['E9'], replica='x1',
           chips=[chip('Console server', 'Node 24', 'E6'), chip('Console web app', 'Vue 3', 'E7')], zone=0)
    f.node('E8', ['E8'], 768, 128, 200, 96, 'CONTAINER', 'PostgreSQL 17', 'port not published', treat='store', chips=[chip('postgres', '17', of='E8')], zone=0)
    f.node('vol', [], 448, 328, 240, 148, 'VOLUME', 'Volumes', '', treat='store', vocab=OPS,
           chips=[chip('pgdata', 'volume', volume=True), chip('backups', '14 days', eid='E10', volume=True), chip('caddy data', 'volume', volume=True)], zone=0)
    f.node('E14', ['E14'], 1040, 380, 184, 64, 'EXTERNAL', 'Off-server backup copy', 'encrypted (e.g. restic)', zone=1)
    p = f.path([(40, 176), (168, 176)], None, 'E5', rels=['R3', 'R4', 'R8', 'R11', 'R12'], style='link')
    f.label(':80 · :443', p, 0, 'above', 86)
    p = f.path([(368, 176), (448, 176)], 'E5', 'E6', rels=['R5'], style='muted')
    f.label('HTTP', p, 0, 'above')
    p = f.path([(688, 176), (768, 176)], 'E6', 'E8', rels=['R6', 'R9'], style='muted')
    f.label('SQL', p, 0, 'above')
    p = f.path([(568, 256), (568, 328)], 'E6', 'vol', rels=['R10'], style='muted')
    f.label('DAILY DUMP', p, 0, 'right', 290)
    p = f.path([(688, 412), (1040, 412)], 'vol', 'E14', rels=['R14'], style='accent-dash')
    f.label('ENCRYPTED COPY', p, 0, 'above', 760)
    f.callout(['jobs inside the Console:', 'retention hourly,', 'backup daily 03:00 UTC,', 'restore check weekly'], 168, 300, ((340, 286), (400, 262), (452, 248)))
    check(all(s in JOBS for s in ('retention hourly', 'backup daily 03:00 UTC', 'restore check weekly')), 'v7: job schedule not in the Operations table')
    return f


# ───────────────────────── pages ─────────────────────────
CSS = f'''
    *, *::before, *::after {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{ font-family: {FN}; background: {PAPER}; color: {INK}; padding: 3rem 2rem; }}
    .frame {{ max-width: {W}px; margin: 0 auto; }}
    .diagram-container {{ width: 100%; overflow-x: auto; }}
    .eyebrow {{ font-family: {FM}; font-size: 0.66rem; letter-spacing: 0.18em; text-transform: uppercase; color: {MUTED}; margin-bottom: 0.5rem; }}
    h1 {{ font-family: {FT}; font-size: 1.75rem; font-weight: 700; margin-bottom: 0.5rem; }}
    h2 {{ font-family: {FT}; font-size: 1.15rem; font-weight: 700; margin: 2.5rem 0 0.35rem; }}
    .lede {{ color: {MUTED}; font-size: 0.9rem; margin-bottom: 1.25rem; max-width: 860px; }}
    .fidelity {{ font-family: {FM}; font-size: 0.72rem; color: {MUTED}; margin: 0.5rem 0 1.5rem; max-width: {W}px; }}
    svg {{ width: 100%; min-width: {W}px; display: block; }}
    table {{ width: 100%; border-collapse: collapse; font-size: 0.82rem; margin: 0.5rem 0 2rem; background: #fff; border: 1px solid {ink(0.12)}; table-layout: fixed; }}
    th, td {{ text-align: left; padding: 0.45rem 0.65rem; border-bottom: 1px solid {ink(0.08)}; vertical-align: top; }}
    th {{ font-family: {FM}; font-size: 0.64rem; letter-spacing: 0.12em; text-transform: uppercase; color: {MUTED}; font-weight: 500; }}
    code {{ font-family: {FM}; font-size: 0.76rem; }}
    .tid {{ font-family: {FM}; white-space: nowrap; }}
    @media print {{ .diagram-container {{ overflow-x: visible; }} svg {{ min-width: 0; }} }}
'''
FONTS = '<link href="https://fonts.googleapis.com/css2?family=Poppins:ital,wght@0,500;0,700;1,500&family=Inter:wght@400;500;600&family=Geist+Mono:wght@400;500;600&display=swap" rel="stylesheet">'
STRIDE = {'S': 'Spoofing', 'T': 'Tampering', 'R': 'Repudiation', 'I': 'Information disclosure', 'D': 'Denial of service', 'E': 'Elevation of privilege'}


def md_code(s):
    return re.sub(r'`([^`]+)`', lambda m: f'<code>{m.group(1)}</code>', _html.escape(s, quote=False))


def stride_table():
    rows_ = []
    for tid in sorted(THREATS, key=num):
        for t in THREATS[tid]:
            letters = ', '.join(f'{l} · {STRIDE[l]}' for l in t['letters']) or 'not given in the doc'
            rows_.append(f'<tr><td class="tid">{tid}</td><td>{md_code(t["crossing"])}</td><td>{letters}</td>'
                         f'<td>{md_code(t["threat"])}</td><td>{md_code(t["control"])}</td></tr>')
    return ('<table><colgroup><col style="width:6%"><col style="width:22%"><col style="width:16%"><col style="width:18%"><col style="width:38%"></colgroup>'
            '<thead><tr><th>ID</th><th>Crossing</th><th>STRIDE</th><th>Threat</th><th>Control (code seam)</th></tr></thead><tbody>'
            + '\n'.join(rows_) + '</tbody></table>')


def page(title, body):
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{esc(title)}</title>
  {FONTS}
  <style>{CSS}</style>
</head>
<body>
  <div class="frame">
{body}
  </div>
</body>
</html>
'''


VIEWS = [('V1', v1), ('V2', v2), ('V3', v3), ('V4', v4), ('V5', v5), ('V6', v6a), ('V6', v6b), ('V6', v6c), ('V7', v7)]


def main():
    sections, report, v6_tables = [], [], {}
    for vid, fn in VIEWS:
        f = fn()
        svg = f.svg()
        note, data = f.fidelity()
        if isinstance(f, ER):
            v6_tables[f.slug] = list(f.tables)
        elif plan_ids(vid):  # the drawn elements must be exactly the View plan's list
            check(set(data['shown']) == plan_ids(vid),
                  f'{f.slug}: draws {sorted(data["shown"], key=num)} but the View plan lists {sorted(plan_ids(vid), key=num)}')
        if f.slug == 'v5-threat-model':
            off = sorted(set(THREATS) - f.threats_drawn, key=num)
            note += f' Threats badged: {", ".join(sorted(f.threats_drawn, key=num))}; in the table only (no boundary crossing drawn): {", ".join(off)}.'
        vp = VIEWPLAN[vid]
        sec = (f'    <p class="eyebrow">{esc(f.eyebrow)}</p>\n'
               f'    <h2 id="{f.slug}">{esc(vp["title"])} · {esc(f.title)}</h2>\n'
               f'    <p class="lede">{esc(f.desc)} <em>Why this view:</em> {md_code(vp["why"])}.</p>\n'
               f'    <div class="diagram-container">\n{svg}\n    </div>\n'
               f'    <p class="fidelity">Fidelity: {esc(note)}</p>\n'
               + (f'    <h2>STRIDE threats (from the Security table)</h2>\n    {stride_table()}\n' if f.slug == 'v5-threat-model' else '')
               + getattr(f, 'extra_html', ''))
        standalone = sec.replace('<h2 id=', '<h1 id=', 1).replace(f' · {esc(f.title)}</h2>', f' · {esc(f.title)}</h1>', 1)
        (HERE / f'{f.slug}.html').write_text(page(f'{vp["title"]} · {f.title}', standalone))
        sections.append(sec)
        report.append((f.slug, note))
    tel = v6_tables['v6a-data-telemetry']
    ctl = [t for k, ts in v6_tables.items() if k != 'v6a-data-telemetry' for t in ts]
    check(set(tel) == set(V6_TELEMETRY), f'V6 telemetry view draws {tel}, View plan lists {V6_TELEMETRY}')
    check(set(ctl) == set(V6_CONTROL), f'V6 control views draw {sorted(set(ctl))}, View plan lists {V6_CONTROL}')
    intro = ('    <p class="eyebrow">STEWARD CONSOLE · DESIGN VIEWS · ' + esc(STATUS_EYEBROW) + '</p>\n'
             '    <h1>Steward Console: design views</h1>\n'
             f'    <p class="lede">Drawn by <code>gen.py</code> from the design model in <code>{DOC.name}</code> '
             f'({len(E)} elements, {len(R)} relations, {len(TABLES)} tables, {len(THREATS)} threats). Target state: everything except '
             + ', '.join(f'{e} ({esc(E[e]["name"])})' for e in BUILT) + ' is planned and not built.</p>\n')
    (HERE / 'index.html').write_text(page('Steward Console: design views', intro + '\n'.join(sections)))
    for slug, note in report:
        print(f'{slug}: {note}')
    for w in DOC_WARN:
        print('DOC CHECK:', w)


if __name__ == '__main__':
    try:
        main()
    except BuildError as e:
        print('BUILD FAILED:', e, file=sys.stderr)
        sys.exit(1)
