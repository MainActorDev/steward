/** Every OpenTelemetry attribute name Steward emits, in one place. The GenAI
 *  semantic conventions are still at "Development" stability (checked
 *  2026-12-15: they moved to their own repo and renamed attributes in v0.1.0),
 *  so a rename is a one-file change here. Steward-only facts live under
 *  `steward.*`. */

export const OTEL = {
  // resource
  SERVICE_NAME: 'service.name',
  // GenAI conventions
  GEN_AI_OPERATION_NAME: 'gen_ai.operation.name',
  GEN_AI_PROVIDER_NAME: 'gen_ai.provider.name',
  GEN_AI_REQUEST_MODEL: 'gen_ai.request.model',
  GEN_AI_RESPONSE_MODEL: 'gen_ai.response.model',
  GEN_AI_USAGE_INPUT_TOKENS: 'gen_ai.usage.input_tokens',
  GEN_AI_USAGE_OUTPUT_TOKENS: 'gen_ai.usage.output_tokens',
  GEN_AI_TOOL_NAME: 'gen_ai.tool.name',
  GEN_AI_TOOL_CALL_ID: 'gen_ai.tool.call.id',
  GEN_AI_AGENT_ID: 'gen_ai.agent.id',
  SESSION_ID: 'session.id',
  // Steward
  STEWARD_PROJECT_ID: 'steward.project.id',
  STEWARD_RUN_ID: 'steward.run.id',
  STEWARD_STATUS: 'steward.status',
  STEWARD_ERROR_CODE: 'steward.error.code',
  STEWARD_COST_USD: 'steward.cost.usd',
  STEWARD_COST_PRICED: 'steward.cost.priced',
  STEWARD_USAGE_UNCACHED_INPUT_TOKENS: 'steward.usage.uncached_input_tokens',
  STEWARD_USAGE_CACHE_READ_TOKENS: 'steward.usage.cache_read_tokens',
  STEWARD_USAGE_CACHE_WRITE_TOKENS: 'steward.usage.cache_write_tokens',
  STEWARD_MODEL_ID: 'steward.model.id',
  STEWARD_PROVIDER_ID: 'steward.provider.id',
  STEWARD_ATTEMPTS: 'steward.attempts',
  STEWARD_HOP: 'steward.hop',
  STEWARD_HOOK_DECISIONS: 'steward.hook.decisions',
  STEWARD_TOOL_ARG_BYTES: 'steward.tool.arg_bytes',
  STEWARD_TOOL_RESULT_BYTES: 'steward.tool.result_bytes',
  STEWARD_WORKFLOW_ID: 'steward.workflow.id',
  STEWARD_STOP_REASON: 'steward.stop_reason',
  STEWARD_HOPS: 'steward.hops',
} as const;

/** `gen_ai.operation.name` values */
export const OPERATION = { CHAT: 'chat', EXECUTE_TOOL: 'execute_tool', INVOKE_AGENT: 'invoke_agent' } as const;
