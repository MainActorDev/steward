// Probe (r3, re-review N2): the planned job scheduler as a pure function, driven by an injected clock
// over minute ticks. Planned rule (E37 r3):
//   backup: due at 03:00 UTC daily, or catch-up when the newest GOOD dump is > 24 h old; in both cases only if
//           the last ATTEMPT (any outcome: ok, failed, skipped) is > 1 h old; never while one is running.
//   restore check: due Sunday 04:00 UTC, or catch-up when the last GOOD check is > 7 days old; only if the last
//           attempt (any outcome) is > 6 h old. A 'skipped' run (no dump yet) is an attempt.
//   backups off (no backup dir): neither job is scheduled.
// Mutation `last-good-only`: catch-up throttled by the last good run only (the r2 text).
// Run: node --import tsx <this file> [last-good-only]
const MUT = process.argv[2] ?? 'none';
const H = 3_600_000, D = 24 * H;
type Outcome = 'ok' | 'failed' | 'skipped';
interface JobState { lastAttempt: number | null; lastGood: number | null; running: boolean }
const due = (job: 'backup' | 'restore', s: JobState, now: number, backupsOn: boolean): boolean => {
  if (!backupsOn || s.running) return false;
  const d = new Date(now);
  const minGap = job === 'backup' ? 1 * H : 6 * H;
  const staleAfter = job === 'backup' ? 24 * H : 7 * D;
  const atSlot = job === 'backup' ? d.getUTCHours() === 3 && d.getUTCMinutes() === 0 : d.getUTCDay() === 0 && d.getUTCHours() === 4 && d.getUTCMinutes() === 0;
  const stale = s.lastGood === null || now - s.lastGood > staleAfter;
  const throttleRef = MUT === 'last-good-only' ? s.lastGood : s.lastAttempt;
  const rested = throttleRef === null || now - throttleRef > minGap;
  return (atSlot || stale) && rested;
};
function simulate(opts: { start: number; minutes: number; backupsOn: boolean; backup: (now: number) => Outcome; restore: (now: number) => Outcome; bk?: Partial<JobState>; rc?: Partial<JobState> }) {
  const bk: JobState = { lastAttempt: null, lastGood: null, running: false, ...opts.bk };
  const rc: JobState = { lastAttempt: null, lastGood: null, running: false, ...opts.rc };
  const runs: { job: string; at: number; outcome: Outcome }[] = [];
  for (let m = 0; m <= opts.minutes; m++) {
    const now = opts.start + m * 60_000;
    if (due('backup', bk, now, opts.backupsOn)) { const o = opts.backup(now); bk.lastAttempt = now; if (o === 'ok') bk.lastGood = now; runs.push({ job: 'backup', at: now, outcome: o }); }
    if (due('restore', rc, now, opts.backupsOn)) { const o = opts.restore(now); rc.lastAttempt = now; if (o === 'ok') rc.lastGood = now; runs.push({ job: 'restore', at: now, outcome: o }); }
  }
  return runs;
}
const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`); };
const T0 = Date.UTC(2026, 11, 16, 10, 0); // a Wednesday, 10:00 UTC
const n = (rs: any[], job: string, o?: Outcome) => rs.filter((r) => r.job === job && (!o || r.outcome === o)).length;

// 1. unwritable backup directory for 3 h, last good dump 30 h ago → at most 3 attempts (one per hour)
let r = simulate({ start: T0, minutes: 180, backupsOn: true, backup: () => 'failed', restore: () => 'ok', bk: { lastGood: T0 - 30 * H }, rc: { lastGood: T0 - D, lastAttempt: T0 - D } });
check('persistent backup failure over 3 h → at most 3 attempts', n(r, 'backup') <= 3 && n(r, 'backup') >= 2, `${n(r, 'backup')} attempts`);
// 2. no dump yet for 24 h → restore check 'skipped' at most 4 times (one per 6 h)
r = simulate({ start: T0, minutes: 24 * 60, backupsOn: true, backup: () => 'failed', restore: () => 'skipped' });
check('no dump for 24 h → at most 4 skipped restore checks', n(r, 'restore', 'skipped') <= 4 && n(r, 'restore', 'skipped') >= 1, `${n(r, 'restore', 'skipped')} skipped`);
// 3. last good dump 30 h ago, backups succeed → exactly one catch-up dump, then the next at 03:00
r = simulate({ start: T0, minutes: 18 * 60, backupsOn: true, backup: () => 'ok', restore: () => 'ok', bk: { lastGood: T0 - 30 * H, lastAttempt: T0 - 30 * H }, rc: { lastGood: T0, lastAttempt: T0 } });
const bks = r.filter((x) => x.job === 'backup').map((x) => new Date(x.at).toISOString().slice(11, 16));
check('stale by 30 h → one catch-up dump now, the next at 03:00', JSON.stringify(bks) === JSON.stringify(['10:00', '03:00']), bks.join(','));
// 4. backups off → nothing scheduled in a week
r = simulate({ start: T0, minutes: 7 * 24 * 60, backupsOn: false, backup: () => 'ok', restore: () => 'ok' });
check('backups off → no backup and no restore check scheduled', r.length === 0, `${r.length} runs`);
// 5. healthy week → 7 daily dumps (+ the first catch-up) and one Sunday restore check after the first
r = simulate({ start: T0, minutes: 7 * 24 * 60, backupsOn: true, backup: () => 'ok', restore: () => 'ok', bk: { lastGood: T0 - 2 * H, lastAttempt: T0 - 2 * H }, rc: { lastGood: T0 - D, lastAttempt: T0 - D } });
check('healthy week → 7 dumps at 03:00 and 1 restore check on Sunday 04:00', n(r, 'backup') === 7 && n(r, 'restore') === 1 && new Date(r.find((x) => x.job === 'restore')!.at).getUTCDay() === 0, `${n(r, 'backup')} dumps, ${n(r, 'restore')} restore checks`);
const failed = results.filter((x) => !x.ok).length;
console.log(`mutation = ${MUT}`);
console.log(`RESULT ${failed === 0 ? 'GREEN' : 'RED'} (${results.length - failed}/${results.length} pass)`);
process.exitCode = failed === 0 ? 0 : 1;
