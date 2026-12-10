-- Build indexes on existing business tables without blocking ordinary writes.
-- Flyway must use session-level advisory locks for these concurrent builds.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_data_import_mapping_search_path
    ON data.import_mapping (import_job_id, (mapping_jsonb->>'dataPath'));
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_data_import_mapping_search_binding
    ON data.import_mapping (import_job_id, (coalesce(mapping_jsonb->>'bindingId', field_code)));
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_data_import_mapping_search_field
    ON data.import_mapping (import_job_id, field_code);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_data_published_mapping_search_path
    ON data.published_mapping (import_job_id, (mapping_jsonb->>'dataPath'));
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_data_published_mapping_search_binding
    ON data.published_mapping (import_job_id, (coalesce(mapping_jsonb->>'bindingId', field_code)));
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_data_published_mapping_search_field
    ON data.published_mapping (import_job_id, field_code);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_data_source_anchor_search_path
    ON data.source_anchor (record_id, value_path);

CREATE INDEX CONCURRENTLY IF NOT EXISTS search_data_import_source ON data.import_job(source_file_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS search_experiment_attachment_source ON rnd.experiment_attachment(file_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS search_project_document_source ON mdm.project_document(file_object_id)
    WHERE file_object_id IS NOT NULL AND NOT deleted;
CREATE INDEX CONCURRENTLY IF NOT EXISTS search_template_version_source ON tpl.template_version(source_file_id)
    WHERE source_file_id IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS search_research_test_record_source ON rnd.research_test_record(source_file_id)
    WHERE source_file_id IS NOT NULL AND NOT deleted;
CREATE INDEX CONCURRENTLY IF NOT EXISTS search_research_test_upload_source ON rnd.research_test_upload(file_id)
    WHERE NOT deleted;
CREATE INDEX CONCURRENTLY IF NOT EXISTS search_quality_record_source ON quality.data_record(source_file_id)
    WHERE source_file_id IS NOT NULL AND NOT deleted;
CREATE INDEX CONCURRENTLY IF NOT EXISTS search_quality_upload_source ON quality.upload_file(file_id) WHERE NOT deleted;
CREATE INDEX CONCURRENTLY IF NOT EXISTS search_production_attachment_source ON tpl.record_attachment(file_object_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS search_production_ingest_source ON mfg.production_ingest_source(file_object_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS search_quotation_source ON rnd.quotation_record(source_file_id)
    WHERE source_file_id IS NOT NULL AND NOT deleted;

-- The catalog, change tracking and initial queue entry are installed atomically.
BEGIN;

CREATE OR REPLACE VIEW ops.search_file_source AS
SELECT d.organization_id, v.file_object_id AS file_id, 'KNOWLEDGE'::text AS module,
       'KNOWLEDGE_DOCUMENT'::text AS kind, d.id AS resource_id, v.id AS version_id,
       coalesce(p.metadata_snapshot_jsonb->>'title',d.title)::text AS title, ''::text AS business_no,
       d.category_id, NULL::uuid AS project_id, p.published_at AS updated_at
FROM kb.document d JOIN kb.publication p ON p.id=d.current_publication_id AND p.organization_id=d.organization_id
JOIN kb.document_version v ON v.id=p.document_version_id AND v.document_id=d.id
WHERE d.lifecycle_status='ACTIVE' AND p.status='CURRENT'
UNION ALL
SELECT j.organization_id,j.source_file_id,'DATA_CENTER','DATA_IMPORT_JOB',j.id,j.id,j.source_file_name,'',j.category_id,NULL,
       coalesce(j.completed_at,j.updated_at)
FROM data.import_job j LEFT JOIN data.publication p ON p.organization_id=j.organization_id AND p.import_job_id=j.id
WHERE j.source_owner='DATA_CENTER' AND j.hidden_at IS NULL AND
      (p.import_job_id IS NULL AND j.status='COMPLETED'
       OR p.published_enabled AND (p.published_snapshot_id IS NOT NULL OR p.legacy_published))
UNION ALL
SELECT e.organization_id,e.source_file_id,'EXPERIMENT','EXPERIMENT',e.id,e.current_version_id,e.title,e.experiment_no,
       e.category_id,e.project_id,e.updated_at FROM rnd.experiment e WHERE NOT e.deleted AND e.source_file_id IS NOT NULL
UNION ALL
SELECT e.organization_id,a.file_id,'EXPERIMENT','EXPERIMENT_ATTACHMENT',e.id,e.current_version_id,e.title,e.experiment_no,
       e.category_id,e.project_id,e.updated_at
FROM rnd.experiment_attachment a JOIN rnd.experiment e ON e.id=a.experiment_id AND e.organization_id=a.organization_id
WHERE NOT e.deleted AND a.experiment_version_id=e.current_version_id
UNION ALL
SELECT p.organization_id,d.file_object_id,'PROJECT','PROJECT_DOCUMENT',d.id,d.current_version_id,d.title,'',NULL,p.id,d.updated_at
FROM mdm.project_document d JOIN mdm.project p ON p.id=d.project_id WHERE NOT d.deleted AND NOT p.deleted
UNION ALL
SELECT t.organization_id,v.source_file_id,'TEMPLATE','TEMPLATE',t.id,v.id,t.name,t.template_code,t.category_id,NULL,t.updated_at
FROM tpl.template t JOIN tpl.template_version v ON v.id=t.current_published_version_id AND v.template_id=t.id
WHERE v.status='PUBLISHED'
UNION ALL
SELECT r.organization_id,r.source_file_id,'RESEARCH_TEST',r.record_type,r.id,r.current_version_id,r.name,r.business_no,NULL,r.project_id,r.updated_at
FROM rnd.research_test_record r WHERE NOT r.deleted
UNION ALL
SELECT r.organization_id,u.file_id,'RESEARCH_TEST',r.record_type,r.id,r.current_version_id,r.name,r.business_no,NULL,r.project_id,r.updated_at
FROM rnd.research_test_upload u JOIN rnd.research_test_record r ON r.id=u.record_id AND r.organization_id=u.organization_id
WHERE NOT u.deleted AND NOT r.deleted AND u.file_id IS DISTINCT FROM r.source_file_id
UNION ALL
SELECT r.organization_id,r.source_file_id,'QUALITY','QUALITY_'||upper(r.business_type),r.id,r.id,
       coalesce(r.display_name,r.business_no),' '||r.business_no,r.category_id,r.project_id,r.updated_at
FROM quality.data_record r WHERE NOT r.deleted
UNION ALL
SELECT u.organization_id,u.file_id,'QUALITY','QUALITY_UPLOAD',u.id,u.id,u.original_name,'',u.category_id,u.project_id,u.created_at
FROM quality.upload_file u WHERE NOT u.deleted AND u.generated_record_id IS NULL
UNION ALL
SELECT s.organization_id,s.file_object_id,'SPECTRUM','SPECTRUM',s.id,s.id,s.title,
       concat_ws(' ',s.sample_name,s.batch_no),s.category_id,NULL,s.updated_at FROM spc.chart_asset s WHERE s.status<>'DELETED'
UNION ALL
SELECT u.organization_id,u.file_id,'PRODUCTION','PRODUCTION_UPLOAD',u.id,u.id,u.production_name,
       concat_ws(' ',u.order_no,u.product_name),NULL,u.project_id,u.updated_at FROM mfg.production_upload u WHERE u.status='SAVED'
UNION ALL
SELECT o.organization_id,a.file_object_id,'PRODUCTION','PRODUCTION_ORDER',o.id,o.id,o.order_no,o.order_no,NULL,NULL,o.updated_at
FROM tpl.record_attachment a JOIN mfg.production_order o ON o.id=a.production_order_id
UNION ALL
SELECT o.organization_id,s.file_object_id,'PRODUCTION','PRODUCTION_ORDER',o.id,o.id,o.order_no,o.order_no,NULL,NULL,o.updated_at
FROM mfg.production_ingest_source s JOIN mfg.production_ingest_job j ON j.id=s.ingest_job_id AND j.status='CONFIRMED'
JOIN mfg.production_order o ON o.id=j.production_order_id AND o.organization_id=j.organization_id
UNION ALL
SELECT q.organization_id,q.source_file_id,'QUOTATION','QUOTATION',q.id,q.id,q.customer_name,q.quotation_no,NULL,q.project_id,q.updated_at
FROM rnd.quotation_record q WHERE NOT q.deleted;

CREATE TABLE IF NOT EXISTS ops.search_file (
    organization_id uuid NOT NULL,
    file_id uuid NOT NULL REFERENCES ops.file_object(id) ON DELETE CASCADE,
    module text NOT NULL, kind text NOT NULL, resource_id uuid NOT NULL, version_id uuid,
    title text NOT NULL, business_no text NOT NULL, original_name text NOT NULL,
    content_type text NOT NULL, size_bytes bigint NOT NULL, category_id uuid, project_id uuid,
    updated_at timestamptz NOT NULL,
    search_text text GENERATED ALWAYS AS (title || ' ' || original_name || ' ' || business_no) STORED,
    PRIMARY KEY(file_id,module,kind,resource_id)
);
CREATE INDEX IF NOT EXISTS search_file_org_module ON ops.search_file(organization_id,module,file_id);
CREATE INDEX IF NOT EXISTS search_file_text ON ops.search_file USING gin(search_text gin_trgm_ops);

CREATE TABLE IF NOT EXISTS ops.search_file_data_fragment (
    organization_id uuid NOT NULL, file_id uuid NOT NULL REFERENCES ops.file_object(id) ON DELETE CASCADE,
    import_job_id uuid NOT NULL, record_id uuid NOT NULL, value_id uuid NOT NULL,
    sheet_name text, cell_address text, content text NOT NULL, value_fingerprint text NOT NULL,
    PRIMARY KEY(file_id,import_job_id,value_id)
);
CREATE INDEX IF NOT EXISTS search_file_data_text ON ops.search_file_data_fragment USING gin(content gin_trgm_ops);
CREATE INDEX IF NOT EXISTS search_file_data_import ON ops.search_file_data_fragment(organization_id,import_job_id);

CREATE TABLE IF NOT EXISTS ops.search_file_refresh (
    file_id uuid PRIMARY KEY, available_at timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0,
    lease_token uuid
);
CREATE INDEX IF NOT EXISTS search_file_refresh_due ON ops.search_file_refresh(available_at,file_id);

CREATE OR REPLACE FUNCTION ops.queue_search_file(resource_file uuid) RETURNS void LANGUAGE sql AS $$
    INSERT INTO ops.search_file_refresh(file_id) SELECT resource_file WHERE resource_file IS NOT NULL
    ON CONFLICT(file_id) DO UPDATE SET available_at=excluded.available_at, attempts=0, lease_token=NULL
$$;

CREATE OR REPLACE FUNCTION ops.queue_search_file_column() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_file uuid; new_file uuid;
BEGIN
    IF TG_OP<>'INSERT' THEN EXECUTE format('SELECT ($1).%I',TG_ARGV[0]) INTO old_file USING OLD; END IF;
    IF TG_OP<>'DELETE' THEN EXECUTE format('SELECT ($1).%I',TG_ARGV[0]) INTO new_file USING NEW; END IF;
    PERFORM ops.queue_search_file(new_file);
    IF old_file IS DISTINCT FROM new_file THEN PERFORM ops.queue_search_file(old_file); END IF;
    RETURN NULL;
END $$;

CREATE OR REPLACE TRIGGER search_file_object AFTER INSERT OR UPDATE OF status,original_name OR DELETE ON ops.file_object
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('id');
CREATE OR REPLACE TRIGGER search_file_knowledge_version AFTER INSERT OR UPDATE OR DELETE ON kb.document_version
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('file_object_id');
CREATE OR REPLACE TRIGGER search_file_experiment AFTER INSERT OR UPDATE OF source_file_id,current_version_id,deleted,title,experiment_no,category_id,project_id OR DELETE ON rnd.experiment
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('source_file_id');
CREATE OR REPLACE TRIGGER search_file_experiment_attachment AFTER INSERT OR UPDATE OR DELETE ON rnd.experiment_attachment
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('file_id');
CREATE OR REPLACE TRIGGER search_file_project_document AFTER INSERT OR UPDATE OF file_object_id,deleted,title,current_version_id OR DELETE ON mdm.project_document
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('file_object_id');
CREATE OR REPLACE TRIGGER search_file_template_version AFTER INSERT OR UPDATE OF source_file_id,status OR DELETE ON tpl.template_version
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('source_file_id');
CREATE OR REPLACE TRIGGER search_file_research_test AFTER INSERT OR UPDATE OF source_file_id,deleted,name,business_no,project_id,current_version_id OR DELETE ON rnd.research_test_record
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('source_file_id');
CREATE OR REPLACE TRIGGER search_file_research_test_upload AFTER INSERT OR UPDATE OR DELETE ON rnd.research_test_upload
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('file_id');
CREATE OR REPLACE TRIGGER search_file_quality AFTER INSERT OR UPDATE OF source_file_id,deleted,business_no,display_name,project_id,category_id OR DELETE ON quality.data_record
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('source_file_id');
CREATE OR REPLACE TRIGGER search_file_quality_upload AFTER INSERT OR UPDATE OR DELETE ON quality.upload_file
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('file_id');
CREATE OR REPLACE TRIGGER search_file_spectrum AFTER INSERT OR UPDATE OF file_object_id,status,title,sample_name,batch_no,category_id OR DELETE ON spc.chart_asset
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('file_object_id');
CREATE OR REPLACE TRIGGER search_file_production_upload AFTER INSERT OR UPDATE OF file_id,status,production_name,order_no,product_name,project_id OR DELETE ON mfg.production_upload
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('file_id');
CREATE OR REPLACE TRIGGER search_file_production_attachment AFTER INSERT OR UPDATE OR DELETE ON tpl.record_attachment
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('file_object_id');
CREATE OR REPLACE TRIGGER search_file_production_ingest_source AFTER INSERT OR UPDATE OR DELETE ON mfg.production_ingest_source
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('file_object_id');
CREATE OR REPLACE TRIGGER search_file_quotation AFTER INSERT OR UPDATE OF source_file_id,deleted,customer_name,quotation_no,project_id OR DELETE ON rnd.quotation_record
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('source_file_id');
CREATE OR REPLACE TRIGGER search_file_data_job AFTER INSERT OR UPDATE OF source_file_id,status,hidden_at,category_id,completed_at OR DELETE ON data.import_job
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_column('source_file_id');

CREATE OR REPLACE FUNCTION ops.queue_search_file_parent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_key uuid; new_key uuid; file uuid;
BEGIN
    IF TG_OP<>'INSERT' THEN EXECUTE format('SELECT ($1).%I',TG_ARGV[0]) INTO old_key USING OLD; END IF;
    IF TG_OP<>'DELETE' THEN EXECUTE format('SELECT ($1).%I',TG_ARGV[0]) INTO new_key USING NEW; END IF;
    FOR file IN EXECUTE TG_ARGV[1] USING old_key,new_key LOOP PERFORM ops.queue_search_file(file); END LOOP;
    RETURN NULL;
END $$;

CREATE OR REPLACE TRIGGER search_file_knowledge_head AFTER INSERT OR UPDATE OF current_publication_id,lifecycle_status,title,category_id OR DELETE ON kb.document
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_parent('id','SELECT file_object_id FROM kb.document_version WHERE document_id IN ($1,$2)');
CREATE OR REPLACE TRIGGER search_file_template_head AFTER INSERT OR UPDATE OF current_published_version_id,name,category_id OR DELETE ON tpl.template
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_parent('current_published_version_id','SELECT source_file_id FROM tpl.template_version WHERE id IN ($1,$2)');
CREATE OR REPLACE TRIGGER search_file_production_ingest AFTER INSERT OR UPDATE OF status,production_order_id OR DELETE ON mfg.production_ingest_job
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_parent('id','SELECT file_object_id FROM mfg.production_ingest_source WHERE ingest_job_id IN ($1,$2)');
CREATE OR REPLACE TRIGGER search_file_data_publication AFTER INSERT OR UPDATE OR DELETE ON data.publication
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_parent('import_job_id','SELECT source_file_id FROM data.import_job WHERE id IN ($1,$2)');
CREATE OR REPLACE TRIGGER search_file_data_governance AFTER INSERT OR UPDATE OR DELETE ON data.record_governance
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_parent('record_id','SELECT j.source_file_id FROM data.data_record r JOIN data.import_job j ON j.id=r.import_job_id WHERE r.id IN ($1,$2)');

CREATE INDEX IF NOT EXISTS search_file_version_lookup ON ops.search_file(organization_id,version_id)
    WHERE version_id IS NOT NULL;

CREATE OR REPLACE TRIGGER search_file_experiment_attachment_parent
AFTER UPDATE OF current_version_id,deleted,title,experiment_no,category_id,project_id OR DELETE ON rnd.experiment
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_parent('id','SELECT file_id FROM rnd.experiment_attachment WHERE experiment_id IN ($1,$2)');

CREATE OR REPLACE TRIGGER search_file_research_upload_parent
AFTER UPDATE OF deleted,name,business_no,project_id,current_version_id OR DELETE ON rnd.research_test_record
FOR EACH ROW EXECUTE FUNCTION ops.queue_search_file_parent('id','SELECT file_id FROM rnd.research_test_upload WHERE record_id IN ($1,$2)');

CREATE OR REPLACE FUNCTION ops.queue_search_changed_values() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO ops.search_file_refresh(file_id)
    SELECT DISTINCT c.file_id FROM changed_values v
    JOIN data.data_record r ON r.id=v.record_id AND r.organization_id=v.organization_id
    JOIN ops.search_file c ON c.organization_id=r.organization_id AND c.resource_id=r.import_job_id
                          AND c.kind='DATA_IMPORT_JOB'
    ON CONFLICT(file_id) DO UPDATE SET available_at=excluded.available_at, attempts=0, lease_token=NULL;
    RETURN NULL;
END $$;

CREATE OR REPLACE TRIGGER search_file_data_value_insert AFTER INSERT ON data.data_value
REFERENCING NEW TABLE AS changed_values FOR EACH STATEMENT EXECUTE FUNCTION ops.queue_search_changed_values();
CREATE OR REPLACE TRIGGER search_file_data_value_update AFTER UPDATE ON data.data_value
REFERENCING NEW TABLE AS changed_values FOR EACH STATEMENT EXECUTE FUNCTION ops.queue_search_changed_values();
CREATE OR REPLACE TRIGGER search_file_data_value_delete AFTER DELETE ON data.data_value
REFERENCING OLD TABLE AS changed_values FOR EACH STATEMENT EXECUTE FUNCTION ops.queue_search_changed_values();

INSERT INTO ops.search_file_refresh(file_id)
SELECT DISTINCT source.file_id
FROM ops.search_file_source source
WHERE source.file_id IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM ops.search_file indexed
      WHERE indexed.file_id=source.file_id AND indexed.module=source.module
        AND indexed.kind=source.kind AND indexed.resource_id=source.resource_id
        AND indexed.version_id IS NOT DISTINCT FROM source.version_id
  )
ON CONFLICT DO NOTHING;

COMMIT;
