# p4 — approval arguments through the phase-4 redaction contract

Serialises a clean and a secret-laden tool-argument object, runs `redactText` (kind `approval.args`), and reports the
redaction count, any planted value left in the text, whether the redacted text still parses as JSON, what an approver's
"edit" of the redacted text would hand the tool, and what an app redaction function that throws does.
Run from the repo root: `timeout 60 <node 24.12>/node --import tsx research/20261222-console-phase6-premises/p4-redact-args/probe.mts`.

Part 2 (chunk 2): the quoted JSON form `"password":"…"`, and the Console's own second pass (`redactString` from
`console/server/src/content/redact.ts`: built-ins + a project rule) over SDK-redacted approval args.
