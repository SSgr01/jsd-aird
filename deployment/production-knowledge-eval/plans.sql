\set ON_ERROR_STOP on
\if :{?analyze}
\else
  \set analyze false
\endif
\if :{?org}
\else
  \echo Supply -v org=ORGANIZATION_UUID
  SELECT 'missing org'::uuid;
\endif
\if :{?query}
\else
  \echo Supply -v query=QUERY
  SELECT 'missing query'::uuid;
\endif
\if :{?term}
\else
  \set term :query
\endif

BEGIN READ ONLY;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '12s';
SET LOCAL idle_in_transaction_session_timeout = '30s';
\timing on
\if :analyze
  \set explain 'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, SUMMARY ON)'
\else
  \set explain 'EXPLAIN'
\endif

\echo === full-text fallback (AI-approved, no category filter) ===
:explain
SELECT c.id, c.document_id, c.document_version_id,
       coalesce(p.metadata_snapshot_jsonb->>'title', d.title) AS title, v.original_name,
       c.page_no, c.section, c.content, c.chunk_no,
       greatest(ts_rank_cd(c.search_vector, plainto_tsquery('simple', :'query')),
                similarity(c.content, :'query'),
                CASE WHEN c.content ILIKE '%' || :'query' || '%' THEN 0.8 ELSE 0 END) AS score
FROM kb.document_chunk c
JOIN kb.document d ON d.id = c.document_id
JOIN kb.document_version v ON v.id = c.document_version_id
JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id
  AND f.status <> 'DELETED'
JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
  AND p.document_version_id = c.document_version_id AND p.review_revision_id = c.review_revision_id
WHERE d.organization_id = :'org'::uuid AND d.lifecycle_status = 'ACTIVE' AND c.chunk_role = 'CHILD'
  AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id = d.id AND g.status = 'APPROVED')
  AND (c.search_vector @@ plainto_tsquery('simple', :'query') OR c.content ILIKE '%' || :'query' || '%')
ORDER BY score DESC, c.created_at DESC LIMIT 48;

\echo === BM25 term lookup probe (one exact analyzer term) ===
:explain
SELECT t.chunk_id, t.term_frequency
FROM kb.chunk_term t JOIN kb.document_chunk c ON c.id = t.chunk_id AND c.chunk_role = 'CHILD'
JOIN kb.document d ON d.id = c.document_id
JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
  AND p.document_version_id = c.document_version_id AND p.review_revision_id = c.review_revision_id
JOIN kb.document_version v ON v.id = c.document_version_id
JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id
  AND f.status <> 'DELETED'
WHERE d.organization_id = :'org'::uuid AND d.lifecycle_status = 'ACTIVE'
  AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id = d.id AND g.status = 'APPROVED')
  AND t.term = :'term';

SELECT to_regclass('kb.document_bibliography') IS NOT NULL
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'kb'
              AND table_name = 'document_bibliography' AND column_name = 'search_text') AS has_metadata \gset
\if :has_metadata
  \echo === bibliography trigram probe ===
  :explain
  SELECT b.document_id FROM kb.document_bibliography b
  WHERE b.organization_id = :'org'::uuid AND b.search_text ILIKE '%' || :'query' || '%'
  LIMIT 48;
\endif

SELECT to_regclass('kb.document_chunk_embedding') IS NOT NULL AS has_vectors \gset
\if :has_vectors
  \echo === vector probes (one stored seed per available supported dimension) ===
  WITH seeds AS (
    SELECT DISTINCT ON (dims.dim) dims.dim, seed.embedding_model, seed.embedding
    FROM (VALUES (1024), (2560)) dims(dim)
    CROSS JOIN LATERAL (
      SELECT e.embedding_model, e.embedding
      FROM kb.document_chunk_embedding e
      WHERE e.organization_id = :'org'::uuid AND e.embedding_dimension = dims.dim
      LIMIT 1
    ) seed
  )
  SELECT format($plan$
    %s
    SELECT c.id
    FROM kb.document_chunk_embedding e
    JOIN kb.document_chunk c ON c.id = e.chunk_id
    JOIN kb.document d ON d.id = c.document_id AND d.organization_id = e.organization_id
    JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
      AND p.document_version_id = c.document_version_id AND p.review_revision_id = c.review_revision_id
    JOIN kb.document_version v ON v.id = p.document_version_id
    JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id
      AND f.status <> 'DELETED'
    WHERE e.organization_id = %L::uuid AND e.embedding_model = %L AND e.embedding_dimension = %s
      AND d.lifecycle_status = 'ACTIVE' AND c.chunk_role = 'CHILD'
      AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id = d.id AND g.status = 'APPROVED')
    ORDER BY e.embedding::halfvec(%s) <=> %L::halfvec(%s)
    LIMIT 48
  $plan$, :'explain', :'org', embedding_model, dim, dim, embedding, dim)
  FROM seeds ORDER BY dim
  \gexec
\endif
COMMIT;
