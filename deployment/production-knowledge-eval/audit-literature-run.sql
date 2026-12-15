\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '2s';

\if :{?run_id}
\else
  \if :{?question}
  \else
    \set question '以前有没有文献研究过这个现象'
  \endif
  SELECT coalesce((
    SELECT id::text FROM agent_runtime.harness_records
    WHERE kind = 'run' AND created_at >= now() - interval '1 day'
      AND strpos(payload->>'request', :'question') > 0
    ORDER BY created_at DESC LIMIT 1
  ), '') AS run_id \gset
\endif

\x on
WITH picked AS MATERIALIZED (
  SELECT id, payload FROM agent_runtime.harness_records
  WHERE kind = 'run' AND id = nullif(:'run_id', '')::uuid
), event_times AS (
  SELECT min(e.created_at) FILTER (WHERE e.kind = 'run.queued') AS queued,
         min(e.created_at) FILTER (WHERE e.kind = 'message.delta'
           AND e.payload->>'delta' <> '') AS first_text,
         max(e.created_at) FILTER (WHERE e.kind IN
           ('run.succeeded', 'run.failed', 'run.cancelled')) AS ended
  FROM picked p JOIN agent_runtime.harness_events e ON e.run_id = p.id
), usage AS (
  SELECT a->'usage' AS u FROM picked p
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(p.payload->'dsh_model_attempts', '[]')) a
  WHERE jsonb_typeof(a->'usage') = 'object' AND a->'usage' <> '{}'::jsonb
  UNION ALL
  SELECT a AS u FROM picked p
  CROSS JOIN LATERAL jsonb_array_elements(coalesce(p.payload->'dsh_usage', '[]')) a
  WHERE jsonb_array_length(coalesce(p.payload->'dsh_model_attempts', '[]')) = 0
    AND jsonb_typeof(a) = 'object' AND a <> '{}'::jsonb
), usage_totals AS (
  SELECT count(*) AS calls_with_usage, sum((u->>'inputTokens')::bigint) AS input_tokens,
         sum((u->>'outputTokens')::bigint) AS output_tokens,
         sum((u->>'cacheReadTokens')::bigint) AS cache_read_tokens,
         sum((u->>'cacheWriteTokens')::bigint) AS cache_write_tokens,
         sum(coalesce((u->>'totalTokens')::bigint,
           coalesce((u->>'inputTokens')::bigint, 0) + coalesce((u->>'outputTokens')::bigint, 0) +
           coalesce((u->>'cacheReadTokens')::bigint, 0) + coalesce((u->>'cacheWriteTokens')::bigint, 0)
         )) AS recorded_total_tokens
  FROM usage
)
SELECT p.id AS run_id, p.payload->>'status' AS run_status,
       round(1000 * extract(epoch FROM t.first_text - t.queued)) AS first_text_ms,
       round(1000 * extract(epoch FROM t.ended - t.queued)) AS total_ms,
       p.payload->>'active_seconds' AS active_seconds, p.payload->>'model_calls' AS model_calls,
       p.payload->>'dsh_legacy_usage_tokens' AS legacy_tokens_before_model_attempts,
       u.*
FROM picked p CROSS JOIN event_times t CROSS JOIN usage_totals u;

\x off
SELECT tool_name, status, count(*) AS calls,
       count(*) FILTER (WHERE result->>'retrieval_status' = 'PARTIAL') AS partial_calls,
       count(*) FILTER (WHERE result#>>'{trace,candidate_count}' = '0') AS zero_candidates
FROM agent_runtime.harness_calls
WHERE run_id = nullif(:'run_id', '')::uuid
GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2;
COMMIT;
