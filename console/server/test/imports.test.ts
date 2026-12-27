/** E13: the server imports Steward's runtime values only through the subpath exports, never the package barrel, so
 *  booting the Console does not load better-sqlite3 or tree-sitter. Type-only imports from the barrel are fine. */

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** value imports/exports from the barrel: `import x from`, `import { a } from`, `export … from`, `import(…)`, `require(…)` */
export function barrelValueImports(source: string): string[] {
  const found: string[] = [];
  const statement = /(?:^|\n)\s*(import|export)\s+(?!type\b)([^;]*?)\s+from\s+['"]@mainactordev\/steward['"]/g;
  for (const m of source.matchAll(statement)) {
    const names = m[2] ?? '';
    // `import { type A, type B } from` is type-only too
    const braces = /^\{([^}]*)\}$/.exec(names.trim());
    if (braces && braces[1]!.split(',').map((s) => s.trim()).filter(Boolean).every((s) => s.startsWith('type '))) continue;
    found.push(m[0].trim());
  }
  for (const m of source.matchAll(/(?:import|require)\(\s*['"]@mainactordev\/steward['"]\s*\)/g)) found.push(m[0]);
  return found;
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('no value import from the @mainactordev/steward barrel (E13)', () => {
  it('the check itself catches value imports and lets type-only ones through', () => {
    expect(barrelValueImports("import { createTelemetry } from '@mainactordev/steward';")).toHaveLength(1);
    expect(barrelValueImports("import * as s from '@mainactordev/steward';")).toHaveLength(1);
    expect(barrelValueImports("export { x } from '@mainactordev/steward';")).toHaveLength(1);
    expect(barrelValueImports("const s = await import('@mainactordev/steward');")).toHaveLength(1);
    expect(barrelValueImports("import type { StewardEvent } from '@mainactordev/steward';")).toHaveLength(0);
    expect(barrelValueImports("import { type StewardEvent } from '@mainactordev/steward';")).toHaveLength(0);
    expect(barrelValueImports("import { PROJECT_ID_RE } from '@mainactordev/steward/telemetry/hooks';")).toHaveLength(0);
  });

  it('src/ and bin/ hold none', () => {
    const offenders = [...files(join(ROOT, 'src')), ...files(join(ROOT, 'bin'))].flatMap((f) => barrelValueImports(readFileSync(f, 'utf8')).map((s) => `${f}: ${s}`));
    expect(offenders).toEqual([]);
  });
});

describe('the read response schemas are importable by the web package (phase-3 plan §9.3, L6)', () => {
  it('src/read/schemas.ts imports only zod (no Node or server module) and is the ./read-schemas export', () => {
    const src = readFileSync(join(ROOT, 'src/read/schemas.ts'), 'utf8');
    const specifiers = [...src.matchAll(/(?:^|\n)\s*(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    // plus one type-only re-export of the SDK's import-free span codes (erased at run time; the web type-checks with it)
    expect(specifiers).toEqual(['zod', '@mainactordev/steward/telemetry/codes']);
    expect(src).toMatch(/\nexport type \{ ServeBusyCode, ServeRateCode, TypedSpanCode \} from '@mainactordev\/steward\/telemetry\/codes';/);
    expect(src).not.toMatch(/import\(/);
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { exports: Record<string, string> };
    expect(pkg.exports['./read-schemas']).toBe('./src/read/schemas.ts');
  });
});
