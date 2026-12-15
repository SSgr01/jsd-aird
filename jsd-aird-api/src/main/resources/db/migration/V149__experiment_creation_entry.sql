ALTER TABLE rnd.experiment ADD COLUMN creation_entry text;

CREATE FUNCTION rnd.resolve_experiment_creation_entry(org uuid, source_type text, model jsonb)
RETURNS text
LANGUAGE sql STABLE
AS $$
    SELECT CASE
        WHEN source_type NOT IN ('EXCEL_IMPORT', 'OCR_IMPORT') THEN NULL
        WHEN model->>'importProcessingMode' = 'CONTENT_ONLY' THEN 'CONTENT_ONLY'
        ELSE COALESCE((
            SELECT CASE WHEN c.id IS NULL THEN 'TEMPLATE_IMPORT' ELSE 'EXPERT_CONVERSION' END
            FROM data.import_job j
            LEFT JOIN data.experiment_conversion c ON c.import_job_id = j.id AND c.organization_id = j.organization_id
            WHERE j.organization_id = org AND j.source_owner = 'EXPERIMENT'
              AND j.id = CASE WHEN model->>'sourceImportJobId' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
                              THEN (model->>'sourceImportJobId')::uuid END
        ), 'LEGACY_IMPORT')
    END
$$;

UPDATE rnd.experiment e
SET creation_entry = rnd.resolve_experiment_creation_entry(e.organization_id, e.source_type, v.edit_model_jsonb)
FROM rnd.experiment_version v
WHERE v.id = e.current_version_id AND v.organization_id = e.organization_id
  AND e.source_type IN ('EXCEL_IMPORT', 'OCR_IMPORT') AND NOT e.deleted;

CREATE INDEX idx_experiment_creation_entry
    ON rnd.experiment (organization_id, creation_entry, updated_at DESC)
    WHERE NOT deleted;
