\set ON_ERROR_STOP on
\if :{?org}
\else
  \set org ''
\endif

BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '2s';

WITH picked AS MATERIALIZED (
  SELECT d.id, d.organization_id, p.document_version_id, p.review_revision_id
  FROM kb.document d
  JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
  JOIN kb.document_ai_grant g ON g.document_id = d.id AND g.status = 'APPROVED'
  WHERE d.lifecycle_status = 'ACTIVE'
    AND (nullif(:'org', '') IS NULL OR d.organization_id = nullif(:'org', '')::uuid)
  ORDER BY md5(d.id::text), d.id LIMIT 32
), sample AS MATERIALIZED (
  SELECT d.id AS document_id, d.organization_id, c.id AS chunk_id
  FROM picked d
  JOIN kb.document_version v ON v.id = d.document_version_id
  JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id
    AND f.status <> 'DELETED'
  LEFT JOIN LATERAL (
    SELECT c.id
    FROM kb.document_chunk c
    WHERE c.document_id = d.id AND c.document_version_id = d.document_version_id
      AND c.review_revision_id = d.review_revision_id AND c.chunk_role = 'CHILD'
    ORDER BY c.chunk_no LIMIT 8
  ) c ON true
), totals AS (
  SELECT organization_id, count(DISTINCT document_id) AS sampled_documents,
         count(DISTINCT document_id) FILTER (WHERE chunk_id IS NOT NULL) AS documents_with_children,
         count(chunk_id) AS sampled_children
  FROM sample GROUP BY 1
), covered AS (
  SELECT s.organization_id, e.embedding_model, e.embedding_dimension, count(*) AS sampled_vectors
  FROM sample s
  CROSS JOIN LATERAL (
    SELECT e.embedding_model, e.embedding_dimension
    FROM kb.document_chunk_embedding e
    WHERE e.chunk_id = s.chunk_id AND e.organization_id = s.organization_id
    OFFSET 0
  ) e
  GROUP BY 1, 2, 3
)
SELECT t.organization_id, t.sampled_documents, t.documents_with_children, t.sampled_children,
       c.embedding_model, c.embedding_dimension, coalesce(c.sampled_vectors, 0) AS sampled_vectors
FROM totals t LEFT JOIN covered c USING (organization_id) ORDER BY 1, 6, 5;
COMMIT;
