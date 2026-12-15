-- Batch retrieval SQL from JdbcKnowledgeRepository at 331d4c7d.
-- Organization-wide AI-approved scope. Inputs are diagnostic probes.
-- Required psql variables: org, terms (comma-separated BM25 tokens), query, title.
-- Optional: channel (all/bm25/vector/metadata), analyze (false/true), model, ef_search.
\set ON_ERROR_STOP on
\pset pager off
\if :{?channel}
\else
  \set channel all
\endif
\if :{?analyze}
\else
  \set analyze false
\endif
\if :{?model}
\else
  \set model qwen3-embedding-4b-q6
\endif
\if :{?ef_search}
\else
  \set ef_search 100
\endif

BEGIN READ ONLY;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
SELECT :'channel' IN ('all', 'bm25') AS do_bm25,
       :'channel' IN ('all', 'vector') AS do_vector,
       :'channel' IN ('all', 'metadata') AS do_metadata \gset

\if :analyze
  SET LOCAL statement_timeout = '35s';
  \set explain 'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, SETTINGS ON)'
\else
  \set explain 'EXPLAIN (SETTINGS ON)'
\endif
\timing on
\if :do_bm25
  \echo === Batch BM25 ===
WITH probe_terms AS (
    SELECT n::int AS family, version AS analyzer, trim(term) AS term
    FROM unnest(string_to_array(:'terms', ',')) WITH ORDINALITY AS input(term, n)
    CROSS JOIN (VALUES ('material-smartcn-v3'), ('material-smartcn-v2')) AS versions(version)
    WHERE trim(term) <> ''
)
SELECT array_agg(0 ORDER BY family, analyzer)::text AS ordinals,
       array_agg(family ORDER BY family, analyzer)::text AS families,
       array_agg(analyzer ORDER BY family, analyzer)::text AS analyzers,
       array_agg(term ORDER BY family, analyzer)::text AS tokens
FROM probe_terms \gset
:explain
WITH query_terms AS (
    SELECT DISTINCT * FROM unnest(:'ordinals'::int[], :'families'::int[], :'analyzers'::text[], :'tokens'::text[])
        AS q(query_ordinal, family_ordinal, analyzer_version, term)
), matching_terms AS NOT MATERIALIZED (
    SELECT q.*, t.chunk_id, t.term_frequency
    FROM query_terms q JOIN kb.chunk_term t ON t.term = q.term
), eligible_documents AS MATERIALIZED (
    SELECT d.id, p.document_version_id, p.review_revision_id
    FROM kb.document d
    JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
    JOIN kb.document_version v ON v.id = p.document_version_id
    JOIN ops.file_object f ON f.id = v.file_object_id
        AND f.organization_id = d.organization_id AND f.status <> 'DELETED'
    WHERE d.organization_id = :'org'::uuid AND d.lifecycle_status = 'ACTIVE' AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id = d.id AND g.status = 'APPROVED')
), eligible_chunks AS MATERIALIZED (
    SELECT c.id, c.analyzer_version, c.token_length
    FROM eligible_documents d
    JOIN kb.document_chunk c ON c.document_id = d.id
        AND c.document_version_id = d.document_version_id
        AND c.review_revision_id = d.review_revision_id AND c.chunk_role = 'CHILD'
), corpus AS (
    SELECT analyzer_version, count(*)::double precision AS document_count,
           avg(token_length)::double precision AS average_document_length
    FROM eligible_chunks GROUP BY analyzer_version
), family_matches AS (
    SELECT q.query_ordinal, q.family_ordinal, q.analyzer_version, c.id AS chunk_id,
           sum(q.term_frequency)::double precision AS family_tf,
           max(c.token_length) AS token_length
    FROM eligible_chunks c
    JOIN matching_terms q ON q.chunk_id = c.id AND q.analyzer_version = c.analyzer_version
    GROUP BY q.query_ordinal, q.family_ordinal, q.analyzer_version, c.id
), family_stats AS (
    SELECT *, count(*) OVER (
        PARTITION BY query_ordinal, family_ordinal, analyzer_version
    )::double precision AS document_frequency
    FROM family_matches
), version_scores AS (
    SELECT m.query_ordinal, m.analyzer_version, m.chunk_id,
           sum(
               ln(((c.document_count - m.document_frequency + 0.5) /
                  (m.document_frequency + 0.5)) + 1)
               * ((m.family_tf * 2.2) /
                  (m.family_tf + 1.2 * (1 - 0.75 + 0.75 * m.token_length /
                  nullif(c.average_document_length, 0))))
           ) AS score
    FROM family_stats m
    JOIN corpus c USING (analyzer_version)
    GROUP BY m.query_ordinal, m.analyzer_version, m.chunk_id
), version_ranked AS (
    SELECT query_ordinal, analyzer_version, chunk_id, score,
           row_number() OVER (PARTITION BY query_ordinal, analyzer_version
                              ORDER BY score DESC, chunk_id) AS version_rank
    FROM version_scores
), compatibility_ranked AS (
    SELECT query_ordinal, chunk_id,
           (1.0 / (60.0 + version_rank))::double precision AS score,
           row_number() OVER (PARTITION BY query_ordinal
                              ORDER BY version_rank, analyzer_version DESC, chunk_id) AS rank_no
    FROM version_ranked WHERE version_rank <= 48
)
SELECT query_ordinal, chunk_id, score, rank_no
FROM compatibility_ranked WHERE rank_no <= 48
ORDER BY query_ordinal, rank_no;
\endif

\if :do_vector
  \echo === 2560-dimensional vector ranking ===
  SELECT set_config('hnsw.ef_search', :'ef_search', true),
         set_config('hnsw.iterative_scan', 'strict_order', true);
  SELECT coalesce((SELECT (embedding::halfvec(2560))::text
                   FROM kb.document_chunk_embedding
                   WHERE organization_id = :'org'::uuid AND embedding_model = :'model'
                     AND embedding_dimension = 2560 AND embedding IS NOT NULL
                   LIMIT 1), '') AS probe_vector \gset
  SELECT :'probe_vector' <> '' AS has_vector \gset
  \if :has_vector
:explain
WITH eligible_documents AS MATERIALIZED (
    SELECT d.organization_id, d.id AS document_id, p.document_version_id, p.review_revision_id
    FROM kb.document d
    JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
    JOIN kb.document_version v ON v.id = p.document_version_id
    JOIN ops.file_object f ON f.id = v.file_object_id
        AND f.organization_id = d.organization_id AND f.status <> 'DELETED'
    WHERE d.organization_id = :'org'::uuid AND d.lifecycle_status = 'ACTIVE' AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id = d.id AND g.status = 'APPROVED')
), query_vectors AS MATERIALIZED (
    SELECT query_ordinal, CAST(vector_text AS halfvec(2560)) AS embedding, embedding_model,
           48::int AS candidate_limit
    FROM unnest(ARRAY[0]::int[], ARRAY[:'probe_vector']::text[], ARRAY[:'model']::text[]) AS q(query_ordinal, vector_text, embedding_model)
), scored AS (
    SELECT q.query_ordinal, hit.chunk_id, hit.score
    FROM query_vectors q
    CROSS JOIN LATERAL (
        WITH nearest AS MATERIALIZED (
            SELECT e.chunk_id, (1 - (e.embedding::halfvec(2560) <=> q.embedding)) AS score
            FROM kb.document_chunk_embedding e
            WHERE e.organization_id = (SELECT organization_id FROM eligible_documents LIMIT 1)
              AND e.embedding IS NOT NULL
              AND e.embedding_model = q.embedding_model
              AND e.embedding_dimension = 2560
              AND EXISTS (
                  SELECT 1 FROM kb.document_chunk c
                  JOIN eligible_documents eligible ON c.document_id=eligible.document_id
                      AND c.document_version_id=eligible.document_version_id
                      AND c.review_revision_id=eligible.review_revision_id
                  WHERE c.id=e.chunk_id AND c.chunk_role = 'CHILD'
              ) IS TRUE
            ORDER BY e.embedding::halfvec(2560) <=> q.embedding
            LIMIT q.candidate_limit
        ), enough AS MATERIALIZED (
            SELECT count(*) >= q.candidate_limit AS available FROM nearest
        )
        SELECT chunk_id, score FROM nearest WHERE (SELECT available FROM enough)
        UNION ALL
        (
            SELECT e.chunk_id, (1 - (e.embedding::halfvec(2560) <=> q.embedding)) AS score
            FROM eligible_documents eligible
            JOIN kb.document_chunk c ON c.document_id=eligible.document_id
                AND c.document_version_id=eligible.document_version_id
                AND c.review_revision_id=eligible.review_revision_id
            JOIN kb.document_chunk_embedding e ON e.chunk_id=c.id
                AND e.organization_id=eligible.organization_id
            WHERE NOT (SELECT available FROM enough)
              AND c.chunk_role = 'CHILD' AND e.embedding IS NOT NULL
              AND e.embedding_model = q.embedding_model AND e.embedding_dimension = 2560
            ORDER BY e.embedding::halfvec(2560) <=> q.embedding, e.chunk_id
            LIMIT q.candidate_limit
        )
    ) hit
), ranked AS (
    SELECT query_ordinal, chunk_id, score,
           row_number() OVER (PARTITION BY query_ordinal ORDER BY score DESC, chunk_id) AS rank_no
    FROM scored
)
SELECT query_ordinal, chunk_id, score, rank_no
FROM ranked ORDER BY query_ordinal, rank_no;
  \else
    \echo No non-null vector for this organization and model.
  \endif
\endif

\if :do_metadata
  \echo === Document metadata ===
:explain
WITH search_terms AS (
    SELECT DISTINCT term AS raw,lower(regexp_replace(normalize(term,NFKC),'[^a-zA-Z0-9一-龥]','','g')) AS normalized
    FROM unnest(ARRAY[:'query', :'title']::text[]) AS input(term)
    WHERE length(regexp_replace(normalize(term,NFKC),'[^a-zA-Z0-9一-龥]','','g'))>=2
), matched_documents AS MATERIALIZED (
    SELECT d.id AS document_id,v.id AS document_version_id,p.review_revision_id,
      coalesce(p.metadata_snapshot_jsonb->>'title',d.title) AS title,v.original_name
    FROM kb.document d
    JOIN kb.document_version v ON v.document_id=d.id AND v.version_no=d.current_version_no
    JOIN ops.file_object f ON f.id=v.file_object_id AND f.organization_id=d.organization_id AND f.status<>'DELETED'
    JOIN kb.publication p ON p.id=d.current_publication_id AND p.document_version_id=v.id AND p.status='CURRENT'
    WHERE EXISTS (SELECT 1 FROM search_terms WHERE (
search_terms.normalized=lower(regexp_replace(normalize(coalesce(p.metadata_snapshot_jsonb->>'title',d.title),NFKC),'[^a-zA-Z0-9一-龥]','','g'))
OR search_terms.normalized=lower(regexp_replace(normalize(v.original_name,NFKC),'[^a-zA-Z0-9一-龥]','','g'))
OR search_terms.normalized=lower(regexp_replace(regexp_replace(normalize(v.original_name,NFKC),'\.[^.]+$',''),'[^a-zA-Z0-9一-龥]','','g'))
OR EXISTS (SELECT 1 FROM kb.document_bibliography b WHERE b.organization_id=d.organization_id AND b.version_id=v.id
  AND b.search_normalized LIKE '%' || search_terms.normalized || '%'))) AND d.organization_id=:'org'::uuid AND d.lifecycle_status='ACTIVE'
 AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.organization_id = d.organization_id AND g.document_id = d.id AND g.status = 'APPROVED')
)
SELECT hit.id,p.document_id,p.document_version_id,p.title,p.original_name,
       hit.page_no,hit.section,hit.content,hit.chunk_no,10.0 AS score
FROM matched_documents p
CROSS JOIN LATERAL (
    SELECT c.id,c.page_no,c.section,c.content,c.chunk_no
    FROM kb.document_chunk c
    WHERE c.document_id=p.document_id AND c.document_version_id=p.document_version_id
      AND c.review_revision_id=p.review_revision_id AND c.chunk_role='CHILD'
    ORDER BY c.chunk_no,c.id LIMIT 1
) hit
ORDER BY score DESC,hit.chunk_no,hit.id LIMIT 60;
\endif
COMMIT;
