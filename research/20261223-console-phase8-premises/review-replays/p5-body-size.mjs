// p5 — how many eval cases fit in the /v1 body limit (1 MiB, E32) at the D2 limits, worst case and typical, and what
// the SDK's fit step (drop text from passing cases, then shorten failing details) buys. Pure computation.
const LIMIT = 1048576;
const out = (...a) => console.log(...a);
out(`node ${process.version}; body limit ${LIMIT} B`);
const L = { caseId: 128, scoreNames: 8, scoreName: 32, metric: 200, detail: 1000 };
const four = '\u{1F600}'; // 4 UTF-8 bytes, 1 code point
const worstStr = (n) => four.repeat(n);
const ctl = (n) => '\u001f'.repeat(n); // a control character JSON escapes to 6 bytes
const envelope = { runKey: 'r'.repeat(64), suite: 's'.repeat(128), git: { sha: 'a'.repeat(40), ref: worstStr(200) }, agent: { id: 'a'.repeat(128), version: worstStr(128), alias: 'a'.repeat(32) }, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), cases: [] };
const envBytes = Buffer.byteLength(JSON.stringify(envelope));
const caseOf = (id, scores, metric, detail) => ({ id, pass: false, scores, traceId: 'ab'.repeat(16), ...(metric !== undefined ? { metric } : {}), ...(detail !== undefined ? { detail } : {}) });
const scoresWorst = Object.fromEntries(Array.from({ length: L.scoreNames }, (_, i) => [String(i).padStart(L.scoreName, 'x'), 0.12345678901234568]));
const b = (o) => Buffer.byteLength(JSON.stringify(o)) + 1; // + comma
const rows = {
  'worst, no text': b(caseOf(worstStr(L.caseId), scoresWorst)),
  'worst, 4-byte text at the limits': b(caseOf(worstStr(L.caseId), scoresWorst, worstStr(L.metric), worstStr(L.detail))),
  'worst, control-char text (6 B each when escaped)': b(caseOf(worstStr(L.caseId), scoresWorst, ctl(L.metric), ctl(L.detail))),
  'typical: 40-char id, 2 scores, short metric, 120-char detail': b(caseOf('retrieval: reset password finds kb-0042', { exact: 1, recall: 0.8 }, 'top-3 contains "kb-0042"', 'got: kb-0007, kb-0110, kb-0003 (validator: missing field "steps"; expected 3 sections)')),
  'typical, passing, no text': b(caseOf('retrieval: reset password finds kb-0042', { exact: 1, recall: 0.8 })),
};
out(`envelope at its limits: ${envBytes} B`);
for (const [k, v] of Object.entries(rows)) out(`  ${k}: ${v} B/case → ${Math.floor((LIMIT - envBytes) / v)} cases per body`);
const CAP = 1000;
out(`\nat a cap of ${CAP} cases:`);
out(`  worst with no text: ${envBytes + CAP * rows['worst, no text']} B (${((envBytes + CAP * rows['worst, no text']) / LIMIT * 100).toFixed(1)} % of the limit)`);
// the SDK fit step: text dropped from passing cases, failing details cut until the body fits
const failing = 100;
const fitDetail = Math.floor(((LIMIT - envBytes - CAP * rows['worst, no text']) / failing - b(caseOf('', {}, '', '')) + b(caseOf('', {}))) / 6);
out(`  with ${failing} failing cases carrying control-char text, the fit step leaves each failing case ~${fitDetail} code points of metric+detail`);
out(`  typical run of ${CAP} cases with 10 % failing: ${envBytes + 900 * rows['typical, passing, no text'] + 100 * rows['typical: 40-char id, 2 scores, short metric, 120-char detail']} B`);
