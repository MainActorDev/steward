/** Who may see which project's live events (phase-3 plan P9, D9). In phase 3 every signed-in member, every admin and
 *  the logins-off local actor may read every project (C4: members view everything), so this is true for any actor;
 *  it is one named function so the stream filter is explicit rather than an implicit "all", and a later per-project
 *  access rule changes only this file. */

import type { Actor } from '../accounts/audit.ts';

export type CanRead = (actor: Actor, projectId: string) => boolean;

export const canRead: CanRead = (actor) => actor.kind === 'user' || actor.kind === 'local';
