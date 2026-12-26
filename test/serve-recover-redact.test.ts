/** steward serve, review L6 (diff check, probe d-h2): a secret split across two stored delta rows is redacted even when
 *  the process dies before the run ends. Each row is redacted alone when written; the whole-text pass that catches a
 *  key across rows ran only at the run's end, so after `kill -9` the rows kept both halves and a re-join replay showed
 *  the key whole. Restart recovery now re-redacts the stored deltas of every run it finds without an end, before the
 *  server listens. */

import { describe, expect, it, afterEach, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteRunStore } from '../src/serve/store-sqlite.ts';
import { SqliteStorage } from '../src/memory/sqlite.ts';
import { startStoreRuntime } from '../src/serve/store-runtime.ts';
import { closeServeApps, serveApp, sse } from './helpers/serve-app.ts';

afterEach(closeServeApps);
const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const KEY = `sk-proj-${'Q'.repeat(40)}`;
const CALLER = 'key:aaaaaaaaaaaaaaaa';
const RID = `run_${'0'.repeat(24)}l6`; // a well-formed run id (the routes check the shape)

describe('review L6: recovery re-redacts the deltas of runs cut before their end', () => {
  it('a key split across two stored delta rows, then a kill (no end): after recovery the rows, the replay and a re-join carry no key', async () => {
    const dir = mkdtempSync(join(process.env['TMPDIR'] ?? tmpdir(), 'serve-l6-'));
    dirs.push(dir);
    const path = join(dir, 'runs.db');
    const T = Date.now();
    // the process that dies: a running stored run with the key split across rows 1|2, its lease long expired
    const dead = new SqliteRunStore(path);
    await dead.open('host-elsewhere:1:dead', 1_000, T - 120_000);
    await dead.createRun({ id: RID, sessionId: null, agent: 'support', caller: CALLER, mode: 'stream', stored: true, inputBytes: 1, createdAt: T - 60_000 });
    await dead.setStatus(RID, 'running', T - 60_000);
    const half = 18;
    await dead.appendEvents(RID, [
      { seq: 1, type: 'text.delta', data: { delta: `here it is ${KEY.slice(0, half)}` }, at: T - 50_000 },
      { seq: 2, type: 'text.delta', data: { delta: `${KEY.slice(half)} and more` }, at: T - 40_000 },
    ]);
    const joined = async (s: SqliteRunStore) => (await s.readEvents(RID, 0, 100)).map((e) => (e.data as { delta: string }).delta).join('');
    expect(await joined(dead)).toContain(KEY); // each row alone matched nothing: the precondition of the finding
    await dead.close(); // no end, no lease release: a kill

    const store = new SqliteRunStore(path);
    const rt = await startStoreRuntime({ store, owner: 'p-next', log: () => {}, onLeaseLost: () => {} });
    expect(rt.recovery.interrupted.map((r) => r.id)).toEqual([RID]);
    const after = await joined(store);
    expect(after).not.toContain(KEY);
    expect(after).toBe('here it is [REDACTED:api_key] and more');
    // a re-join of the interrupted run replays the redacted rows
    const app = await serveApp([], { reuse: { store, sessions: SqliteStorage.memory() } });
    const r = await fetch(`${app.base}/v1/runs/${RID}/events`, { headers: { authorization: 'Bearer a' } });
    const text = await r.text();
    expect(r.status).toBe(200);
    expect(text).not.toContain('QQQQQQQQQQ');
    expect(sse(text).filter((b) => b.event === 'text.delta').map((b) => (b.data as { delta: string }).delta).join('')).toBe(after);
    await rt.stop();
  });
});
