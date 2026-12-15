\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply false
\endif
BEGIN;
SET LOCAL lock_timeout='10s';
SELECT pg_advisory_xact_lock(hashtextextended('unified-lab:' || :'organization_id'::uuid::text,0));
CREATE TEMP TABLE rollback_five ON COMMIT DROP AS
SELECT t.id, v.id AS version_id FROM tpl.template t JOIN tpl.template_version v ON v.id=t.current_published_version_id
WHERE t.organization_id=:'organization_id'::uuid AND t.template_code IN ('EXP_ACRYLIC_WATER','EXP_ACRYLIC_OIL','EXP_PU_WATER','EXP_PU_OIL','EXP_SILANE_HYDROLYSIS')
AND v.status='PUBLISHED' AND v.layout_summary_jsonb->>'synthesisFive'='true'
AND EXISTS(SELECT FROM tpl.template old WHERE old.organization_id=t.organization_id AND old.template_code='EXP_SYNTHESIS_UNIFIED'
    AND old.current_published_version_id=:'synthesis_version_id'::uuid)
AND EXISTS(SELECT FROM iam.app_user WHERE id=:'actor_id'::uuid AND organization_id=t.organization_id)
FOR UPDATE OF t,v;
DO $$ BEGIN
IF (SELECT count(*) FROM rollback_five)<>5 THEN RAISE EXCEPTION 'Check actor, organization and current versions'; END IF;
END $$;
UPDATE tpl.template SET current_published_version_id=NULL,updated_at=now() WHERE id IN (SELECT id FROM rollback_five);
UPDATE tpl.template_version SET status='RETIRED',updated_at=now() WHERE id IN (SELECT version_id FROM rollback_five);
INSERT INTO ops.audit_log(id,organization_id,actor_id,action,aggregate_type,aggregate_id,detail_jsonb)
SELECT gen_random_uuid(),:'organization_id'::uuid,:'actor_id'::uuid,'TEMPLATE_VERSION_RETIRED','TEMPLATE_VERSION',version_id,'{}'::jsonb FROM rollback_five;
TABLE rollback_five;
\if :apply
  COMMIT;
\else
  ROLLBACK;
\endif
