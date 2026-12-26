# Agent core (P1) — profiles, workflows, artifacts, claude-cli

Steward v0.3 adds the core infrastructure a multi-agent consumer needs.
Nothing here knows about any specific consumer — the consumer app brings the tools,
prompts, and policy; Steward brings the machinery.

## Agent profiles (`resolveProfile`)

A **profile** is a named, deployable agent unit:

```ts
const planner: AgentProfile = {
  id: 'planner',
  systemPrompt: 'You plan test scopes…',
  tools: ['cases.list', 'sources.search', 'notes.read'],  // or '*'
  policy: 'read',                                        // read | draft | act
  provider: { kind: 'openai-compat', baseUrl, apiKey, model },  // or 'claude-cli' | 'mock'
  budgets: { maxHops: 8 },
  memoryScopes: ['app:com.foo/*'],                       // note scopes injected into the prompt
};
```

`resolveProfile(profile, { registry, storage })` produces the runtime: tools
filtered to the declared subset (unknown names fail at resolve time), policy
pinned, provider constructed per `kind`, and the system prompt extended with a
notes block **filtered to `memoryScopes`**. Unscoped profiles get no notes —
knowledge is declared, never ambient. Executors are **configuration**, not
code: switch a profile from glm to claude-cli by changing its `provider.kind`.

## Workflows (`runWorkflow` / `answerWorkflow`)

A **workflow** is ordered stages over profiles — sequential with gates, NOT
parallel orchestration (`fanOut` remains available separately).

```ts
const spec: WorkflowSpec = {
  id: 'author',
  input: (x) => …,                       // plain-TS validator
  stages: [
    { id: 'plan', profileId: 'planner', pauseOnQuestion: true,
      input: (x) => …, handoff: (o) => ({ plan: o }),
      replanLimit: 2,
      onStageComplete: async (r) => { /* distill notes here */ } },
    { id: 'author', profileId: 'author', input: (x) => … },
  ],
};
const out = await runWorkflow(spec, deps, { input: { refs: […] } });
```

- **Pause-points**: a stage configured `pauseOnQuestion` whose final answer
  parses as `{ type:'question', questions:[…] }` parks the run in
  `awaiting_answer` (question JSON persisted on the stage row).
  `answerWorkflow(deps, runId, stageId, { qId: answer })` folds the answers
  into the stage payload; re-calling `runWorkflow({ runId })` resumes the
  SAME stage with them.
- **Checkpoint/resume**: every transition persists before acting. A crashed
  run resumes from the last done stage — done outputs are restored THROUGH
  each stage's `handoff` (the next stage sees the transformed payload, never
  raw output). Attempt counters enforce `replanLimit` per stage.
- **Distillation seam**: `onStageComplete(result)` fires with the typed
  stage result — write durable notes here (provenance: run id + stage id).
- **Events**: `workflow.started / stage_started / stage_done / paused /
  answered / stage_failed / done` flow to your `emit` sink for bus bridging.

Storage: `steward_workflow_runs` + `steward_workflow_stages` via
`SqliteWorkflowStorage(db)` (guarded CREATE IF NOT EXISTS).

## Artifacts (`storage.saveArtifact`)

Durable pipeline outputs — versioned per `(kind, name)`, append-only, with
provenance JSON and a supersession pointer like notes. The LLM-wiki pattern:
a per-entity knowledge PAGE (`kind:'knowledge', name:'app:com.foo'`) is
re-`saveArtifact`-ed each run — the new version supersedes the old, the old
stays readable. `latestArtifact(kind, name)` reads the chain head.

## Notes: contradiction-state supersession

`supersedeNote(id, byId, at, reason?)` — reason is
`'refuted' | 'refined' | 'superseded'`. The injected notes block renders the
reason (`superseded: refuted`), so contradictions discovered by later runs
are VISIBLE, never silently dropped.

## claude-cli executor

`provider: { kind: 'claude-cli', binPath?, policyClass?, timeoutMs?, model? }`
spawns `claude -p --bare --output-format stream-json --permission-prompts
none --allowedTools …` (mapped from `policyClass`). The conversation's system
messages ride `--append-system-prompt`; the last user message is the prompt.
Session ids from the `system/init` event are reused via `--resume`.
Shutdown is SIGINT-first (clean turn end), SIGKILL after 2s grace. Steward's
registry remains the permission gate; the CLI allowlist is defense in depth.
Hermetic tests run a fake `claude` binary — no real CLI, no keys.

## MCP servers as tools (`mcpTools`, next release)

`mcpTools(servers, opts)` connects to MCP servers over stdio or streamable HTTP and returns their tools as `ToolDef`s,
ready for `ToolRegistry.register` or `runLoop({ tools })`. `steward serve` builds its MCP tools with it.

```ts
import { mcpTools, McpToolsError } from '@mainactordev/steward';

const mcp = await mcpTools({
  docs: { command: 'node', args: ['server.js'], env: { DOCS_TOKEN: process.env.DOCS_TOKEN! }, cwd: '/srv/docs', permission: 'read' },
  tickets: { url: 'https://mcp.example.com/mcp', headers: { Authorization: `Bearer ${process.env.TICKETS_TOKEN}` } },
}, { reservedNames: ['search'], callTimeoutMs: 60_000, log: (e) => console.log(JSON.stringify(e)) });
// mcp.tools: docs__search, tickets__create, …   mcp.status(): { docs: 'up', tickets: 'up' }   await mcp.close()
```

- **Names** are `<server>__<tool>`. A server name must match `^[a-zA-Z0-9-]{1,24}$` and a full name the provider rule
  `^[a-zA-Z0-9_-]{1,64}$`; a bad name (`SERVE_TOOL_NAME`) or a name that clashes with `reservedNames` or another
  server's tool (`SERVE_TOOL_COLLISION`) refuses startup with `McpToolsError`. So does a server that cannot be reached
  (`SERVE_MCP_CONNECT`, with a `reason`: `blocked_address`, `dns`, `redirect`, `timeout`, `connect`) or a bad config
  (`SERVE_CONFIG_INVALID`). Messages name the server, never a URL, header or command line.
- **The list is fixed at startup.** Each tool's description and input schema are hashed and logged (`mcp.connected`). A
  `notifications/tools/list_changed` is logged once per connection and ignored. After a reconnect, a tool whose hash
  changed (or that is gone) answers `TOOL_UNAVAILABLE` until restart: a server cannot change what a tool means
  mid-deployment.
- **Stdio.** No shell; `cwd` is the config's or the process's at startup. The child's environment is exactly `PATH` plus
  the keys you list: nothing else of your process (Console key, provider keys) reaches it, including the MCP SDK's own
  default list (`HOME, LOGNAME, SHELL, TERM, USER`), which `mcpTools` blanks (macOS adds `__CF_USER_TEXT_ENCODING`
  to every process itself). The child still runs as your OS user. Its stderr goes to an 8 KiB ring
  (`mcp.stderr(name)`), never to a result or a log. A child that dies is restarted with backoff (1 s doubling to 30 s);
  meanwhile its tools answer `TOOL_UNAVAILABLE`.
- **Streamable HTTP.** `https`, or `http` only for a loopback host. Every request (each redirect hop included) resolves
  the host, checks every address with the shared address guard (`@mainactordev/steward/net/address-guard`) and pins
  the connection to the checked address, so a DNS answer that changes to a private address is refused. Redirects are
  followed only within the origin (the MCP SDK's `same-origin` policy); a cross-origin redirect is an error. Private,
  loopback and CGNAT addresses need `allowPrivateNetwork: true` on that server; link-local addresses and cloud
  metadata endpoints (`169.254.0.0/16`, `fe80::/10`, `fd00:ec2::254`, `100.100.100.200`) are refused always.
- **Calls.** A per-call timeout (`callTimeoutMs`, default 60 s, per server or for all) is cut to the run's deadline and
  combined with the run's abort signal. The result's text parts are joined; images, audio and resource links become
  placeholders (`[image: image/png, 1234 bytes]`); a result over `resultMaxBytes` (64 KiB) is cut on a character
  boundary with a `[result cut: N of M bytes kept]` marker. Tool spans carry a code when a call fails: `TOOL_THREW`
  (the server's `isError`; the model sees its text), `TOOL_TIMEOUT`, `ABORTED`, `TOOL_UNAVAILABLE`. Any tool can raise
  its own code with `throw new ToolError(code, message)`.
- **Trust.** Tool results and descriptions are data from the server: put tools that act behind approvals
  (`approvals: { tools: ['tickets__create'] }`) and give read-only servers `permission: 'read'`. Every MCP tool needs
  `'act'` by default, because MCP tool annotations are hints from the server, not facts.

## Migration from raw sessions

Conversation-API sessions are unchanged. Profiles/workflows layer ON TOP:
mount the same registry; a workflow stage is one loop turn under a profile.
This layer first shipped in Steward's predecessor, `@mainactordev/butler#v0.3.0`.
