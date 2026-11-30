ALTER TABLE data.experiment_conversion
    ADD COLUMN duplicate_override boolean NOT NULL DEFAULT false;

CREATE INDEX idx_experiment_conversion_source_hash
    ON data.experiment_conversion(organization_id, owner_id, source_sha256);

CREATE INDEX idx_experiment_import_job_source_hash
    ON rnd.experiment_import_job(organization_id, source_sha256)
    WHERE status <> 'CANCELLED';
