/** `.github/dependabot.yml` (done-when 9, E36, N8): four ecosystems, each directory exists, majors of postgres and
 *  node ignored. Docker twice: the Console image and the steward serve image (serve plan S6). */

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

interface Update { 'package-ecosystem': string; directory: string; schedule: { interval: string }; ignore?: { 'dependency-name': string; 'update-types'?: string[] }[] }

describe('dependabot.yml', () => {
  const cfg = parse(readFileSync(join(ROOT, '.github/dependabot.yml'), 'utf8')) as { version: number; updates: Update[] };

  it('version 2; npm, docker (Console and serve images), docker-compose and github-actions, weekly; every directory exists', () => {
    expect(cfg.version).toBe(2);
    expect(cfg.updates.map((u) => u['package-ecosystem']).sort()).toEqual(['docker', 'docker', 'docker-compose', 'github-actions', 'npm']);
    expect(cfg.updates.filter((u) => u['package-ecosystem'] === 'docker').map((u) => u.directory)).toEqual(['/console/deploy', '/serve']);
    for (const u of cfg.updates) {
      expect(u.schedule.interval).toBe('weekly');
      expect(existsSync(join(ROOT, u.directory)), `${u['package-ecosystem']}: ${u.directory}`).toBe(true);
    }
    const dir = (e: string) => cfg.updates.find((u) => u['package-ecosystem'] === e)!.directory;
    expect(existsSync(join(ROOT, dir('docker'), 'Dockerfile'))).toBe(true);
    expect(existsSync(join(ROOT, dir('docker-compose'), 'compose.yml'))).toBe(true);
    expect(existsSync(join(ROOT, dir('npm'), 'pnpm-lock.yaml'))).toBe(true);
  });

  it('N8: semver-major updates ignored for postgres (docker-compose) and node (docker)', () => {
    const ignores = (e: string, name: string) => cfg.updates.find((u) => u['package-ecosystem'] === e)!.ignore?.find((i) => i['dependency-name'] === name)?.['update-types'] ?? [];
    expect(ignores('docker-compose', 'postgres')).toContain('version-update:semver-major');
    for (const u of cfg.updates.filter((x) => x['package-ecosystem'] === 'docker')) {
      expect(u.ignore?.find((i) => i['dependency-name'] === 'node')?.['update-types'], u.directory).toContain('version-update:semver-major');
    }
  });
});
