/** A scripted provider for serve tests that STREAMS: each turn's deltas go through `opts.onDelta` one by one (the
 *  `MockProvider` emits none). A turn can wait on a gate (no sleeps: the test releases it), hang until the run's signal
 *  aborts, or fail with a provider error. Every call's messages are recorded for "what did the model see" checks. */

import type { Provider, ProviderMessage, ProviderResponse, ProviderTool } from '../../src/provider/types.ts';
import { ProviderError } from '../../src/provider/types.ts';
import { PARAMS_BY_KIND, type ModelParams } from '../../src/provider/params.ts';

export type StreamTurn =
  /** `midGate`: the model sends its deltas up to `midGateAt` (default 0, the first), then waits for it before the rest */
  | { kind: 'text'; deltas: string[]; gate?: Promise<void>; midGate?: Promise<void>; midGateAt?: number; toolCalls?: ProviderMessage['tool_calls'] }
  | { kind: 'hang' }
  /** ignores the run's signal until `gate` opens (a provider that does not honour abort), then answers `deltas` */
  | { kind: 'stuck'; gate: Promise<void>; deltas: string[] }
  | { kind: 'error'; code: ConstructorParameters<typeof ProviderError>[1]; message: string };

export class ScriptedStreamProvider implements Provider {
  readonly model = 'scripted-model';
  /** the scripted model reads pictures (S3 review M4: serve sends one only to a model that says so) */
  readonly image = true;
  readonly seen: ProviderMessage[][] = [];
  /** each call's `opts.params` */
  readonly paramsSeen: Array<ModelParams | undefined> = [];
  /** it takes what the mock takes */
  readonly acceptedParams = PARAMS_BY_KIND.mock;
  private i = 0;
  constructor(private readonly script: StreamTurn[] | ((call: number, messages: ProviderMessage[]) => StreamTurn)) {}

  get callCount(): number { return this.i; }

  async complete(messages: ProviderMessage[], _tools: ProviderTool[], opts: { remainingMs: number; signal?: AbortSignal | undefined; onDelta?: ((d: string) => void) | undefined; params?: ModelParams | undefined }): Promise<ProviderResponse> {
    this.seen.push(messages.map((m) => ({ ...m })));
    this.paramsSeen.push(opts.params);
    const n = this.i++;
    const turn = typeof this.script === 'function' ? this.script(n, messages) : (this.script[Math.min(n, this.script.length - 1)] ?? { kind: 'text', deltas: [''] });
    const aborted = (): Promise<never> => new Promise((_, reject) => {
      if (opts.signal?.aborted) { reject(opts.signal.reason); return; }
      opts.signal?.addEventListener('abort', () => reject(opts.signal!.reason), { once: true });
    });
    if (turn.kind === 'hang') return aborted();
    if (turn.kind === 'error') throw new ProviderError(turn.message, turn.code);
    if (turn.kind === 'stuck') {
      await turn.gate;
      for (const d of turn.deltas) opts.onDelta?.(d);
      return { message: { role: 'assistant', content: turn.deltas.join('') }, finishReason: 'stop', usage: { promptTokens: 11, completionTokens: 7 }, served: { model: this.model, kind: 'mock' } };
    }
    if (turn.gate) await Promise.race([turn.gate, aborted()]);
    for (const [i, d] of turn.deltas.entries()) {
      opts.onDelta?.(d);
      if (i === (turn.midGateAt ?? 0) && turn.midGate) await Promise.race([turn.midGate, aborted()]);
    }
    return {
      message: { role: 'assistant', content: turn.deltas.join(''), ...(turn.toolCalls ? { tool_calls: turn.toolCalls } : {}) },
      finishReason: turn.toolCalls ? 'tool_calls' : 'stop',
      usage: { promptTokens: 11, completionTokens: 7 },
      served: { model: this.model, kind: 'mock' },
    };
  }
}

/** a gate a test opens when it wants the turn to go on */
export function gate(): { promise: Promise<void>; open: () => void } {
  let open = (): void => {};
  const promise = new Promise<void>((r) => { open = r; });
  return { promise, open };
}
