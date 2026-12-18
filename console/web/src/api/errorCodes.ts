/** Error code → plain meaning for the Errors page and the span detail (plan §10.7 row 26): the codes the SDK really
 *  emits (`src/loop.ts`, `src/tools.ts`, `src/provider/*.ts`) plus the Console's derived `ABANDONED`. Any other code
 *  (a newer SDK, or the app's own) is shown raw with "unknown code" (contract §10). The wording of the sketch's sample
 *  meanings (data.js:138-143) is kept where the code is the same. */

const MEANINGS: Record<string, string> = {
  TOOL_THREW: 'the tool raised an exception',
  HOOK_DENIED: 'an interceptor denied the call',
  PROVIDER_TIMEOUT: 'the provider did not answer in time',
  TOOL_ARGS_INVALID: 'the model sent arguments that failed the tool schema',
  PROVIDER_FAILED: 'the provider answered with an error',
  PROVIDER_UNAVAILABLE: 'no provider could be reached',
  PROVIDER_BAD_REQUEST: 'the provider refused the request as invalid',
  TOOL_CALL_INVALID: 'the model sent a tool call that could not be read',
  TOOL_UNKNOWN: 'the model called a tool the agent does not have',
  BUDGET_EXCEEDED: 'the run hit its token, hop or time budget',
  LOOP_FAILED: 'the agent loop failed',
  ABANDONED: "no end received within 24 h of the run's first event",
};

export const UNKNOWN_TITLE = 'unknown code (sent by a newer SDK or the app)';

/** the meaning of a code, or null for a code the UI does not know */
export function errorMeaning(code: string | null): string | null {
  if (code === null) return 'the span failed without sending a code';
  return MEANINGS[code] ?? null;
}
