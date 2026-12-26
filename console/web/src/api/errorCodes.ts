/** Error code → plain meaning for the Errors page and the span detail (plan §10.7 row 26): the codes the SDK really
 *  emits on spans (`src/loop.ts`, `src/tools.ts`, `src/tools/mcp-client.ts`, `src/provider/*.ts`, the deny codes,
 *  `src/workflow/run.ts`; `errorCodes.test.ts` lists them) plus the Console's derived `ABANDONED`. Any other code
 *  (a newer SDK, or the app's own) is shown raw with "unknown code" (contract §10). The wording of the sketch's sample
 *  meanings (data.js:138-143) is kept where the code is the same. */

import type { TypedSpanCode } from '@mainactordev/steward-console-server/read-schemas';

/** `satisfies`: every span code the SDK types (`TypedSpanCode`: deny, provider and loop codes) must have a meaning, so
 *  the web's type check fails when the SDK adds one without it; the untyped codes are pinned by `errorCodes.test.ts` */
const MEANINGS: Readonly<Record<string, string>> = {
  TOOL_THREW: 'the tool raised an exception',
  HOOK_DENIED: 'an interceptor denied the call',
  PROVIDER_TIMEOUT: 'the provider did not answer in time',
  TOOL_ARGS_INVALID: 'the model sent arguments that failed the tool schema',
  PROVIDER_FAILED: 'the provider answered with an error',
  PROVIDER_UNAVAILABLE: 'no provider could be reached',
  PROVIDER_BAD_REQUEST: 'the provider refused the request as invalid',
  TOOL_CALL_INVALID: 'the model sent a tool call that could not be read',
  TOOL_UNKNOWN: 'the model called a tool the agent does not have',
  BUDGET_EXCEEDED: "the run hit a budget: its token, hop or time budget, or the project's or serve key's monthly hard limit",
  KEY_REVOKED: "the run's serve key was revoked while it ran",
  ABORTED: 'the run was stopped (cancelled, or the process stopped under it)',
  MCP_PENDING: "the provider's MCP servers were still starting after its retries",
  APPROVAL_TOO_LATE: "the approval was answered after the SDK's deadline, so the tool did not run",
  TOOL_TIMEOUT: 'the tool did not answer in time',
  TOOL_UNAVAILABLE: "the tool's MCP server was unavailable, or the tool changed after a reconnect",
  WORKFLOW_FAILED: 'the workflow failed',
  WORKFLOW_ERROR: 'the workflow could not run: a missing run or profile, a wrong state or invalid input',
  LOOP_FAILED: 'the agent loop failed',
  ABANDONED: "no end received within 24 h of the run's first event",
} satisfies Record<TypedSpanCode, string> & Record<string, string>;

export const UNKNOWN_TITLE = 'unknown code (sent by a newer SDK or the app)';

/** the meaning of a code, or null for a code the UI does not know */
export function errorMeaning(code: string | null): string | null {
  if (code === null) return 'the span failed without sending a code';
  return MEANINGS[code] ?? null;
}
