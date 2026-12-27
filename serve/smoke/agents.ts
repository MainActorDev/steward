// The image smoke test's entry file (serve/smoke.sh): mounted at /app/agents/smoke.ts, it imports the package the
// image carries by name and runs on plain Node (erasable TypeScript). A scripted mock model that takes
// SMOKE_MODEL_DELAY_MS per call, so a run can be in flight when `docker stop` sends SIGTERM.
import { defineServe, MockProvider, type Provider } from '@mainactordev/steward';

const mock = new MockProvider([{ kind: 'assistant', content: 'pong from the entry file' }]);
const delayMs = Number(process.env['SMOKE_MODEL_DELAY_MS'] ?? '0');

const sleep = (ms: number, signal: AbortSignal | undefined): Promise<void> => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true });
});

const provider: Provider = {
  model: mock.model,
  complete: async (messages, tools, opts) => {
    await sleep(delayMs, opts.signal);
    return mock.complete(messages, tools, opts);
  },
};

export default defineServe({
  provider,
  agents: {
    slow: { systemPrompt: 'Answer briefly.', model: 'mock-model', description: 'the image smoke test (entry file)' },
  },
});
