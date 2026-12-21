// Review replay R7 (diff check of plan r3, D6/K12): the author's scheduler model p9, loaded from its file and run with
// MORE THAN ONE project holding a catastrophic rule. p9's scenario has one bad project (A) and one good one (B); the
// pool has 2 workers and each project may run 1 batch at a time, so with 2 bad projects both workers can be held at
// once. Does a third, innocent project C still get its content stored? The model's code is used unchanged; only the
// scenario lines are replaced (bad projects A1..An, good projects B and C), and the CFG is the author's (times scaled 4x).
// Run: node r7-scheduler-n-bad.mjs <p9-scheduler-probe.mjs> <mode: planned|...> <number of bad projects> [workers]
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [p9, mode = 'planned', badArg = '2', workersArg] = process.argv.slice(2);
const bad = Number(badArg);
let src = readFileSync(p9, 'utf8');
const must = (from, to) => { if (!src.includes(from)) throw new Error(`p9 changed: ${from.slice(0, 60)}`); src = src.replace(from, to); };
if (workersArg) must("workers: MODE.includes('shared-fifo') ? 1 : 2,", `workers: ${Number(workersArg)},`);
const badNames = Array.from({ length: bad }, (_, i) => `A${i + 1}`);
must('const results = { A: [], B: [] };', `const results = { ${[...badNames, 'B', 'C'].map((n) => `${n}: []`).join(', ')} };`);
must("for (const [p, rules, texts] of [['A', rulesA, ['a'.repeat(34) + '!']], ['B', rulesB, textsB]]) {",
  `for (const [p, rules, texts] of [${badNames.map((n) => `['${n}', rulesA, ['a'.repeat(34) + '!']]`).join(', ')}, ['B', rulesB, textsB], ['C', rulesB, textsB]]) {`);
must('const blamed = results.A.filter((x) => x.rule).map((x) => x.rule);',
  `const blamed = [${badNames.map((n) => `...results.${n}`).join(', ')}].filter((x) => x.rule).map((x) => x.rule);`);
must('  sum(\'A\'), sum(\'B\'),', `  ${badNames.map((n) => `sum('${n}')`).join(', ')}, sum('B'), sum('C'),`);
must("B refused for any reason: ${results.B.filter((x) => x.refused).length}",
  "good projects refused for any reason: B ${results.B.filter((x) => x.refused).length}, C ${results.C.filter((x) => x.refused).length}");
must("`A worker time used in the last window: ${used('A', performance.now() + 0).toFixed(0)} ms",
  `\`bad projects: ${bad}; A1 worker time used in the last window: \${used('A1', performance.now() + 0).toFixed(0)} ms`);
const dir = mkdtempSync(join(tmpdir(), 'r7-'));
const file = join(dir, 'p9-n-bad.mjs');
writeFileSync(file, src);
process.argv = [process.argv[0], file, mode];
await import(pathToFileURL(file).href);
