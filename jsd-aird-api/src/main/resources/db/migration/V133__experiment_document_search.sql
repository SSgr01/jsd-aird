CREATE TABLE rnd.experiment_document_queue (
    version_id uuid PRIMARY KEY REFERENCES rnd.experiment_version(id) ON DELETE CASCADE,
    available_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX experiment_document_queue_ready
    ON rnd.experiment_document_queue (available_at, version_id);

CREATE TABLE rnd.experiment_document_fragment (
    version_id uuid NOT NULL REFERENCES rnd.experiment_version(id) ON DELETE CASCADE,
    organization_id uuid NOT NULL,
    ordinal integer NOT NULL,
    sheet text NOT NULL,
    location integer NOT NULL,
    file_name text NOT NULL DEFAULT '',
    search_text text NOT NULL,
    PRIMARY KEY (version_id, ordinal)
);

CREATE INDEX experiment_document_text_trgm
    ON rnd.experiment_document_fragment USING gin (search_text gin_trgm_ops);
CREATE INDEX experiment_document_file_name
    ON rnd.experiment_document_fragment (organization_id, lower(file_name)) WHERE ordinal = 0;
CREATE INDEX experiment_document_file_trgm
    ON rnd.experiment_document_fragment USING gin (file_name gin_trgm_ops) WHERE ordinal = 0;
CREATE INDEX experiment_search_title_trgm
    ON rnd.experiment USING gin (title gin_trgm_ops) WHERE NOT deleted;
CREATE INDEX experiment_search_number_trgm
    ON rnd.experiment USING gin (experiment_no gin_trgm_ops) WHERE NOT deleted;

CREATE FUNCTION rnd.queue_experiment_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO rnd.experiment_document_queue (version_id) VALUES (NEW.id)
    ON CONFLICT (version_id) DO UPDATE SET available_at = now();
    RETURN NEW;
END;
$$;

CREATE TRIGGER queue_experiment_document
    AFTER INSERT OR UPDATE OF edit_model_jsonb, template_snapshot_jsonb ON rnd.experiment_version
    FOR EACH ROW EXECUTE FUNCTION rnd.queue_experiment_document();

INSERT INTO rnd.experiment_document_queue (version_id)
SELECT current_version_id FROM rnd.experiment WHERE NOT deleted AND current_version_id IS NOT NULL
ON CONFLICT DO NOTHING;
