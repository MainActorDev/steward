import { describe, expect, it } from 'vitest';
import { errorMeaning } from './errorCodes';

/** The span codes the SDK emits as plain strings (no exported type), by where they come from. The typed ones (`DenyCode`,
 *  `ProviderErrorCode`, the loop's `KnownLoopErrorCode`: the SDK's `TypedSpanCode`) are checked by the compiler:
 *  `errorCodes.ts` `satisfies Record<TypedSpanCode, string>`, so `vue-tsc` fails on one without a meaning. Add a code
 *  here when the SDK starts emitting a new untyped one, and its meaning in `errorCodes.ts`. An app's own `ToolError`
 *  codes are free-form and stay "unknown code".
 *
 *  Codes serve answers over HTTP or keeps only on its run row never reach a span, so they need no meaning:
 *  `SERVE_HOLD_MAX` (the span ends `BUDGET_EXCEEDED`, the loop's wall), `SERVE_RESTARTED` (the span ends `ABORTED`),
 *  the `SERVE_CONSOLE_*` / `AUTH_UNAVAILABLE` / `RATE_LIMITED` / `BUDGET_EXCEEDED`-at-admission answers (refused
 *  before a run starts), `AGENT_UNAVAILABLE`, `SERVE_TIMEOUT` and the startup codes. */
const UNTYPED_SPAN_CODES: Readonly<Record<string, readonly string[]>> = {
  // tool.end: the SDK's own `ToolError` codes (src/tools/mcp-client.ts, the MCP tools steward serve loads) and the
  // loop's (src/loop.ts)
  tool: ['TOOL_THREW', 'TOOL_TIMEOUT', 'TOOL_UNAVAILABLE', 'TOOL_UNKNOWN', 'TOOL_ARGS_INVALID'],
  // run.end when the loop threw something that is not a LoopError (src/loop.ts)
  loop: ['LOOP_FAILED'],
  // workflow.end (src/workflow/run.ts)
  workflow: ['WORKFLOW_FAILED', 'WORKFLOW_ERROR'],
  // derived by the Console (no end within 24 h)
  console: ['ABANDONED'],
};

describe('error-code meanings cover the span codes the SDK emits untyped', () => {
  for (const [from, codes] of Object.entries(UNTYPED_SPAN_CODES)) {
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
