// steward serve S7: copied into the smoke test's consumer project by scripts/package-smoke.ts and run there with plain
// `node` (no TypeScript, no loader). It imports every subpath the package exports, by name, the way a user would.
//   node imports.mjs '<json array of specifiers>'
// Prints one JSON line: the runtime export count per subpath, which of them are type-only (their built file is
// `export {};`), the error code for an unexported path, the version read through the exported ./package.json, and the
// symbols tree-sitter finds with the vendored swift grammar (found from the package root) and the pack's TS grammar.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const subpaths = JSON.parse(process.argv[2] ?? '[]');
const out = {};
const typeOnly = [];
for (const s of subpaths) {
  const m = await import(s);
  out[s] = Object.keys(m).length;
  const js = readFileSync(fileURLToPath(import.meta.resolve(s)), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .trim();
  if (out[s] === 0 && js === 'export {};') typeOnly.push(s);
}
let refused = 'no';
try {
  await import('@mainactordev/steward/src/index.ts');
} catch (e) {
  refused = e.code;
}
const pkg = (await import('@mainactordev/steward/package.json', { with: { type: 'json' } })).default;
const steward = await import('@mainactordev/steward');
const grammars = steward.defaultSymbolGrammars();
const names = async (src, file) => (await steward.extractSymbolsTree(src, file, grammars)).map((x) => x.name);
const grammar = {
  swiftFile: existsSync(grammars.swift) && grammars.swift.includes('/node_modules/@mainactordev/steward/grammars/'),
  swift: await names('struct Box {}\nfunc hello() {}\n', 'a.swift'),
  ts: await names('export function greet(): void {}\nexport class Shelf {}\n', 'a.ts'),
};
console.log(JSON.stringify({ out, typeOnly, refused, version: pkg.version, grammar }));
