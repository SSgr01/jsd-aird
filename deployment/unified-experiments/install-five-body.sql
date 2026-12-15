\set ON_ERROR_STOP on
\if :{?apply}
\else
    \set apply false
\endif

BEGIN;
\if :{?small_molecule}
\else
    \set small_molecule false
\endif
SET LOCAL lock_timeout = '10s';

CREATE TEMP TABLE unified_upgrade_package (package jsonb NOT NULL) ON COMMIT DROP;
INSERT INTO unified_upgrade_package VALUES ($unified_package$__PACKAGE_JSON__$unified_package$::jsonb);

CREATE TEMP TABLE unified_upgrade_input ON COMMIT DROP AS
SELECT :'organization_id'::uuid AS organization_id,
       :'small_molecule'::boolean AS molecule,
       :'actor_id'::uuid AS actor_id,
       :'synthesis_version_id'::uuid AS synthesis_version_id;

CREATE TEMP TABLE unified_upgrade_result (
    template_code text, previous_version_id uuid, current_version_id uuid, version_no integer, result text
) ON COMMIT DROP;

DO $upgrade$
DECLARE
    input unified_upgrade_input%ROWTYPE;
    item record;
    initial_codes constant text[] := ARRAY['EXP_ACRYLIC_WATER','EXP_ACRYLIC_OIL','EXP_PU_WATER','EXP_PU_OIL','EXP_SILANE_HYDROLYSIS'];
    target tpl.template%ROWTYPE;
    current_version tpl.template_version%ROWTYPE;

    new_version_id uuid;
    new_version_no integer;
BEGIN
    SELECT * INTO STRICT input FROM unified_upgrade_input;
    IF NOT EXISTS (
        SELECT 1 FROM iam.app_user
        WHERE id = input.actor_id AND organization_id = input.organization_id
    ) THEN
        RAISE EXCEPTION 'Publication actor must belong to the target organization';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('unified-lab:' || input.organization_id::text, 0));
    IF NOT EXISTS (SELECT FROM tpl.template WHERE organization_id=input.organization_id
        AND template_code='EXP_SYNTHESIS_UNIFIED' AND current_published_version_id=input.synthesis_version_id FOR UPDATE)
        THEN RAISE EXCEPTION 'Expected active legacy template is missing'; END IF;
    IF input.molecule AND (SELECT count(DISTINCT t.template_code) FROM tpl.template t
        JOIN tpl.template_version v ON v.id=t.current_published_version_id AND v.status='PUBLISHED'
        WHERE t.organization_id=input.organization_id AND t.template_code=ANY(initial_codes)) <> 5 THEN
        RAISE EXCEPTION 'Publish the initial five synthesis templates first';
    END IF;
    FOR item IN
        SELECT code, hash, payload FROM jsonb_to_recordset(
            (SELECT package FROM unified_upgrade_package)
        ) AS p(code text, hash text, payload jsonb) ORDER BY code
    LOOP
        IF item.code IS NULL OR (input.molecule AND item.code <> 'EXP_SMALL_MOLECULE')
            OR (NOT input.molecule AND NOT item.code=ANY(initial_codes))
            OR item.payload->>'templateCode' IS DISTINCT FROM item.code
            OR (item.payload#>>'{contract,importContractVersion}')::int IS DISTINCT FROM 9
            OR item.hash IS DISTINCT FROM item.payload->>'workspaceHash' THEN
            RAISE EXCEPTION 'Unexpected template package for %', item.code;
        END IF;
        INSERT INTO tpl.template(id,organization_id,template_code,name,category,category_id,format,created_by)
        SELECT gen_random_uuid(),input.organization_id,item.code,item.payload->>'name',category,category_id,'XLSX',input.actor_id
        FROM tpl.template WHERE organization_id=input.organization_id AND template_code='EXP_SYNTHESIS_UNIFIED'
        ON CONFLICT DO NOTHING;

        SELECT * INTO target FROM tpl.template
        WHERE organization_id = input.organization_id AND template_code = item.code AND format = 'XLSX'
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Existing XLSX template % was not found in target organization', item.code;
        END IF;

        SELECT * INTO current_version FROM tpl.template_version
        WHERE template_id=target.id AND layout_summary_jsonb->>'seedPackageHash'=item.hash FOR UPDATE;
        IF FOUND AND current_version.status IN ('PUBLISHED','RETIRED')
            AND (target.current_published_version_id IS NULL OR target.current_published_version_id=current_version.id)
            AND current_version.workspace_hash=item.hash THEN
            UPDATE tpl.template_version SET status='PUBLISHED' WHERE id=current_version.id AND status='RETIRED';
            UPDATE tpl.template SET current_published_version_id=current_version.id WHERE id=target.id AND current_published_version_id IS NULL;
            INSERT INTO unified_upgrade_result VALUES (item.code,NULL,current_version.id,current_version.version_no,'REUSED');
            CONTINUE;
        END IF;
        IF EXISTS(SELECT FROM tpl.template_version WHERE template_id=target.id) THEN
            RAISE EXCEPTION 'Unexpected existing version for %',item.code;
        END IF;
        new_version_id:=gen_random_uuid();
        new_version_no:=1;
        INSERT INTO tpl.template_version (
            id, template_id, version_no, status, schema_jsonb, layout_summary_jsonb,
            editor_snapshot_hash, snapshot_kind, editor_app_version, plugin_manifest_hash,
            snapshot_format_version, schema_hash, mapping_hash, data_hash, workspace_hash,
            derived_from_version_id, created_by, published_at
        ) VALUES (
            new_version_id, target.id, new_version_no, 'PUBLISHED', item.payload->'schema',
            item.payload->'layout' || jsonb_build_object('seedPackageHash', item.hash,'synthesisFive',NOT input.molecule),
            item.payload->>'snapshotHash', 'UNIVER_WORKBOOK', 'univer-1.2.0', item.payload->>'pluginHash',
            3, item.payload->>'schemaHash', item.payload->>'mappingHash', item.payload->>'dataHash',
            item.payload->>'workspaceHash', current_version.id, input.actor_id, now()
        );

        INSERT INTO tpl.template_mapping (
            id, template_version_id, binding_id, parent_binding_id, format, field_code, data_path,
            binding_role, mapping_kind, repeat_axis, record_height, record_width, record_stride,
            locator_type, locator_jsonb, sync_direction, primary_binding, binding_status,
            diagnostic_jsonb, termination_jsonb, last_validated_at
        )
        SELECT gen_random_uuid(), new_version_id, b->>'bindingId', b->>'parentBindingId', 'XLSX',
               b->>'fieldCode', b->>'dataPath', b->>'role', b->>'mappingKind', b->>'repeatAxis',
               coalesce((b->>'recordHeight')::int, 1), coalesce((b->>'recordWidth')::int, 1),
               coalesce((b->>'recordStride')::int, 1), b->>'locatorType', b->'locator',
               b->>'syncDirection', true, 'VALID', coalesce(b->'diagnostic', '{}'::jsonb) || (b - 'locator' - 'diagnostic'),
               coalesce(b->'termination', '{}'::jsonb), now()
        FROM jsonb_array_elements(item.payload->'mapping') AS b;

        INSERT INTO tpl.template_import_contract (
            template_version_id, import_contract_version, layout_structure_version, contract_hash, contract_jsonb, created_by
        ) VALUES (
            new_version_id, 9, (item.payload#>>'{contract,layoutStructureVersion}')::int,
            item.payload#>>'{contract,contractHash}', item.payload->'contract', input.actor_id
        );

        INSERT INTO tpl.template_version_review (
            version_id, organization_id, review_status, reviewed_by, reviewed_at, review_comment
        ) VALUES (new_version_id, input.organization_id, 'APPROVED', input.actor_id, now(), 'Published standard experiment template package');

        UPDATE tpl.template SET current_published_version_id = new_version_id, updated_at = now() WHERE id = target.id;
        INSERT INTO ops.audit_log (id, organization_id, actor_id, action, aggregate_type, aggregate_id, detail_jsonb)
        VALUES (gen_random_uuid(), input.organization_id, input.actor_id, 'TEMPLATE_VERSION_PUBLISHED', 'TEMPLATE_VERSION',
            new_version_id, jsonb_build_object('workspaceHash', item.payload->>'workspaceHash',
                'importContractVersion', 9, 'contractHash', item.payload#>>'{contract,contractHash}'));

        INSERT INTO ops.outbox_event (id, aggregate_type, aggregate_id, event_type, payload_jsonb)
        VALUES (gen_random_uuid(), 'TEMPLATE_VERSION', new_version_id, 'TEMPLATE_VERSION_PUBLISHED',
            jsonb_build_object('versionId', new_version_id));

        INSERT INTO unified_upgrade_result VALUES (item.code, current_version.id, new_version_id, new_version_no, 'PUBLISHED');
    END LOOP;

    IF (SELECT count(DISTINCT template_code) FROM unified_upgrade_result) <> (CASE WHEN input.molecule THEN 1 ELSE 5 END) THEN
        RAISE EXCEPTION 'Unexpected number of synthesis templates';
    END IF;
END $upgrade$;

TABLE unified_upgrade_result;
\if :apply
    COMMIT;
\else
    ROLLBACK;
    \echo Dry run complete. Changes rolled back.
\endif
