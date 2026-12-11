CREATE INDEX CONCURRENTLY idx_kb_chunk_term_cover
    ON kb.chunk_term (term, chunk_id) INCLUDE (term_frequency);

DROP INDEX CONCURRENTLY kb.idx_kb_chunk_term_lookup;
