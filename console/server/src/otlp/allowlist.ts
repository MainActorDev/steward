/** Which OTLP span attributes are kept (phase-9 plan D8, D9; stage 9.2). `spans.attrs` keeps only this fixed list of
 *  non-content semantic-convention keys and Steward's own names (the Collector `redaction` processor's
 *  `allowed_keys`, fail closed); every other key is dropped and counted, never named in a log. Content keys (D8) are
 *  never attributes: they go to the content path (switch on) or are dropped and counted (switch off); their `_ref`
 *  URI twins are dropped and never fetched. */

import { OTEL } from '@mainactordev/steward/telemetry/otel-names';

export const ALLOWED_ATTRS: ReadonlySet<string> = new Set([
  // GenAI request / response settings (no content)
  'gen_ai.operation.name', 'gen_ai.provider.name', 'gen_ai.system', 'gen_ai.request.model', 'gen_ai.response.model',
  'gen_ai.request.temperature', 'gen_ai.request.max_tokens', 'gen_ai.request.top_p', 'gen_ai.request.top_k',
  'gen_ai.request.frequency_penalty', 'gen_ai.request.presence_penalty', 'gen_ai.request.seed', 'gen_ai.request.choice.count',
  'gen_ai.request.stop_sequences', 'gen_ai.request.encoding_formats', 'gen_ai.output.type',
  'gen_ai.response.finish_reasons', 'gen_ai.response.id', 'gen_ai.response.cached',
  'gen_ai.usage.input_tokens', 'gen_ai.usage.output_tokens', 'gen_ai.usage.cache_read.input_tokens', 'gen_ai.usage.cache_write.input_tokens',
  'gen_ai.agent.id', 'gen_ai.agent.name', 'gen_ai.tool.name', 'gen_ai.tool.call.id', 'gen_ai.tool.type',
  // HTTP / RPC / DB without URLs, queries, headers or bodies
  'http.request.method', 'http.response.status_code', 'http.route', 'server.address', 'server.port',
  'rpc.system', 'rpc.service', 'rpc.method', 'db.system.name', 'db.operation.name', 'db.collection.name',
  'error.type', 'exception.type',
  // resource labels
  'service.name', 'service.version', 'deployment.environment.name',
  // Steward's own exporter (`otel-names`), except the project claim (D10 checks it, it is never stored)
  ...Object.values(OTEL).filter((k) => k !== OTEL.STEWARD_PROJECT_ID && k !== OTEL.SERVICE_NAME),
]);

/** GenAI content attributes (p6, all Opt-In) → the content kind they are stored under (the attribute name itself) */
const CONTENT_KEYS: ReadonlySet<string> = new Set([
  'gen_ai.input.messages', 'gen_ai.output.messages', 'gen_ai.system_instructions', 'gen_ai.tool.definitions', 'gen_ai.prompt.variables',
]);

export type AttrClass = 'keep' | 'content' | 'drop';

/** what to do with one attribute key */
export function classify(key: string): AttrClass {
  if (CONTENT_KEYS.has(key)) return 'content';
  // legacy instrumentations: gen_ai.prompt, gen_ai.prompt.0.content, gen_ai.completion.0.content …
  if (key === 'gen_ai.prompt' || key.startsWith('gen_ai.prompt.') || key === 'gen_ai.completion' || key.startsWith('gen_ai.completion.')) return 'content';
  if (ALLOWED_ATTRS.has(key)) return 'keep';
  return 'drop'; // includes every `*_ref` twin, url.full, url.query, db.query.text, http.*.header.*, exception.message/stacktrace
}

/** content kind: the attribute name, cut to the 32-character `content.kind` bound */
export const contentKindOf = (key: string): string => key.slice(0, 32);
