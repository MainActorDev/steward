// Review replay R3: what the SDK's real Console exporter (src/console/exporter.ts @ main) does when one item in its
// head batch makes the real 0.1.0 Console answer 503 every time (see R1 (b)). Do later, valid events still arrive?
// Run: node --import tsx r3-exporter-poison.mts <repo> <maintenance pg url>
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';

const [repo, adminUrl] = process.argv.slice(2) as [string, string];
const require = createRequire(`${repo}/console/server/package.json`);
const pg = require('pg');
const { consoleExporter } = await import(`${repo}/src/console/exporter.ts`);
const freePort = (): Promise<number> => new Promise((r) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });
const db = `r3_${Date.now()}`;
const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
await admin.query(`CREATE DATABASE ${db}`);
const dbUrl = adminUrl.replace(/\/[^/]*$/, `/${db}`);
const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const env = { PATH: process.env['PATH'], HOME: process.env['HOME'], DATABASE_URL: dbUrl, STEWARD_CONSOLE_PORT: String(port), STEWARD_CONSOLE_HOST: '127.0.0.1', STEWARD_CONSOLE_JOBS: 'off', STEWARD_CONSOLE_LOGINS: 'off', STEWARD_CONSOLE_LOG_LEVEL: 'error' };
const srv = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'serve'], { cwd: `${repo}/console/server`, env: env as NodeJS.ProcessEnv, stdio: 'ignore' });
try {
  for (let i = 0; ; i++) { try { if ((await fetch(`${origin}/readyz`)).ok) break; } catch { /* */ } if (i > 300) throw new Error('not ready'); await new Promise((r) => setTimeout(r, 100)); }
  const api = async (path: string, body: unknown) => (await fetch(`${origin}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>;
  await api('/api/projects', { id: 'p4poison', name: 'poison' });
  const key = (await api('/api/projects/p4poison/keys', { label: 'r3' }))['secret'] as string;
  const exp = consoleExporter({ url: `${origin}/v1/events`, key, flushMs: 20, random: () => 0.02, log: () => undefined });
  const hex = (n: number) => randomBytes(n / 2).toString('hex');
  const ev = (extra: Record<string, unknown>) => ({ v: 1, ts: Date.now(), projectId: 'p4poison', traceId: hex(32), spanId: hex(16), runId: hex(16), type: 'run.start', name: 'agent.run', ...extra });
  // one event whose session id holds U+0000 (today's schema accepts it), then 50 ordinary events
  exp.observe(ev({ sessionId: 'chat\u0000x' }) as never);
  await new Promise((r) => setTimeout(r, 50));
  const goodIds: string[] = [];
  for (let i = 0; i < 50; i++) { const e = ev({}); goodIds.push(e.spanId); exp.observe(e as never); }
  await new Promise((r) => setTimeout(r, 8000));
  const s = exp.stats();
  const c = new pg.Client({ connectionString: dbUrl }); await c.connect();
  const stored = (await c.query(`SELECT count(*)::int AS n FROM spans WHERE project_id = 'p4poison' AND span_id = ANY($1)`, [goodIds])).rows[0].n;
  await c.end();
  console.log(`after 8 s: exporter stats sent=${s.sent} retries=${s.retries} queued=${s.queued} dropped=${s.dropped} rejected=${s.rejected} lastStatus=${s.lastStatus}`);
  console.log(`the 50 valid events queued behind the poisoned one, stored by the Console: ${stored}/50`);
  await exp.close(500);
} finally {
  srv.kill('SIGTERM');
  await new Promise((r) => srv.once('exit', r));
  await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  await admin.end();
}
