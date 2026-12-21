-- A2 bench seed (phase-3 plan §13, P22): the read-path probe's generator, moved into the repo and parameterised.
-- bench/a2.ts replaces {{PROJECTS}}, {{RUNS}} (top-level runs per project) and {{DAYS}} before running it on a migrated
-- scratch database:  full = 10 projects x 3,650 runs over 365 days (~1.54 M spans, ~0.52 M usage rows);
--                    small = 1 project x 300 runs over 30 days (CI).
-- bench-00 is the heavy project (every run long: 89 spans); the others mix typical runs (23 spans, 80 %) and long runs
-- (89 spans, 20 %). 10 % of runs spawn two child runs (same trace, parent = the run's first tool span); 3 % are workflow
-- stages (a workflow span is the trace root). 60 % of runs carry a session id (about 4 runs per session). Per project:
-- 2 running runs (open, received in the last minutes) and 30 abandoned runs (open, received days ago). 1 % of model calls
-- fail; 3 % of tool calls throw, 0.5 % are denied; 4 % of runs end in error, 1 % aborted. One model of four is unpriced.
-- Every project id starts with "bench-" (the bench refuses any other database).
SELECT setseed(0.42);
INSERT INTO projects (id, name) SELECT 'bench-' || lpad(g::text, 2, '0'), 'Bench ' || g FROM generate_series(0, {{PROJECTS}} - 1) g;

CREATE UNLOGGED TABLE seed_runs AS
SELECT p, r,
  'bench-' || lpad(p::text, 2, '0') AS project_id,
  substr(md5('run' || p || ':' || r), 1, 16) AS run_id,
  md5('trace' || p || ':' || r) AS trace_id,
  CASE WHEN r <= 2 THEN now() - (r * interval '3 minutes')
       WHEN r <= 32 THEN now() - interval '2 days' - (r * interval '7 hours')
       ELSE now() - (random() * {{DAYS}} * interval '1 day') END AS started_at,
  (p = 0 OR random() < 0.2) AS long,
  CASE WHEN random() < 0.6 THEN 'sess_' || p || '_' || (r / 4) END AS session_id,
  'agent-' || (r % 6) AS agent_id,
  CASE WHEN r <= 32 THEN 'open' WHEN random() < 0.04 THEN 'error' WHEN random() < 0.0105 THEN 'aborted' ELSE 'ok' END AS status,
  (r % 33 = 0) AS wf_stage,
  (r % 10 = 5) AS spawns
FROM generate_series(0, {{PROJECTS}} - 1) p, generate_series(1, {{RUNS}}) r;

ALTER TABLE seed_runs ADD COLUMN n_model int, ADD COLUMN n_tool int, ADD COLUMN dur_ms int, ADD COLUMN wf_id text;
UPDATE seed_runs SET n_model = CASE WHEN long THEN 30 ELSE 8 END, n_tool = CASE WHEN long THEN 58 ELSE 14 END,
  dur_ms = CASE WHEN long THEN 90000 ELSE 18000 END,
  wf_id = CASE WHEN wf_stage THEN substr(md5('wf' || p || ':' || r), 1, 16) END;

-- workflow spans (trace roots of workflow stages)
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, started_at, ended_at, received_at, attrs)
SELECT project_id, wf_id, trace_id, NULL, wf_id, coalesce(session_id, 'wfr_' || wf_id), NULL, 'workflow', 'workflow.run', 'ok',
  started_at - interval '1 second', started_at + dur_ms * interval '1 ms' + interval '1 second', started_at + interval '2 seconds',
  jsonb_build_object('workflowId', 'wf-' || (r % 3))
FROM seed_runs WHERE wf_stage;

-- run spans
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, error_code, started_at, ended_at, received_at, attrs)
SELECT project_id, run_id, trace_id, wf_id, run_id, CASE WHEN wf_stage THEN coalesce(session_id, 'wfr_' || wf_id) ELSE session_id END, agent_id, 'run', 'agent.run', status,
  CASE status WHEN 'error' THEN (ARRAY['TOOL_FAILED', 'PROVIDER_FAILED', 'MAX_HOPS'])[1 + (r % 3)] WHEN 'aborted' THEN 'ABORTED' END,
  started_at, CASE WHEN status = 'open' THEN NULL ELSE started_at + dur_ms * interval '1 ms' END,
  started_at + interval '1 second',
  CASE WHEN status = 'open' THEN '{}'::jsonb ELSE jsonb_build_object('hops', n_model, 'stopReason', 'final_answer') END
FROM seed_runs;

-- model spans
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, error_code, started_at, ended_at, received_at, attrs)
SELECT s.project_id, substr(md5('m' || s.p || ':' || s.r || ':' || i), 1, 16), s.trace_id, s.run_id, s.run_id, s.session_id, s.agent_id, 'model', 'model.call',
  CASE WHEN random() < 0.01 THEN 'error' ELSE 'ok' END, NULL,
  s.started_at + ((i - 1) * 2) * (s.dur_ms / (s.n_model * 2)) * interval '1 ms',
  CASE WHEN s.status = 'open' AND i = s.n_model THEN NULL ELSE s.started_at + ((i - 1) * 2 + 1) * (s.dur_ms / (s.n_model * 2)) * interval '1 ms' END,
  s.started_at + interval '2 seconds',
  jsonb_build_object('hop', i, 'requestedModel', 'fast', 'served', jsonb_build_object('model', (ARRAY['gpt-4.1', 'gpt-4.1-mini', 'claude-sonnet-4-5', 'qwen2.5-32b-instruct'])[1 + (i % 4)], 'provider', 'openai', 'attempts', 1))
FROM seed_runs s, generate_series(1, 30) i WHERE i <= s.n_model;
UPDATE spans SET error_code = 'PROVIDER_TIMEOUT' WHERE kind = 'model' AND status = 'error';

-- tool spans
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, error_code, started_at, ended_at, received_at, attrs)
SELECT s.project_id, substr(md5('t' || s.p || ':' || s.r || ':' || i), 1, 16), s.trace_id, s.run_id, s.run_id, s.session_id, s.agent_id, 'tool', 'tool.call',
  x.st, CASE x.st WHEN 'error' THEN 'TOOL_THREW' WHEN 'denied' THEN 'HOOK_DENIED' END,
  s.started_at + (i * s.dur_ms / (s.n_tool + 1)) * interval '1 ms',
  s.started_at + (i * s.dur_ms / (s.n_tool + 1) + 300) * interval '1 ms',
  s.started_at + interval '2 seconds',
  jsonb_build_object('hop', 1 + i / 2, 'tool', 'tool_' || (i % 9), 'invocationId', 'call_' || i, 'argBytes', 120 + i, 'resultBytes', 900 + i * 3)
FROM seed_runs s, generate_series(1, 58) i,
  LATERAL (SELECT CASE WHEN random() + 0 * i < 0.03 THEN 'error' WHEN random() + 0 * s.r < 0.005 THEN 'denied' ELSE 'ok' END AS st) x
WHERE i <= s.n_tool AND s.status <> 'open' OR (s.status = 'open' AND i <= 3 AND i <= s.n_tool);

-- spawned child runs: 2 per spawning run, parent = the run's first tool span, each with 2 model + 2 tool spans
CREATE UNLOGGED TABLE seed_children AS
SELECT s.*, c, substr(md5('c' || s.p || ':' || s.r || ':' || c), 1, 16) AS child_id, substr(md5('t' || s.p || ':' || s.r || ':' || 1), 1, 16) AS parent_tool
FROM seed_runs s, generate_series(1, 2) c WHERE s.spawns AND s.status <> 'open';
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, started_at, ended_at, received_at, attrs)
SELECT project_id, child_id, trace_id, parent_tool, child_id, 'sess_c_' || child_id, 'child-agent', 'run', 'agent.child', 'ok',
  started_at + interval '1 second', started_at + interval '6 seconds', started_at + interval '7 seconds', jsonb_build_object('hops', 2, 'stopReason', 'final_answer')
FROM seed_children;
INSERT INTO spans (project_id, span_id, trace_id, parent_span_id, run_id, session_id, agent_id, kind, name, status, started_at, ended_at, received_at, attrs)
SELECT project_id, substr(md5(k || child_id || i), 1, 16), trace_id, child_id, child_id, 'sess_c_' || child_id, 'child-agent',
  CASE k WHEN 'm' THEN 'model' ELSE 'tool' END, CASE k WHEN 'm' THEN 'model.call' ELSE 'tool.call' END, 'ok',
  started_at + interval '1 second' + i * interval '1 second', started_at + interval '1 second' + i * interval '1 second' + interval '500 ms', started_at + interval '7 seconds',
  CASE k WHEN 'm' THEN jsonb_build_object('hop', i, 'requestedModel', 'fast', 'served', jsonb_build_object('model', 'gpt-4.1-mini', 'provider', 'openai', 'attempts', 1))
         ELSE jsonb_build_object('hop', i, 'tool', 'lookup', 'invocationId', 'c' || i, 'argBytes', 80, 'resultBytes', 400) END
FROM seed_children, generate_series(1, 2) i, unnest(ARRAY['m', 't']) k;

-- usage: one row per model span that ended ok; qwen is unpriced
INSERT INTO usage (project_id, span_id, trace_id, run_id, session_id, agent_id, provider, model_id, model,
  input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_usd, priced, ts, received_at)
SELECT m.project_id, m.span_id, m.trace_id, m.run_id, m.session_id, m.agent_id, 'openai', m.attrs->'served'->>'model', m.attrs->'served'->>'model',
  800 + (random() * 4000)::int, (random() * 2000)::int, (random() * 300)::int, 100 + (random() * 900)::int,
  CASE WHEN m.attrs->'served'->>'model' = 'qwen2.5-32b-instruct' THEN NULL ELSE round((0.0005 + random() * 0.01)::numeric, 6) END,
  m.attrs->'served'->>'model' <> 'qwen2.5-32b-instruct', m.ended_at, m.received_at
FROM spans m WHERE m.kind = 'model' AND m.status = 'ok' AND m.ended_at IS NOT NULL;

DROP TABLE seed_children;
DROP TABLE seed_runs;

-- content:begin (stage 4.2, phase-4 plan §14: `--content`; bench/a2.ts runs this part only then)
-- every project content on with 20 rules; {{CONTENT_ITEMS}} items per run started in the last 30 days, spread over the
-- run's model spans, sizes 0.5–64 KiB (log-uniform), incompressible (md5 hex); received_at = the span's.
UPDATE projects SET content_enabled = true, retention_content_days = LEAST(30, retention_spans_days),
  redaction_rules = (SELECT jsonb_agg(jsonb_build_object('name', 'rule-' || g, 'pattern', 'ORD-' || g || '-[0-9]{6}', 'flags', '')) FROM generate_series(1, 20) g);
INSERT INTO content (project_id, span_id, kind, seq, trace_id, run_id, session_id, role, text, bytes, stored_bytes, truncated, redactions_sdk, redactions_console, ts, received_at)
SELECT s.project_id, s.span_id, 'model.input', i, s.trace_id, s.run_id, s.session_id, 'user', t.text, length(t.text), length(t.text), false, 0, 0, s.started_at, s.received_at
  FROM (SELECT m.project_id, m.span_id, m.trace_id, m.run_id, m.session_id, m.started_at, m.received_at,
               row_number() OVER (PARTITION BY m.project_id, m.run_id ORDER BY m.span_id) AS rn, count(*) OVER (PARTITION BY m.project_id, m.run_id) AS nm
          FROM spans m WHERE m.kind = 'model' AND m.started_at > now() - interval '30 days') s
  CROSS JOIN generate_series(1, {{CONTENT_ITEMS}}) i
  CROSS JOIN LATERAL (SELECT string_agg(md5(random()::text || s.span_id || i || g), '') AS text
                        FROM generate_series(1, greatest(16, ((512 * power(128, random())) / 32)::int)) g) t
 WHERE i % s.nm = s.rn - 1;
-- content:end
