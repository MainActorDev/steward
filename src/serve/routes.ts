/** steward serve — the run API routes. Chunk A carries `GET /v1/agents` (§6.2); sessions and runs land with the run
 *  manager (chunk C). */

import type { FastifyInstance } from 'fastify';
import type { ServeDefinition } from './define.ts';

export interface AgentListing {
  name: string;
  description?: string;
  source: 'code' | 'console';
  version?: string;
}

/** the agents a definition serves, in definition order */
export function agentListing(def: ServeDefinition): AgentListing[] {
  return Object.entries(def.agents).map(([name, a]) => ({
    name,
    ...(a.description !== undefined ? { description: a.description } : {}),
    source: 'console' in a ? 'console' : 'code',
  }));
}

export function registerAgentRoutes(app: FastifyInstance, def: ServeDefinition): void {
  const agents = agentListing(def);
  app.get('/v1/agents', async (_req, reply) => reply.header('cache-control', 'no-store').send({ agents }));
}
