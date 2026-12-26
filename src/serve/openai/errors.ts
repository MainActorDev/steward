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
  // OpenAI's answer to a field it doesn't know ("Unknown parameter: 'x'.", code unknown_parameter, as seen in published
  // Responses API errors); unsupported_parameter stays for parameters OpenAI defines that serve refuses
  unknown_parameter: { status: 400, type: 'invalid_request_error', message: 'Unknown parameter.' },
  unsupported_parameter: { status: 400, type: 'invalid_request_error', message: 'This parameter is not supported by this server for this model.' },
  unsupported_input: { status: 400, type: 'invalid_request_error', message: 'This input item type is not supported by this server; tools run on the server.' },
  // review M4: the run's model doesn't read pictures (registry `image: true`, or the provider's `image`)
  image_input_unsupported: { status: 400, type: 'invalid_request_error', message: 'This model does not accept image input.' },
  // review L6: each picture refusal says what was wrong with it
  image_format_unsupported: { status: 400, type: 'invalid_request_error', message: 'This picture format is not supported; send PNG, JPEG, GIF or WebP.' },
  invalid_image_data: { status: 400, type: 'invalid_request_error', message: 'The picture is not a valid base64 data: URL.' },
  image_url_unsupported: { status: 400, type: 'invalid_request_error', message: 'Only base64 data: URLs are accepted for input_image; this server does not fetch pictures.' },
  too_many_images: { status: 400, type: 'invalid_request_error', message: 'Too many pictures in one turn; the limit is 8.' },
  image_in_history_unsupported: { status: 400, type: 'invalid_request_error', message: 'Pictures are accepted on the last user message only.' },
  invalid_request: { status: 400, type: 'invalid_request_error', message: 'The request is not valid.' },
  // a value out of range, as OpenAI answers it (code and wording); the message names the parameter and the limit only
  decimal_above_max_value: { status: 400, type: 'invalid_request_error', message: 'decimal above maximum value' },
  decimal_below_min_value: { status: 400, type: 'invalid_request_error', message: 'decimal below minimum value' },
  integer_above_max_value: { status: 400, type: 'invalid_request_error', message: 'integer above maximum value' },
  integer_below_min_value: { status: 400, type: 'invalid_request_error', message: 'integer below minimum value' },
  request_too_large: { status: 413, type: 'invalid_request_error', message: 'The request body is too large.' },
  idempotency_mismatch: { status: 422, type: 'invalid_request_error', message: 'The idempotency key was already used with a different request body.' },
  // review M5: an unstored answer is never stored, so a replay after it is gone can't answer it (never a completed empty one)
  idempotency_answer_unavailable: { status: 409, type: 'invalid_request_error', message: 'The answer of this store: false request is not kept, so it cannot be replayed; retry without the Idempotency-Key (or with a new one).' },
  response_in_progress: { status: 409, type: 'invalid_request_error', message: 'The response has not finished; cancel it first.' },
  // review M6: a route OpenAI has and serve doesn't, or a method a serve route doesn't take: never the not-found answer
  unsupported_endpoint: { status: 501, type: 'invalid_request_error', message: 'This OpenAI endpoint is not implemented by this server.' },
  method_not_allowed: { status: 405, type: 'invalid_request_error', message: 'This method is not allowed on this endpoint; see the Allow header.' },
  conversation_locked: { status: 409, type: 'invalid_request_error', message: 'The conversation already has a response in progress.' },
  response_finished: { status: 409, type: 'invalid_request_error', message: 'The response has already finished.' },
  invalid_api_key: { status: 401, type: 'authentication_error', message: 'The API key is missing or not valid.' },
  rate_limit_exceeded: { status: 429, type: 'rate_limit_error', message: 'Rate limit reached; retry after the indicated time.' },
  server_busy: { status: 429, type: 'rate_limit_error', message: 'The server is at capacity; retry after the indicated time.' },
  budget_exceeded: { status: 429, type: 'rate_limit_error', message: 'The budget for this project or key is spent.' },
  // diff check M7: every model of the agent that reads pictures is cooling down after failures (Retry-After: the time left)
  image_models_unavailable: { status: 503, type: 'server_error', message: 'Every model of this agent that reads images is cooling down after failures; retry after the Retry-After delay.' },
  model_unavailable: { status: 503, type: 'server_error', message: 'The model is not available yet; retry shortly.' },
  server_shutting_down: { status: 503, type: 'server_error', message: 'The server is shutting down; retry on another instance.' },
  auth_unavailable: { status: 503, type: 'server_error', message: 'The API key cannot be checked right now; retry shortly.' },
  server_timeout: { status: 503, type: 'server_error', message: 'The server did not answer in time.' },
  server_error: { status: 500, type: 'server_error', message: 'The server had an error while processing the request.' },
} satisfies Record<string, ErrorSpec>);

export type OpenAIErrorCode = keyof typeof OPENAI_ERRORS;

export interface OpenAIErrorBody { error: { message: string; type: OpenAIErrorType; param: string | null; code: OpenAIErrorCode } }

const RANGE_CODES = new Set<string>(['decimal_above_max_value', 'decimal_below_min_value', 'integer_above_max_value', 'integer_below_min_value']);
/** the caller parameters a range message may name (never arbitrary caller text) */
const RANGE_PARAMS = new Set(['temperature', 'top_p', 'max_output_tokens']);

/** `value`: a refused OpenAI `include` name, put in the message only when it is one of OpenAI's own names (never
 *  arbitrary caller text); for a range code, the limit (a number serve knows, never the caller's value) */
export function openaiError(code: OpenAIErrorCode, param: string | null = null, value?: string | number): { status: number; body: OpenAIErrorBody } {
  const e: ErrorSpec = OPENAI_ERRORS[code];
  let message = typeof value === 'string' && OPENAI_INCLUDES.includes(value) ? `This include value is not supported by this server: ${value}` : e.message;
  // the name back in OpenAI's wording only when it is a plain field path (the caller's own text otherwise stays in `param`)
  if (code === 'unknown_parameter' && param !== null && /^[A-Za-z0-9_.[\]-]{1,64}$/.test(param)) message = `Unknown parameter: '${param}'.`;
  if (RANGE_CODES.has(code) && param !== null && RANGE_PARAMS.has(param) && typeof value === 'number') {
    // OpenAI's wording ("Invalid 'temperature': decimal above maximum value. Expected a value <= 2, but got 5 instead."),
    // without echoing the value
    message = `Invalid '${param}': ${e.message}. Expected a value ${code.endsWith('max_value') ? '<=' : '>='} ${value}.`;
  }
  return { status: e.status, body: { error: { message, type: e.type, param, code } } };
}

const FROM_PROBLEM: Readonly<Record<string, OpenAIErrorCode>> = Object.freeze({
  UNAUTHENTICATED: 'invalid_api_key',
  AUTH_UNAVAILABLE: 'auth_unavailable',
  SERVE_CONSOLE_AUTH: 'auth_unavailable',
  SERVE_CONSOLE_PROJECT_MISMATCH: 'auth_unavailable',
  SERVE_CONSOLE_INCOMPATIBLE: 'auth_unavailable',
  NOT_FOUND: 'not_found',
  VALIDATION: 'invalid_request',
  BODY_TOO_LARGE: 'request_too_large',
  UNSUPPORTED_MEDIA_TYPE: 'invalid_request',
  RATE_LIMITED: 'rate_limit_exceeded',
  SERVE_BUSY: 'server_busy',
  BUDGET_EXCEEDED: 'budget_exceeded',
  IDEMPOTENCY_MISMATCH: 'idempotency_mismatch',
  RUN_ACTIVE: 'conversation_locked',
  RUN_ANSWER_UNAVAILABLE: 'idempotency_answer_unavailable',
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
