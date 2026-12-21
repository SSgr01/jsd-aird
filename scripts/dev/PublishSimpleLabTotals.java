import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.shared.json.JsonCanonicalizer;
import com.jsd.aird.shared.lab.LabWorkbook;
import com.jsd.aird.shared.lab.LabWorkbookSheets;
import com.jsd.aird.shared.lab.UnifiedLabTemplateCodes;

import java.sql.DriverManager;
import java.util.UUID;

/** Publish new versions of installed standard templates without changing any historical version. */
class PublishSimpleLabTotals {
    public static void main(String[] args) throws Exception {
        var url = System.getenv("JSD_AIRD_DATASOURCE_URL");
        if (url == null || !url.matches("jdbc:postgresql://(?:localhost|127\\.0\\.0\\.1):[0-9]+/[A-Za-z0-9_-]+"))
            throw new IllegalArgumentException("This installer requires an explicit loopback database URL");
        if (args.length < 1 || args.length > 2 || args.length == 2 && !args[1].equals("--apply"))
            throw new IllegalArgumentException("Usage: PublishSimpleLabTotals.java <publisher username> [--apply]");
        var json = new ObjectMapper();
        var canonical = new JsonCanonicalizer(json);
        try (var db = DriverManager.getConnection(url, System.getenv("JSD_AIRD_DATASOURCE_USERNAME"), System.getenv("JSD_AIRD_DATASOURCE_PASSWORD"))) {
            db.setAutoCommit(false);
            try {
                UUID actor, organization;
                try (var st = db.prepareStatement("SELECT id,organization_id FROM iam.app_user WHERE username=?")) {
                    st.setString(1,args[0]);
                    try (var rs=st.executeQuery()) {
                        if(!rs.next())throw new IllegalStateException("Publisher not found");
                        actor=rs.getObject(1,UUID.class);organization=rs.getObject(2,UUID.class);
                        if(rs.next())throw new IllegalStateException("Publisher is ambiguous");
                    }
                }
                try (var lock=db.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended('unified-lab:'||?::text,0))")) {
                    lock.setObject(1,organization);lock.execute();
                }
                try (var select=db.prepareStatement("""
                        SELECT t.id,t.template_code,v.id,v.version_no,v.layout_summary_jsonb::text,
                               v.schema_hash,v.mapping_hash,v.data_hash,v.workspace_hash
                        FROM tpl.template t JOIN tpl.template_version v ON v.id=t.current_published_version_id
                        WHERE t.organization_id=? AND v.status='PUBLISHED' AND t.template_code LIKE 'EXP_%'
                        ORDER BY t.template_code FOR UPDATE OF t
                        """)) {
                    select.setObject(1,organization);
                    try (var rows=select.executeQuery()) {
                        while(rows.next()) {
                            String code=rows.getString(2);
                            if(!UnifiedLabTemplateCodes.contains(code))continue;
                            var template=rows.getObject(1,UUID.class);
                            var previous=rows.getObject(3,UUID.class);
                            var layout=(ObjectNode)json.readTree(rows.getString(5));
                            var snapshot=layout.path("initialSnapshot");
                            if(!LabWorkbook.supported(snapshot))throw new IllegalStateException("No inline standard template: "+code);
                            int changed=0;
                            for(var sheet:LabWorkbookSheets.businessSheets(snapshot)) {
                                var def=sheet.path("custom").path(LabWorkbook.DEFINITION);
                                int start=def.path("formulaStartRow").asInt(), end=def.path("formulaEndRow").asInt();
                                int total=def.path("formulaTotalRow").asInt();
                                for(int column=def.path("firstSampleColumn").asInt(2);column<=def.path("lastSampleColumn").asInt();column++) {
                                    var cell=LabWorkbook.cell((ObjectNode)sheet,total,column);
                                    String formula=cell.path("f").asText();
                                    // Replace only known factory formula forms, leaving customer-authored formulas and manual totals intact.
                                    if(!formula.startsWith("=IF(COUNTA(") || !formula.contains("TRIM(")
                                            || !(formula.contains("SUMPRODUCT(") || formula.contains("IFERROR(SUM(IF(TRIM(")))continue;
                                    cell.put("f",LabWorkbook.massFormula(column,start,end,def.path("formulaMaterialColumn").asInt(1)));
                                    cell.remove(java.util.List.of("v","p","t"));
                                    changed++;
                                }
                            }
                            if(changed==0) {System.out.println(code+" unchanged");continue;}
                            String snapshotHash=canonical.hash(snapshot);
                            var version=UUID.randomUUID();
                            var packageDescriptor=json.createObjectNode().put("templateCode",code).put("previousWorkspaceHash",rows.getString(9)).put("snapshotHash",snapshotHash);
                            String hash=canonical.hash(packageDescriptor);
                            layout.put("seedPackageHash",hash);
                            try(var insert=db.prepareStatement("""
                                    INSERT INTO tpl.template_version(id,template_id,version_no,status,schema_jsonb,layout_summary_jsonb,
                                        editor_snapshot_hash,snapshot_kind,editor_app_version,plugin_manifest_hash,snapshot_format_version,
                                        schema_hash,mapping_hash,data_hash,workspace_hash,derived_from_version_id,created_by,published_at)
                                    SELECT ?,v.template_id,(SELECT coalesce(max(version_no),0)+1 FROM tpl.template_version WHERE template_id=v.template_id),
                                        'PUBLISHED',v.schema_jsonb,?::jsonb,?,v.snapshot_kind,v.editor_app_version,v.plugin_manifest_hash,v.snapshot_format_version,
                                        v.schema_hash,v.mapping_hash,v.data_hash,?,v.id,?,now() FROM tpl.template_version v WHERE v.id=?
                                    """)) {
                                insert.setObject(1,version);insert.setString(2,layout.toString());insert.setString(3,snapshotHash);
                                insert.setString(4,hash);insert.setObject(5,actor);insert.setObject(6,previous);insert.executeUpdate();
                            }
                            try(var mappings=db.prepareStatement("""
                                    INSERT INTO tpl.template_mapping(id,template_version_id,binding_id,field_id,parent_binding_id,marker_id,format,field_code,data_path,
                                        binding_role,mapping_kind,repeat_axis,record_height,record_width,record_stride,termination_jsonb,locator_type,locator_jsonb,
                                        sync_direction,primary_binding,binding_status,diagnostic_jsonb,last_validated_at)
                                    SELECT gen_random_uuid(),?,binding_id,field_id,parent_binding_id,marker_id,format,field_code,data_path,
                                        binding_role,mapping_kind,repeat_axis,record_height,record_width,record_stride,termination_jsonb,locator_type,locator_jsonb,
                                        sync_direction,primary_binding,binding_status,diagnostic_jsonb,now()
                                    FROM tpl.template_mapping WHERE template_version_id=?
                                    """)) {
                                mappings.setObject(1,version);mappings.setObject(2,previous);mappings.executeUpdate();
                            }
                            try(var contract=db.prepareStatement("""
                                    INSERT INTO tpl.template_import_contract(template_version_id,import_contract_version,layout_structure_version,contract_hash,contract_jsonb,created_by)
                                    SELECT ?,import_contract_version,layout_structure_version,contract_hash,contract_jsonb,?
                                    FROM tpl.template_import_contract WHERE template_version_id=?
                                    """)) {
                                contract.setObject(1,version);contract.setObject(2,actor);contract.setObject(3,previous);
                                if(contract.executeUpdate()!=1)throw new IllegalStateException("Missing import contract: "+code);
                            }
                            try(var review=db.prepareStatement("""
                                    INSERT INTO tpl.template_version_review(version_id,organization_id,review_status,reviewed_by,reviewed_at,review_comment)
                                    VALUES(?,?,'APPROVED',?,now(),'标准配方合计使用普通 SUM')
                                    """)) {
                                review.setObject(1,version);review.setObject(2,organization);review.setObject(3,actor);review.executeUpdate();
                            }
                            try(var publish=db.prepareStatement("UPDATE tpl.template SET current_published_version_id=?,updated_at=now() WHERE id=? AND current_published_version_id=?")) {
                                publish.setObject(1,version);publish.setObject(2,template);publish.setObject(3,previous);
                                if(publish.executeUpdate()!=1)throw new IllegalStateException("Current version changed: "+code);
                            }
                            System.out.println(code+" v"+rows.getInt(4)+" updated ("+changed+" totals)");
                        }
                    }
                }
                if(args.length==2)db.commit();else db.rollback();
                System.out.println(args.length==2?"Published":"Dry run rolled back");
            } catch(Exception error) {db.rollback();throw error;}
        }
    }
}
