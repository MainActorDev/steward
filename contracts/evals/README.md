# Eval-run contract

`v1/post.json` is the exact `POST /v1/evals` body (Console phase 8, D1) that the SDK reporter (`evalReporter`,
`steward-eval post`) sends for a run recorded through the real eval harness, with trace ids, run span ids and times
normalised. It is stored as the raw bytes the reporter sent (compact JSON): the Console stores `body_sha256` over the
raw request bytes for the `runKey` replay check (D3), so tests must post the file as it is.

`v1/answer.json` is the answer shape (§6.3) the reporter reads; the Console's route must answer with a body the
reporter accepts.

Both are recorded by `test/contracts-evals.test.ts`; regenerate with
`STEWARD_UPDATE_FIXTURES=1 npx vitest run test/contracts-evals.test.ts` in the same commit as the change.
Adding an optional field keeps `v1`; renaming or removing one, or changing its meaning, needs `v2`.
