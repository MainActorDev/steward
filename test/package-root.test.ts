/** steward serve S7 (publish to npm): the SDK finds its own package root by walking up to the package.json named
 *  `@mainactordev/steward`, so files it reads at run time (`engines.node` for the bin's Node gate, the vendored swift
 *  grammar) resolve the same from `src/` (the repo, git dependencies, the Console image) and from the published
 *  `dist/src/` (one level deeper). A fixed `../../package.json` from `dist/src/serve/` would read `dist/package.json`. */
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PACKAGE_NAME, packageRootUrl } from '../src/package-root.ts';
import { nodeSupport } from '../src/serve/node-version.ts';
import { defaultSymbolGrammars } from '../src/sources/tree-sitter.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

describe('packageRootUrl', () => {
  it('from the source tree: the repo root (the directory holding this package.json)', () => {
    const root = packageRootUrl();
    expect(fileURLToPath(root)).toBe(ROOT);
    expect((JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as { name: string }).name).toBe(PACKAGE_NAME);
  });

  it('from a published layout (dist/src/serve/x.js): the package root, not dist/; a package.json with another name in between is skipped', () => {
    const dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'pkgroot-'));
    try {
      const pkg = join(dir, 'node_modules', '@mainactordev', 'steward');
      mkdirSync(join(pkg, 'dist', 'src', 'serve'), { recursive: true });
      writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: PACKAGE_NAME }));
      // a nested manifest that is not ours (as `"type": "module"` stubs some builds write into dist/)
      writeFileSync(join(pkg, 'dist', 'package.json'), JSON.stringify({ type: 'module' }));
      writeFileSync(join(pkg, 'dist', 'src', 'package.json'), '{ not json');
      const from = pathToFileURL(join(pkg, 'dist', 'src', 'serve', 'node-version.js'));
      expect(fileURLToPath(packageRootUrl(from))).toBe(`${pkg}/`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('no manifest named @mainactordev/steward above the file: a plain Error naming the package, not a wrong directory', () => {
    const dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'pkgroot-none-'));
    try {
      mkdirSync(join(dir, 'a', 'b'), { recursive: true });
      writeFileSync(join(dir, 'a', 'package.json'), JSON.stringify({ name: 'someone-else' }));
      expect(() => packageRootUrl(pathToFileURL(join(dir, 'a', 'b', 'x.js')))).toThrow(/@mainactordev\/steward: package\.json not found/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the run-time reads use it', () => {
  it('nodeSupport reads engines.node from the package root', () => {
    const range = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { engines: { node: string } }).engines.node;
    expect(range).toBe('>=24.12');
    expect(nodeSupport('v24.12.0')).toEqual({ ok: true });
    expect(nodeSupport('v24.11.9')).toMatchObject({ ok: false });
  });

  it('the default swift grammar is the vendored file under the package root', () => {
    const swift = defaultSymbolGrammars()['swift'];
    expect(swift).toBe(join(ROOT, 'grammars', 'tree-sitter-swift.wasm'));
    expect(existsSync(swift!)).toBe(true);
  });
});
