// Probe (r3, re-review N3): what node-postgres makes of DATABASE_URL built from a password, and what the planned
// config rule does. Planned rule (§5.5 r3): DATABASE_URL must parse with WHATWG URL; its password, decoded, must
// equal the raw text between ':' and '@' after percent-decoding (i.e. no unescaped reserved characters), else
// config load fails naming DATABASE_URL and the fix (percent-encode, or use a hex password). Compose builds the URL
// from a hex password only.
// Run from the steward worktree root: node --import tsx <this file> [no-check]
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/package.json');
const { parse } = createRequire(require.resolve('pg'))('pg-connection-string'); // the copy pg itself uses
const MUT = process.argv[2] ?? 'none';
function checkUrl(raw: string): { ok: true; user: string; password: string; host: string; database: string } | { ok: false; reason: string } {
  if (MUT === 'no-check') { try { const p = parse(raw); return { ok: true, user: p.user, password: p.password, host: p.host, database: p.database }; } catch (e: any) { return { ok: false, reason: e.message }; } }
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, reason: 'DATABASE_URL is not a valid URL; percent-encode the password or use a hex password (openssl rand -hex 32)' }; }
  if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') return { ok: false, reason: 'DATABASE_URL must start with postgres://' };
  const m = /^postgres(?:ql)?:\/\/([^:@/]+):([^@/]*)@([^/@]+)\/([^/?#@]+)$/.exec(raw); // one '@', one path segment
  if (!m) return { ok: false, reason: 'DATABASE_URL must look like postgres://user:password@host:port/db with reserved characters in the password percent-encoded' };
  const p = parse(raw);
  if (p.password !== decodeURIComponent(m[2]!) || p.host !== u.hostname) return { ok: false, reason: 'DATABASE_URL password holds unescaped reserved characters' };
  return { ok: true, user: p.user, password: p.password, host: p.host, database: p.database };
}
const hex = 'a3f09c2b7e5d41f6a3f09c2b7e5d41f6a3f09c2b7e5d41f6a3f09c2b7e5d41f6';
const hostile = "p@ss&w:rd/x#y?z'q";
const cases = [
  { label: 'hex password', url: `postgres://steward_console:${hex}@postgres:5432/steward`, want: 'ok' },
  { label: 'hostile password, raw', url: `postgres://steward_console:${hostile}@postgres:5432/steward`, want: 'refused' },
  { label: "r2 probe password p@ss&word:/x, raw (pg parses it silently wrong)", url: 'postgres://steward_console:p@ss&word:/x@postgres:5432/steward', want: 'refused' },
  { label: 'hostile password, percent-encoded', url: `postgres://steward_console:${encodeURIComponent(hostile)}@postgres:5432/steward`, want: 'ok' },
];
let bad = 0;
for (const c of cases) {
  const r = checkUrl(c.url);
  const got = r.ok ? 'ok' : 'refused';
  const right = got === c.want && (!r.ok || (r.host === 'postgres' && r.database === 'steward' && (r.password === hex || r.password === hostile)));
  // a silent mis-parse (ok but wrong host/db) is a failure even when 'ok' was not wanted
  if (!right) bad++;
  console.log(`${right ? 'PASS' : 'FAIL'} ${c.label}: ${r.ok ? `host ${r.host} db ${r.database} password ${r.password === hex || r.password === hostile ? 'intact' : JSON.stringify(r.password)}` : r.reason}`);
}
console.log(`mutation = ${MUT}`);
console.log(`RESULT ${bad === 0 ? 'GREEN' : 'RED'} (${cases.length - bad}/${cases.length} pass)`);
process.exitCode = bad === 0 ? 0 : 1;
