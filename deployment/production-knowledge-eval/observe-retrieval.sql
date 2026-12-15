\set ON_ERROR_STOP on
\pset pager off
SET default_transaction_read_only = on;
SET statement_timeout = '2s';

WITH active AS (
  SELECT pid, leader_pid, query_start, wait_event_type, wait_event,
         CASE
           WHEN ltrim(query) ILIKE 'WITH query_terms AS%' AND query ILIKE '%matching_terms AS%' THEN 'BM25_RANK'
           WHEN ltrim(query) ILIKE 'WITH eligible_documents AS%' THEN 'VECTOR_RANK'
           WHEN ltrim(query) ILIKE 'WITH search_terms AS%' THEN 'METADATA_OR_TAG'
           WHEN ltrim(query) ~* '^(INSERT INTO|DELETE FROM|UPDATE) kb\.(chunk_term|document_chunk|document_chunk_embedding)\y'
             THEN 'INDEX_WRITE'
           WHEN ltrim(query) ILIKE 'WITH corpus AS%' AND query ILIKE '%kb.chunk_term%' THEN 'TERM_STATS'
         END AS channel
  FROM pg_stat_activity
  WHERE datname = current_database() AND state = 'active' AND pid <> pg_backend_pid()
)
SELECT pid, leader_pid, channel, round(1000 * extract(epoch FROM clock_timestamp() - query_start)) AS elapsed_ms,
       wait_event_type, wait_event
FROM active WHERE channel IS NOT NULL
ORDER BY query_start LIMIT 12;
\watch 1
