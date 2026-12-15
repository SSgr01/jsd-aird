\set ON_ERROR_STOP on
\if :{?activity_only}
\else
  \set activity_only false
\endif

BEGIN READ ONLY;
SET LOCAL statement_timeout = '60s';
SET LOCAL lock_timeout = '2s';
\echo === Index counter snapshot ===
SELECT clock_timestamp() AS captured_at, indexrelname, idx_scan
FROM pg_stat_user_indexes
WHERE schemaname = 'kb' AND indexrelname IN (
  'idx_kb_chunk_term_lookup', 'idx_kb_chunk_search', 'idx_kb_chunk_content_trgm',
  'idx_kb_bibliography_search_text', 'idx_kb_bibliography_search_normalized',
  'kb_chunk_embedding_1024', 'kb_chunk_embedding_2560', 'kb_chunk_embedding_org'
)
ORDER BY indexrelname;

\if :activity_only
\else
  \echo === Six large searchable PDF candidates ===
  SELECT d.title, d.id AS document_id, p.id AS publication_id, v.id AS version_id,
         round(v.size_bytes / 1048576.0, 1) AS file_mib,
         v.parser_metadata_jsonb->>'pageCount' AS parser_pages,
         coalesce(b.document_type, 'UNKNOWN') AS bibliography_type
  FROM kb.document d
  JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
  JOIN kb.document_version v ON v.id = p.document_version_id
  JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id
    AND f.status <> 'DELETED'
  LEFT JOIN kb.document_bibliography b ON b.organization_id = d.organization_id AND b.version_id = v.id
  WHERE d.lifecycle_status = 'ACTIVE' AND v.content_type = 'application/pdf'
    AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id = d.id AND g.status = 'APPROVED')
    AND EXISTS (
      SELECT 1 FROM kb.document_chunk c WHERE c.document_id = d.id AND c.document_version_id = v.id
        AND c.review_revision_id = p.review_revision_id AND c.chunk_role = 'CHILD'
    )
  ORDER BY v.size_bytes DESC, d.id LIMIT 6;

\endif
COMMIT;

\if :activity_only
\else
  \echo === Sampled AI-approved child chunks and vectors ===
  \ir sample-coverage.sql
\endif
