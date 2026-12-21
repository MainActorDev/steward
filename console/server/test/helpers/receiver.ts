/** Local HTTPS webhook receivers for the 5.2 sender tests: a self-signed certificate for `hook.test` (openssl), a stub
 *  resolver pinning `hook.test` to 127.0.0.1 (counted), and per-path behaviours: `/ok` 200, `/hang` never answers,
 *  `/drip` one byte every 200 ms, `/s/<code>` that status, `/seq/<name>` scripted statuses, `/redirect` a 302 to an
 *  internal address. Every request is recorded (path, headers, body, time). */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addressAllowed, type Resolver } from '../../src/webhooks/ssrf.ts';
import type { SendDeps } from '../../src/webhooks/send.ts';

export interface Received { path: string; headers: Record<string, string>; body: string; at: number }

export interface Receiver {
  port: number;
  url(path: string): URL;
  got: Received[];
  scripts: Map<string, number[]>;
  lookups: () => number;
  send: SendDeps;
  close(): Promise<void>;
}

export async function startReceiver(): Promise<Receiver> {
  const dir = mkdtempSync(join(tmpdir(), 'steward-hook-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'),
    '-days', '1', '-subj', '/CN=hook.test', '-addext', 'subjectAltName=DNS:hook.test'], { stdio: 'ignore' });
  const key = readFileSync(join(dir, 'k.pem'));
  const cert = readFileSync(join(dir, 'c.pem'));
  rmSync(dir, { recursive: true, force: true });
  const got: Received[] = [];
  const scripts = new Map<string, number[]>();
  const open = new Set<import('node:http').ServerResponse>();
  const srv = https.createServer({ key, cert }, (req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c.toString('utf8'); });
    req.on('end', () => {
      const path = req.url ?? '/';
      got.push({ path, headers: req.headers as Record<string, string>, body, at: Date.now() });
      if (path.startsWith('/hang')) { open.add(res); return; }
      if (path.startsWith('/drip')) {
        open.add(res);
        res.writeHead(200, { 'content-type': 'text/plain' });
        const t = setInterval(() => { if (res.destroyed) clearInterval(t); else res.write('.'); }, 200);
        res.on('close', () => clearInterval(t));
        return;
      }
      if (path.startsWith('/redirect')) { res.writeHead(302, { location: 'https://127.0.0.1/internal' }).end(); return; }
      const s = /^\/s\/(\d{3})/.exec(path);
      if (s) { res.writeHead(Number(s[1])).end('x'.repeat(10_000)); return; }
      const q = /^\/seq\/(\w+)/.exec(path);
      if (q) { const list = scripts.get(q[1]!) ?? []; res.writeHead(list.shift() ?? 200).end(); return; }
      res.writeHead(200).end('ok');
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as AddressInfo).port;
  let n = 0;
  const resolver: Resolver = async (host) => { n += 1; if (host === 'hook.test') return [{ address: '127.0.0.1', family: 4 }]; throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' }); };
  return {
    port, got, scripts,
    url: (path) => new URL(`https://hook.test:${port}${path}`),
    lookups: () => n,
    send: { resolver, allow: (a) => a === '127.0.0.1' || addressAllowed(a), ca: cert },
    async close() { for (const r of open) r.destroy(); srv.closeAllConnections(); await new Promise<void>((r) => srv.close(() => r())); },
  };
}
