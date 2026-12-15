\set ON_ERROR_STOP on
\if :{?org}
\else
  \set org ''
\endif
\if :{?deep}
\else
  \set deep false
\endif
\if :{?catalog}
\else
  \set catalog false
\endif
\if :{?samples}
\else
  \set samples false
\endif

BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '60s';
SET LOCAL idle_in_transaction_session_timeout = '90s';

\if :catalog
\elif :samples
\elif :deep
\else
  \echo === database and extensions ===
  SELECT now() AS captured_at, current_database(), current_setting('server_version') AS server_version;
  SELECT extname, extversion FROM pg_extension
  WHERE extname IN ('vector','pg_trgm','pg_stat_statements') ORDER BY extname;

  \echo === physical relation sizes and estimated rows, all organizations ===
  SELECT relname, n_live_tup AS estimated_rows, n_dead_tup,
         pg_table_size(relid) AS table_and_toast_bytes,
         pg_indexes_size(relid) AS indexes_bytes, last_analyze, last_autoanalyze
  FROM pg_stat_user_tables
  WHERE schemaname = 'kb' AND relname IN ('document','document_version','publication',
    'document_chunk','chunk_term','document_chunk_embedding','document_bibliography','document_ai_grant')
  ORDER BY relname;

  \echo === real index definitions and cumulative usage, all organizations ===
  SELECT t.relname AS table_name, s.indexrelname AS index_name, i.indisvalid, i.indisready,
         pg_relation_size(s.indexrelid) AS index_bytes, s.idx_scan,
         pg_get_indexdef(s.indexrelid) AS definition
  FROM pg_stat_user_indexes s
  JOIN pg_index i ON i.indexrelid = s.indexrelid
  JOIN pg_class t ON t.oid = s.relid
  WHERE s.schemaname = 'kb' AND t.relname IN ('document','document_version','publication',
    'document_chunk','chunk_term','document_chunk_embedding','document_bibliography','document_ai_grant')
  ORDER BY 1, 2;

  \echo === document counts by organization, scope and availability ===
  SELECT d.organization_id, d.library_scope, d.lifecycle_status, d.status,
         coalesce(g.status, 'NONE') AS ai_grant, count(*) AS documents,
         count(*) FILTER (WHERE p.id IS NOT NULL) AS current_publications
  FROM kb.document d
  LEFT JOIN kb.document_ai_grant g ON g.document_id = d.id AND g.organization_id = d.organization_id
  LEFT JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
  WHERE (nullif(:'org', '') IS NULL OR d.organization_id = nullif(:'org', '')::uuid)
  GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 6 DESC;

  \echo === current upload vs published file sizes (one version per document per view) ===
  WITH versions AS (
    SELECT 'CURRENT_UPLOAD' AS file_view, d.id AS document_id, d.organization_id, v.size_bytes
    FROM kb.document d
    LEFT JOIN kb.document_version v ON v.document_id = d.id AND v.version_no = d.current_version_no
    UNION ALL
    SELECT 'CURRENT_PUBLICATION', d.id, d.organization_id, v.size_bytes
    FROM kb.document d
    JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
    JOIN kb.document_version v ON v.id = p.document_version_id
  )
  SELECT organization_id, file_view, count(*) AS documents, count(size_bytes) AS files,
         sum(size_bytes) AS total_bytes,
         percentile_disc(0.5) WITHIN GROUP (ORDER BY size_bytes) AS p50_bytes,
         percentile_disc(0.95) WITHIN GROUP (ORDER BY size_bytes) AS p95_bytes,
         max(size_bytes) AS max_bytes,
         count(*) FILTER (WHERE size_bytes >= 50 * 1024 * 1024) AS at_least_50_mib
  FROM versions
  WHERE nullif(:'org', '') IS NULL OR organization_id = nullif(:'org', '')::uuid
  GROUP BY 1, 2 ORDER BY 1, 2;
\endif

\if :deep
  \echo === current active, AI-approved publications with a live original ===
  WITH eligible AS MATERIALIZED (
    SELECT d.organization_id, d.id AS document_id, p.document_version_id, p.review_revision_id
    FROM kb.document d
    JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
    JOIN kb.document_ai_grant g ON g.document_id = d.id AND g.status = 'APPROVED'
    JOIN kb.document_version v ON v.id = p.document_version_id
    JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id
      AND f.status <> 'DELETED'
    WHERE d.lifecycle_status = 'ACTIVE'
      AND (nullif(:'org', '') IS NULL OR d.organization_id = nullif(:'org', '')::uuid)
  ), per_document AS (
    SELECT e.organization_id, e.document_id,
           count(c.id) AS child_chunks, sum(c.token_length) AS analyzed_tokens,
           count(c.id) FILTER (WHERE EXISTS (
             SELECT 1 FROM kb.chunk_term t WHERE t.chunk_id = c.id
           )) AS children_with_terms
    FROM eligible e
    LEFT JOIN kb.document_chunk c ON c.document_id = e.document_id
      AND c.document_version_id = e.document_version_id AND c.review_revision_id = e.review_revision_id
      AND c.chunk_role = 'CHILD'
    GROUP BY 1, 2
  )
  SELECT organization_id, count(*) AS eligible_documents,
         count(*) FILTER (WHERE child_chunks = 0) AS documents_without_child_chunks,
         sum(child_chunks) AS child_chunks, sum(analyzed_tokens) AS analyzed_tokens,
         sum(children_with_terms) AS children_with_terms,
         percentile_disc(0.95) WITHIN GROUP (ORDER BY child_chunks) AS p95_child_chunks_per_document,
         max(child_chunks) AS max_child_chunks_per_document
  FROM per_document GROUP BY 1;

  SELECT to_regclass('kb.document_chunk_embedding') IS NOT NULL AS has_vectors \gset
  \if :has_vectors
    \echo === existing vector coverage by model and dimension ===
    SELECT d.organization_id, e.embedding_model, e.embedding_dimension,
           count(*) AS embedded_children, count(DISTINCT d.id) AS documents_with_vectors
    FROM kb.document_chunk_embedding e
    JOIN kb.document_chunk c ON c.id = e.chunk_id AND c.chunk_role = 'CHILD'
    JOIN kb.document d ON d.id = c.document_id AND d.organization_id = e.organization_id
    JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
      AND p.document_version_id = c.document_version_id AND p.review_revision_id = c.review_revision_id
    JOIN kb.document_ai_grant g ON g.document_id = d.id AND g.status = 'APPROVED'
    JOIN kb.document_version v ON v.id = p.document_version_id
    JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id
      AND f.status <> 'DELETED'
    WHERE d.lifecycle_status = 'ACTIVE'
      AND (nullif(:'org', '') IS NULL OR d.organization_id = nullif(:'org', '')::uuid)
    GROUP BY 1, 2, 3 ORDER BY 1, 4 DESC;
  \else
    \echo kb.document_chunk_embedding is absent
  \endif
\else
  SELECT to_regclass('kb.document_bibliography') IS NOT NULL AS has_bibliography \gset
  \if :has_bibliography
    \set bib_join 'LEFT JOIN kb.document_bibliography b ON b.organization_id = d.organization_id AND b.version_id = v.id'
    \set doc_type 'coalesce(b.document_type, ''UNKNOWN'')'
  \else
    \set bib_join ''
    \set doc_type '''UNKNOWN''::text'
  \endif
  WITH inventory AS (
    SELECT d.organization_id, d.id AS document_id, d.title, d.library_scope,
           cat.name AS category, d.status, d.lifecycle_status, g.status AS ai_grant,
           p.id AS publication_id, v.id AS version_id, v.original_name, v.content_type, v.size_bytes,
           :doc_type AS document_type,
           CASE WHEN v.parser_metadata_jsonb->>'pageCount' ~ '^[0-9]{1,9}$'
                THEN (v.parser_metadata_jsonb->>'pageCount')::int END AS parser_page_count,
           p.review_revision_id
    FROM kb.document d
    LEFT JOIN kb.document_category cat ON cat.id = d.category_id AND cat.organization_id = d.organization_id
    LEFT JOIN kb.document_ai_grant g ON g.document_id = d.id AND g.organization_id = d.organization_id
    LEFT JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
    LEFT JOIN kb.document_version v ON v.document_id = d.id
      AND (v.id = p.document_version_id OR (p.id IS NULL AND v.version_no = d.current_version_no))
    :bib_join
    WHERE nullif(:'org', '') IS NULL OR d.organization_id = nullif(:'org', '')::uuid
  )
  \if :catalog
    SELECT organization_id, document_id, title, library_scope, category, status, lifecycle_status,
           ai_grant, publication_id, version_id, original_name, content_type, size_bytes,
           document_type, parser_page_count
    FROM inventory ORDER BY size_bytes DESC NULLS LAST, document_id;
  \elif :samples
    , eligible AS (
      SELECT *, row_number() OVER (
        PARTITION BY category, document_type ORDER BY md5(document_id::text)
      ) AS sample_rank,
      row_number() OVER (ORDER BY size_bytes DESC NULLS LAST, document_id) AS size_rank,
      row_number() OVER (ORDER BY parser_page_count DESC NULLS LAST, document_id) AS page_rank
      FROM inventory WHERE publication_id IS NOT NULL AND lifecycle_status = 'ACTIVE' AND ai_grant = 'APPROVED'
    ), picked AS (
      SELECT * FROM eligible
      WHERE sample_rank <= 2 OR size_rank <= 8 OR (parser_page_count IS NOT NULL AND page_rank <= 8)
      ORDER BY (size_rank <= 8 OR (parser_page_count IS NOT NULL AND page_rank <= 8)) DESC,
               sample_rank, md5(document_id::text)
      LIMIT 48
    )
    SELECT d.document_id, d.publication_id, d.version_id, d.title, d.category, d.document_type,
           d.size_bytes, d.parser_page_count, c.page_no, c.section, left(c.content, 500) AS excerpt
    FROM picked d
    LEFT JOIN LATERAL (
      SELECT c.page_no, c.section, c.content
      FROM kb.document_chunk c
      WHERE c.document_id = d.document_id AND c.document_version_id = d.version_id
        AND c.review_revision_id = d.review_revision_id AND c.chunk_role = 'CHILD'
        AND c.content ~ '[^[:space:]]'
      ORDER BY c.chunk_no LIMIT 1
    ) c ON true
    ORDER BY d.size_rank;
  \else
    SELECT organization_id, library_scope, coalesce(category, '(uncategorized)') AS category,
           document_type, coalesce(content_type, '(missing)') AS content_type,
           count(*) AS documents, sum(size_bytes) AS file_bytes,
           max(size_bytes) AS max_file_bytes, max(parser_page_count) AS max_parser_page_count,
           count(*) FILTER (WHERE publication_id IS NOT NULL AND lifecycle_status = 'ACTIVE'
             AND ai_grant = 'APPROVED') AS approved_active_publications
    FROM inventory GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 6 DESC, 3, 4, 5;
  \endif
\endif
COMMIT;
