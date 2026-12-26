/** steward serve — OpenAI-shaped error bodies for the Responses adapter (plan §6.3, §13d).
 *
 *  `{ error: { message, type, param, code } }` with the HTTP status. `message` is always the fixed text of its code:
 *  provider and tool error text never reach a caller (r3, L5). Native problem codes map through `fromProblem`. */

import { OPENAI_INCLUDES } from './responses.ts';

export type OpenAIErrorType = 'invalid_request_error' | 'authentication_error' | 'permission_error' | 'not_found_error' | 'rate_limit_error' | 'server_error';

interface ErrorSpec { status: number; type: OpenAIErrorType; message: string }

export const OPENAI_ERRORS = Object.freeze({
  model_not_found: { status: 404, type: 'invalid_request_error', message: 'The model does not exist or you do not have access to it.' },
  previous_response_not_found: { status: 404, type: 'invalid_request_error', message: 'The previous response was not found.' },
  conversation_not_found: { status: 404, type: 'invalid_request_error', message: 'The conversation was not found.' },
  not_found: { status: 404, type: 'invalid_request_error', message: 'The requested resource was not found.' },
  unsupported_parameter: { status: 400, type: 'invalid_request_error', message: 'This parameter is not supported by this server for this model.' },
  unsupported_input: { status: 400, type: 'invalid_request_error', message: 'This input item type is not supported by this server; tools run on the server.' },
  invalid_request: { status: 400, type: 'invalid_request_error', message: 'The request is not valid.' },
  request_too_large: { status: 413, type: 'invalid_request_error', message: 'The request body is too large.' },
  idempotency_mismatch: { status: 422, type: 'invalid_request_error', message: 'The idempotency key was already used with a different request body.' },
  conversation_locked: { status: 409, type: 'invalid_request_error', message: 'The conversation already has a response in progress.' },
  response_finished: { status: 409, type: 'invalid_request_error', message: 'The response has already finished.' },
  invalid_api_key: { status: 401, type: 'authentication_error', message: 'The API key is missing or not valid.' },
  rate_limit_exceeded: { status: 429, type: 'rate_limit_error', message: 'Rate limit reached; retry after the indicated time.' },
  server_busy: { status: 429, type: 'rate_limit_error', message: 'The server is at capacity; retry after the indicated time.' },
  budget_exceeded: { status: 429, type: 'rate_limit_error', message: 'The budget for this project or key is spent.' },
  model_unavailable: { status: 503, type: 'server_error', message: 'The model is not available yet; retry shortly.' },
  server_shutting_down: { status: 503, type: 'server_error', message: 'The server is shutting down; retry on another instance.' },
  auth_unavailable: { status: 503, type: 'server_error', message: 'The API key cannot be checked right now; retry shortly.' },
  server_timeout: { status: 503, type: 'server_error', message: 'The server did not answer in time.' },
  server_error: { status: 500, type: 'server_error', message: 'The server had an error while processing the request.' },
} satisfies Record<string, ErrorSpec>);

export type OpenAIErrorCode = keyof typeof OPENAI_ERRORS;

export interface OpenAIErrorBody { error: { message: string; type: OpenAIErrorType; param: string | null; code: OpenAIErrorCode } }

/** `value`: a refused OpenAI `include` name, put in the message only when it is one of OpenAI's own names (never
 *  arbitrary caller text) */
export function openaiError(code: OpenAIErrorCode, param: string | null = null, value?: string): { status: number; body: OpenAIErrorBody } {
  const e: ErrorSpec = OPENAI_ERRORS[code];
  const message = value !== undefined && OPENAI_INCLUDES.includes(value) ? `This include value is not supported by this server: ${value}` : e.message;
  return { status: e.status, body: { error: { message, type: e.type, param, code } } };
}

const FROM_PROBLEM: Readonly<Record<string, OpenAIErrorCode>> = Object.freeze({
  UNAUTHENTICATED: 'invalid_api_key',
  AUTH_UNAVAILABLE: 'auth_unavailable',
  SERVE_CONSOLE_AUTH: 'auth_unavailable',
  SERVE_CONSOLE_PROJECT_MISMATCH: 'auth_unavailable',
  NOT_FOUND: 'not_found',
  VALIDATION: 'invalid_request',
  BODY_TOO_LARGE: 'request_too_large',
  UNSUPPORTED_MEDIA_TYPE: 'invalid_request',
  RATE_LIMITED: 'rate_limit_exceeded',
  SERVE_BUSY: 'server_busy',
  BUDGET_EXCEEDED: 'budget_exceeded',
  IDEMPOTENCY_MISMATCH: 'idempotency_mismatch',
  RUN_ACTIVE: 'conversation_locked',
  RUN_FINISHED: 'response_finished',
  SERVE_DRAINING: 'server_shutting_down',
  AGENT_UNAVAILABLE: 'model_unavailable',
  SERVE_TIMEOUT: 'server_timeout',
  INTERNAL: 'server_error',
});

/** the OpenAI code for a native problem code (§13d); an unknown one is `server_error` */
export function fromProblem(code: string): OpenAIErrorCode {
  return Object.hasOwn(FROM_PROBLEM, code) ? FROM_PROBLEM[code]! : 'server_error';
}
