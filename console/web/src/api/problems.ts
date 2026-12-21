/** Problem code → the screen's title and "how to fix it" line (phase-3 plan §7: the server sends no fix text). Titles
 *  and fixes are the sketch's own copy where it draws the problem (core.js:137,143; admin.js:76; blocks.js:20-37). */
import type { ApiProblem } from './client';

export interface ProblemText { title: string; fix: string | null }

const TEXT: Record<string, ProblemText> = {
  DB_BUSY: { title: "Couldn't load this page", fix: 'The Console retries by itself. If this keeps happening, check DB pool use on the System page.' },
  DB_UNAVAILABLE: { title: 'The database is not reachable', fix: '/readyz is failing too. Check the postgres container (docker compose ps, docker compose logs postgres).' },
  FORBIDDEN: { title: "Your role can't do this", fix: 'Ask an admin to make this change, or to make you an admin.' },
  NOT_FOUND: { title: 'This is not here', fix: 'It may have been deleted. Go back to the list and pick it again.' },
  UNAUTHENTICATED: { title: 'You are signed out', fix: 'Sign in again; you come back to this page.' },
  RATE_LIMITED: { title: 'Too many requests', fix: 'Wait and try again.' },
  CSRF: { title: 'The Console refused this request', fix: 'Reload the page; open the Console at the address set in STEWARD_CONSOLE_PUBLIC_URL.' },
  MISDIRECTED: { title: 'Logins are off on this Console', fix: 'Open it as http://127.0.0.1 or http://localhost on the machine it runs on.' },
  LIVE_STREAMS_FULL: { title: 'Too many live views are open', fix: 'Close Console tabs in other browsers; the live view reconnects by itself.' },
  // run content (phase-4 plan §8); the sketch's own copy where it draws them (content.js:287,300)
  RETENTION_CONTENT_TOO_LONG: { title: "Content can't be kept longer than run details", fix: 'Use at most the project\'s run details days, or keep run details longer first.' },
  RULE_TOO_SLOW: { title: 'This pattern took longer than 200 ms on the self-test', fix: 'Avoid nested repeats such as (\\w+\\s?)+.' },
  RULE_INVALID: { title: 'This is not a valid JavaScript regular expression', fix: 'Check the brackets and escapes; up to 512 characters.' },
  RULE_MATCHES_EMPTY: { title: 'This pattern matches empty text', fix: 'A pattern that matches empty text is refused; require at least one character.' },
  TOO_MANY_RULES: { title: 'A project has at most 50 rules', fix: 'Remove a rule before adding another.' },
  INTERNAL: { title: 'Something went wrong in the Console', fix: 'Retry. If it keeps failing, the server log has this request id.' },
};

export function problemText(p: Pick<ApiProblem, 'code' | 'status'>): ProblemText {
  return TEXT[p.code] ?? (p.status >= 500 ? TEXT['INTERNAL']! : { title: "Couldn't do this", fix: null });
}
