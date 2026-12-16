-- Keep existing rows and their GIN entries. Flyway runs this migration in one transaction.
SET LOCAL lock_timeout = '3s';

CREATE FUNCTION kb.set_chunk_search_vector() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.chunk_role = 'CHILD' THEN
        NEW.search_vector := to_tsvector('pg_catalog.simple', NEW.content);
    ELSE
        NEW.search_vector := NULL;
    END IF;
    RETURN NEW;
EXCEPTION WHEN SQLSTATE '54000' THEN
    RAISE EXCEPTION 'Knowledge full-text limit: documentId=% chunkNo=% role=% contentBytes=%',
        NEW.document_id, NEW.chunk_no, NEW.chunk_role, octet_length(NEW.content)
        USING ERRCODE = '54000';
END;
$$;

ALTER TABLE kb.document_chunk ALTER COLUMN search_vector DROP EXPRESSION;

CREATE TRIGGER chunk_search_vector_write
    BEFORE INSERT OR UPDATE OF content, chunk_role, search_vector ON kb.document_chunk
    FOR EACH ROW EXECUTE FUNCTION kb.set_chunk_search_vector();
