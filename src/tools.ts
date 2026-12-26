/** Tool registry + permission policy (plan Stage 2).
 *  Tools declare a permission class; the Policy decides allow/refuse.
 *  Refusal is a typed error naming the tool and the policy — never silent. */

export type Permission = 'read' | 'draft' | 'act';

export class PolicyRefusal extends Error {
  constructor(message: string, readonly tool: string, readonly permission: Permission, readonly policy: string) {
    super(message);
    this.name = 'PolicyRefusal';
  }
}

/** The form of an error code on a span: the SDK's own codes' shape (`TOOL_THREW`, `APPROVAL_TOO_LATE`), at most 128
 *  characters, which is what the Console accepts as `errorCode` (1–128). Codes, never content. */
export const TOOL_ERROR_CODE_RE = /^[A-Z][A-Z0-9_]{0,127}$/;

/** A tool failure with a stated code (`steward serve` plan §13d): the loop records `code` on the `tool.end` span instead
 *  of `TOOL_THREW` (e.g. `TOOL_UNAVAILABLE` for an MCP server that is down, `TOOL_TIMEOUT` for a call past its
 *  timeout). A code outside `TOOL_ERROR_CODE_RE` throws a `TypeError` here; the loop also falls back to `TOOL_THREW` for
 *  a code that fails the rule anyway (review M3). The model still sees `error: <message>`, so keep `message` free of
 *  secrets. */
export class ToolError extends Error {
  readonly #code: string;
  constructor(code: string, message: string) {
    if (typeof code !== 'string' || !TOOL_ERROR_CODE_RE.test(code)) {
      throw new TypeError(`ToolError code must match ${TOOL_ERROR_CODE_RE} (1–128 characters: capitals, digits, _)`);
    }
    super(message);
    this.name = 'ToolError';
    this.#code = code;
  }
  get code(): string { return this.#code; }
}

import type { TraceContext } from './telemetry/hooks.ts';

export interface ToolContext {
  signal: AbortSignal | undefined;
  /** which session invoked (persistence/provenance in Stage 4 wiring) */
  sessionId: string;
  /** epoch ms the tool should have returned by (the loop's wall, minus the final-answer reserve when one is kept);
   *  absent when the caller runs the tool outside a loop */
  deadlineAt?: number;
  /** wave 0: set when the run has telemetry — a run this tool starts (a sub-agent) passes it on to join the trace */
  trace?: TraceContext;
}

export interface ToolDef {
  name: string;
  description: string;
  /** JSON schema for arguments */
  parameters: Record<string, unknown>;
  permission: Permission;
  /** a call can safely run twice with the same args (it has no side effect, or repeating it changes nothing more, e.g.
   *  an upsert keyed by the args). `steward serve` auto-resumes a run cut by a restart only when every tool of its agent
   *  is `read` or marked `idempotent: true` (OQ2); unset means "might repeat a side effect" */
  idempotent?: boolean;
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<string>;
}

/** A policy = the max permission the session may exercise. */
export interface Policy {
  readonly name: string;
  readonly allows: Permission;
}

export const READ_ONLY: Policy = { name: 'read-only', allows: 'read' };
export const DRAFT: Policy = { name: 'draft', allows: 'draft' };
export const ACT: Policy = { name: 'act', allows: 'act' };

const RANK: Record<Permission, number> = { read: 0, draft: 1, act: 2 };

export function permits(policy: Policy, permission: Permission): boolean {
  return RANK[permission] <= RANK[policy.allows];
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDef>();

  register(tool: ToolDef): this {
    if (this.tools.has(tool.name)) throw new Error(`tool "${tool.name}" already registered`);
    // letters of either case and a leading digit (S1): MCP tools are `<server>__<tool>`, often camelCase (D6)
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(tool.name)) throw new Error(`tool name "${tool.name}" must match [A-Za-z0-9][A-Za-z0-9_.-]*`);
    this.tools.set(tool.name, tool);
    return this;
  }

  get(name: string): ToolDef | undefined { return this.tools.get(name); }
  list(): ToolDef[] { return [...this.tools.values()]; }

  /** Execute under a policy — refusal is typed, names tool + policy. */
  async execute(name: string, args: Record<string, unknown>, ctx: ToolContext, policy: Policy): Promise<string> {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new PolicyRefusal(`unknown tool "${name}" — available: ${[...this.tools.keys()].join(', ')}`, name, 'read', policy.name);
    }
    if (!permits(policy, tool.permission)) {
      throw new PolicyRefusal(
        `tool "${name}" requires ${tool.permission} permission; session policy is "${policy.name}" (allows ${policy.allows})`,
        name, tool.permission, policy.name,
      );
    }
    return tool.execute(args, ctx);
  }

  /** Provider-facing tool definitions (JSON schemas) filtered by policy. */
  providerTools(policy: Policy): Array<{ type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown>; permission?: Permission } }> {
    return this.list().filter((t) => permits(policy, t.permission)).map((t) => ({
      type: 'function' as const,
      function: { name: t.name, description: `${t.description} [${t.permission}]`, parameters: t.parameters },
    }));
  }

  /** Orchestration: register `spawnTool(deps, parentBudget)` from
   *  `src/orchestrate/supervisor.ts` like any other tool; it runs `fanOut`. */
}
