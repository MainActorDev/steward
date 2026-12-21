/** Where the e2e servers listen and where the global setup leaves its state (both 127.0.0.1 only). */
import { fileURLToPath } from 'node:url';
import type { ContentRefs } from './seed-content.ts';

export const ON_PORT = Number(process.env['STEWARD_E2E_PORT'] ?? 7491);
export const OFF_PORT = ON_PORT + 1;
export const ON_URL = `http://127.0.0.1:${ON_PORT}`;
export const OFF_URL = `http://127.0.0.1:${OFF_PORT}`;
export const STATE_DIR = fileURLToPath(new URL('../.state/', import.meta.url));
export const ADMIN_STATE = `${STATE_DIR}admin.json`;
export const MEMBER_STATE = `${STATE_DIR}member.json`;
export const SEED_FILE = `${STATE_DIR}seed.json`;
export const PASSWORD = 'correct horse battery staple';

export interface Seed {
  admin: { id: string; email: string; name: string };
  member: { id: string; email: string; name: string };
  /** an unused invite link (the invite screen's normal state) */
  inviteUrl: string;
  /** the first project (with keys and events) */
  project: string;
  /** the claim token, already used */
  claimToken: string;
  /** the monitoring seed (seed-runs.ts): the sketch's featured run, the two running runs, the abandoned run */
  featured: { runId: string; traceId: string };
  running: string[];
  abandoned: string;
  /** ingest secrets per project (the live spec posts batches) */
  secrets: Record<string, string>;
  /** the scratch database (the live spec starts its own Console on it) */
  db: string;
  /** the run content seed (stage 4.3, seed-content.ts): span and run ids per journey */
  content: ContentRefs;
}
