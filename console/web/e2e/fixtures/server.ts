/** Starting a Console for the e2e gate: the global setup's two servers, and the live spec's own (stopped and
 *  restarted). Each serves the built web app on 127.0.0.1 with the jobs off. */
import { spawn, type ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const SERVER = fileURLToPath(new URL('../../../server/', import.meta.url));
export const WEB_DIST = fileURLToPath(new URL('../../dist/', import.meta.url));
// `pg` is the server package's dependency (the web package adds none, plan §14): resolve it from there
export const pg = createRequire(`${SERVER}package.json`)('pg') as { Client: new (o: { connectionString: string }) => { connect(): Promise<void>; query(q: string, v?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>; end(): Promise<void> } };

export function dbUrl(admin: string, db: string): string { const u = new URL(admin); u.pathname = `/${db}`; return u.toString(); }

export function start(env: Record<string, string>, name: string): Promise<{ proc: ChildProcess; claim: string | null }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['--import', 'tsx', 'bin/steward-console.ts', 'serve'], {
      cwd: SERVER, env: { ...process.env, ...env, STEWARD_CONSOLE_JOBS: 'off', STEWARD_CONSOLE_LOG_LEVEL: 'warn', STEWARD_CONSOLE_WEB_DIR: WEB_DIST }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let claim: string | null = null;
    const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error(`${name} did not start in 60 s:\n${out}`)); }, 60_000);
    const onData = (b: Buffer): void => {
      out += b.toString();
      const m = /STEWARD CONSOLE CLAIM TOKEN: (\S+)/.exec(out);
      if (m) claim = m[1]!;
    };
    proc.stdout!.on('data', onData);
    proc.stderr!.on('data', onData);
    proc.once('exit', (code) => { clearTimeout(timer); reject(new Error(`${name} exited (${code}):\n${out}`)); });
    const port = Number(env['STEWARD_CONSOLE_PORT']);
    const poll = async (): Promise<void> => {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/readyz`);
        if (r.ok) { clearTimeout(timer); proc.removeAllListeners('exit'); resolve({ proc, claim }); return; }
      } catch { /* not yet */ }
      setTimeout(() => { void poll(); }, 250);
    };
    void poll();
  });
}

