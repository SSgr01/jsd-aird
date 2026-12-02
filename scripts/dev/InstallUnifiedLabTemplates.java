import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.util.UUID;

class InstallUnifiedLabTemplates {
    public static void main(String[] args) throws Exception {
        var url = System.getenv("JSD_AIRD_DATASOURCE_URL");
        if (url == null || !url.matches("jdbc:postgresql://(?:localhost|127\\.0\\.0\\.1):[0-9]+/[A-Za-z0-9_-]+")) {
            throw new IllegalArgumentException("This installer requires an explicit loopback database URL");
        }
        var packages = new ObjectMapper().readTree(Path.of(args[0]).toFile());
        try (var db = DriverManager.getConnection(url, System.getenv("JSD_AIRD_DATASOURCE_USERNAME"),
                System.getenv("JSD_AIRD_DATASOURCE_PASSWORD"))) {
            db.setAutoCommit(false);
            try {
                UUID organization;
                UUID actor;
                try (var query = db.prepareStatement("SELECT id,organization_id FROM iam.app_user WHERE username=?")) {
                    query.setString(1, args[1]);
                    try (var rows = query.executeQuery()) {
                        if (!rows.next()) throw new IllegalStateException("Local template publisher was not found");
                        actor = rows.getObject(1, UUID.class);
                        organization = rows.getObject(2, UUID.class);
                        if (rows.next()) throw new IllegalStateException("Local template publisher is ambiguous");
                    }
                }
                try (var call = db.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended('unified-lab:' || ?::text,0))")) {
                    call.setObject(1, organization);
                    call.execute();
                }
                for (var item : packages) {
                    var payload = item.path("payload");
                    var code = item.path("code").asText();
                    var hash = item.path("hash").asText();
                    if (payload.path("versionNo").asInt() != 2
                        || !(code.equals("EXP_SYNTHESIS_UNIFIED") || code.equals("EXP_TEST_UNIFIED"))) {
                        throw new IllegalArgumentException("Unexpected template package " + code);
                    }
                    UUID template;
                    try (var find = db.prepareStatement("""
                        SELECT id FROM tpl.template WHERE organization_id=? AND template_code=? FOR UPDATE
                        """)) {
                        find.setObject(1, organization);
                        find.setString(2, code);
                        try (var rows = find.executeQuery()) {
                            if (!rows.next()) throw new IllegalStateException("Unified template missing: " + code);
                            template = rows.getObject(1, UUID.class);
                        }
                    }
                    UUID version = null;
                    try (var find = db.prepareStatement("""
                        SELECT id,status FROM tpl.template_version
                        WHERE template_id=? AND layout_summary_jsonb->>'seedPackageHash'=?
                        """)) {
                        find.setObject(1, template);
                        find.setString(2, hash);
                        try (var rows = find.executeQuery()) {
                            if (rows.next()) {
                                if (!"PUBLISHED".equals(rows.getString(2))) throw new IllegalStateException("Package version is not published");
                                version = rows.getObject(1, UUID.class);
                            }
                        }
                    }
                    if (version == null) {
                        version = UUID.randomUUID();
                        try (var add = db.prepareStatement("""
                            INSERT INTO tpl.template_version(id,template_id,version_no,status,schema_jsonb,layout_summary_jsonb,
                              editor_snapshot_hash,snapshot_kind,editor_app_version,plugin_manifest_hash,snapshot_format_version,
                              schema_hash,mapping_hash,data_hash,workspace_hash,created_by,published_at)
                            SELECT ?,?,coalesce(max(version_no),0)+1,'PUBLISHED',?::jsonb,
                              ?::jsonb || jsonb_build_object('seedPackageHash',?),
                              ?,'UNIVER_WORKBOOK','univer-1.2.0',?,3,?,?,?,?,?,now()
                            FROM tpl.template_version WHERE template_id=?
                            """)) {
                            add.setObject(1, version); add.setObject(2, template);
                            add.setString(3, payload.path("schema").toString());
                            add.setString(4, payload.path("layout").toString()); add.setString(5, hash);
                            add.setString(6, payload.path("snapshotHash").asText());
                            add.setString(7, payload.path("pluginHash").asText());
                            add.setString(8, payload.path("schemaHash").asText());
                            add.setString(9, payload.path("mappingHash").asText());
                            add.setString(10, payload.path("dataHash").asText());
                            add.setString(11, payload.path("workspaceHash").asText());
                            add.setObject(12, actor); add.setObject(13, template);
                            add.executeUpdate();
                        }
                        try (var add = db.prepareStatement("""
                            INSERT INTO tpl.template_mapping(id,template_version_id,binding_id,parent_binding_id,format,field_code,data_path,
                              binding_role,mapping_kind,repeat_axis,record_height,record_width,record_stride,locator_type,locator_jsonb,
                              sync_direction,primary_binding,binding_status,diagnostic_jsonb,termination_jsonb,last_validated_at)
                            SELECT gen_random_uuid(),?,b->>'bindingId',b->>'parentBindingId','XLSX',b->>'fieldCode',b->>'dataPath',
                              b->>'role',b->>'mappingKind',b->>'repeatAxis',coalesce((b->>'recordHeight')::int,1),
                              coalesce((b->>'recordWidth')::int,1),coalesce((b->>'recordStride')::int,1),
                              b->>'locatorType',b->'locator',b->>'syncDirection',true,'VALID',
                              coalesce(b->'diagnostic','{}'::jsonb)||(b-'locator'-'diagnostic'),
                              coalesce(b->'termination','{}'::jsonb),now() FROM jsonb_array_elements(?::jsonb) b
                            """)) {
                            add.setObject(1, version); add.setString(2, payload.path("mapping").toString()); add.executeUpdate();
                        }
                        try (var add = db.prepareStatement("""
                            INSERT INTO tpl.template_import_contract(template_version_id,import_contract_version,
                              layout_structure_version,contract_hash,contract_jsonb,created_by)
                            SELECT ?,9,(c->>'layoutStructureVersion')::int,c->>'contractHash',c,? FROM (SELECT ?::jsonb c) build
                            """)) {
                            add.setObject(1, version); add.setObject(2, actor);
                            add.setString(3, payload.path("contract").toString()); add.executeUpdate();
                        }
                        try (var add = db.prepareStatement("""
                            INSERT INTO tpl.template_version_review(version_id,organization_id,review_status,reviewed_by,reviewed_at,review_comment)
                            VALUES(?,?,'APPROVED',?,now(),'User-supplied revised experiment workbook')
                            """)) {
                            add.setObject(1, version); add.setObject(2, organization); add.setObject(3, actor); add.executeUpdate();
                        }
                    }
                    try (var update = db.prepareStatement("UPDATE tpl.template SET current_published_version_id=?,updated_at=now() WHERE id=?")) {
                        update.setObject(1, version); update.setObject(2, template); update.executeUpdate();
                    }
                    System.out.println(code + " " + version);
                }
                if (args.length > 2 && args[2].equals("--apply")) {
                    db.commit();
                } else {
                    db.rollback();
                }
            } catch (Exception error) {
                db.rollback();
                throw error;
            }
        }
    }
}
