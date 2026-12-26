/** Steward — reusable agent runtime (plan 20261001T035356Z rev 3.1).
 *  v1 surface lands by stage; this barrel re-exports as modules arrive. */
export { STEWARD_VERSION } from './version.ts';

// Stage 1 — provider + loop
export * from './provider/index.ts';
export { runLoop, LoopError, DEFAULT_BUDGET } from './loop.ts';
export type { LoopBudget, LoopTool, LoopDeps, LoopResult, TurnEvent, FinalAnswer, LoopErrorCause, LoopErrorCode } from './loop.ts';

// Wave 0 — telemetry: events, hooks, cost (plan 20261215T064704Z)
export { createTelemetry, intercept, RunTrace, PROJECT_ID_RE, CALLER_KEY_ID_RE } from './telemetry/hooks.ts';
export type { Telemetry, TelemetryOptions, TelemetryStats, Observer, Interceptor, HookCtx, Decision, TraceContext, ModelCallValue, ModelResultValue, ToolCallValue, ToolResultValue } from './telemetry/hooks.ts';
export { TELEMETRY_SCHEMA_VERSION, isCostUsd, budgetDenyNote } from './telemetry/events.ts';
export type { StewardEvent, StewardEventType, EventBase, EventUsage, Cost, ServedRef, DecisionNote, BudgetDenyNote, DenyCode, AgentRef, CallerRef, SpanStatus, ContentEvent, ContentKind, ContentToolCall, ConsoleEvent } from './telemetry/events.ts';
export { costOf, normalizeUsage, pricingFor, parseLiteLLMPrices, LiteLLMImportError, LITELLM_MAX_MODELS, LITELLM_MODEL_NAME_MAX, PRICE_PER_MTOK_MAX } from './telemetry/pricing.ts';
export type { PriceTable, LiteLLMPrices, LiteLLMImportCode } from './telemetry/pricing.ts';
export { newTraceId, newSpanId, traceIdFrom } from './telemetry/ids.ts';
export { memorySink, SqliteTelemetrySink } from './telemetry/sinks/sqlite.ts';
export type { SpanKind, SpanNode, TraceSummary, UsageRow, TokenTotals } from './telemetry/sinks/sqlite.ts';
export { otlpHttpExporter, toOtlpSpan, otlpBody } from './telemetry/sinks/otlp.ts';
export type { OtlpExporterOptions, OtlpExporterStats } from './telemetry/sinks/otlp.ts';
export { OTEL, OPERATION } from './telemetry/otel-names.ts';
export { importLiteLLMPrices, applyPrices, candidateKeys } from './telemetry/prices-import.ts';
export type { PriceImport, PriceMatch } from './telemetry/prices-import.ts';

// Console stage 1.1 — the SDK's Console exporter (plan 20261216T045901Z-butler-console-v1)
export { consoleExporter } from './console/exporter.ts';
export type { ConsoleExporter, ConsoleExporterOptions, ConsoleExporterStats } from './console/exporter.ts';
export type { BudgetState, BudgetSnapshot, BudgetBlock } from './console/budget.ts';
// Console stage 6.1 — approvals (plan 20261222T101016Z-butler-console-v1-phase-6)
export type { ApprovalsOptions, ApprovalStats, ApprovalRef, ApprovalWaitInfo, ApprovalSettleInfo, ApprovalOutcome, ApprovalToolContext } from './console/approvals.ts';
// Console stage 7.1 — the agent loader (plan 20261223T041615Z-butler-console-v1-phase-7)
export { agentLoader, allowTools, AgentLoadError } from './console/agents.ts';
export type { AgentLoader, AgentLoaderOptions, AgentLoaderStats, AgentSnapshot, AgentConfig, AgentLoadErrorCode, AgentErrorClass } from './console/agents.ts';
// Console stage 4.1 — run content capture and the shared redaction contract (plan 20261219T000000Z-butler-console-v1-phase-4)
export type { ContentOptions, ContentState, ContentSkipContext } from './console/content.ts';
export { redactText, redactBuiltins, sanitizeText, cutText, findBuiltins, RedactError, BUILTIN_PATTERNS, MARKER_RE, REDACT_WINDOW, REDACT_MARGIN, CREDENTIAL_VALUE_MAX } from './console/redact.ts';
export type { ContentInfo, RedactFn, RedactResult, BuiltinClass, BuiltinMatch, BuiltinPattern } from './console/redact.ts';

// Stage 2 — tools + policy + memory
export { ToolRegistry, PolicyRefusal, ToolError, TOOL_ERROR_CODE_RE, READ_ONLY, DRAFT, ACT, permits } from './tools.ts';
export type { Permission, Policy, ToolDef, ToolContext } from './tools.ts';
// steward serve S1 — MCP servers as a tool source (stdio + streamable HTTP)
export { mcpTools, McpToolsError, McpFetchRefusal, pinnedFetch, caWithSystemRoots, backoffMs, DEFAULT_CALL_TIMEOUT_MS, DEFAULT_RESULT_MAX_BYTES, DEFAULT_CONNECT_TIMEOUT_MS, DEFAULT_MAX_BODY_BYTES } from './tools/mcp-client.ts';
export type { McpTools, McpToolsOptions, McpServerConfig, McpStdioServer, McpHttpServer, McpLogEvent, McpToolsErrorCode, PinnedFetchOptions, PinnedFetch, BackoffOptions } from './tools/mcp-client.ts';
// steward serve S2 — the entry-file contract and startup errors (plan D4, §6.1, §9)
export { defineServe, AGENT_NAME_RE } from './serve/define.ts';
export type { ServeDefinition, ServeAgent, ServeCodeAgent, ServeConsoleAgent, ServeAgentCommon, ServeHooks } from './serve/define.ts';
export { ServeStartupError } from './serve/config.ts';
export type { ServeStartupCode } from './serve/config.ts';
export type { Storage, SessionRow, MessageRow, NoteRow, NoteKind, SourceRow, DocumentRow, ChunkRow, NewSession } from './memory/contract.ts';
export { SqliteStorage } from './memory/sqlite.ts';
export { StorageRetriever, bm25Rank } from './memory/retrieval.ts';
export type { Retriever, RetrievedChunk } from './memory/retrieval.ts';

// Stage 2b — ES-compatible retrieval (xerj sidecar; Stage-1 evidence: parity
// at ~400x lower latency, BM25-only by verdict)
export { EsCompatRetriever } from './retrieval/es-compat.ts';
export type { EsCompatOpts } from './retrieval/es-compat.ts';
export { xerjSidecar, chunkToEsDoc, noteToEsDoc } from './xerj-sidecar.ts';
export type { XerjSidecarOpts, XerjSidecarResult, EsCorpusDoc } from './xerj-sidecar.ts';

// Stage 3 — source ingestion + chunking
export { structuralChunks } from './chunk.ts';
export type { StructuralChunk } from './chunk.ts';
export { ingest, sha256Hex, estimateTokens, MAX_TEXT_BYTES, MAX_CHUNKS_PER_SOURCE } from './sources/connector.ts';
export type { SourceConnector, NormalizedDocument, IngestResult } from './sources/connector.ts';
export { fileConnector } from './sources/file.ts';
export { jiraConnector, githubConnector } from './sources/jira-github.ts';
export type { JiraSourceConfig, GithubSourceConfig } from './sources/jira-github.ts';
export { repoConnector, repoDocumentFor, symbolDocFor } from './sources/repo.ts';
export type { RepoSourceConfig } from './sources/repo.ts';

// Stage 4 — transports (conversation API + MCP; consumers mount these)
export { registerConversationApi } from './transport/conversation.ts';
export type { ConversationDeps, TurnOutcome, ImageInput } from './transport/conversation.ts';
export { mountMcp } from './transport/mcp.ts';
export type { McpMountOpts } from './transport/mcp.ts';

// Roadmap stage G → Stage-3 v2 — symbol chunks (tree-sitter WASM; repo
// sources opt in with a grammar map, regex fallback without)
export { extractSymbols, extractSymbolsTree, symbolsFor, symbolChunksFor, prepareGrammars, defaultSymbolGrammars, queryMatches } from './sources/tree-sitter.ts';
export type { SymbolInfo, SymbolChunk, SymbolGrammars, QueryCapture } from './sources/tree-sitter.ts';

// Stage 3 — watchRoots mechanism (freshness; policy lives with the consumer)
export { watchRoots } from './watch.ts';
export type { WatchHandle, WatchOptions } from './watch.ts';

// Roadmap stage F — postgres storage driver
export { PostgresStorage } from './memory/postgres.ts';

// Roadmap stage E — embeddings + hybrid retrieval
export { HashEmbedding, OpenAICompatEmbedding, TokenEmbedding, cosine } from './embeddings/index.ts';
export type { EmbeddingProvider } from './embeddings/index.ts';

// Roadmap stage D — orchestration L2
export { fanOut, spawnTool, childBudgets } from './orchestrate/supervisor.ts';
export type { ChildSpec, ChildReport, SupervisorDeps } from './orchestrate/supervisor.ts';

// Stage 5 — eval harness
export { evalRetrieval, evalBudget, evalAuthoring } from './eval.ts';
export type { EvalResult, EvalCase, EvalCaseResult, EvalRunOptions, AuthoringJudgeOutcome, RetrievalEvalInput, BudgetEvalInput, AuthoringEvalInput } from './eval.ts';
// Console phase 8 (SDK 0.14) — eval results with trace links, the results file and the reporter
export { writeResults, buildEvalRuns, fitBody, parseResultsFile, checkRunBody, EvalLocalError, EVAL_BODY_MAX_BYTES, evalReporter, EvalConfigError, gitRefFromEnv, gitShaFromEnv, withCiEnv } from './console/evals.ts';
export type { EvalRunBody, EvalCaseBody, EvalRunMeta, EvalResultsFile, EvalLocalCode, EvalReporter, EvalReporterOptions, EvalAnswer, EvalPostOutcome, EvalPostCode } from './console/evals.ts';

// ── P1 agent core: profiles, workflows, artifacts, claude-cli executor ──
export { ProfileError, resolveProfile, providerFromConfig, notesBlockFor, scopeMatches } from './profile/profile.ts';
export type { AgentProfile, ExecutorConfig, ExecutorKind, ResolvedProfile } from './profile/profile.ts';
export { runWorkflow, answerWorkflow, WorkflowError, SqliteWorkflowStorage , advanceWorkflow } from './workflow/run.ts';
export type { WorkflowDeps, RunOutcome } from './workflow/run.ts';
export type { WorkflowSpec, StageSpec, StageResult, QuestionPayload, WorkflowRunRow, WorkflowStageRow, WorkflowStorage, Validator } from './workflow/spec.ts';
export { isQuestionPayload } from './workflow/spec.ts';
export type { ArtifactRow } from './memory/contract.ts';
export { claudeCliProvider, ClaudeCliProvider } from './provider/claude-cli.ts';
export type { ClaudeCliEvent } from './provider/claude-cli.ts';

export { decide, fold, initialState, TURN_EVENT_SCHEMA_VERSION } from './orchestrate/turn-engine.ts';
export type { TurnCommand, TurnEvent as DurableTurnEvent, TurnEventKind as DurableTurnEventKind, OrchestratorState, QueueState, QueueEntry, QueueItemRef, QueueRemovalReason, QueuedBody, QueuedIdentity, NoticeLevel, UsageMeters } from './orchestrate/turn-engine.ts';
export { EventSink } from './orchestrate/event-sink.ts';
export { createSqliteExecutionAuthority, ExecutionAuthority, ExecutionAuthorityBusyError } from './orchestrate/execution-authority.ts';
export type { ExecutionAuthorityDeps, ExecutionAttempt, ExecutionRead, RecoveryResult, RequestLookup, EnqueueInput } from './orchestrate/execution-authority.ts';
export type { AppendListener, Effect, EventRow, OutboxRow } from './orchestrate/event-sink.ts';
export { EffectWorker } from './orchestrate/effect-worker.ts';
export type { EffectWorkerDeps } from './orchestrate/effect-worker.ts';
export type { TypedSpanCode, KnownLoopErrorCode, ProviderErrorCode } from './telemetry/codes.ts';
