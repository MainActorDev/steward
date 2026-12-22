-- 0007: approvals (phase-6 plan §7, stage 6.2). Expand-only: one new table, its indexes, one defaulted column.

-- one row per gated tool call, keyed by the tool span (D5: a resent POST finds its row); args are redacted text
-- (SDK built-ins + the app's function, then the Console's built-ins + project rules), cut at 64 KiB; `args_sha256` is
-- the SHA-256 of the args text as the SDK sent it (before the Console's pass), so a resend with other args is a 409
-- without re-running redaction. States per D10 (`expired` is also computed: pending AND expires_at <= now()).
-- `decided_at` = when the row reached a final state (a decision, a cancel, or its expiry time on the lazy expiry write).
-- Retention (D20): deleted when coalesce(decided_at, expires_at) is older than the project's content retention capped
-- at 30 days (30 when content is off).
CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  span_id text NOT NULL,
  run_id text NOT NULL,
  trace_id text NOT NULL,
  session_id text,
  tool text NOT NULL,
  args text NOT NULL,
  args_sha256 bytea NOT NULL,
  args_bytes integer NOT NULL,
  args_redactions integer NOT NULL,
  args_truncated boolean NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'approved', 'denied', 'edited', 'expired', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_polled_at timestamptz,
  decided_at timestamptz,
  decider_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  decider_label text,
  reason text,
  edited_args jsonb,
  outcome text CHECK (outcome IN ('too_late')),
  -- 6.3: the app was not waiting when a person decided (D11's rule at that moment: no parked poll and no poll for
  -- 30 s); such a decision is recorded but never runs the step (History: "the app was not waiting; nothing ran")
  decided_app_gone boolean NOT NULL DEFAULT false,
  UNIQUE (project_id, span_id));
-- the inbox (soonest expiry first) and the history (newest decision first, keyset by (decided_at, id))
CREATE INDEX approvals_pending ON approvals (project_id, expires_at) WHERE state = 'pending';
CREATE INDEX approvals_decided ON approvals (project_id, decided_at DESC, id DESC) WHERE decided_at IS NOT NULL;

-- OQ2 (c): per-webhook event selection; existing webhooks keep budget events only; never empty (a webhook that
-- should send nothing is removed or disabled)
ALTER TABLE project_webhooks ADD COLUMN events text[] NOT NULL DEFAULT '{budget}'
  CHECK (cardinality(events) >= 1 AND events <@ '{budget,approval}');
