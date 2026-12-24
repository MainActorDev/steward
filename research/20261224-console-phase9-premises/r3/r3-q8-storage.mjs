// r3-q8: storage per year at 1-year span retention from the reviewer's measured row sizes (rv-s1: 472 B per OTLP span
// row, 390 B per usage row; heap + indexes + TOAST; allow-listed attributes; no content, no unknown attributes), with
// usage rows on 10 % of spans (rv-s1's 5 model spans per 50). GiB = 2^30 B.
const SPAN = 472, USAGE = 390, MODEL_SHARE = 0.10;
const perSpan = SPAN + MODEL_SHARE * USAGE;
const gib = (spansPerDay) => (spansPerDay * 365 * perSpan) / 2 ** 30;
console.log(`bytes per stored OTLP span incl. its share of usage: ${perSpan} B`);
for (const [label, n] of [['assumed install volume (OQ5)', 10_000], ['10x the assumption', 100_000],
  ['per-project cap 20,000/day (recommended)', 20_000], ['per-project cap 50,000/day', 50_000], ['per-project cap 100,000/day (r2 default)', 100_000],
  ['install-wide cap 100,000/day (recommended)', 100_000], ['10 projects each at the r2 cap, no install cap', 1_000_000], ['10 projects at 20,000/day, no install cap', 200_000]]) {
  console.log(`${label.padEnd(48)} ${String(n).padStart(9)} spans/day -> ${gib(n).toFixed(1).padStart(6)} GiB/year`);
}
