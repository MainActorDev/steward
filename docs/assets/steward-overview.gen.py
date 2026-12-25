#!/usr/bin/env python3
"""Writes the README overview figure in two skins:

    docs/assets/steward-overview.svg        (light)
    docs/assets/steward-overview-dark.svg   (dark)

Run from anywhere: `python3 docs/assets/steward-overview.gen.py`. Standard library only.

Colours are the Console's design tokens (DESIGN.md, token sheet A, light and dark). Text uses system font stacks,
because GitHub shows README SVGs through <img>: no web fonts, no scripts, nothing external. The build fails (assert)
when geometry leaves the 4 px grid, a label mask touches a stroke or a node, or a sublabel or legend runs out of room.
"""
from __future__ import annotations

from html import escape
from pathlib import Path

HERE = Path(__file__).resolve().parent
SLUG = 'steward-overview'
W, H = 920, 584

SANS = "ui-sans-serif, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"
MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace'

# Token sheet A (DESIGN.md). Role → (light, dark).
SKINS = {
    'light': {
        'paper': '#ffffff', 'frame': '#e2e8f0', 'ink': '#0f172a', 'muted': '#475569', 'arrow': '#64748b',
        'node_fill': '#ffffff', 'node_stroke': '#cbd5e1', 'store_fill': '#f1f5f9',
        'accent_fill': '#eff6ff', 'accent_stroke': '#2563eb', 'accent_text': '#1d4ed8',
    },
    'dark': {
        'paper': '#0f172a', 'frame': '#1e293b', 'ink': '#f1f5f9', 'muted': '#a6b3c6', 'arrow': '#7c8ba1',
        'node_fill': '#1e293b', 'node_stroke': '#334155', 'store_fill': '#020617',
        'accent_fill': '#172554', 'accent_stroke': '#60a5fa', 'accent_text': '#93c5fd',
    },
}

# Type ramp (px in viewBox units; GitHub shows the figure at about 0.9×).
NAME_FS, SUB_FS, TAG_FS, LABEL_FS, NOTE_FS, LEGEND_FS = 14, 11, 9, 9.5, 11, 11
MONO_ADV = 0.62   # em per mono character, with headroom for Menlo / Consolas
SANS_ADV = 0.56   # em per sans character (system UI faces)
LABEL_TRACK = 0.06

NH = 88                         # node height
ROW1, ROW2, ROW3 = 32, 232, 424
COL_L, COL_C, COL_R = 16, 328, 704
WS, WC = 200, 264               # side and centre column widths

# id: (x, y, w, kind, tag, name, sub1, sub2)
NODES = {
    'clients': (COL_L, ROW1, WS, 'node', 'IN', 'Chat and MCP clients', 'conversation API', 'MCP over HTTP or stdio'),
    'app': (COL_C, ROW1, WC, 'accent', 'SDK', 'Your app + Steward SDK', 'loop · tools + policy · memory', 'telemetry · eval harness'),
    'model': (COL_R, ROW1, WS, 'node', 'MODEL', 'Model provider', 'OpenAI-compatible API', 'Anthropic · Claude CLI'),
    'otel': (COL_L, ROW2, WS, 'node', 'OTLP', 'OpenTelemetry apps', 'not built on Steward', 'POST /otlp/v1/traces'),
    'console': (COL_C, ROW2, WC, 'accent', 'CONSOLE', 'Steward Console', 'runs · traces · cost · live', 'budgets · approvals · evals'),
    'people': (COL_R, ROW2, WS, 'node', 'PEOPLE', 'People', 'the Console web app', 'admins and members'),
    'ci': (COL_L, ROW3, WS, 'node', 'CI', 'CI job', 'npx steward-eval post', 'exit code = gate verdict'),
    'pg': (COL_C, ROW3, WC, 'store', 'DB', 'PostgreSQL 17', 'runs · spans · usage', 'daily pg_dump backups'),
}

assert len(NODES) <= 9


def mono_w(text: str, fs: float, track: float = 0.0) -> float:
    return len(text) * (MONO_ADV + track) * fs


def sans_w(text: str, fs: float) -> float:
    return len(text) * SANS_ADV * fs


def on_grid(*vals: float) -> None:
    for v in vals:
        assert v % 4 == 0, f'off the 4 px grid: {v}'


class Fig:
    def __init__(self, skin: str) -> None:
        self.c = SKINS[skin]
        self.skin = skin
        self.id = SLUG if skin == 'light' else f'{SLUG}-dark'
        self.arrows: list[str] = []
        self.labels: list[str] = []
        self.nodes: list[str] = []
        self.vstrokes: list[tuple[float, float, float]] = []   # (x, y1, y2)
        self.hstrokes: list[tuple[float, float, float]] = []   # (y, x1, x2)
        self.masks: list[tuple[float, float, float, float]] = []
        self.n_arrows = 0

    # --- connectors -------------------------------------------------------------------------------------------------
    def path(self, pts: list[tuple[float, float]], dashed: bool = False, r: float = 8) -> None:
        """Orthogonal polyline through pts, corners rounded at r, arrowhead at the last point."""
        for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
            assert x1 == x2 or y1 == y2, f'diagonal segment {(x1, y1)} → {(x2, y2)}'
            if x1 == x2:
                self.vstrokes.append((x1, min(y1, y2), max(y1, y2)))
            else:
                self.hstrokes.append((y1, min(x1, x2), max(x1, x2)))
        d = [f'M{pts[0][0]},{pts[0][1]}']
        for i in range(1, len(pts) - 1):
            (px, py), (cx, cy), (nx, ny) = pts[i - 1], pts[i], pts[i + 1]
            seg_in = abs(cx - px) + abs(cy - py)
            seg_out = abs(nx - cx) + abs(ny - cy)
            assert seg_in > r and seg_out > r, 'segment shorter than the corner radius'
            ix = cx - r * (1 if cx > px else -1 if cx < px else 0)
            iy = cy - r * (1 if cy > py else -1 if cy < py else 0)
            ox = cx + r * (1 if nx > cx else -1 if nx < cx else 0)
            oy = cy + r * (1 if ny > cy else -1 if ny < cy else 0)
            d.append(f'L{ix},{iy} Q{cx},{cy} {ox},{oy}')
        d.append(f'L{pts[-1][0]},{pts[-1][1]}')
        dash = ' stroke-dasharray="5,4"' if dashed else ''
        self.arrows.append(
            f'<path d="{" ".join(d)}" fill="none" stroke="{self.c["arrow"]}" stroke-width="1.4"{dash} '
            f'marker-end="url(#{self.id}-arrow)"/>')
        self.n_arrows += 1

    def label(self, text: str, x: float, cy: float, anchor: str = 'middle') -> None:
        """A masked arrow label. x is the centre (middle), the right end (end) or the left end (start)."""
        assert len(text) <= 14 and text == text.upper()
        tw = mono_w(text, LABEL_FS, LABEL_TRACK)
        pad = 4
        if anchor == 'middle':
            x0, x1 = x - tw / 2 - pad, x + tw / 2 + pad
        elif anchor == 'end':
            x0, x1 = x - tw - pad, x + pad
        else:
            x0, x1 = x - pad, x + tw + pad
        y0, y1 = cy - 7, cy + 7
        self.masks.append((x0, y0, x1, y1))
        self.labels.append(
            f'<rect x="{x0:.1f}" y="{y0}" width="{x1 - x0:.1f}" height="{y1 - y0}" rx="2" fill="{self.c["paper"]}"/>'
            f'<text x="{x}" y="{cy + 3.5}" fill="{self.c["muted"]}" font-size="{LABEL_FS}" font-weight="600" '
            f'font-family="{MONO}" text-anchor="{anchor}" letter-spacing="{LABEL_TRACK}em">{escape(text)}</text>')

    def note(self, text: str, x: float, y: float, anchor: str) -> None:
        """An italic caption (no mask): checked as a box like a mask."""
        tw = sans_w(text, NOTE_FS)
        x0, x1 = (x - tw, x) if anchor == 'end' else (x, x + tw)
        self.masks.append((x0, y - NOTE_FS, x1, y + 3))
        self.labels.append(
            f'<text x="{x}" y="{y}" fill="{self.c["muted"]}" font-size="{NOTE_FS}" font-style="italic" '
            f'font-family="{SANS}" text-anchor="{anchor}">{escape(text)}</text>')

    # --- nodes ------------------------------------------------------------------------------------------------------
    def node(self, key: str) -> None:
        x, y, w, kind, tag, name, sub1, sub2 = NODES[key]
        on_grid(x, y, w, NH)
        c = self.c
        fill = {'node': c['node_fill'], 'store': c['store_fill'], 'accent': c['accent_fill']}[kind]
        stroke = c['accent_stroke'] if kind == 'accent' else c['node_stroke']
        sw = 1.6 if kind == 'accent' else 1
        tag_c = c['accent_text'] if kind == 'accent' else c['muted']
        tag_w = mono_w(tag, TAG_FS, 0.08) + 10
        for s in (sub1, sub2):
            assert mono_w(s, SUB_FS) <= w - 24, f'sublabel too long for {key}: {s!r}'
        assert sans_w(name, NAME_FS) * 1.08 <= w - 24, f'name too long for {key}'
        self.nodes.append(
            f'<g><rect x="{x}" y="{y}" width="{w}" height="{NH}" rx="6" fill="{c["paper"]}"/>'
            f'<rect x="{x}" y="{y}" width="{w}" height="{NH}" rx="6" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>'
            f'<rect x="{x + 12}" y="{y + 10}" width="{tag_w:.1f}" height="14" rx="2" fill="none" stroke="{tag_c}" '
            f'stroke-opacity="0.5" stroke-width="0.8"/>'
            f'<text x="{x + 17}" y="{y + 20}" fill="{tag_c}" font-size="{TAG_FS}" font-family="{MONO}" '
            f'letter-spacing="0.08em">{escape(tag)}</text>'
            f'<text x="{x + 12}" y="{y + 44}" fill="{c["ink"]}" font-size="{NAME_FS}" font-weight="600" '
            f'font-family="{SANS}">{escape(name)}</text>'
            f'<text x="{x + 12}" y="{y + 62}" fill="{c["muted"]}" font-size="{SUB_FS}" font-family="{MONO}">{escape(sub1)}</text>'
            f'<text x="{x + 12}" y="{y + 77}" fill="{c["muted"]}" font-size="{SUB_FS}" font-family="{MONO}">{escape(sub2)}</text>'
            f'</g>')

    # --- checks -----------------------------------------------------------------------------------------------------
    def check(self) -> None:
        rects = [(x, y, x + w, y + NH) for (x, y, w, *_rest) in NODES.values()]
        for (mx0, my0, mx1, my1) in self.masks:
            assert 0 <= mx0 and mx1 <= W and 0 <= my0 and my1 <= H, 'label outside the viewBox'
            for (x0, y0, x1, y1) in rects:
                assert mx1 <= x0 or mx0 >= x1 or my1 <= y0 or my0 >= y1, f'label {(mx0, my0)} overlaps a node'
            for (x, y1, y2) in self.vstrokes:
                if y2 > my0 and y1 < my1:
                    assert x <= mx0 - 6 or x >= mx1 + 6, f'label at {(mx0, my0)} within 6 px of a vertical stroke at x={x}'
            for (y, x1, x2) in self.hstrokes:
                if x2 > mx0 and x1 < mx1:
                    assert y <= my0 - 6 or y >= my1 + 6, f'label at {(mx0, my0)} within 6 px of a horizontal stroke at y={y}'
        # two connectors never share a stroke
        for i, (x, a1, a2) in enumerate(self.vstrokes):
            for (x2, b1, b2) in self.vstrokes[i + 1:]:
                if abs(x - x2) < 12:
                    assert a2 <= b1 or b2 <= a1, 'parallel vertical connectors closer than 12 px'
        assert self.n_arrows <= 12

    # --- legend -----------------------------------------------------------------------------------------------------
    def legend(self) -> str:
        c = self.c
        y = 560
        out = [f'<line x1="16" y1="536" x2="{W - 16}" y2="536" stroke="{c["frame"]}" stroke-width="1"/>']
        x = 16
        items = [   # (swatch kind or 'solid' / 'dashed' line, text)
            ('accent', 'Steward (this repo)'),
            ('node', 'your systems and outside services'),
            ('store', 'database'),
            ('solid', 'data sent'),
            ('dashed', 'read back by the SDK'),
        ]
        for style, text in items:
            if style in ('accent', 'node', 'store'):
                fill = {'node': c['node_fill'], 'store': c['store_fill'], 'accent': c['accent_fill']}[style]
                stroke = c['accent_stroke'] if style == 'accent' else c['node_stroke']
                out.append(f'<rect x="{x}" y="{y - 9}" width="16" height="12" rx="2" fill="{fill}" stroke="{stroke}" '
                           f'stroke-width="{1.6 if style == "accent" else 1}"/>')
                gx = x + 24
            else:
                dash = ' stroke-dasharray="5,4"' if style == 'dashed' else ''
                out.append(f'<line x1="{x}" y1="{y - 3}" x2="{x + 24}" y2="{y - 3}" stroke="{c["arrow"]}" '
                           f'stroke-width="1.4"{dash} marker-end="url(#{self.id}-arrow)"/>')
                gx = x + 34
            out.append(f'<text x="{gx}" y="{y}" fill="{c["muted"]}" font-size="{LEGEND_FS}" font-family="{SANS}">'
                       f'{escape(text)}</text>')
            x = gx + sans_w(text, LEGEND_FS) + 28
        assert x - 28 <= W - 16, f'legend runs past the right edge ({x - 28:.0f} > {W - 16})'
        return ''.join(out)

    # --- the figure -------------------------------------------------------------------------------------------------
    def build(self) -> str:
        mid1, mid2 = ROW1 + NH // 2, ROW2 + NH // 2
        app_cx = COL_C + WC // 2
        ev_x, ctl_x = app_cx - 24, app_cx + 24
        in_hi, in_lo = ROW2 + 28, ROW2 + 60       # two ports on the Console's left edge
        on_grid(mid1, mid2, ev_x, ctl_x, in_hi, in_lo)

        # row 1: clients → app → model
        self.path([(COL_L + WS, mid1), (COL_C, mid1)])
        self.path([(COL_C + WC, mid1), (COL_R, mid1)])
        self.label('MODEL CALLS', (COL_C + WC + COL_R) / 2, mid1 - 16)
        # app ↔ Console: events down, control read back up
        self.path([(ev_x, ROW1 + NH), (ev_x, ROW2)])
        self.label('EVENTS', ev_x - 10, ROW1 + NH + 52, 'end')
        self.note('runs · spans · cost', ev_x - 10, ROW1 + NH + 76, 'end')
        self.path([(ctl_x, ROW2), (ctl_x, ROW1 + NH)], dashed=True)
        self.label('CONTROL', ctl_x + 10, ROW1 + NH + 52, 'start')
        self.note('budget · approvals · versions', ctl_x + 10, ROW1 + NH + 76, 'start')
        # into the Console
        self.path([(COL_L + WS, in_hi), (COL_C, in_hi)])
        self.label('OTLP', (COL_L + WS + COL_C) / 2, in_hi - 16)
        trunk = COL_L + WS + 48
        self.path([(COL_L + WS, ROW3 + NH // 2), (trunk, ROW3 + NH // 2), (trunk, in_lo), (COL_C, in_lo)])
        self.label('EVAL RESULTS', trunk - 10, (ROW2 + NH + ROW3) / 2, 'end')
        self.path([(COL_R, mid2), (COL_C + WC, mid2)])
        self.path([(app_cx, ROW2 + NH), (app_cx, ROW3)])

        for key in NODES:
            self.node(key)
        self.check()
        legend = self.legend()

        c = self.c
        title = 'Steward: the SDK, the Console and what they connect to'
        desc = ('Your app embeds the Steward SDK, takes requests from chat and MCP clients and calls a model provider; '
                'the SDK sends run events to the Steward Console and reads budget, approval and agent-version '
                'decisions back; OpenTelemetry apps and CI eval jobs also send to the Console, people use its web '
                'app, and it stores everything in PostgreSQL 17.')
        assert len(title) <= 60
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" '
            f'aria-labelledby="{self.id}-title {self.id}-desc">'
            f'<title id="{self.id}-title">{escape(title)}</title>'
            f'<desc id="{self.id}-desc">{escape(desc)}</desc>'
            f'<defs><marker id="{self.id}-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">'
            f'<polygon points="0 0, 8 3, 0 6" fill="{c["arrow"]}"/></marker></defs>'
            f'<rect x="0.5" y="0.5" width="{W - 1}" height="{H - 1}" rx="8" fill="{c["paper"]}" stroke="{c["frame"]}"/>'
            + ''.join(self.arrows) + ''.join(self.labels) + ''.join(self.nodes) + legend + '</svg>\n')


def main() -> None:
    for skin in ('light', 'dark'):
        fig = Fig(skin)
        out = HERE / (f'{SLUG}.svg' if skin == 'light' else f'{SLUG}-dark.svg')
        out.write_text(fig.build(), encoding='utf-8')
        print(f'wrote {out.name}: {len(NODES)} nodes, {fig.n_arrows} arrows')


if __name__ == '__main__':
    main()
