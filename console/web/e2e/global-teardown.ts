/** Stops the two Console servers and drops the scratch database. */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../../server/', import.meta.url));
const pg = createRequire(`${SERVER}package.json`)('pg') as { Client: new (o: { connectionString: string }) => { connect(): Promise<void>; query(q: string): Promise<unknown>; end(): Promise<void> } };

export default async function globalTeardown(): Promise<void> {
  const s = globalThis.__stewardE2e;
  if (!s) return;
  await Promise.all(s.procs.map((p) => new Promise<void>((resolve) => {
    if (p.exitCode !== null) { resolve(); return; }
    const t = setTimeout(() => { p.kill('SIGKILL'); }, 10_000);
    p.once('exit', () => { clearTimeout(t); resolve(); });
    p.kill('SIGTERM');
  })));
  if (process.env['STEWARD_E2E_KEEP_DB'] === '1') return;
  const c = new pg.Client({ connectionString: s.admin });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS ${s.db} WITH (FORCE)`);
  await c.end();
}
