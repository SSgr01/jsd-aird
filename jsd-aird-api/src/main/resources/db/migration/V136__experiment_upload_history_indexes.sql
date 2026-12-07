CREATE INDEX idx_experiment_import_history
    ON rnd.experiment_import_job (organization_id, created_at DESC, id DESC)
    WHERE status <> 'CANCELLED';

CREATE INDEX idx_experiment_import_async_history
    ON ops.async_job (organization_id, (split_part(idempotency_key, ':', 2)), created_at DESC)
    WHERE split_part(idempotency_key, ':', 1) IN ('experiment-import', 'experiment-import-retry');
