# r3 errors fold probe (contract fixtures)

| fixture | failures the SDK reports | r2 rows (every failed span) | r3 rows (each failure once) |
|---|---|---|---|
| errors.jsonl | one provider failure (model), one abort the app asked for, two tool failures | model mock-model PROVIDER_BAD_REQUEST; run agent.run PROVIDER_BAD_REQUEST; model mock-model ABORTED; tool nope TOOL_UNKNOWN; tool echo TOOL_ARGS_INVALID (5) | model mock-model PROVIDER_BAD_REQUEST; tool nope TOOL_UNKNOWN; tool echo TOOL_ARGS_INVALID (3) |
| denied.jsonl | two denials (one tool, one model); the second also ends its run with HOOK_DENIED | tool echo HOOK_DENIED; model mock-model HOOK_DENIED; run agent.run HOOK_DENIED (3) | tool echo HOOK_DENIED; model mock-model HOOK_DENIED (2) |
| spawn.jsonl | none | — (0) | — (0) |
| tree.jsonl | — | — (0) | — (0) |
| priced-unpriced.jsonl | — | — (0) | — (0) |
| workflow-pause-resume.jsonl | — | — (0) | — (0) |
