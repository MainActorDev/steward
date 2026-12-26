/** Console stage 1.1 — schema v1 is pinned by recorded fixtures (plan 20261216T045901Z-butler-console-v1, §5.7;
 *  design §Event versions). Every scenario is re-recorded from real Steward code and compared byte for byte with
 *  `contracts/events/v1/<name>.jsonl` and its `<name>.summary.json`. A change to what the loop emits fails here
 *  until the fixtures are regenerated in the same commit: `STEWARD_UPDATE_FIXTURES=1 npx vitest run test/contracts-events.test.ts`.
 *  Adding a field or an event type keeps v1; renaming, removing or changing a field's meaning needs v2
 *  (`contracts/events/README.md`). */

import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SCENARIOS, FIXTURE_CALLER_KEY_ID, FIXTURE_PROJECT, recordContent, recordRaw, normalise, summarise, toJsonl, fromJsonl, withoutNormalisedFields, NORMALISED_FIELDS } from './contracts/record.ts';
import { TELEMETRY_SCHEMA_VERSION } from '../src/telemetry/events.ts';

const DIR = fileURLToPath(new URL('../contracts/events/v1/', import.meta.url));
const UPDATE = process.env['STEWARD_UPDATE_FIXTURES'] === '1';

describe('contracts/events/v1 — recorded fixtures match what Steward emits today', () => {
  it('the fixture set is exactly the scenario list (no stale or missing files)', () => {
    if (UPDATE) mkdirSync(DIR, { recursive: true });
    const files = existsSync(DIR) ? readdirSync(DIR).sort() : [];
    const want = SCENARIOS.flatMap((s) => [`${s}.jsonl`, `${s}.summary.json`]).sort();
    if (!UPDATE) expect(files).toEqual(want);
  });

  it.each(SCENARIOS)('%s: regenerated events and summary equal the files', async (name) => {
    const events = normalise(await recordRaw(name));
    const jsonl = toJsonl(events);
    const summary = `${JSON.stringify(summarise(events), null, 2)}\n`;
    if (UPDATE) {
      writeFileSync(`${DIR}${name}.jsonl`, jsonl);
      writeFileSync(`${DIR}${name}.summary.json`, summary);
    }
    expect(jsonl).toBe(readFileSync(`${DIR}${name}.jsonl`, 'utf8'));
    expect(summary).toBe(readFileSync(`${DIR}${name}.summary.json`, 'utf8'));
  });

  it.each(SCENARIOS)('%s: two raw recordings differ only in the normalised fields', async (name) => {
    const a = await recordRaw(name);
    const b = await recordRaw(name);
    expect(a.length).toBe(b.length);
    expect(withoutNormalisedFields(a)).toBe(withoutNormalisedFields(b));
    expect(toJsonl(normalise(a))).toBe(toJsonl(normalise(b)));
  });

  it.each(SCENARIOS)('%s: every event is schema v1, in the fixture project, with well-formed ids, and the tree is whole', (name) => {
    const events = fromJsonl(readFileSync(`${DIR}${name}.jsonl`, 'utf8'));
    const summary = JSON.parse(readFileSync(`${DIR}${name}.summary.json`, 'utf8')) as ReturnType<typeof summarise>;
    expect(events.length).toBeGreaterThan(0);
    for (const e of events) {
      expect(e.v).toBe(TELEMETRY_SCHEMA_VERSION);
      expect(e.projectId).toBe(FIXTURE_PROJECT);
      expect(e.traceId).toMatch(/^[0-9a-f]{32}$/);
      expect(e.spanId).toMatch(/^[0-9a-f]{16}$/);
      expect(e.runId).toMatch(/^[0-9a-f]{16}$/);
      if (e.parentSpanId !== undefined) expect(e.parentSpanId).toMatch(/^[0-9a-f]{16}$/);
      if (e.sessionId !== undefined) expect(e.sessionId).toMatch(/^sess_\d+$/);
    }
    expect(summary.orphans).toBe(0);
    expect(summary).toEqual(summarise(events));
  });

  it('the normaliser rewrites only its listed fields', () => {
    expect([...NORMALISED_FIELDS]).toEqual(['traceId', 'spanId', 'parentSpanId', 'runId', 'sessionId', 'ts', 'ms', 'prefixSpanId', 'prefixRunId']);
  });

  it('the fixtures cover every v1 event type, errors, denials, unpriced calls, spawn, workflow pause/resume and an agent version', () => {
    const all = SCENARIOS.flatMap((s) => fromJsonl(readFileSync(`${DIR}${s}.jsonl`, 'utf8')));
    const versioned = fromJsonl(readFileSync(`${DIR}agent-version.jsonl`, 'utf8'));
    expect(versioned.length).toBeGreaterThan(0);
    expect(versioned.every((e) => e.agent?.id === 'writer' && e.agent.version === '3')).toBe(true); // §6.1: every event of the run
    expect(all.filter((e) => e.agent?.version !== undefined).length).toBe(versioned.length); // and only that scenario
    expect(new Set(all.map((e) => e.type as string))).toEqual(new Set(['run.start', 'run.end', 'model.start', 'model.end', 'tool.start', 'tool.end', 'workflow.start', 'workflow.end', 'content']));
    const statuses = new Set(all.map((e) => ('status' in e ? `${e.type}:${e.status}` : '')).filter(Boolean));
    for (const s of ['run.end:ok', 'run.end:error', 'run.end:aborted', 'model.end:denied', 'tool.end:denied', 'tool.end:error', 'workflow.end:paused', 'workflow.end:ok']) expect(statuses).toContain(s);
    const costs = all.filter((e) => e.type === 'model.end' && e.usage).map((e) => (e.type === 'model.end' ? e.cost?.priced : undefined));
    expect(costs).toContain(true);
    expect(costs).toContain(false);
  });
});

describe('contracts/events/v1/caller — the optional caller block (steward serve S1, D14)', () => {
  it('present on every event of the caller\'s run and the runs it spawned; absent on the other run and in every other scenario', () => {
    const events = fromJsonl(readFileSync(`${DIR}caller.jsonl`, 'utf8'));
    const withCaller = events.filter((e) => e.caller !== undefined);
    const without = events.filter((e) => e.caller === undefined);
    expect(withCaller.length).toBeGreaterThan(0);
    expect(without.length).toBeGreaterThan(0);
    expect(withCaller.every((e) => JSON.stringify(e.caller) === JSON.stringify({ keyId: FIXTURE_CALLER_KEY_ID }))).toBe(true);
    const traces = new Set(withCaller.map((e) => e.traceId));
    expect(traces.size).toBe(1);
    expect(events.filter((e) => traces.has(e.traceId)).every((e) => e.caller !== undefined)).toBe(true); // the spawned run too
    expect(new Set(withCaller.map((e) => e.runId)).size).toBe(2); // parent + one child
    for (const t of ['run.start', 'model.end', 'tool.end', 'run.end']) expect(withCaller.some((e) => e.type === t), t).toBe(true);
    expect(new Set(without.map((e) => e.runId)).size).toBe(1);
    for (const s of SCENARIOS.filter((x) => x !== 'caller')) {
      expect(readFileSync(`${DIR}${s}.jsonl`, 'utf8'), s).not.toContain('"caller"');
    }
  });
});

describe('contracts/events/v1/content — the content scenario (phase 4 stage 4.1, 11.2-6 and 11.2-8)', () => {
  it('lists items per kind, the truncated count and the SDK redactions; content items stay out of the span counts', () => {
    const summary = JSON.parse(readFileSync(`${DIR}content.summary.json`, 'utf8')) as ReturnType<typeof summarise>;
    const lines = fromJsonl(readFileSync(`${DIR}content.jsonl`, 'utf8'));
    const items = lines.filter((e) => (e.type as string) === 'content');
    expect(summary.events).toBe(lines.length - items.length);
    expect(summary.content).toBeDefined();
    expect(summary.content!.items).toBe(items.length);
    for (const k of ['model.input', 'model.input.prefix', 'model.output', 'tool.args', 'tool.result']) expect(summary.content!.byKind[k], k).toBeGreaterThan(0);
    expect(summary.content!.truncated).toBeGreaterThanOrEqual(2);
    expect(summary.content!.redactions).toBeGreaterThanOrEqual(25 * 5);
    expect(summary.content!.sanitized).toBeGreaterThan(0);
    const text = readFileSync(`${DIR}content.jsonl`, 'utf8');
    for (const cls of ['private_key', 'bearer', 'api_key', 'jwt', 'credential', 'card', 'rule:customer']) expect(text, cls).toContain(`[REDACTED:${cls}]`);
    // every item names a span of the same file
    const spans = new Set(lines.filter((e) => (e.type as string) !== 'content').map((e) => e.spanId));
    for (const i of items) expect(spans.has(i.spanId)).toBe(true);
  });

  it('A8 SDK half: no planted value appears in any posted body (raw request bodies scanned)', async () => {
    const { bodies, planted } = await recordContent();
    expect(planted.length).toBeGreaterThan(25 * 5);
    expect(bodies.some((b) => b.includes('"content":[{'))).toBe(true);
    const esc = (v: string) => JSON.stringify(v).slice(1, -1);
    const leaks: string[] = [];
    for (const v of planted) {
      const forms = [v, esc(v), esc(esc(v))];
      // the longest unbroken run of key characters (a PEM line, a token): a partial leak shows up here
      const core = (v.match(/[A-Za-z0-9+/=_]{12,}/g) ?? []).map((c) => c.slice(0, 40));
      for (const b of bodies) for (const f of [...forms, ...core]) if (b.includes(f)) leaks.push(f.slice(0, 24));
    }
    expect(leaks).toEqual([]);
  }, 60_000);
});
