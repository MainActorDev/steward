// p4-cli-proto — a PROTOTYPE of the 8.1 `steward-eval post` command (models the contract; the 8.1 tests prove the
// build). Reads a results file, posts it once per attempt with the SAME runKey, retries network errors / 5xx / 429
// (Retry-After honoured, capped), maps the answer to an exit code (D7), prints a human line to stderr and, with
// --json, the machine answer to stdout. EXIT_STYLE=exit uses process.exit() (the break), default sets exitCode.
import { readFileSync } from 'node:fs';

const [, , url, file, ...flags] = process.argv;
const json = flags.includes('--json');
const allowUnreachable = flags.includes('--allow-unreachable');
const pad = Number(process.env.PAD_BYTES ?? 0);
const EXIT = { pass: 0, fail: 1, noVerdict: 2, usage: 4, noCases: 5 };

function finish(code, machine, human) {
  process.stderr.write(human + '\n');
  if (json) process.stdout.write(JSON.stringify({ ...machine, pad: pad ? 'x'.repeat(pad) : undefined }) + '\n');
  if (process.env.EXIT_STYLE === 'exit') process.exit(code);
  process.exitCode = code;
}

let body;
try { body = JSON.parse(readFileSync(file, 'utf8')); } catch { finish(EXIT.usage, { error: 'RESULTS_UNREADABLE' }, 'steward-eval: cannot read the results file'); }
if (body && (!Array.isArray(body.cases) || body.cases.length === 0)) finish(EXIT.noCases, { error: 'NO_CASES' }, 'steward-eval: the results hold no cases');
else if (body) {
  let last = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const r = await fetch(`${url}/v1/evals`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer stw_test' }, body: JSON.stringify(body), signal: AbortSignal.timeout(2000) });
      const a = await r.json().catch(() => ({}));
      if (r.status === 200 || r.status === 201) {
        const v = a.verdict;
        if (v === 'fail') { finish(EXIT.fail, a, `steward-eval: gate FAILED for ${body.suite}: ${a.reasons?.join('; ')}`); break; }
        finish(EXIT.pass, a, `steward-eval: ${v === 'pass' ? 'gate passed' : 'no gate set (recorded only)'} for ${body.suite} (attempt ${attempt})`); break;
      }
      if (r.status === 404 && a.code === 'NOT_FOUND') { last = 'EVALS_UNSUPPORTED'; break; }
      if (r.status === 429 || r.status >= 500) { last = `HTTP_${r.status}`; const ra = Math.min(Number(r.headers.get('retry-after') ?? 0), 2); await new Promise((res) => setTimeout(res, (ra || 0.05 * attempt) * 1000)); continue; }
      last = a.code ?? `HTTP_${r.status}`; break;
    } catch { last = 'UNREACHABLE'; await new Promise((res) => setTimeout(res, 50 * attempt)); }
  }
  if (process.exitCode === undefined && last) {
    if (allowUnreachable && (last === 'UNREACHABLE' || last.startsWith('HTTP_5'))) finish(EXIT.pass, { error: last, verdict: null }, `steward-eval: WARNING no verdict (${last}); --allow-unreachable set, exiting 0`);
    else finish(EXIT.noVerdict, { error: last, verdict: null }, `steward-eval: no verdict (${last})`);
  }
}
