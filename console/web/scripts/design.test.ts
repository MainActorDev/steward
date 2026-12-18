// @vitest-environment node
/** G2 drift checks that need no network (phase-3 plan §10.2 items 1b-2, P15, P18): DESIGN.md keeps sheet A's token
 *  values, theme.css is the script's output, and no web-font import or remote URL enters the CSS. The export drift
 *  (`@google/design.md export` vs tokens.export.css) and lint run in `scripts/design-check.sh` (CI). */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain ESM script, no types
import { generate } from './theme.mjs';

const WEB = fileURLToPath(new URL('..', import.meta.url));
const ROOT = join(WEB, '../..');
const read = (p: string): string => readFileSync(p, 'utf8');
const tokenBlock = (md: string): string => {
  const fm = md.split(/^---$/m)[1]!;
  return fm.split('\n').filter((l) => !/^(name|description):/.test(l)).join('\n');
};

describe('design contract', () => {
  it('DESIGN.md = sketch sheet A with every token value unchanged (only name/description differ)', () => {
    expect(tokenBlock(read(join(ROOT, 'DESIGN.md')))).toBe(tokenBlock(read(join(ROOT, 'sketches/console/design-a.DESIGN.md'))));
  });
  it('theme.css is exactly what scripts/theme.mjs writes (never edited by hand)', () => {
    const want = generate(read(join(WEB, 'src/styles/tokens.export.css')), read(join(ROOT, 'DESIGN.md')));
    expect(read(join(WEB, 'src/styles/theme.css'))).toBe(want);
  });
  it('theme.css holds no colour literal: every role is a var() of the export', () => {
    const css = read(join(WEB, 'src/styles/theme.css'));
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(?:rgb|hsl|oklch)\(/);
    expect(css).toMatch(/:root \{[^}]*--surface-default: var\(--color-light-surface-default\)/);
    expect(css).toMatch(/\.dark \{[^}]*--surface-default: var\(--color-dark-surface-default\)/);
    expect(css).toContain('--primary: var(--accent-solid);');
    expect(css).toContain('--ring: var(--border-focus);');
  });
  it('no web font and no remote URL in the source CSS (P15; CSP default-src self)', () => {
    const dir = join(WEB, 'src/styles');
    for (const f of readdirSync(dir)) {
      const css = read(join(dir, f));
      expect(css, f).not.toMatch(/@import\s+url\(/);
      expect(css, f).not.toMatch(/https?:\/\//);
      expect(css, f).not.toMatch(/fonts\.googleapis/);
    }
  });
  it('the built CSS (when built) has no @import url( and no remote url()', () => {
    let files: string[] = [];
    try { files = readdirSync(join(WEB, 'dist/assets')).filter((f) => f.endsWith('.css')); } catch { return; }
    for (const f of files) {
      const css = read(join(WEB, 'dist/assets', f));
      expect(css, f).not.toMatch(/@import\s+url\(/);
      expect(css, f).not.toMatch(/url\(\s*["']?https?:/);
      expect(css, f).not.toMatch(/fonts\.googleapis/);
    }
  });
});
