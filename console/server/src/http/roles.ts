/** Roles (design §Accounts, C4): every `/api` route declares `config.role`; one check decides. `public` = the
 *  unauthenticated allow-list, `session` and `member` = any signed-in user (both roles), `admin` = admins only. */

import type { Actor } from '../accounts/audit.ts';
import { HttpProblem } from './problem.ts';

export const ROLES = ['public', 'session', 'member', 'admin'] as const;
export type RouteRole = (typeof ROLES)[number];

export function isRouteRole(v: unknown): v is RouteRole { return typeof v === 'string' && (ROLES as readonly string[]).includes(v); }

/** throws 401 UNAUTHENTICATED or 403 FORBIDDEN when `actor` may not call a route with `role` */
export function requireRole(role: RouteRole, actor: Actor | null): void {
  if (role === 'public') return;
  if (!actor) throw new HttpProblem(401, 'UNAUTHENTICATED', 'sign in first');
  if (role === 'admin' && actor.role !== 'admin') throw new HttpProblem(403, 'FORBIDDEN', 'admins only');
}
