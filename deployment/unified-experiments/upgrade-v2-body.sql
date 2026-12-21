\set ON_ERROR_STOP on
\if :{?apply}
\else
    \set apply false
\endif

BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TEMP TABLE unified_upgrade_package (package jsonb NOT NULL) ON COMMIT DROP;
INSERT INTO unified_upgrade_package VALUES ($unified_package$__PACKAGE_JSON__$unified_package$::jsonb);

CREATE TEMP TABLE unified_upgrade_input ON COMMIT DROP AS
SELECT :'organization_id'::uuid AS organization_id,
       :'actor_id'::uuid AS actor_id,
\if :{?expected_versions}
       :'expected_versions'::jsonb AS expected_versions,
       ARRAY['EXP_TEST_UNIFIED','EXP_ACRYLIC_WATER','EXP_ACRYLIC_OIL','EXP_PU_WATER','EXP_PU_OIL','EXP_SILANE_HYDROLYSIS']::text[] AS expected_codes;
\else
       jsonb_build_object('EXP_SYNTHESIS_UNIFIED', :'synthesis_version_id'::uuid, 'EXP_TEST_UNIFIED', :'test_version_id'::uuid) AS expected_versions,
       ARRAY['EXP_SYNTHESIS_UNIFIED','EXP_TEST_UNIFIED']::text[] AS expected_codes;
\endif

CREATE TEMP TABLE unified_upgrade_result (
    template_code text, previous_version_id uuid, current_version_id uuid, version_no integer, result text
) ON COMMIT DROP;

DO $upgrade$
DECLARE
    input unified_upgrade_input%ROWTYPE;
    item record;
    target tpl.template%ROWTYPE;
    current_version tpl.template_version%ROWTYPE;
    expected_version_id uuid;
    new_version_id uuid;
    new_version_no integer;
BEGIN
    SELECT * INTO STRICT input FROM unified_upgrade_input;
    IF jsonb_typeof(input.expected_versions) <> 'object'
        OR NOT input.expected_versions ?& input.expected_codes
        OR (SELECT count(*) FROM jsonb_object_keys(input.expected_versions)) <> cardinality(input.expected_codes) THEN
        RAISE EXCEPTION 'Expected version IDs must cover all templates in the upgrade';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM iam.app_user
        WHERE id = input.actor_id AND organization_id = input.organization_id
    ) THEN
        RAISE EXCEPTION 'Publication actor must belong to the target organization';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('unified-lab:' || input.organization_id::text, 0));
    FOR item IN
        SELECT code, hash, payload FROM jsonb_to_recordset(
            (SELECT package FROM unified_upgrade_package)
        ) AS p(code text, hash text, payload jsonb) ORDER BY code
    LOOP
        expected_version_id := (input.expected_versions->>item.code)::uuid;

        IF NOT item.code=ANY(input.expected_codes) OR expected_version_id IS NULL OR (item.payload->>'versionNo')::int IS DISTINCT FROM 2
            OR item.payload->>'templateCode' IS DISTINCT FROM item.code
            OR item.payload->>'workspaceHash' IS DISTINCT FROM item.hash
            OR (item.payload#>>'{contract,importContractVersion}')::int IS DISTINCT FROM 9 THEN
            RAISE EXCEPTION 'Unexpected template package for %', item.code;
        END IF;

        SELECT * INTO target FROM tpl.template
        WHERE organization_id = input.organization_id AND template_code = item.code AND format = 'XLSX'
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Existing XLSX template % was not found in target organization', item.code;
        END IF;

        SELECT * INTO current_version FROM tpl.template_version
        WHERE id = target.current_published_version_id AND template_id = target.id AND status = 'PUBLISHED'
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Template % does not have a current published version', item.code;
        END IF;

        IF current_version.layout_summary_jsonb->>'seedPackageHash' = item.hash
            AND current_version.editor_snapshot_hash = item.payload->>'snapshotHash'
            AND current_version.workspace_hash = item.payload->>'workspaceHash' THEN
            INSERT INTO unified_upgrade_result VALUES (
                item.code, current_version.derived_from_version_id, current_version.id,
                current_version.version_no, 'ALREADY_CURRENT'
            );
            CONTINUE;
        END IF;

        IF current_version.id IS DISTINCT FROM expected_version_id THEN
            RAISE EXCEPTION 'Current published version of % is %, expected %',
                item.code, current_version.id, expected_version_id;
        END IF;
        IF EXISTS (SELECT 1 FROM tpl.template_version WHERE template_id = target.id AND status = 'DRAFT') THEN
            RAISE EXCEPTION 'Resolve the existing draft for % before upgrading', item.code;
        END IF;
        IF EXISTS (
            SELECT 1 FROM tpl.template_version
            WHERE template_id = target.id AND layout_summary_jsonb->>'seedPackageHash' = item.hash
        ) THEN
            RAISE EXCEPTION 'The package for % exists in history. Review the current published version.', item.code;
        END IF;

        SELECT max(version_no) + 1 INTO new_version_no FROM tpl.template_version WHERE template_id = target.id;
        new_version_id := gen_random_uuid();

        UPDATE tpl.template_version SET status = 'RETIRED', updated_at = now() WHERE id = current_version.id;
        INSERT INTO tpl.template_version (
            id, template_id, version_no, status, schema_jsonb, layout_summary_jsonb,
            editor_snapshot_hash, snapshot_kind, editor_app_version, plugin_manifest_hash,
            snapshot_format_version, schema_hash, mapping_hash, data_hash, workspace_hash,
            derived_from_version_id, created_by, published_at
        ) VALUES (
            new_version_id, target.id, new_version_no, 'PUBLISHED', item.payload->'schema',
            item.payload->'layout' || jsonb_build_object('seedPackageHash', item.hash),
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

    IF (SELECT count(*) FROM unified_upgrade_result) <> cardinality(input.expected_codes)
        OR (SELECT count(DISTINCT template_code) FROM unified_upgrade_result) <> cardinality(input.expected_codes) THEN
        RAISE EXCEPTION 'The upgrade must contain all expected standard templates';
    END IF;
END $upgrade$;

TABLE unified_upgrade_result;
\if :apply
    COMMIT;
\else
    ROLLBACK;
    \echo Dry run complete. Changes rolled back.
\endif
