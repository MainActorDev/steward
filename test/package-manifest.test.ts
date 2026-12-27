/** steward serve S7 (plan OQ3 (a), §16): the package is publish-ready for npm, built JS + .d.ts, nothing published here.
 *
 *  The repo keeps `exports`/`bin`/`main` at `src/` (its own tests, the Console's workspace imports and image, git
 *  dependency users); `publishConfig` swaps in the built `dist/` when `pnpm pack` makes the tarball (pnpm's documented
 *  publishConfig override). The publish workflow publishes that tarball; a `prepublishOnly` guard refuses publishing
 *  the directory itself (npm would ship the source manifest). This file pins the manifest; `scripts/package-smoke.ts`
 *  proves the tarball as a consumer installs it. */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
interface Manifest {
  name: string; version: string; private?: boolean; license?: string; type?: string; main?: string;
  engines?: Record<string, string>; files?: string[]; repository?: { type: string; url: string; directory?: string };
  homepage?: string; bugs?: { url: string }; keywords?: string[];
  exports: Record<string, string>; bin: Record<string, string>; scripts: Record<string, string>;
  dependencies: Record<string, string>; devDependencies: Record<string, string>;
  publishConfig?: { access?: string; provenance?: boolean; main?: string; types?: string; exports?: Record<string, unknown>; bin?: Record<string, string> };
}
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Manifest;
const build = JSON.parse(readFileSync(join(ROOT, 'tsconfig.build.json'), 'utf8')) as { extends: string; compilerOptions: Record<string, unknown>; include: string[]; exclude?: string[] };

/** the published bins: their logic lives in src/; steward-mcp stays a repo tool (it serves the demo corpus from demo/) */
const PUBLISHED_BINS = ['steward', 'steward-eval', 'steward-prices'];

describe('package.json: publish-ready', () => {
  it('public, MIT, ESM, Node >= 24.12, the GitHub repository, npm access public with provenance', () => {
    expect(pkg.name).toBe('@mainactordev/steward');
    expect(pkg.private).toBeUndefined();
    expect(pkg.license).toBe('MIT');
    expect(existsSync(join(ROOT, 'LICENSE'))).toBe(true);
    expect(pkg.type).toBe('module');
    expect(pkg.engines).toEqual({ node: '>=24.12' });
    expect(pkg.repository).toEqual({ type: 'git', url: 'git+https://github.com/MainActorDev/steward.git' });
    expect(pkg.homepage).toBe('https://github.com/MainActorDev/steward#readme');
    expect(pkg.bugs).toEqual({ url: 'https://github.com/MainActorDev/steward/issues' });
    expect(pkg.publishConfig).toMatchObject({ access: 'public', provenance: true });
  });

  it('§16: fastify is a runtime dependency; the openai JS client is dev-only', () => {
    expect(pkg.dependencies['fastify']).toBe('^5.12.10');
    expect(pkg.devDependencies['fastify']).toBeUndefined();
    expect(pkg.dependencies['openai']).toBeUndefined();
    expect(pkg.devDependencies['openai']).toMatch(/^\^7\./);
    // nothing the published code needs at run time hides in devDependencies (tsx runs the repo's bins only)
    for (const d of ['zod', 'pg', 'better-sqlite3', '@modelcontextprotocol/sdk', 'web-tree-sitter', 'tree-sitter-wasms']) expect(pkg.dependencies[d], d).toBeDefined();
  });

  it('files: the build, the source its maps point at (src/ and the published bins\' sources, S7 review L2), the vendored grammar; nothing else (README, LICENSE, package.json are always packed)', () => {
    expect(pkg.files).toEqual(['dist/', 'src/', 'grammars/', ...PUBLISHED_BINS.map((b) => `bin/${b}.ts`)]);
  });

  it('publishConfig.exports: every source subpath, built (types first), plus ./package.json; nothing else', () => {
    const want: Record<string, unknown> = { './package.json': './package.json' };
    for (const [k, v] of Object.entries(pkg.exports)) {
      const m = /^\.\/src\/(.+)\.ts$/.exec(v);
      expect(m, `${k} -> ${v}`).not.toBeNull();
      want[k] = { types: `./dist/src/${m![1]}.d.ts`, default: `./dist/src/${m![1]}.js` };
    }
    expect(Object.keys(pkg.exports).length).toBeGreaterThanOrEqual(10);
    expect(pkg.publishConfig!.exports).toEqual(want);
    // condition order matters: TypeScript reads the first match, so `types` must come before `default`
    for (const v of Object.values(pkg.publishConfig!.exports!)) if (typeof v === 'object') expect(Object.keys(v as object)).toEqual(['types', 'default']);
    expect(pkg.main).toBe('src/index.ts');
    expect(pkg.publishConfig).toMatchObject({ main: './dist/src/index.js', types: './dist/src/index.d.ts' });
  });

  it('publishConfig.bin: the built steward, steward-eval and steward-prices; each a repo bin of the same name', () => {
    expect(pkg.publishConfig!.bin).toEqual(Object.fromEntries(PUBLISHED_BINS.map((b) => [b, `./dist/bin/${b}.js`])));
    for (const b of PUBLISHED_BINS) expect(pkg.bin[b]).toBe(`bin/${b}.ts`);
    expect(pkg.bin['steward-mcp']).toBe('bin/steward-mcp.ts');
  });

  it('scripts: build = tsc on tsconfig.build.json into a clean dist/; prepack builds; publishing the directory is refused', () => {
    expect(pkg.scripts['build']).toBe('node -e "require(\'node:fs\').rmSync(\'dist\',{recursive:true,force:true})" && tsc -p tsconfig.build.json');
    expect(pkg.scripts['prepack']).toBe('pnpm run build');
    expect(pkg.scripts['prepublishOnly']).toMatch(/exit 1$/);
    expect(pkg.scripts['smoke:package']).toBe('node scripts/package-smoke.ts');
  });

  it('.gitignore keeps dist/ out of the repo', () => {
    expect(readFileSync(join(ROOT, '.gitignore'), 'utf8').split('\n')).toContain('dist/');
  });
});

describe('tsconfig.build.json', () => {
  it('extends the repo config, emits JS + .d.ts (+ maps) into dist/ with .ts specifiers rewritten, from src/ and the published bins only', () => {
    expect(build.extends).toBe('./tsconfig.json');
    expect(build.compilerOptions).toEqual({ noEmit: false, rootDir: '.', outDir: 'dist', declaration: true, declarationMap: true, sourceMap: true, rewriteRelativeImportExtensions: true });
    expect(build.include).toEqual(['src/**/*.ts', ...PUBLISHED_BINS.map((b) => `bin/${b}.ts`)]);
    expect(build.exclude).toEqual([]);
  });
});

describe('the published declarations', () => {
  /** every package a built .d.ts imports: a strict consumer (skipLibCheck off) resolves each one's types, so each must be a
   *  runtime dependency that ships its own types or has its @types package in `dependencies` too (the TypeScript
   *  handbook's publishing rule); otherwise the consumer's check fails, or with skipLibCheck those types turn `any`. */
  it('every package they import is a dependency whose types install with it', () => {
    const out = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'dts-'));
    try {
      execFileSync(process.execPath, [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', join(ROOT, 'tsconfig.build.json'), '--emitDeclarationOnly', '--declarationMap', 'false', '--outDir', out], { cwd: ROOT, stdio: 'pipe' });
      const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.d.ts') ? [join(dir, e.name)] : []));
      const builtins = new Set(builtinModules);
      const used = new Set<string>();
      for (const f of files(out)) {
        for (const m of readFileSync(f, 'utf8').matchAll(/(?:from\s+|import\()['"]([^'".][^'"]*)['"]/g)) {
          const spec = m[1]!;
          // node builtins; the package's own name (a self-reference resolves through its own exports; doc comments show it)
          if (spec.startsWith('node:') || builtins.has(spec.split('/')[0]!) || spec === pkg.name || spec.startsWith(`${pkg.name}/`)) continue;
          used.add(spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]!);
        }
      }
      expect(used.size).toBeGreaterThan(2);
      for (const name of used) {
        expect(pkg.dependencies[name], `${name} is imported by a published .d.ts`).toBeDefined();
        const dep = JSON.parse(readFileSync(join(ROOT, 'node_modules', name, 'package.json'), 'utf8')) as { types?: string; typings?: string; exports?: unknown };
        const ownTypes = dep.types !== undefined || dep.typings !== undefined || JSON.stringify(dep.exports ?? '').includes('"types"') || existsSync(join(ROOT, 'node_modules', name, 'index.d.ts'));
        const typesPkg = `@types/${name.startsWith('@') ? name.slice(1).replace('/', '__') : name}`;
        if (!ownTypes) {
          expect(pkg.dependencies[typesPkg], `${name} ships no types: ${typesPkg} must be a dependency`).toBeDefined();
          expect(pkg.devDependencies[typesPkg], `${typesPkg} only once, in dependencies`).toBeUndefined();
        }
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);
});

describe('S7 review L1: the docs never run the bin through the unscoped name', () => {
  // on npm, `steward` is an unrelated package: `npx steward …` outside a project that has ours installed downloads and
  // runs it. Docs show `npx @mainactordev/steward …` (or `npm exec -- steward …` inside the project).
  it('no `npx steward` (bare) in README, docs/, the Console READMEs, the workflows or the smoke script', () => {
    const files = ['README.md', ...readdirSync(join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`),
      'console/server/README.md', 'console/web/README.md', ...readdirSync(join(ROOT, '.github/workflows')).map((f) => `.github/workflows/${f}`), 'scripts/package-smoke.ts'];
    const hits = files.flatMap((f) => readFileSync(join(ROOT, f), 'utf8').split('\n').flatMap((l, i) => (/npx (--?[\w-]+ )*steward(?![-\w])/.test(l) ? [`${f}:${i + 1}: ${l.trim()}`] : [])));
    expect(hits).toEqual([]);
    expect(readFileSync(join(ROOT, 'README.md'), 'utf8')).toContain('npx @mainactordev/steward serve ./agents.ts');
    expect(readFileSync(join(ROOT, 'docs/serve.md'), 'utf8')).toContain('npx @mainactordev/steward serve ./agents.ts');
  });
});

