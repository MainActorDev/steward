# steward serve

`steward serve ./agents.ts` serves the agents an entry file exports over HTTP. This page grows with each stage; the
full guide (configuration, auth, the run API, holding routes, proxies) lands with stage S2's docs.

## Console

With `STEWARD_CONSOLE_URL`, `STEWARD_CONSOLE_KEY` (the project's ingest key) and `STEWARD_CONSOLE_PROJECT` (that key's
project id; the Console rejects events of another project, so serve refuses to start without it), every run sends its
telemetry to the Console. A run called with a Console serve key carries `caller.keyId` on all its events (spend per
key); a run called with the static key or without auth carries none. Content capture follows the project's setting,
except for unstored runs (`store: false`): their events go, their content never does. The run's stream shows
`model.start` / `model.end` (model, hop, status, usage, cost; no content), and the run object carries `usage` and
`cost` summed over every model call of the run.

## Restart and resume

Runs are stored (unless a request sets `store: false`), so a restart does not lose them:

- A stored run that was still **queued** starts again when the process comes back.
- A stored run that was **running** (or waiting for an approval) becomes `interrupted` with the code
  `SERVE_RESTARTED`. A graceful stop (SIGTERM) does the same for runs still going after `STEWARD_SERVE_DRAIN_MS`.
  An interrupted run never ends `cancelled`.
- `POST /v1/runs/{id}/resume` continues an interrupted run in its session: the run answers the session's last user
  message again. If its answer was already stored before the stop, the run ends with that answer and the model is not
  called.
- An **unstored** run (`store: false`) can't be resumed: its input lived in memory only. It ends `failed` with
  `SERVE_RESTARTED`, and `resume` answers `409 RUN_FINISHED`.

### Resuming on its own: `resumeOnRestart`

An agent can set `resumeOnRestart: true` to resume its interrupted runs at startup without a `resume` call. Resuming
runs the cut turn again, so a tool the turn already called may be called a second time. Serve therefore accepts
`resumeOnRestart` only when **every tool of the agent is safe to repeat**:

- a code tool with `permission: 'read'`, or
- a code tool marked `idempotent: true` in its `ToolDef` (a second call with the same args changes nothing more, for
  example an upsert keyed by the args).

**MCP tools never qualify**: serve can't know what an MCP server's tool does, and an MCP server's own hints are not a
guarantee. An agent with an MCP tool, or a `draft`/`act` code tool without `idempotent: true`, that sets
`resumeOnRestart` makes `steward serve` refuse to start:

```
steward serve: SERVE_ENTRY_INVALID: agents.ts: agents.support: resumeOnRestart needs every tool to be safe to repeat; "refund" (act) is not marked idempotent: true
```

Such agents can still be resumed by hand with `POST /v1/runs/{id}/resume`, after checking what the cut run already did.

### Why a run stopped: `stopReason`

Every run that stopped says why in `stopReason` (also in the `run.end` event): `answered`, `answered-at-wall`,
`budget-hop`, `budget-wall`, `budget-token`, `budget-console`, `provider`, `tool-invalid`, `hook-denied`, `hold-max`
(an unstored `wait` reached `STEWARD_SERVE_HOLD_MAX_S`; error code `SERVE_HOLD_MAX`), `cancelled`, `restarted` or
`internal`.
