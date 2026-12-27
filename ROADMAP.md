# Roadmap

What is built, what comes next, and what is deliberately left out until something asks for it. Known gaps in released
code live in [`FOLLOW-UPS.md`](FOLLOW-UPS.md); the change history is in [`CHANGELOG.md`](CHANGELOG.md).

## Built

| Area | What exists | Read more |
|---|---|---|
| Agent runtime | `runLoop` with budgets, tools, a permission policy, sqlite or PostgreSQL storage, notes with provenance | [`docs/api.md`](docs/api.md) |
| Retrieval | BM25 over ingested sources; a hybrid mode (BM25 candidates, then a cosine rerank) with any embedding provider | [`docs/api.md`](docs/api.md) |
| Sources | Repo and Jira/GitHub connectors; symbol chunks from tree-sitter grammars (TypeScript, TSX, JavaScript, Python, Swift), with a regex fallback for TS/JS | [`docs/api.md`](docs/api.md) |
| Orchestration | `fanOut` and `spawnTool`: child agents with their own budgets inside the parent's, summaries back to the parent, in one process | [`src/orchestrate/supervisor.ts`](src/orchestrate/supervisor.ts) |
| Workflows | Sequential stages over agent profiles, with pause points and resume | [`docs/agent-core.md`](docs/agent-core.md) |
| Surfaces | Conversation API and MCP, mounted on your Fastify app; `steward-mcp` over stdio | [`docs/api.md`](docs/api.md) |
| Telemetry | Run, model and tool events (schema `v: 1`), an OTLP exporter, prices and cost per call | [`docs/telemetry.md`](docs/telemetry.md) |
| Console | Self-hosted: traces, sessions, usage, budgets with a hard stop, webhooks, approvals, agent versions, evals and gates, OpenTelemetry ingest, serve keys, model prices | [`docs/console.md`](docs/console.md) |
| Serve | `steward serve`: agents from an entry file or a JSON config behind a native run API and the OpenAI Responses API; stored runs that survive a restart and resume; serve keys with per-key budgets and limits from the Console; MCP tools; a TypeScript client; the SDK on npm and a container image | [`docs/serve.md`](docs/serve.md) |

## Next

In order. Each starts with a brainstorm and a plan, reviewed before any code.

1. **More of the Console for OpenTelemetry apps.** They get traces and cost, but not the live view, the budget stop,
   approvals or agent versions, which need the Steward SDK in the app. Each is its own decision.

## Deferred until something needs it

| Item | Comes back when |
|---|---|
| Agent fleets across processes, and supervision that survives a restart | A real workload outgrows one process |
| OTLP metrics and logs; OTLP over gRPC | An app must send them and cannot use OTLP/HTTP traces |
| Re-pricing stored usage; per-project price overrides | A price change must apply to past calls, or two projects pay different prices |
| Fetching `_ref` content URIs; span links | An OpenTelemetry app relies on them |
| Clock-skew health for OTLP keys | OTLP apps show wrong times in practice |
| Pinned eval baselines; comparing any two eval runs; LLM-as-judge helpers; evals from OpenTelemetry apps | A gate needs more than "no regression against the last run of the alias or branch" |
| Approval policies (rules that decide without a person), multi-step approvals, approvers who are not admins | Admins can no longer keep up with approvals |
| Canary or scheduled alias rollouts; deleting agents, versions or aliases | Version churn makes the lists hard to use |
| Image OCR in source ingestion | A source keeps its answers in images |
| An editor connection over the Agent Client Protocol (ACP); an unexported, out-of-date draft was removed after 0.16.0 | An editor needs to talk to a Steward agent; build it on [`steward serve`](docs/serve.md) (its run API already has sessions, streamed events and cancel) |
