CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_async_job_knowledge_translation_version
    ON ops.async_job (organization_id, (payload_jsonb ->> 'version'), created_at DESC)
    WHERE job_type IN ('KB_TRANSLATE_FILE', 'KB_TRANSLATE_PDF_PAGE');
