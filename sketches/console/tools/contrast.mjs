// WCAG 2.2 contrast ratios for the text/surface and non-text pairs of a candidate sheet.
// Usage: node tools/contrast.mjs design-a.DESIGN.md [--md]
// Reads the sheet through the pinned design.md CLI (dtcg export), so the numbers come from the sheet itself.
import { execFileSync } from 'node:child_process';

const CLI = '@google/design.md@0.5.0';
const file = process.argv[2];
const md = process.argv.includes('--md');
const dtcg = JSON.parse(execFileSync('npx', ['-y', CLI, 'export', '--format', 'dtcg', file], { encoding: 'utf8' }));

const hex = (theme, role) => {
  const t = dtcg.color?.[theme]?.[role];
  if (!t) throw new Error(`missing colors.${theme}.${role}`);
  return t.$value.hex;
};
const lum = (h) => {
  const n = h.replace('#', '');
  const c = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const surfaces = ['surface-default', 'surface-raised', 'surface-sunken', 'surface-hover', 'surface-selected'];
const pairs = [];
for (const fg of ['text-primary', 'text-secondary', 'text-link', 'accent-text']) for (const bg of surfaces) pairs.push([fg, bg, 4.5, 'text']);
for (const s of ['success', 'warning', 'danger', 'info']) {
  pairs.push([`status-${s}-text`, `status-${s}-bg`, 4.5, 'text']);
  pairs.push([`status-${s}-text`, 'surface-default', 4.5, 'text']);
  pairs.push([`status-${s}-text`, 'surface-raised', 4.5, 'text']);
  pairs.push([`status-${s}-solid`, 'surface-default', 3, 'non-text']);
}
pairs.push(['accent-on', 'accent-solid', 4.5, 'text'], ['accent-on', 'accent-hover', 4.5, 'text'], ['accent-text', 'accent-subtle', 4.5, 'text']);
pairs.push(['text-inverse', 'text-primary', 4.5, 'text (tooltip, toast)']);
pairs.push(['accent-on', 'status-danger-solid', 4.5, 'text (danger button)'], ['text-inverse', 'status-danger-solid', 4.5, 'text (danger button)']);
for (const nt of ['border-strong', 'border-focus', 'accent-solid']) for (const bg of ['surface-default', 'surface-raised', 'surface-sunken']) pairs.push([nt, bg, 3, 'non-text']);
for (let i = 1; i <= 6; i++) for (const bg of ['surface-default', 'surface-raised']) pairs.push([`dataviz-cat-${i}`, bg, 3, 'non-text']);
pairs.push(['text-disabled', 'surface-default', 0, 'disabled (exempt)']);

let fails = 0;
const rows = [];
for (const theme of ['light', 'dark']) for (const [fg, bg, min, kind] of pairs) {
  const r = ratio(hex(theme, fg), hex(theme, bg));
  const pass = r >= min;
  if (!pass) fails++;
  rows.push({ theme, fg, bg, kind, r: r.toFixed(2), min, pass });
}
if (md) {
  console.log('| theme | foreground | background | kind | ratio | floor | result |\n|---|---|---|---|---:|---:|---|');
  for (const x of rows) console.log(`| ${x.theme} | ${x.fg} | ${x.bg} | ${x.kind} | ${x.r} | ${x.min || '—'} | ${x.pass ? 'pass' : 'FAIL'} |`);
} else {
  for (const x of rows) if (!x.pass) console.log(`FAIL ${x.theme} ${x.fg} on ${x.bg}: ${x.r} < ${x.min}`);
  const mins = {};
  for (const x of rows) if (x.min) { const k = `${x.theme}/${x.kind}`; mins[k] = Math.min(mins[k] ?? 99, Number(x.r)); }
  console.log(JSON.stringify({ file, pairs: rows.length, fails, lowest: mins }));
}
process.exitCode = fails ? 1 : 0;
