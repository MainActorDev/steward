import { describe, expect, it } from 'vitest';
import { errorMeaning } from './errorCodes';

/** Every error code the SDK (and so `steward serve`) puts on a span, by where it comes from. The SDK exports no such
 *  list, so this one is kept by hand: add a code here when the SDK starts emitting it, and its meaning in
 *  `errorCodes.ts`. An app's own `ToolError` codes are free-form and stay "unknown code".
 *
 *  Codes serve answers over HTTP or keeps only on its run row never reach a span, so they need no label here:
 *  `SERVE_HOLD_MAX` (the span ends `BUDGET_EXCEEDED`, the loop's wall), `SERVE_RESTARTED` (the span ends `ABORTED`),
 *  the `SERVE_CONSOLE_*` / `AUTH_UNAVAILABLE` / `RATE_LIMITED` / `BUDGET_EXCEEDED`-at-admission answers (refused
 *  before a run starts), `AGENT_UNAVAILABLE`, `SERVE_TIMEOUT` and the startup codes. */
const SPAN_CODES: Readonly<Record<string, readonly string[]>> = {
  // `LoopErrorCode` (src/loop.ts): run.end and model.end
  loop: ['BUDGET_EXCEEDED', 'ABORTED', 'TOOL_CALL_INVALID', 'PROVIDER_TIMEOUT', 'PROVIDER_FAILED', 'LOOP_FAILED'],
  // `ProviderError` codes (src/provider/types.ts), passed through on model.end and run.end
  provider: ['PROVIDER_UNAVAILABLE', 'PROVIDER_TIMEOUT', 'PROVIDER_BAD_REQUEST', 'MCP_PENDING', 'ABORTED'],
  // `DenyCode` (src/telemetry/events.ts): model.end (HOOK_DENIED, BUDGET_EXCEEDED, KEY_REVOKED) and tool.end
  // (HOOK_DENIED, BUDGET_EXCEEDED, APPROVAL_TOO_LATE); KEY_REVOKED is steward serve's key guard
  deny: ['HOOK_DENIED', 'BUDGET_EXCEEDED', 'APPROVAL_TOO_LATE', 'KEY_REVOKED'],
  // tool.end (src/loop.ts, src/tools/mcp-client.ts: the MCP tools steward serve loads)
  tool: ['TOOL_THREW', 'TOOL_UNKNOWN', 'TOOL_ARGS_INVALID', 'TOOL_TIMEOUT', 'TOOL_UNAVAILABLE', 'ABORTED'],
  // workflow.end (src/workflow/run.ts)
  workflow: ['WORKFLOW_FAILED', 'WORKFLOW_ERROR'],
  // derived by the Console (no end within 24 h)
  console: ['ABANDONED'],
};

describe('error-code meanings cover every code a span can carry', () => {
  for (const [from, codes] of Object.entries(SPAN_CODES)) {
    it(`${from} codes`, () => {
      const missing = codes.filter((c) => errorMeaning(c) === null);
      expect(missing, `no meaning in errorCodes.ts for: ${missing.join(', ')}`).toEqual([]);
    });
  }

  it('the meanings serve added are worded for what stops a run', () => {
    expect(errorMeaning('KEY_REVOKED')).toBe("the run's serve key was revoked while it ran");
    expect(errorMeaning('BUDGET_EXCEEDED')).toBe("the run hit a budget: its token, hop or time budget, or the project's or serve key's monthly hard limit");
    expect(errorMeaning('TOOL_UNAVAILABLE')).toBe("the tool's MCP server was unavailable, or the tool changed after a reconnect");
  });
});
