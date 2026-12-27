/** The span error codes the SDK names in types. No imports on purpose: the Console web type-checks its error-code
 *  meanings against `TypedSpanCode` (through the Console server's `read-schemas`) without loading the rest of the SDK,
 *  so a code added here without a meaning there fails the web's type check. Codes the SDK emits as plain strings
 *  (`ToolError` codes such as `TOOL_THREW`, `TOOL_TIMEOUT`, `TOOL_UNAVAILABLE`; `TOOL_UNKNOWN`, `TOOL_ARGS_INVALID`,
 *  `LOOP_FAILED`, `WORKFLOW_FAILED`, `WORKFLOW_ERROR`) are listed by hand in the web's `errorCodes.test.ts`. */

/** Why a hook denied (Console stage 5.1, D1): a closed set, so the loop's error codes stay closed.
 *  `APPROVAL_TOO_LATE` (Console 6.1, D19): an approval answered after the SDK's deadline; kept at `beforeToolCall` only.
 *  `KEY_REVOKED` (steward serve S4): the run's serve key was revoked while it ran; kept at `beforeModelCall` only. */
export type DenyCode = 'HOOK_DENIED' | 'BUDGET_EXCEEDED' | 'APPROVAL_TOO_LATE' | 'KEY_REVOKED';

/** `ProviderError.code` */
export type ProviderErrorCode = 'PROVIDER_UNAVAILABLE' | 'PROVIDER_TIMEOUT' | 'PROVIDER_BAD_REQUEST' | 'MCP_PENDING' | 'ABORTED';

/** the loop's own `LoopErrorCode` members (the type also passes other codes through) */
export type KnownLoopErrorCode = 'BUDGET_EXCEEDED' | 'ABORTED' | 'TOOL_CALL_INVALID' | 'PROVIDER_TIMEOUT' | 'PROVIDER_FAILED';

/** steward serve's limit refusals (`429`): the run rate, and a concurrency, waiter or stream cap. The Console web's Edit
 *  limits hints name them through these types (steward serve S5, review L2), so a renamed code fails its type check. */
export type ServeRateCode = 'RATE_LIMITED';
export type ServeBusyCode = 'SERVE_BUSY';

/** every span error code with a type: what the Console web must give a meaning */
export type TypedSpanCode = DenyCode | ProviderErrorCode | KnownLoopErrorCode;
