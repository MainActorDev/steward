/** The install files (§5.11 deployment shape) checked without Docker: what compose.yml promises (restart, the TCP
 *  health check, shared_buffers, the role, the read-only console), the Dockerfile's pins, and the init script run
 *  against a real PostgreSQL with psql, with a password holding a quote (N3, P1). The image build and the Compose smoke
 *  test (console/deploy/smoke.sh) run in CI only. */

import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { inject } from 'vitest';
import { Client } from 'pg';
import { parse } from 'yaml';
import { describeDb } from './helpers/pg.ts';

const DEPLOY = fileURLToPath(new URL('../../deploy/', import.meta.url));
const read = (f: string) => readFileSync(join(DEPLOY, f), 'utf8');
/** plan phase 4 D18 (0.1.1): PostgreSQL's own log quotes no stored row, parameter or statement */
const D18 = ['-c log_error_verbosity=terse', '-c log_min_error_statement=panic', '-c log_parameter_max_length=0', '-c log_parameter_max_length_on_error=0'];

interface Service { build?: unknown; image?: string; restart?: string; command?: string; shm_size?: string; read_only?: boolean; healthcheck?: { test: string[] }; environment?: Record<string, string>; depends_on?: Record<string, { condition: string }>; expose?: string[]; ports?: string[]; stop_grace_period?: string; volumes?: string[] }

describe('compose.yml', () => {
  const c = parse(read('compose.yml'), { merge: true }) as { services: Record<string, Service>; networks: { steward: { ipam: { config: { subnet: string }[] } } } };
  const s = c.services;

  it('three services; restart: unless-stopped and rotated json-file logs on every one (N5)', () => {
    expect(Object.keys(s).sort()).toEqual(['caddy', 'console', 'postgres']);
    for (const [name, svc] of Object.entries(s)) {
      expect(svc.restart, name).toBe('unless-stopped');
      expect((svc as { logging?: unknown }).logging, name).toEqual({ driver: 'json-file', options: { 'max-size': '10m', 'max-file': '5' } });
    }
  });

  it('postgres: 17.12, pg_isready over TCP as the Console role (N4), shared_buffers 1GB, the D18 log settings, shm 256mb, no published port, the init script mounted', () => {
    const p = s['postgres']!;
    expect(p.image).toBe('postgres:17.12');
    expect(p.healthcheck!.test).toEqual(['CMD', 'pg_isready', '-h', '127.0.0.1', '-p', '5432', '-U', 'steward_console', '-d', 'steward']);
    expect(p.command).toBe(`postgres -c shared_buffers=1GB ${D18.join(' ')}`);
    for (const f of D18) expect(p.command!.split(' -c ').map((x) => `-c ${x}`), f).toContain(f);
    expect(p.shm_size).toBe('256mb');
    expect(p.ports).toBeUndefined();
    expect(p.volumes).toContain('./initdb:/docker-entrypoint-initdb.d:ro');
    expect(Object.keys(p.environment!).sort()).toEqual(['POSTGRES_PASSWORD', 'STEWARD_DB_PASSWORD']);
  });

  it('D18: docs/console.md gives an external PostgreSQL the same four log settings, and compose.yml\'s external block names them', () => {
    const docs = readFileSync(join(DEPLOY, '../../docs/console.md'), 'utf8');
    for (const f of D18) {
      const [name, value] = f.slice(3).split('=') as [string, string];
      expect(docs, name).toMatch(new RegExp(`^  ${name} = ${value}\\b`, 'm'));
      expect(read('compose.yml'), name).toContain(`${name}=${value}`);
    }
    expect(read('compose.yml')).toMatch(/# 3\. Give that server the postgres service's four log settings/);
  });

  it('console: read-only, logins on, backups in /backups, behind Caddy only, waits for a healthy postgres, the role in DATABASE_URL', () => {
    const k = s['console']!;
    expect(k.read_only).toBe(true);
    expect(k.ports).toBeUndefined();
    expect(k.expose).toEqual(['7430']);
    expect(k.stop_grace_period).toBe('45s');
    expect(k.depends_on).toEqual({ postgres: { condition: 'service_healthy' } });
    expect(k.environment).toMatchObject({ STEWARD_CONSOLE_LOGINS: 'on', STEWARD_CONSOLE_BACKUP_DIR: '/backups', STEWARD_CONSOLE_HOST: '0.0.0.0' });
    expect(k.environment!['DATABASE_URL']).toMatch(/^postgres:\/\/steward_console:\$\{STEWARD_DB_PASSWORD[^}]*\}@postgres:5432\/steward$/);
    expect(JSON.stringify(k)).not.toContain('POSTGRES_SUPERUSER_PASSWORD');
  });

  it('stage 3.4: the console runs the published image, a version by default (no build, no latest); compose.build.yml builds it locally', () => {
    const k = s['console']!;
    expect(k.image).toBe('${STEWARD_CONSOLE_IMAGE:-ghcr.io/mainactordev/steward-console:0.7.0}');
    expect(k.build).toBeUndefined();
    const b = parse(read('compose.build.yml')) as { services: Record<string, Service> };
    expect(Object.keys(b.services)).toEqual(['console']);
    expect(b.services['console']).toEqual({ build: { context: '../..', dockerfile: 'console/deploy/Dockerfile' }, image: 'steward-console:local' });
    const env = read('.env.example');
    expect(env).toContain('# STEWARD_CONSOLE_IMAGE=ghcr.io/mainactordev/steward-console:0.7.0@sha256:<digest>');
    expect(env).toContain('gh attestation verify oci://ghcr.io/mainactordev/steward-console:0.7.0 -R MainActorDev/steward');
    expect(`${read('compose.yml')}\n${env}`).not.toMatch(/steward-console:latest/);
  });

  it('caddy: 2.11.9 on 80/443; the network subnet is the trusted proxy range', () => {
    expect(s['caddy']!.image).toBe('caddy:2.11.9');
    expect(s['caddy']!.ports).toEqual(['${STEWARD_HTTP_PORT:-80}:80', '${STEWARD_HTTPS_PORT:-443}:443', '${STEWARD_HTTPS_PORT:-443}:443/udp']);
    expect(c.networks.steward.ipam.config[0]!.subnet).toBe(s['console']!.environment!['STEWARD_CONSOLE_TRUST_PROXY']);
  });

  it('the external-Postgres block documents the role and PGSSLMODE (P2)', () => {
    const text = read('compose.yml');
    expect(text).toContain('CREATE ROLE steward_console LOGIN CREATEDB NOSUPERUSER');
    expect(text).toContain('PGSSLMODE');
  });
});

describe('Dockerfile and Caddyfile', () => {
  it('pins node 24.24.0, pnpm 10.34.10, postgresql-client-17 from PGDG; installs with --ignore-scripts; runs as a non-root user', () => {
    const d = read('Dockerfile');
    expect(d).toContain('ARG NODE_VERSION=24.24.0');
    expect(d).toContain('FROM node:${NODE_VERSION}-bookworm-slim');
    expect(d).toContain('npm install -g pnpm@10.34.10');
    expect(d).toContain('pnpm install --frozen-lockfile --ignore-scripts --filter "@mainactordev/steward-console-server..."');
    expect(d).toContain('https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main');
    expect(d).toMatch(/ARG PG_MAJOR=17/);
    expect(d).toMatch(/^USER steward$/m);
    expect(d).toMatch(/^HEALTHCHECK .*\n.*\/healthz/m);
    expect(d).toContain('CMD ["steward-console", "serve"]');
  });

  it('Caddy proxies to console:7430 without response timeouts and sets the security headers', () => {
    const f = read('Caddyfile');
    for (const s of ['{$DOMAIN}', 'reverse_proxy console:7430', 'read_timeout 0', 'write_timeout 0', 'max_size 2MB', 'X-Content-Type-Options nosniff', 'Referrer-Policy strict-origin-when-cross-origin', '-Server']) expect(f).toContain(s);
  });

  it('stage 3.2 (P12): Caddy sets no Content-Security-Policy; the Console is its one source', () => {
    const lines = read('Caddyfile').split('\n').filter((l) => !l.trim().startsWith('#'));
    expect(lines.join('\n')).not.toMatch(/Content-Security-Policy/i);
  });

  it('stage 3.2 (P21): the image builds the web app once on the build platform and serves it from /app/console/web/dist', () => {
    const d = read('Dockerfile');
    expect(d).toContain('FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-bookworm-slim AS web');
    expect(d).toContain('pnpm install --frozen-lockfile --ignore-scripts --filter "@mainactordev/steward-console-web..."');
    expect(d).toContain('RUN pnpm --filter @mainactordev/steward-console-web build');
    expect(d).toContain('COPY --from=web --chown=root:root /app/console/web/dist /app/console/web/dist');
    expect(d).toContain('STEWARD_CONSOLE_WEB_DIR=/app/console/web/dist');
    // the deps stage copies every workspace manifest (the frozen-lockfile check needs console/web's too)
    expect(d.split('AS web')[0]).toContain('COPY console/web/package.json console/web/');
    expect(read('Dockerfile.dockerignore')).toMatch(/^console\/web\/dist$/m);
  });

  it('stage 3.4 (D5): multi-arch safe: nothing architecture-specific is downloaded by hand; the web build records its platform', () => {
    const d = read('Dockerfile');
    // the only remote URLs are PGDG's signing key and its apt repository (which serves amd64 and arm64)
    expect([...d.matchAll(/https:\/\/[^\s"]+/g)].map((m) => m[0]).sort()).toEqual([
      'https://apt.postgresql.org/pub/repos/apt',
      'https://www.postgresql.org/media/keys/ACCC4CF8.asc',
    ]);
    // and no instruction names an architecture (comments may)
    const code = d.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
    expect(code).not.toMatch(/\b(amd64|x86_64|arm64|aarch64|TARGETARCH)\b/);
    expect(d).toContain(`RUN node -p 'process.platform + "/" + process.arch' > /app/console/web/build-platform`);
    expect(d).toContain('COPY --from=web --chown=root:root /app/console/web/build-platform /app/console/web/build-platform');
  });

  it('stage 3.2: the smoke test fetches the app shell (CSP once) and one hashed asset (immutable)', () => {
    const s = read('smoke.sh');
    expect(s).toContain('https://localhost:18443/');
    expect(s).toMatch(/content-security-policy/i);
    expect(s).toContain('immutable');
  });
});

describe('initdb/10-steward-role.sh (text)', () => {
  it('P1: the SQL goes on stdin through a quoted heredoc; no psql -c; the password only as :\'pw\'', () => {
    const t = read('initdb/10-steward-role.sh').split('\n').filter((l) => !l.startsWith('#')).join('\n');
    expect(t).toMatch(/-v pw="\$STEWARD_DB_PASSWORD" <<'SQL'\n/);
    expect(t).not.toMatch(/psql[^\n]* -c /);
    expect(t).toContain("CREATE ROLE steward_console LOGIN CREATEDB NOSUPERUSER PASSWORD :'pw';");
    expect(t).toContain('CREATE DATABASE steward OWNER steward_console;');
    expect(t.match(/STEWARD_DB_PASSWORD/g)!.length).toBe(3); // the check, its message, the -v
  });
});

describeDb('initdb/10-steward-role.sh against PostgreSQL', () => {
  it('N3: creates steward_console (rolsuper f, rolcreatedb t) owning steward, with a password holding @ & : / # ? and a quote; the role can log in', async () => {
    const admin = new URL(inject('pgAdminUrl')!);
    const a = new Client({ connectionString: admin.toString() });
    await a.connect();
    const clean = async () => { await a.query('DROP DATABASE IF EXISTS steward WITH (FORCE)'); await a.query('DROP ROLE IF EXISTS steward_console'); };
    const password = "p@ss&w:rd/x#y?z'q";
    try {
      await clean();
      await promisify(execFile)('sh', [join(DEPLOY, 'initdb/10-steward-role.sh')], {
        env: {
          PATH: process.env['PATH'], PGHOST: admin.hostname, PGPORT: admin.port || '5432', PGPASSWORD: decodeURIComponent(admin.password),
          POSTGRES_USER: decodeURIComponent(admin.username), POSTGRES_DB: admin.pathname.slice(1), STEWARD_DB_PASSWORD: password,
        },
      });
      const u = new URL(admin.toString());
      u.username = 'steward_console'; u.password = encodeURIComponent(password); u.pathname = '/steward';
      const c = new Client({ connectionString: u.toString() });
      await c.connect();
      try {
        expect((await c.query('SELECT rolsuper, rolcreatedb FROM pg_roles WHERE rolname = current_user')).rows[0]).toEqual({ rolsuper: false, rolcreatedb: true });
        expect((await c.query(`SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = 'steward'`)).rows[0].owner).toBe('steward_console');
        expect(await c.query(`COPY (SELECT 1) TO PROGRAM 'true'`).then(() => 'allowed', (e: { code?: string }) => e.code)).toBe('42501');
      } finally { await c.end(); }
    } finally {
      await clean();
      await a.end();
    }
  });
});
