// r2 (review): what does the planned per-hook signal `AbortSignal.timeout(deadlineAt − now)` do for edge values?
// The final-answer call runs AFTER workAt (loop.ts:332 → answerAtWall), so a hook there sees deadlineAt − now < 0.
// Run: timeout 30 <node>/node r2-abortsignal-edges/probe.mjs
const cases = { negative: -5, zero: 0, fraction: 1.5, big2_31: 2 ** 31, over2_32: 2 ** 32 + 5, infinity: Infinity, nan: NaN };
const out = { node: process.version };
for (const [k, v] of Object.entries(cases)) {
  try {
    const s = AbortSignal.timeout(v);
    await new Promise((r) => setTimeout(r, 20));
    out[k] = { ok: true, abortedAfter20ms: s.aborted };
  } catch (e) { out[k] = { ok: false, error: `${e.name}: ${e.code ?? ''} ${String(e.message).slice(0, 90)}` }; }
}
// the clamp the plan should name
const clamp = (ms) => AbortSignal.timeout(Math.max(0, Math.min(Math.floor(ms), 2 ** 31 - 1)));
try { const s = clamp(-5); await new Promise((r) => setTimeout(r, 5)); out.clampedNegative = { ok: true, aborted: s.aborted }; } catch (e) { out.clampedNegative = { ok: false, error: e.message }; }
console.log(JSON.stringify(out, null, 1));
