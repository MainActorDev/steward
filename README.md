<div align="center">
  <img src="docs/assets/steward-mascot.png" width="160" alt="Steward" />
</div>

<h1 align="center">Steward</h1>

<p align="center"><strong>An open-source agent runtime for TypeScript, and a self-hosted Console that shows and controls what your agents do.</strong></p>

<p align="center"><sub>Steward continues <a href="https://github.com/MainActorDev/butler">Butler</a>, with its full history.</sub></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="license: MIT" /></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2024.12-blue" alt="node: 24.12 or newer" />
  <a href="https://github.com/MainActorDev/steward/releases/tag/v0.16.0"><img src="https://img.shields.io/badge/steward-v0.16.0-blue" alt="Steward SDK 0.16.0" /></a>
  <a href="https://github.com/MainActorDev/steward/releases/tag/console-v0.9.0"><img src="https://img.shields.io/badge/console-v0.9.0-blue" alt="Steward Console 0.9.0" /></a>
</p>

<p align="center"><a href="#two-parts">Two parts</a> · <a href="#quickstart-the-sdk">SDK quickstart</a> · <a href="#quickstart-the-console">Console quickstart</a> · <a href="#connect-your-app-to-the-console">Connect</a> · <a href="#design-principles">Principles</a> · <a href="#docs">Docs</a></p>

---

Steward is two things in one repository. The **Steward SDK** (`@mainactordev/steward`) is a library you import into
your Node app: a bounded tool-calling loop, tools with a permission policy, memory, retrieval, transports, an eval
harness and telemetry. You bring the tools, the sources and the policy; Steward runs the loop. The **Steward Console**
is a server you host yourself: it stores your agents' runs, traces and cost, and it lets people set budgets, approve
tool calls, version agents and gate releases on evals.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/steward-overview-dark.svg">
  <img src="docs/assets/steward-overview.svg" alt="Your app embeds the Steward SDK, serves chat and MCP clients and calls a model provider. The SDK sends run events to the Steward Console and reads budget, approval and agent-version decisions back. OpenTelemetry apps and CI eval jobs also send to the Console, people use its web app, and the Console stores everything in PostgreSQL 17." width="920">
</picture>

## Two parts

**Steward SDK**: TypeScript, MIT, on npm from 0.17.0 (built JavaScript with type declarations).

- **Loop.** `runLoop`: reason, act, observe within hop, token and wall-clock budgets.
- **Providers.** OpenAI-compatible endpoints, Anthropic, the Claude CLI, a router with fallback, a scripted mock.
- **Tools and policy.** `ToolRegistry` gives each tool a class, `read` < `draft` < `act`. A policy below a tool's class
  hides it from the model and refuses it with a typed `PolicyRefusal`.
- **Memory and sources.** Sessions, messages and notes in SQLite or PostgreSQL; file, Jira, GitHub and repo
  connectors with content-addressed ingestion; BM25 retrieval, with embeddings as an option.
- **Transports.** The conversation API and MCP on your Fastify app; `steward-mcp` serves the same tools over stdio;
  `steward serve ./agents.ts` (or `--config steward-serve.json`) serves agents over HTTP (sessions, wait/stream/background
  runs, stored events, resume after restart) and the OpenAI Responses API, with a typed client at `…/serve/client`.
- **Evals and telemetry.** An eval harness that runs in CI; run, model and tool events with observers, interceptors
  and cost per call; a SQLite trace store and an OTLP exporter.
- **Console clients.** `consoleExporter` (events, optional run content, the budget guard, tool approvals),
  `agentLoader` (agent versions), and the `steward-eval` and `steward-prices` commands.

**Steward Console**: `console/server` (Fastify, PostgreSQL 17) and `console/web` (Vue), published as the image
`ghcr.io/mainactordev/steward-console` for linux/amd64 and linux/arm64.

- Runs, traces, sessions, errors and cost per project, and a live view of the runs in progress.
- Run content (prompts, answers, tool arguments), off by default, redacted in the SDK and again on the server.
- Monthly budgets: soft alerts with webhooks, and a hard limit that stops model calls in apps using the budget guard.
- Tool approvals: a gated tool call waits until an admin approves, edits or denies it.
- Agent versions and aliases (prompt, model, tool allow-list, parameters) that apps read at run start.
- Eval suites with gates: a CI step posts results and gets the verdict as its exit code.
- OpenTelemetry ingest for apps not built on Steward, priced from the Console's model price table.
- Accounts with roles, project keys, an audit log, daily backups and a weekly restore check.

## Quickstart: the SDK

Install it from npm (from 0.17.0: built JavaScript with type declarations, for Node 24.12 or newer, no loader needed).
The package is ESM, so make your project a module first (npm 11's `npm init -y` writes `"type": "commonjs"`):

<!-- smoke:setup — scripts/package-smoke.ts runs this block verbatim (the install spec swapped for the tarball) -->
```bash
mkdir my-agent && cd my-agent
npm init -y
npm pkg set type=module
npm install @mainactordev/steward
```

`better-sqlite3` is a native dependency: pnpm 10 or newer skips its build script until you allow it
(`pnpm approve-builds`). Releases up to 0.16.0 are not on npm: install one from its Git tag
(`pnpm add github:MainActorDev/steward#v0.16.0`); it ships TypeScript source and runs under
[`tsx`](https://github.com/privatenumber/tsx), since Node's own type stripping does not load TypeScript from
`node_modules`.

A loop with one tool. Without `STEWARD_PROVIDER_BASE_URL` it runs against a scripted mock model:

<!-- smoke:app.ts -->
```ts
import { runLoop, MockProvider, OpenAICompatProvider, type LoopTool } from '@mainactordev/steward';

const clock: LoopTool = {
  name: 'clock.now',
  description: 'The current time, ISO 8601',
  parameters: { type: 'object', properties: {} },
  execute: async () => new Date().toISOString(),
};

// A real endpoint when STEWARD_PROVIDER_BASE_URL is set; otherwise a scripted mock model.
const provider = process.env.STEWARD_PROVIDER_BASE_URL
  ? new OpenAICompatProvider({
      baseUrl: process.env.STEWARD_PROVIDER_BASE_URL,
      apiKey: process.env.STEWARD_API_KEY!,
      model: process.env.STEWARD_MODEL!,
    })
  : new MockProvider([
      { kind: 'assistant', content: null, toolCalls: [{ id: 'c1', type: 'function', function: { name: 'clock.now', arguments: '{}' } }] },
      { kind: 'assistant', content: 'Checked the clock.' },
    ]);

const result = await runLoop('Answer with the tools you have.', 'What time is it?', {
  provider,
  tools: [clock],
  budget: { maxHops: 8, wallMs: 60_000 },
});
console.log(result.answer, result.hops, result.tokens); // Checked the clock. 2 { in: 20, out: 10 }
```

Save it as `app.ts` and run it. Node strips the types itself (erasable TypeScript; for enums, namespaces or parameter
properties, run it with `tsx`):

<!-- smoke:run-app -->
```bash
node app.ts
# Checked the clock. 2 { in: 20, out: 10 }
```

The [`demo/`](demo/) app wires everything together: tools with a validator, the `DRAFT` policy refusing an `act` tool,
file ingestion, the conversation API, a WebSocket event stream and MCP. From a clone:

```bash
pnpm install
pnpm -C demo/ui build          # optional: the browser UI at http://127.0.0.1:8790
npx tsx demo/app.ts            # mock provider; see Development for a live one
curl -X POST localhost:8790/api/agent/sessions -H 'content-type: application/json' -d '{}'
curl -X POST localhost:8790/api/agent/sessions/<id>/messages \
  -H 'content-type: application/json' -d '{"content":"draft a spec from the tickets"}'
```

`npx tsx demo/tour.ts` runs the same app as a scripted tour; [`docs/use-case-qa-spec.md`](docs/use-case-qa-spec.md)
walks through it in the UI; `npx tsx bin/steward-mcp.ts` serves the demo's tools to an MCP client over stdio. The
package surface: [`docs/api.md`](docs/api.md). What you bring and what you get: [`docs/consumers.md`](docs/consumers.md).

## Quickstart: `steward serve`

Your agents behind an HTTP API, in the same project. The entry file's default export is `defineServe(…)`; without
`STEWARD_PROVIDER_BASE_URL` the agent answers from a scripted mock model:

<!-- smoke:agents.ts -->
```ts
// agents.ts
import { defineServe, MockProvider, OpenAICompatProvider } from '@mainactordev/steward';

// A real endpoint when STEWARD_PROVIDER_BASE_URL is set; otherwise a scripted mock model.
const provider = process.env.STEWARD_PROVIDER_BASE_URL
  ? new OpenAICompatProvider({
      baseUrl: process.env.STEWARD_PROVIDER_BASE_URL,
      apiKey: process.env.STEWARD_API_KEY!,
      model: process.env.STEWARD_MODEL!,
    })
  : new MockProvider([{ kind: 'assistant', content: 'Order 42 ships tomorrow.' }]);

export default defineServe({
  provider,
  agents: {
    support: { systemPrompt: 'You help customers with their orders.', model: provider.model, description: 'Order help' },
  },
});
```

<!-- smoke:serve -->
```bash
export STEWARD_SERVE_KEY=$(openssl rand -hex 32)
npx @mainactordev/steward serve ./agents.ts
```

Then, from another shell with the same `STEWARD_SERVE_KEY`:

<!-- smoke:run -->
```bash
curl -s localhost:8787/v1/runs -H "authorization: Bearer $STEWARD_SERVE_KEY" -H 'content-type: application/json' \
  -d '{"agent":"support","input":"Where is order 42?","mode":"wait"}'
```

Always run the bin through the scoped name (`npx @mainactordev/steward …`, or `npm exec -- steward …` inside the
project): npx given the unscoped name `steward` can download an unrelated package of that name.

Under a supervisor (Docker, Kubernetes, systemd, a CI service) run the bin itself, not `npx` or an npm script, so its
SIGTERM reaches serve and it drains before it exits ([`docs/serve.md`, "Stopping"](docs/serve.md#stopping)):

<!-- smoke:serve-prod -->
```bash
./node_modules/.bin/steward serve ./agents.ts
```

Auth, storage, the Console, the OpenAI-compatible API and the TypeScript client: [`docs/serve.md`](docs/serve.md).

## Quickstart: the Console

One server with Docker, ports 80 and 443 reachable, and a DNS name pointing at it. Compose runs Caddy (HTTPS), the
Console on the published image, and PostgreSQL 17:

```bash
git clone --depth 1 --branch console-v0.9.0 https://github.com/MainActorDev/steward && cd steward/console/deploy
cp .env.example .env                 # DOMAIN=console.example.com
sed -i "s/^STEWARD_DB_PASSWORD=.*/STEWARD_DB_PASSWORD=$(openssl rand -hex 32)/" .env
sed -i "s/^POSTGRES_SUPERUSER_PASSWORD=.*/POSTGRES_SUPERUSER_PASSWORD=$(openssl rand -hex 32)/" .env
cp console.env.example console.env   # optional settings; all commented out
gh attestation verify oci://ghcr.io/mainactordev/steward-console:0.9.0 -R MainActorDev/steward
docker compose pull
docker compose up -d
docker compose logs console | grep 'CLAIM TOKEN'
```

`gh attestation verify` checks that this repository's workflow built the image; pin the digest it prints in `.env`.
Then open `https://<DOMAIN>/setup`, paste the claim token, and create a project and a key. Tags, upgrades, rollbacks,
backups and the runbook: [`docs/console.md`, "Install (Docker Compose)"](docs/console.md#install-docker-compose).

## Connect your app to the Console

The exporter is a telemetry observer. With `budget: true` it also adds the `steward.budget` interceptor, which stops
model calls while the project is over its hard limit:

```ts
import { createTelemetry, consoleExporter, runLoop } from '@mainactordev/steward';

const exporter = consoleExporter({
  url: 'https://console.example.com/v1/events',   // the full ingest URL, path included
  key: process.env.STEWARD_CONSOLE_KEY!,          // a project key from the Console
  budget: true,
});
const telemetry = createTelemetry({
  projectId: 'my-chatbot',                         // the key's project
  observers: [exporter.observe],
  interceptors: [...exporter.interceptors],
});

await runLoop(system, message, { provider, tools, telemetry });
process.on('SIGTERM', async () => { await exporter.close(); process.exit(0); });
```

A stopped call ends the run with `LoopError` code `BUDGET_EXCEEDED`. Approvals, run content, agent versions and eval
gates: [`docs/console.md`](docs/console.md#send-your-events-to-a-console).

**Other apps: OpenTelemetry.** Apps not built on Steward send traces to `<console>/otlp/v1/traces` with a project key;
each trace becomes a run, and GenAI model calls are priced from the Console's price table:
[`docs/console.md`, "OpenTelemetry traces"](docs/console.md#opentelemetry-traces-on-the-console-stage-92).

## Design principles

- **Dependencies point one way.** Your app imports Steward; Steward never imports app code. The
  [boundary test](test/boundary.test.ts) fails on an import from outside the package.
- **Autonomy is a policy, not a fork.** `act` tools stay registered and are refused under `DRAFT`.
- **Validators are the ground truth.** The authoring eval judges drafts with your validator, never with the model's
  own opinion, and the eval tests keep a canary case that must fail.
- **Notes need provenance.** A note without a source reference is rejected; notes are superseded, never deleted.
- **The loop owns the wall clock.** A provider that hangs is cut at the deadline, and tools get the deadline and the
  abort signal, so a run's budgets hold when the model misbehaves.
- **Telemetry carries no content.** Events hold sizes, codes, tokens and cost. Run content is a separate, opt-in item
  that only the Console exporter sends, redacted first. A model with no price costs `usd: null`, never 0.
- **Observers never break a run; interceptors fail closed.** A throwing observer is counted. A throwing interceptor,
  or an action it does not know, is a deny.
- **Budgets fail open, approvals fail closed.** An unreachable Console keeps the last budget state; a gated tool never
  runs without a person's yes.

## Docs

| Doc | What's in it |
|---|---|
| [`docs/api.md`](docs/api.md) | The SDK's package surface, with snippets |
| [`docs/consumers.md`](docs/consumers.md) | The adoption contract: what you bring, what you get, a checklist |
| [`docs/releasing.md`](docs/releasing.md) | Releasing the SDK to npm: the publish workflow, npm's rules, the owner's runbook |
| [`docs/serve.md`](docs/serve.md) | `steward serve`: the entry file, configuration, auth, the run API, proxies, stopping, restart and resume |
| [`docs/telemetry.md`](docs/telemetry.md) | Events, hooks, cost and prices, the SQLite store, OTLP export |
| [`docs/console.md`](docs/console.md) | The Console: the SDK side, the server, the read API, the web app, install, upgrade, runbook |
| [`docs/agent-core.md`](docs/agent-core.md) | Agent profiles, workflows, artifacts, the Claude CLI provider |
| [`docs/architecture.html`](docs/architecture.html) | The overview figure and the SDK's modules |
| [`docs/drills.md`](docs/drills.md) | Live verification log against real models |
| [`docs/adr/`](docs/adr/) | Architecture decisions for the Console |
| [`console/server/README.md`](console/server/README.md) | Console server: configuration, health routes, migrations, tests against PostgreSQL |
| [`console/web/README.md`](console/web/README.md) | Console web app: commands, the end-to-end gate (Playwright and axe) |
| [`console/deploy/`](console/deploy/) | Compose files, Caddyfile, Dockerfile, init script, smoke test |
| [`DESIGN.md`](DESIGN.md), [`docs/design-system/`](docs/design-system/) | The Console's design tokens (light and dark) and records |
| [`contracts/`](contracts/) | Recorded wire fixtures (events, evals, OTLP, serve) a deployed Console must keep accepting, and `run-api/v1` (the `steward serve` run API) |
| [`CHANGELOG.md`](CHANGELOG.md) | Every SDK and Console release |
| [`ROADMAP.md`](ROADMAP.md), [`FOLLOW-UPS.md`](FOLLOW-UPS.md) | Deferred runtime work; known gaps left after a release |

## Development

```bash
pnpm install
pnpm check                                                   # SDK: tsc --noEmit + vitest (mock provider, no network)
pnpm --filter @mainactordev/steward-console-server check     # Console server: needs STEWARD_TEST_PG
pnpm --filter @mainactordev/steward-console-web check        # Console web: typecheck, tests, build
```

- **Node.** The SDK needs 24.12 or newer (CI: 24.12.0). The Console needs 24.16 or newer (CI and the image: 24.24.0),
  because `crypto.argon2` blocks the event loop before 24.16.
- **PostgreSQL.** `STEWARD_TEST_PG` names a PostgreSQL 17 database of a role that may `CREATE DATABASE`. Without it
  the Console's database suites are skipped and say so; with `CI` set they fail instead.
- **Live models.** `STEWARD_PROVIDER_BASE_URL`, `STEWARD_API_KEY` and `STEWARD_MODEL` point the demo at any
  OpenAI-compatible endpoint; `pnpm check` never calls one.

## License

MIT. See [`LICENSE`](LICENSE).
