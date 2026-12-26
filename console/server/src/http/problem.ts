/** Problem details (RFC 9457) for every error answer: `{ type, title, status, detail, code }` with
 *  `content-type: application/problem+json`. `code` is the machine-readable reason (plan §5.6). */

import { STATUS_CODES } from 'node:http';

export type ProblemCode =
  | 'INVALID_REQUEST' | 'NOT_FOUND' | 'BODY_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE'
  | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'CSRF' | 'MISDIRECTED' | 'RATE_LIMITED'
  | 'LAST_ADMIN' | 'ALREADY_CLAIMED' | 'EMAIL_TAKEN' | 'PROJECT_EXISTS' | 'ALREADY_ACTIVE' | 'TOKEN_USED_OR_EXPIRED'
  | 'INVALID_BATCH' | 'KEY_INVALID' | 'KEY_SCOPE' | 'BATCH_TOO_LARGE'
  | 'DB_BUSY' | 'DB_UNAVAILABLE' | 'NOT_READY' | 'INTERNAL'
  // stage 9.2: the OTLP decode pool's queue is full
  | 'DECODE_BUSY'
  | 'INVALID_CURSOR' | 'LIVE_STREAMS_FULL'
  // stage 4.2 (phase-4 plan §8)
  | 'RULE_INVALID' | 'RULE_MATCHES_EMPTY' | 'RULE_TOO_SLOW' | 'TOO_MANY_RULES' | 'RETENTION_CONTENT_TOO_LONG'
  // stage 7.2 (phase-7 plan §13c)
  | 'AGENT_NOT_FOUND' | 'ALIAS_NOT_FOUND' | 'VERSION_NOT_FOUND' | 'AGENT_VERSION_INVALID' | 'AGENT_VERSION_SECRET' | 'AGENT_VERSION_UNCHANGED'
  | 'ALIAS_MOVED' | 'AGENT_LIMIT'
  // stage 8.2 (phase-8 plan §13c)
  | 'EVAL_INVALID' | 'EVAL_SECRET' | 'EVAL_LIMIT' | 'EVAL_RUN_MISMATCH' | 'GATE_INVALID' | 'GATE_CHANGED'
  | 'PRECONDITION_REQUIRED' | 'SUITE_NOT_FOUND' | 'EVAL_RUN_NOT_FOUND'
  // stage 9.2 (phase-9 plan §13d)
  | 'IMPORT_TOO_MANY' | 'IMPORT_INVALID' | 'IMPORT_BUSY' | 'IMPORT_FAILED' | 'PROJECT_DELETING'
  // stage 9.3 (phase-9 plan §13d)
  | 'SERVE_INVALID'
  // steward serve S4 (plan §11 rows 7, 11): the key limits edit (`fields` names each bad field and its rule)
  | 'VALIDATION' | 'KEY_REVOKED';

/** `requestId` (phase-3 plan P19): an RFC 9457 extension member equal to the response's `x-request-id` */
export interface ProblemBody { type: string; title: string; status: number; code: string; detail?: string; requestId?: string }

export class HttpProblem extends Error {
  readonly status: number;
  readonly code: string;
  readonly headers: Record<string, string>;
  constructor(status: number, code: ProblemCode | (string & {}), detail?: string, headers: Record<string, string> = {}) {
    super(detail ?? code);
    this.name = 'HttpProblem';
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
  get body(): ProblemBody {
    return { type: 'about:blank', title: STATUS_CODES[this.status] ?? 'Error', status: this.status, code: this.code, ...(this.message !== this.code ? { detail: this.message } : {}) };
  }
}

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** the body sent for `p` on the request `requestId` (every problem carries the request id, P19) */
export function problemBody(p: HttpProblem, requestId: string): ProblemBody { return { ...p.body, requestId }; }

/** a problem with RFC 9457 extension members (numbers, codes and ids only; never request content) */
export class ProblemWith extends HttpProblem {
  readonly ext: Record<string, unknown>;
  constructor(status: number, code: ProblemCode | (string & {}), detail: string, ext: Record<string, unknown>) {
    super(status, code, detail);
    this.ext = ext;
  }
  override get body(): ProblemBody & Record<string, unknown> { return { ...super.body, ...this.ext }; }
}
