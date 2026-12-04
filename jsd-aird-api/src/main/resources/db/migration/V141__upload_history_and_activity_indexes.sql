CREATE INDEX IF NOT EXISTS idx_experiment_import_by_experiment
    ON rnd.experiment_import_job (organization_id, experiment_id, created_at DESC, id DESC)
    WHERE status <> 'CANCELLED' AND experiment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_async_job_idempotency_prefix
    ON ops.async_job (organization_id, idempotency_key varchar_pattern_ops);

CREATE INDEX IF NOT EXISTS idx_kb_upload_task_interrupted
    ON kb.upload_task (updated_at, id)
    WHERE hidden_at IS NULL AND document_version_id IS NULL
      AND status IN ('STAGING', 'CHECKING', 'SUBMITTING');

CREATE INDEX IF NOT EXISTS idx_kb_upload_task_org_history
    ON kb.upload_task (organization_id, created_at DESC, id DESC)
    WHERE hidden_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_template_upload_history_order
    ON tpl.template_import_job (organization_id, created_at DESC, id DESC)
    WHERE hidden_at IS NULL AND operation_source <> 'EXPERIMENT_UPLOAD';

CREATE INDEX IF NOT EXISTS idx_template_import_inferred_source
    ON tpl.template_import_job (organization_id, generated_template_version_id, created_at, id)
    WHERE generated_template_version_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_spectrum_upload_history_order
    ON spc.chart_upload_attempt (organization_id, created_at DESC, request_id DESC)
    WHERE hidden_at IS NULL;
