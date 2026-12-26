/** steward serve — the OpenAI-compatible routes (plan §6.3). Chunk A: `GET /v1/models` (the agents as models).
 *  `POST /v1/responses`, the conversations aliases and the response routes follow in chunks B and C. */

import type { FastifyInstance } from 'fastify';
import type { ServeDefinition } from '../define.ts';

export interface OpenAIRoutesOptions {
  def: Pick<ServeDefinition, 'agents'>;
}

export function registerOpenAIRoutes(app: FastifyInstance, o: OpenAIRoutesOptions): void {
  // the agent names are the models; `created` is not known for an agent, so 0 (the field is required)
  const models = JSON.stringify({ object: 'list', data: Object.keys(o.def.agents).sort().map((id) => ({ id, object: 'model', created: 0, owned_by: 'steward' })) });
  app.get('/v1/models', async (_req, reply) => reply.header('content-type', 'application/json; charset=utf-8').header('cache-control', 'no-store').send(models));
}
