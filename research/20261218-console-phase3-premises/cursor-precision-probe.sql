-- Does the ingest formula to_timestamp(ms / 1000.0) always store whole milliseconds? And a value with microseconds
-- (OTLP spans in phase 9 carry nanoseconds): does a JS-millisecond cursor skip a row where a microsecond cursor does not?
\pset footer off
SELECT count(*) AS samples,
       count(*) FILTER (WHERE (extract(epoch FROM to_timestamp(ms / 1000.0)) * 1000000)::int8 % 1000 <> 0) AS not_whole_ms,
       count(*) FILTER (WHERE (extract(epoch FROM to_timestamp(ms / 1000.0)) * 1000000)::int8 <> ms * 1000) AS not_equal_to_ms
FROM (SELECT 1767225600000 + (random() * 31536000000)::int8 AS ms FROM generate_series(1, 200000)) x;
CREATE TEMP TABLE c (t timestamptz, id text);
INSERT INTO c VALUES ('2026-12-18 10:00:00.123456+00', 'a'), ('2026-12-18 10:00:00.123000+00', 'b'), ('2026-12-18 10:00:00.122000+00', 'c');
-- page 1 = newest row 'a'; the next page must start at 'b'
SELECT 'ms cursor (JS Date round trip)' AS cursor, string_agg(id, ',' ORDER BY t DESC, id) AS next_page
  FROM c WHERE t < to_timestamp(floor(extract(epoch FROM timestamptz '2026-12-18 10:00:00.123456+00') * 1000) / 1000.0)
UNION ALL
SELECT 'microsecond cursor', string_agg(id, ',' ORDER BY t DESC, id)
  FROM c WHERE t < timestamptz 'epoch' + ((extract(epoch FROM timestamptz '2026-12-18 10:00:00.123456+00') * 1000000)::int8) * interval '1 microsecond';
