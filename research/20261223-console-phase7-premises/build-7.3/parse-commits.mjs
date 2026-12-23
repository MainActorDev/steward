// Syntax check of every .ts / .vue file each commit touched, read from that commit's tree (no checkout).
// Usage (from console/web): node parse-commits.tmp.mjs <first-commit> → one line per commit, "ok" or the errors.
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import sfc from '../../node_modules/.pnpm/@vue+compiler-sfc@3.5.47/node_modules/@vue/compiler-sfc/dist/compiler-sfc.cjs.js';
const { parse } = sfc;
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const commits = git('rev-list', '--reverse', `${process.argv[2]}^..HEAD`).trim().split('\n');
let bad = 0;
for (const c of commits) {
  const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', '--diff-filter=AM', c).trim().split('\n').filter((f) => /\.(ts|vue)$/.test(f));
  const errs = [];
  for (const f of files) {
    const src = git('show', `${c}:${f}`);
    let code = src, kind = ts.ScriptKind.TS;
    if (f.endsWith('.vue')) {
      const { descriptor, errors } = parse(src, { filename: f });
      if (errors.length) { errs.push(`${f}: ${errors[0].message ?? errors[0]}`); continue; }
      code = (descriptor.scriptSetup ?? descriptor.script)?.content ?? '';
    }
    const sf = ts.createSourceFile(f, code, ts.ScriptTarget.Latest, true, kind);
    for (const d of sf.parseDiagnostics ?? []) errs.push(`${f}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
  }
  if (errs.length) bad++;
  console.log(`${c.slice(0, 7)} ${files.length} files ${errs.length ? 'FAIL ' + errs.slice(0, 3).join(' | ') : 'ok'}`);
}
console.log(bad ? `${bad} commit(s) with parse errors` : 'all commits parse');
process.exit(bad ? 1 : 0);
