CREATE INDEX CONCURRENTLY idx_kb_chunk_child_bm25_cover
    ON kb.document_chunk (document_id, document_version_id, review_revision_id)
    INCLUDE (id, analyzer_version, token_length)
    WHERE chunk_role = 'CHILD';

BEGIN;

CREATE TABLE kb.bm25_revision_stat (
    review_revision_id uuid NOT NULL REFERENCES kb.document_review_revision(id) ON DELETE CASCADE,
    document_id uuid NOT NULL,
    document_version_id uuid NOT NULL,
    analyzer_version varchar(40) NOT NULL,
    chunk_count bigint NOT NULL CHECK (chunk_count >= 0),
    total_token_length bigint NOT NULL CHECK (total_token_length >= 0),
    PRIMARY KEY (review_revision_id, document_id, document_version_id, analyzer_version)
);

CREATE FUNCTION kb.update_bm25_revision_stats() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO kb.bm25_revision_stat AS stats
            (review_revision_id, document_id, document_version_id, analyzer_version, chunk_count, total_token_length)
        SELECT review_revision_id, document_id, document_version_id, analyzer_version, count(*), sum(token_length)
        FROM changed_chunks
        WHERE review_revision_id IS NOT NULL AND chunk_role = 'CHILD'
        GROUP BY review_revision_id, document_id, document_version_id, analyzer_version
        ORDER BY review_revision_id, document_id, document_version_id, analyzer_version
        ON CONFLICT (review_revision_id, document_id, document_version_id, analyzer_version) DO UPDATE
        SET chunk_count = stats.chunk_count + excluded.chunk_count,
            total_token_length = stats.total_token_length + excluded.total_token_length;
    ELSE
        UPDATE kb.bm25_revision_stat s
        SET chunk_count = s.chunk_count - removed.chunk_count,
            total_token_length = s.total_token_length - removed.total_token_length
        FROM (
            SELECT review_revision_id, document_id, document_version_id, analyzer_version, count(*) AS chunk_count,
                   sum(token_length) AS total_token_length
            FROM changed_chunks
            WHERE review_revision_id IS NOT NULL AND chunk_role = 'CHILD'
            GROUP BY review_revision_id, document_id, document_version_id, analyzer_version
        ) removed
        WHERE s.review_revision_id = removed.review_revision_id
          AND s.document_id = removed.document_id
          AND s.document_version_id = removed.document_version_id
          AND s.analyzer_version = removed.analyzer_version;
    END IF;
    RETURN NULL;
END;
$$;

-- Prevent an index job from changing chunks between backfill and trigger installation.
LOCK TABLE kb.document_chunk IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO kb.bm25_revision_stat
    (review_revision_id, document_id, document_version_id, analyzer_version, chunk_count, total_token_length)
SELECT review_revision_id, document_id, document_version_id, analyzer_version, count(*), sum(token_length)
FROM kb.document_chunk
WHERE review_revision_id IS NOT NULL AND chunk_role = 'CHILD'
GROUP BY review_revision_id, document_id, document_version_id, analyzer_version;

-- Index jobs replace chunks to change lexical attributes. In-place embedding updates
-- leave the revision, role, analyzer and token length intact.
CREATE TRIGGER bm25_revision_stats_insert AFTER INSERT ON kb.document_chunk
REFERENCING NEW TABLE AS changed_chunks
FOR EACH STATEMENT EXECUTE FUNCTION kb.update_bm25_revision_stats();

CREATE TRIGGER bm25_revision_stats_delete AFTER DELETE ON kb.document_chunk
REFERENCING OLD TABLE AS changed_chunks
FOR EACH STATEMENT EXECUTE FUNCTION kb.update_bm25_revision_stats();

COMMIT;
