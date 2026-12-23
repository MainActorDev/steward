/** Console phase 8, stage 8.1 — the eval-run contract (§6.1): `contracts/evals/v1/post.json` is the exact body the
 *  SDK reporter sends for a run recorded through the real harness (ids and times normalised), and `answer.json` is the
 *  answer shape the reporter reads. The 8.2 server tests post `post.json` byte for byte and must answer with a body the
 *  reporter accepts (`answer.json`). Regenerate with `STEWARD_UPDATE_FIXTURES=1 npx vitest run test/contracts-evals.test.ts`. */

import { describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { evalAuthoring, type EvalResult } from '../src/eval.ts';
import { MockProvider } from '../src/provider/mock.ts';
import { createTelemetry } from '../src/telemetry/hooks.ts';
import { evalReporter, type EvalAnswer } from '../src/console/evals.ts';

const DIR = fileURLToPath(new URL('../contracts/evals/v1/', import.meta.url));
const UPDATE = process.env['STEWARD_UPDATE_FIXTURES'] === '1';

/** The answer shape (§6.3) the 8.2 route returns for a new run. */
const ANSWER: EvalAnswer = {
  id: '0b7e8f3c-2a64-4d0e-9a51-6f1c2d3e4a5b',
  suite: 'support-authoring',
  verdict: 'fail',
  reasons: ['pass rate 0.5 is below the gate\'s 0.9', '1 case passes on refs/heads/main and fails here: refund-policy'],
  passRate: 0.5,
  cases: 2,
  passed: 1,
  scoreMeans: { exact: 0.5 },
  baseline: { runId: '7d0c4a52-91b3-4c7e-8f2a-3b4c5d6e7f80', alias: 'prod', version: '7', passRate: 1 },
  url: null,
  replayed: false,
  gateSetAt: '2026-12-20T09:00:00.000Z',
};

async function recordPost(): Promise<Buffer> {
  // a real harness run with telemetry, so the case shape is what apps produce
  const telemetry = createTelemetry({ projectId: 'evals-contract', observers: [() => {}] });
  const r = await evalAuthoring({
    suite: 'support-authoring',
    runKey: 'contract-run-key-0001',
    telemetry,
    agent: { id: 'support-agent', version: '7' },
    cases: [
      { name: 'password-reset', provider: new MockProvider([{ kind: 'assistant', content: 'ok' }]), tools: [], judge: () => ({ errors: [], scores: { exact: 1 } }) },
      { name: 'refund-policy', provider: new MockProvider([{ kind: 'assistant', content: 'bad' }]), tools: [], judge: () => ({ errors: ['missing field "steps"; the draft quoted sk-A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'], scores: { exact: 0 } }) },
    ],
  });
  // normalise what is random per run: trace ids, run span ids, times
  const norm: EvalResult = {
    ...r,
    startedAt: '2026-12-23T10:00:00.000Z',
    endedAt: '2026-12-23T10:00:05.000Z',
    cases: r.cases.map((c, i) => ({ ...c, traceId: String(i + 1).repeat(32), runId: String(i + 1).repeat(16) })),
  };
  const bodies: Buffer[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => { bodies.push(Buffer.concat(chunks)); res.writeHead(201, { 'content-type': 'application/json' }); res.end(JSON.stringify(ANSWER)); });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  try {
    const rep = evalReporter({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, key: 'stw_contract_' + 'k'.repeat(32) });
    const [out] = await rep.report([norm], { git: { sha: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0', ref: 'refs/pull/12/merge' }, agent: { id: 'support-agent', version: '7', alias: 'prod' }, traceProject: 'support-evals' });
    expect(out).toMatchObject({ ok: true, answer: ANSWER });
  } finally {
    await new Promise<void>((ok) => { server.close(() => ok()); });
  }
  expect(bodies).toHaveLength(1);
  return bodies[0]!;
}

describe('contracts/evals/v1 — the eval-run body and answer', () => {
  it('post.json is byte for byte what the reporter sends', async () => {
    const bytes = await recordPost();
    const file = `${DIR}post.json`;
    if (UPDATE) { mkdirSync(DIR, { recursive: true }); writeFileSync(file, bytes); }
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file).equals(bytes)).toBe(true);
    const body = JSON.parse(bytes.toString('utf8'));
    expect(body.cases[0]).toEqual({ id: 'password-reset', pass: true, scores: { exact: 1 }, traceId: '1'.repeat(32), runId: '1'.repeat(16) });
    expect(body.cases[1].detail).toContain('[REDACTED:');
    expect(bytes.toString('utf8')).not.toContain('sk-A1b2');
  });

  it('answer.json is an answer the reporter accepts', async () => {
    const file = `${DIR}answer.json`;
    if (UPDATE) { mkdirSync(DIR, { recursive: true }); writeFileSync(file, `${JSON.stringify(ANSWER, null, 2)}\n`); }
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(ANSWER);
  });
});
