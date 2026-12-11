package com.jsd.aird.quality.infrastructure;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.quality.application.QualityDataService;
import com.jsd.aird.quality.application.port.QualityDataStore;
import com.jsd.aird.quality.application.port.QualityDataStore.Category;
import com.jsd.aird.quality.api.QualityRecordLookup.RecordView;
import com.jsd.aird.quality.application.port.QualityDataStore.UploadView;
import com.jsd.aird.quality.application.port.QualityDataStore.VersionView;
import com.jsd.aird.shared.api.PageResponse;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import org.postgresql.util.PGobject;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.ResultSet;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public class QualityDataRepository implements QualityDataStore {
    private static final String WORKFLOW_STATUS_SQL = """
            CASE WHEN EXISTS (SELECT 1 FROM quality.data_record_version v
                WHERE v.organization_id=r.organization_id AND v.record_id=r.id
                  AND v.change_type='PUBLISH' AND v.lock_version=r.lock_version) THEN 'PUBLISHED'
            ELSE COALESCE((SELECT w.status FROM ops.workspace_review w
                WHERE w.organization_id=r.organization_id AND w.resource_type='QUALITY_RECORD'
                  AND w.resource_id=r.id AND w.resource_content_hash=
                      ops.workspace_review_content_hash('QUALITY_RECORD',r.organization_id,r.id)), 'NOT_SUBMITTED')
            END workflow_status
            """;
    private final JdbcTemplate jdbc; private final ObjectMapper mapper;
    public QualityDataRepository(JdbcTemplate jdbc,ObjectMapper mapper){this.jdbc=jdbc;this.mapper=mapper;}
    @Override public void lockCategory(UUID organizationId,UUID categoryId){
        if(jdbc.query("SELECT id FROM quality.data_category WHERE organization_id=? AND id=? FOR UPDATE",(rs,n)->rs.getObject(1,UUID.class),organizationId,categoryId).isEmpty())
            throw new com.jsd.aird.shared.error.ApiException(com.jsd.aird.shared.error.ApiErrorCode.NOT_FOUND,"分类不存在");
    }

    public List<Category> categories(UUID org,String type){return jdbc.query("SELECT c.*,count(r.id) record_count FROM quality.data_category c LEFT JOIN quality.data_record r ON r.category_id=c.id AND r.deleted=false WHERE c.organization_id=? AND c.business_type=? GROUP BY c.id ORDER BY c.sort_order,c.created_at",(rs,n)->category(rs),org,type);}
    @Override public List<Category> categories(UUID org,String role,String type,QualityDataStore.DataScopeFilter scope){
        var args=new java.util.ArrayList<Object>();
        args.add(scope.actorId()); args.add(role); args.add(role); args.add(role); args.add(scope.type());
        var visible="r.organization_id=c.organization_id AND r.business_type=c.business_type AND r.deleted=false"
                +" AND (r.visibility='ALL' OR r.created_by=? OR ? IN ('ADMIN','SYSTEM_ADMIN') OR (?='QUALITY_MANAGER' AND r.visibility IN ('QUALITY','PROJECT')) OR (? LIKE 'RND%' AND r.visibility='RND') OR ?='DEPARTMENT')";
        visible=appendScope(visible,args,scope,org);
        args.add(org); args.add(type);
        return jdbc.query("SELECT c.*,count(r.id) record_count FROM quality.data_category c LEFT JOIN quality.data_record r ON r.category_id=c.id AND "
                +visible+" WHERE c.organization_id=? AND c.business_type=? GROUP BY c.id ORDER BY c.sort_order,c.created_at",
                (rs,n)->category(rs),args.toArray());
    }
    @Override public UUID ensureUncategorizedCategory(UUID org,String type,UUID user){
        var existing=jdbc.query("SELECT id FROM quality.data_category WHERE organization_id=? AND business_type=? AND system_default=true ORDER BY sort_order LIMIT 1",(rs,n)->rs.getObject(1,UUID.class),org,type);
        if(!existing.isEmpty())return existing.getFirst();
        var byName=jdbc.query("SELECT id FROM quality.data_category WHERE organization_id=? AND business_type=? AND btrim(name)='未分类' ORDER BY sort_order LIMIT 1",(rs,n)->rs.getObject(1,UUID.class),org,type);
        if(!byName.isEmpty()){
            var id=byName.getFirst();
            jdbc.update("UPDATE quality.data_category SET system_default=true WHERE organization_id=? AND id=?",org,id);
            return id;
        }
        var id=UUID.randomUUID();
        jdbc.update("INSERT INTO quality.data_category(id,organization_id,business_type,name,description,system_default,sort_order,created_by) VALUES(?,?,?,?,?,true,coalesce((SELECT max(sort_order)+1 FROM quality.data_category WHERE organization_id=? AND business_type=?),1),?)",
                id,org,type,"未分类","未归属分类的品管数据",org,type,user);
        return id;
    }
    public Category category(UUID org,UUID id){var rows=jdbc.query("SELECT c.*,0 record_count FROM quality.data_category c WHERE organization_id=? AND id=?",(rs,n)->category(rs),org,id);if(rows.isEmpty())throw new ApiException(ApiErrorCode.NOT_FOUND,"品管分类不存在");return rows.getFirst();}
    public Category createCategory(UUID org,UUID user,String type,String name,String desc){try{var id=UUID.randomUUID();jdbc.update("INSERT INTO quality.data_category(id,organization_id,business_type,name,description,created_by) VALUES(?,?,?,?,?,?)",id,org,type,name,desc,user);return category(org,id);}catch(DuplicateKeyException e){throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"分类名称已存在");}}
    public Category updateCategory(UUID org,UUID id,String name,String desc){try{if(jdbc.update("UPDATE quality.data_category SET name=?,description=?,updated_at=now() WHERE organization_id=? AND id=?",name,desc,org,id)==0)throw new ApiException(ApiErrorCode.NOT_FOUND,"品管分类不存在");return category(org,id);}catch(DuplicateKeyException e){throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"分类名称已存在");}}
    public void deleteCategory(UUID org,UUID id,UUID replacementCategoryId){
        var type=jdbc.query("SELECT business_type FROM quality.data_category WHERE organization_id=? AND id=?",(rs,n)->rs.getString(1),org,id).stream().findFirst()
                .orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"品管分类不存在"));
        if(replacementCategoryId!=null){
            if(replacementCategoryId.equals(id))throw new ApiException(ApiErrorCode.VALIDATION_ERROR,"迁移目标不能是当前分类");
            var replacementType=jdbc.query("SELECT business_type FROM quality.data_category WHERE organization_id=? AND id=?",(rs,n)->rs.getString(1),org,replacementCategoryId).stream().findFirst()
                    .orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"迁移目标分类不存在"));
            if(!replacementType.equals(type))throw new ApiException(ApiErrorCode.VALIDATION_ERROR,"迁移目标分类与当前分类的数据类型不一致");
            jdbc.update("UPDATE quality.data_record SET category_id=?,updated_at=now() WHERE organization_id=? AND category_id=?",replacementCategoryId,org,id);
        }else if(jdbc.queryForObject("SELECT count(*) FROM quality.data_record WHERE organization_id=? AND category_id=? AND deleted=false",Long.class,org,id)>0){
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"该分类下存在数据，请选择迁移目标分类");
        }
        jdbc.update("DELETE FROM quality.data_category WHERE organization_id=? AND id=?",org,id);
    }
    private static final String FORMAT_SQL = """
            CASE WHEN upper(r.data_jsonb->>'fileType') IN ('EXCEL','XLSX') THEN 'EXCEL'
                 WHEN upper(r.data_jsonb->>'fileType') IN ('WORD','DOCX') THEN 'WORD'
                 WHEN upper(r.data_jsonb->>'fileType') IN ('CSV','PDF') THEN upper(r.data_jsonb->>'fileType')
                 WHEN upper(r.data_jsonb->>'fileType') IN ('IMAGE','PHOTO','图片') THEN 'IMAGE'
                 WHEN lower(coalesce((SELECT f.original_name FROM ops.file_object f WHERE f.id=r.source_file_id),
                     (SELECT u.original_name FROM quality.upload_file u WHERE u.generated_record_id=r.id AND u.deleted=false ORDER BY u.created_at LIMIT 1),'')) ~ '\\.(xlsx|xls)$' THEN 'EXCEL'
                 WHEN lower(coalesce((SELECT f.original_name FROM ops.file_object f WHERE f.id=r.source_file_id),
                     (SELECT u.original_name FROM quality.upload_file u WHERE u.generated_record_id=r.id AND u.deleted=false ORDER BY u.created_at LIMIT 1),'')) ~ '\\.(docx|doc)$' THEN 'WORD'
                 WHEN lower(coalesce((SELECT f.original_name FROM ops.file_object f WHERE f.id=r.source_file_id),
                     (SELECT u.original_name FROM quality.upload_file u WHERE u.generated_record_id=r.id AND u.deleted=false ORDER BY u.created_at LIMIT 1),'')) ~ '\\.csv$' THEN 'CSV'
                 WHEN lower(coalesce((SELECT f.original_name FROM ops.file_object f WHERE f.id=r.source_file_id),
                     (SELECT u.original_name FROM quality.upload_file u WHERE u.generated_record_id=r.id AND u.deleted=false ORDER BY u.created_at LIMIT 1),'')) ~ '\\.pdf$' THEN 'PDF'
                 WHEN lower(coalesce((SELECT f.original_name FROM ops.file_object f WHERE f.id=r.source_file_id),
                     (SELECT u.original_name FROM quality.upload_file u WHERE u.generated_record_id=r.id AND u.deleted=false ORDER BY u.created_at LIMIT 1),'')) ~ '\\.(jpg|jpeg|png|tif|tiff)$' THEN 'IMAGE'
            END
            """;
    public PageResponse<RecordView> records(UUID org,String role,String type,UUID cat,String keyword,UUID projectId,String status,String format,int page,int size){
        return records(org,role,type,cat,keyword,projectId,status,format,page,size,
                QualityDataStore.DataScopeFilter.all());
    }
    @Override public PageResponse<RecordView> records(UUID org,String role,String type,UUID cat,String keyword,UUID projectId,String status,String format,int page,int size,
            QualityDataStore.DataScopeFilter scope){
        var like="%"+(keyword==null?"":keyword.trim())+"%";
        var where=" organization_id=? AND business_type=? AND deleted=false AND (?::uuid IS NULL OR category_id=?) AND (?::uuid IS NULL OR project_id=?) AND (?='' OR business_no ILIKE ? OR coalesce(display_name,'') ILIKE ? OR data_jsonb::text ILIKE ?) AND (?::text IS NULL OR data_jsonb->>'status'=?) AND (visibility='ALL' OR created_by=? OR ? IN ('ADMIN','SYSTEM_ADMIN') OR (?='QUALITY_MANAGER' AND visibility IN ('QUALITY','PROJECT')) OR (? LIKE 'RND%' AND visibility='RND') OR ?='DEPARTMENT')";
        if (format != null && !format.isBlank()) where += " AND (" + FORMAT_SQL + ") = ?";
        var args=new java.util.ArrayList<Object>(java.util.Arrays.asList(org,type,cat,cat,projectId,projectId,keyword==null?"":keyword.trim(),like,like,like,status,status,scope.actorId(),role,role,role,scope.type()));
        if (format != null && !format.isBlank()) args.add(format);
        where=appendScope(where,args,scope,org);
        var total=jdbc.queryForObject("SELECT count(*) FROM quality.data_record r WHERE"+where,Long.class,args.toArray());
        var pageArgs=new java.util.ArrayList<>(args);
        pageArgs.add(size);pageArgs.add((page-1)*size);
        var rows=jdbc.query("SELECT r.*,(SELECT name FROM quality.data_category c WHERE c.id=r.category_id) category_name,COALESCE((SELECT original_name FROM ops.file_object f WHERE f.id=r.source_file_id AND f.status <> 'DELETED'),(SELECT original_name FROM quality.upload_file u WHERE u.generated_record_id=r.id AND u.deleted=false ORDER BY u.created_at LIMIT 1)) source_file_name,"+WORKFLOW_STATUS_SQL+" FROM quality.data_record r WHERE"+where+" ORDER BY updated_at DESC LIMIT ? OFFSET ?",(rs,n)->record(rs),pageArgs.toArray());
        return new PageResponse<>(rows,page,size,total,(total+size-1)/size);
    }
    private String appendScope(String where,java.util.List<Object> args,QualityDataStore.DataScopeFilter scope,UUID org){
        switch (scope.type()) {
            case "ALL", "ORG" -> { }
            case "SELF", "CREATOR" -> { where += " AND r.created_by=?"; args.add(scope.actorId()); }
            case "DEPARTMENT" -> {
                where += " AND (r.created_by=? OR " + com.jsd.aird.iam.api.DepartmentScopeSql.includes(
                        "r.department_id", "r.organization_id", "?") + ")";
                args.add(scope.actorId());
                args.add(scope.actorId());
            }
            case "SELECTED", "PROJECT" -> {
                if (scope.targetIds().isEmpty()) { where += " AND r.created_by=?"; args.add(scope.actorId()); }
                else {
                    where += " AND (r.project_id IN (" + String.join(",",scope.targetIds().stream().map(id -> "?").toList()) + ") OR r.created_by=?)";
                    args.addAll(scope.targetIds());
                    args.add(scope.actorId());
                }
            }
            default -> where += " AND 1=0";
        }
        return where;
    }
    public Optional<RecordView> recordByBusinessNo(UUID org,String role,String type,String businessNo){
        var rows=jdbc.query("SELECT r.*,(SELECT name FROM quality.data_category c WHERE c.id=r.category_id) category_name,COALESCE((SELECT original_name FROM ops.file_object f WHERE f.id=r.source_file_id AND f.status <> 'DELETED'),(SELECT original_name FROM quality.upload_file u WHERE u.generated_record_id=r.id AND u.deleted=false ORDER BY u.created_at LIMIT 1)) source_file_name,"+WORKFLOW_STATUS_SQL+" FROM quality.data_record r WHERE r.organization_id=? AND r.business_type=? AND r.business_no=? AND r.deleted=false AND (r.visibility='ALL' OR r.created_by=? OR ? IN ('ADMIN','SYSTEM_ADMIN') OR (?='QUALITY_MANAGER' AND r.visibility IN ('QUALITY','PROJECT')) OR (? LIKE 'RND%' AND r.visibility='RND'))",(rs,n)->record(rs),org,type,businessNo,com.jsd.aird.shared.security.ActorContext.required().userId(),role,role,role);
        return rows.stream().findFirst();
    }
    public RecordView record(UUID org,UUID id){return record(org,"ADMIN",id);}
    public RecordView record(UUID org,String role,UUID id){var rows=jdbc.query("SELECT r.*,(SELECT name FROM quality.data_category c WHERE c.id=r.category_id) category_name,COALESCE((SELECT original_name FROM ops.file_object f WHERE f.id=r.source_file_id AND f.status <> 'DELETED'),(SELECT original_name FROM quality.upload_file u WHERE u.generated_record_id=r.id AND u.deleted=false ORDER BY u.created_at LIMIT 1)) source_file_name,"+WORKFLOW_STATUS_SQL+" FROM quality.data_record r WHERE r.organization_id=? AND r.id=? AND r.deleted=false AND (r.visibility='ALL' OR r.created_by=? OR ? IN ('ADMIN','SYSTEM_ADMIN') OR (?='QUALITY_MANAGER' AND r.visibility IN ('QUALITY','PROJECT')) OR (? LIKE 'RND%' AND r.visibility='RND'))",(rs,n)->record(rs),org,id,com.jsd.aird.shared.security.ActorContext.required().userId(),role,role,role);if(rows.isEmpty())throw new ApiException(ApiErrorCode.NOT_FOUND,"品管数据不存在");return rows.getFirst();}
    public List<VersionView> versions(UUID org,UUID recordId){return jdbc.query("SELECT v.*,coalesce(u.display_name,u.username,'未知用户') created_by_name FROM quality.data_record_version v LEFT JOIN iam.app_user u ON u.id=v.created_by WHERE v.organization_id=? AND v.record_id=? AND v.change_type='PUBLISH' ORDER BY v.version_no DESC",(rs,n)->version(rs),org,recordId);}
    public RecordView upsert(UUID org,UUID user,String type,UUID cat,UUID id,String no,JsonNode data,JsonNode workbookSnapshot,
                             UUID projectId,String projectName,UUID stageId,String stageName,UUID taskId,String taskName,long version){
        try {
            UUID recordId=id;
            if(id==null){
                recordId=UUID.randomUUID();
                jdbc.update("INSERT INTO quality.data_record(id,organization_id,business_type,category_id,business_no,data_jsonb,workbook_snapshot_jsonb,project_id,project_name,stage_id,stage_name,task_id,task_name,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        recordId,org,type,cat,no,pg(data),pgOrNull(workbookSnapshot),projectId,projectName,stageId,stageName,taskId,taskName,user,user);
            }else{
                record(org,id);
                if(jdbc.update("UPDATE quality.data_record SET category_id=?,business_no=?,data_jsonb=?,workbook_snapshot_jsonb=?,project_id=?,project_name=?,stage_id=?,stage_name=?,task_id=?,task_name=?,updated_by=?,lock_version=lock_version+1,updated_at=now() WHERE id=? AND organization_id=? AND lock_version=? AND deleted=false",
                        cat,no,pg(data),pgOrNull(workbookSnapshot),projectId,projectName,stageId,stageName,taskId,taskName,user,id,org,version)==0)
                    throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT,"品管数据已被其他用户修改");
            }
            return record(org,recordId);
        }catch(DuplicateKeyException e){throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"编号不能为空或重复");}
    }
    public RecordView rename(UUID org,UUID user,UUID id,String displayName,String businessNo,UUID projectId,String projectName,UUID stageId,String stageName,UUID taskId,String taskName,JsonNode dataPatch,long version){
        var before=record(org,id);
        String no=businessNo==null||businessNo.isBlank()?null:businessNo.trim();
        String patch=dataPatch!=null&&dataPatch.isObject()&&!dataPatch.isEmpty()?dataPatch.toString():null;
        try{
            int updated;
            if(patch==null){
                updated=jdbc.update("UPDATE quality.data_record SET display_name=?,business_no=coalesce(?,business_no),project_id=?,project_name=?,stage_id=?,stage_name=?,task_id=?,task_name=?,updated_by=?,lock_version=lock_version+1,updated_at=now() WHERE organization_id=? AND id=? AND lock_version=? AND deleted=false",displayName,no,projectId,projectName,stageId,stageName,taskId,taskName,user,org,id,version);
            }else{
                updated=jdbc.update("UPDATE quality.data_record SET display_name=?,business_no=coalesce(?,business_no),data_jsonb=coalesce(data_jsonb,'{}'::jsonb) || ?::jsonb,project_id=?,project_name=?,stage_id=?,stage_name=?,task_id=?,task_name=?,updated_by=?,lock_version=lock_version+1,updated_at=now() WHERE organization_id=? AND id=? AND lock_version=? AND deleted=false",displayName,no,patch,projectId,projectName,stageId,stageName,taskId,taskName,user,org,id,version);
            }
            if(updated==0) throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT,"品管数据已被其他用户修改");
            var saved=record(org,id);
            if("PUBLISHED".equals(before.workflowStatus())){
                var next=jdbc.queryForObject("SELECT coalesce(max(version_no),0)+1 FROM quality.data_record_version WHERE organization_id=? AND record_id=?",Integer.class,org,id);
                insertVersion(org,user,id,next,saved.businessNo(),saved.data(),saved.workbookSnapshot(),saved.lockVersion(),"PUBLISH");
                return record(org,id);
            }
            return saved;
        }catch(DuplicateKeyException e){
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"编号不能为空或重复");
        }
    }
    public void insertVersion(UUID org,UUID user,UUID recordId,int versionNo,String no,JsonNode data,JsonNode workbookSnapshot,long lockVersion,String changeType){jdbc.update("INSERT INTO quality.data_record_version(id,organization_id,record_id,version_no,business_no,data_jsonb,workbook_snapshot_jsonb,lock_version,change_type,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)",UUID.randomUUID(),org,recordId,versionNo,no,pg(data),pgOrNull(workbookSnapshot),lockVersion,changeType,user);}
    public void lockRecord(UUID org,UUID id){
        if(jdbc.query("SELECT id FROM quality.data_record WHERE organization_id=? AND id=? AND deleted=false FOR UPDATE",(rs,n)->rs.getObject(1,UUID.class),org,id).isEmpty())
            throw new ApiException(ApiErrorCode.NOT_FOUND,"品管数据不存在");
    }
    public void softDeleteOne(UUID org,UUID id,long expected){
        changed(jdbc.update("UPDATE quality.data_record SET deleted=true,lock_version=lock_version+1,updated_at=now() WHERE organization_id=? AND id=? AND deleted=false AND lock_version=?",org,id,expected));
    }
    public void moveOne(UUID org,UUID id,long expected,UUID cat){
        changed(jdbc.update("UPDATE quality.data_record SET category_id=?,lock_version=lock_version+1,updated_at=now() WHERE organization_id=? AND id=? AND lock_version=? AND deleted=false AND business_type=(SELECT business_type FROM quality.data_category WHERE organization_id=? AND id=?)",cat,org,id,expected,org,cat));
    }
    private static void changed(int count){if(count!=1)throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT,"品管数据已被其他用户修改");}
    public UUID insertDraft(UUID org,UUID user,String type,UUID cat,String no,JsonNode data,QualityDataService.UploadInput in,JsonNode workbookSnapshot){var id=UUID.randomUUID();jdbc.update("INSERT INTO quality.data_record(id,organization_id,business_type,category_id,business_no,data_jsonb,workbook_snapshot_jsonb,source_file_id,project_id,project_name,stage_id,stage_name,task_id,task_name,visibility,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",id,org,type,cat,no,pg(data),pgOrNull(workbookSnapshot),in.fileId(),in.projectId(),in.projectName(),in.stageId(),in.stageName(),in.taskId(),in.taskName(),in.visibility(),user,user);return id;}
    public VersionView publish(UUID org,UUID user,UUID id,long expected){
        // The CAS takes the parent row lock before allocating the publication number.
        changed(jdbc.update("""
            UPDATE quality.data_record SET
                data_jsonb=CASE WHEN business_type='coa' THEN jsonb_set(data_jsonb,'{status}',to_jsonb('已签发'::text),true) ELSE data_jsonb END,
                lock_version=lock_version+1,updated_by=?,updated_at=now()
            WHERE organization_id=? AND id=? AND deleted=false AND lock_version=?
            """,user,org,id,expected));
        var current=record(org,id);
        jdbc.update("DELETE FROM quality.data_record_version WHERE organization_id=? AND record_id=? AND change_type<>'PUBLISH'",org,id);
        var next=jdbc.queryForObject("SELECT coalesce(max(version_no),0)+1 FROM quality.data_record_version WHERE organization_id=? AND record_id=?",Integer.class,org,id);
        insertVersion(org,user,id,next,current.businessNo(),current.data(),current.workbookSnapshot(),current.lockVersion(),"PUBLISH");
        return versions(org,id).getFirst();
    }
    public RecordView createRevision(UUID org,UUID user,UUID id,long expected){
        changed(jdbc.update("""
            UPDATE quality.data_record r SET
                data_jsonb=CASE WHEN r.business_type='coa' AND r.data_jsonb->>'status' IN ('已签发','已归档')
                    THEN jsonb_set(r.data_jsonb,'{status}',to_jsonb('草稿'::text),true)
                    WHEN r.business_type='defect' AND r.data_jsonb->>'status'='已关闭'
                    THEN jsonb_set(r.data_jsonb,'{status}',to_jsonb('处理中'::text),true)
                    WHEN r.data_jsonb->>'status'='有效'
                    THEN jsonb_set(r.data_jsonb,'{status}',to_jsonb('修订中'::text),true)
                    ELSE r.data_jsonb END,
                lock_version=r.lock_version+1,updated_by=?,updated_at=now()
            WHERE r.organization_id=? AND r.id=? AND r.deleted=false AND r.lock_version=?
              AND EXISTS (SELECT 1 FROM quality.data_record_version v
                  WHERE v.organization_id=r.organization_id AND v.record_id=r.id
                    AND v.change_type='PUBLISH' AND v.lock_version=r.lock_version)
            """,user,org,id,expected));
        // A new revision must be reviewed even when its initial content is identical.
        jdbc.update("UPDATE ops.workspace_review SET resource_content_hash=null "
                + "WHERE organization_id=? AND resource_type='QUALITY_RECORD' AND resource_id=?",org,id);
        return record(org,id);
    }
    public UploadView insertUpload(UUID org,UUID user,UUID recordId,QualityDataService.UploadInput in){var id=UUID.randomUUID();jdbc.update("INSERT INTO quality.upload_file(id,organization_id,file_id,category_id,original_name,content_type,file_size,sha256,project_id,project_name,stage_id,stage_name,task_id,task_name,visibility,status,generated_record_id,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",id,org,in.fileId(),in.categoryId(),in.originalName(),in.contentType(),in.size(),in.sha256(),in.projectId(),in.projectName(),in.stageId(),in.stageName(),in.taskId(),in.taskName(),in.visibility(),"DRAFT_CREATED",recordId,user);return upload(org,id);}
    public Optional<UploadView> findUpload(UUID org,UUID id){var rows=jdbc.query("SELECT u.*,(SELECT name FROM quality.data_category c WHERE c.id=u.category_id) category_name FROM quality.upload_file u WHERE u.organization_id=? AND u.id=? AND u.deleted=false",(rs,n)->upload(rs),org,id);return rows.stream().findFirst();}
    public UploadView updateUploadStatus(UUID org,UUID id,String status,UUID generatedRecordId,String errorMessage){
        if(jdbc.update("UPDATE quality.upload_file SET status=?,generated_record_id=?,error_message=? WHERE organization_id=? AND id=? AND deleted=false",status,generatedRecordId,errorMessage,org,id)==0)throw new ApiException(ApiErrorCode.NOT_FOUND,"上传记录不存在");
        return findUpload(org,id).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"上传记录不存在"));
    }
    public Optional<String> findBusinessNoByField(UUID org,String type,String field,String value){if(value==null||value.isBlank()||!List.of("batchNumber","productName","chemicalName","fileName").contains(field))return Optional.empty();var rows=jdbc.query("SELECT business_no FROM quality.data_record WHERE organization_id=? AND business_type=? AND deleted=false AND data_jsonb ->> ? = ? ORDER BY updated_at DESC LIMIT 1",(rs,n)->rs.getString("business_no"),org,type,field,value.trim());return rows.stream().findFirst();}
    public PageResponse<UploadView> uploads(UUID org,UUID userId,String role,String keyword,String status,UUID projectId,int page,int size){
        return uploads(org,userId,role,keyword,status,projectId,page,size,com.jsd.aird.iam.api.RecordDataScope.all());
    }
    @Override public PageResponse<UploadView> uploads(UUID org,UUID userId,String role,String keyword,String status,UUID projectId,int page,int size,com.jsd.aird.iam.api.RecordDataScope scope){
        var q=keyword==null?"":keyword.trim();
        var like="%"+q+"%";
        var statusValue=status==null?"":status.trim();
        var where=" organization_id=? AND deleted=false AND (?='' OR original_name ILIKE ?) AND (?='' OR status=?) AND (?::uuid IS NULL OR project_id=?) AND (visibility='ALL' OR created_by=? OR ? IN ('ADMIN','SYSTEM_ADMIN') OR (?='QUALITY_MANAGER' AND visibility IN ('QUALITY','PROJECT')) OR (? LIKE 'RND%' AND visibility='RND') OR ?='DEPARTMENT')";
        var args=new java.util.ArrayList<Object>(java.util.Arrays.asList(org,q,like,statusValue,statusValue,projectId,projectId,userId,role,role,role,scope.type()));
        var scoped=new StringBuilder(where);
        if ("DEPARTMENT".equals(scope.type())) {
            scoped.append(" AND (u.created_by=? OR EXISTS (SELECT 1 FROM iam.app_user creator "
                    + "JOIN iam.app_user viewer ON viewer.id=? AND viewer.organization_id=creator.organization_id "
                    + "WHERE creator.id=u.created_by AND creator.organization_id=u.organization_id "
                    + "AND " + com.jsd.aird.iam.api.DepartmentScopeSql.includesDepartment(
                            "creator.department_id", "u.organization_id", "viewer.department_id") + "))");
            args.add(scope.actorId());
            args.add(scope.actorId());
        } else {
            scoped.append(scope.sqlCondition("u",args));
        }
        var total=jdbc.queryForObject("SELECT count(*) FROM quality.upload_file u WHERE"+scoped,Long.class,args.toArray());
        args.add(size);args.add((page-1)*size);
        var rows=jdbc.query("SELECT u.*,(SELECT name FROM quality.data_category c WHERE c.id=u.category_id) category_name FROM quality.upload_file u WHERE"+scoped+" ORDER BY u.created_at DESC LIMIT ? OFFSET ?",
                (rs,n)->upload(rs),args.toArray());
        return new PageResponse<>(rows,page,size,total,(total+size-1)/size);
    }
    public void deleteUpload(UUID org,UUID id){jdbc.update("UPDATE quality.upload_file SET deleted=true WHERE organization_id=? AND id=?",org,id);}
    private UploadView upload(UUID org,UUID id){return findUpload(org,id).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"上传记录不存在"));}
    private Category category(ResultSet r)throws java.sql.SQLException{return new Category(r.getObject("id",UUID.class),r.getString("business_type"),r.getString("name"),r.getString("description"),r.getBoolean("system_default"),r.getInt("sort_order"),r.getLong("record_count"));}
    private RecordView record(ResultSet r)throws java.sql.SQLException{
        var sourceFileName=r.getString("source_file_name");
        // display_name was added after the initial quality schema. Read it
        // defensively so an old database can still serve the list/detail APIs
        // until the additive migration is applied.
        var displayName=optionalColumn(r,"display_name");
        if(displayName==null||displayName.isBlank()) displayName=sourceFileName;
        return new RecordView(r.getObject("id",UUID.class),r.getString("business_type"),r.getObject("category_id",UUID.class),r.getString("category_name"),r.getString("business_no"),displayName,json(r.getString("data_jsonb")),r.getObject("source_file_id",UUID.class),sourceFileName,r.getObject("project_id",UUID.class),r.getString("project_name"),r.getObject("stage_id",UUID.class),r.getString("stage_name"),r.getObject("task_id",UUID.class),r.getString("task_name"),r.getString("visibility"),jsonNullable(r.getString("workbook_snapshot_jsonb")),r.getLong("lock_version"),r.getTimestamp("created_at").toInstant(),r.getTimestamp("updated_at").toInstant(),r.getString("workflow_status"));
    }
    private VersionView version(ResultSet r)throws java.sql.SQLException{return new VersionView(r.getObject("id",UUID.class),r.getObject("record_id",UUID.class),r.getInt("version_no"),r.getString("business_no"),json(r.getString("data_jsonb")),jsonNullable(r.getString("workbook_snapshot_jsonb")),r.getLong("lock_version"),r.getString("change_type"),r.getString("created_by_name"),r.getTimestamp("created_at").toInstant());}
    private UploadView upload(ResultSet r)throws java.sql.SQLException{return new UploadView(r.getObject("id",UUID.class),r.getObject("file_id",UUID.class),r.getObject("category_id",UUID.class),r.getString("category_name"),r.getString("original_name"),r.getString("content_type"),r.getLong("file_size"),r.getString("status"),r.getObject("generated_record_id",UUID.class),r.getObject("project_id",UUID.class),r.getString("project_name"),r.getObject("stage_id",UUID.class),r.getString("stage_name"),r.getObject("task_id",UUID.class),r.getString("task_name"),r.getString("visibility"),r.getString("error_message"),r.getTimestamp("created_at").toInstant());}
    private JsonNode json(String s){try{return mapper.readTree(s);}catch(Exception e){return mapper.createObjectNode();}}
    private JsonNode jsonNullable(String s){if(s==null||s.isBlank())return null;return json(s);}
    private String optionalColumn(ResultSet r,String column)throws java.sql.SQLException{
        var metadata=r.getMetaData();
        for(var i=1;i<=metadata.getColumnCount();i++){
            if(column.equalsIgnoreCase(metadata.getColumnLabel(i))||column.equalsIgnoreCase(metadata.getColumnName(i))) return r.getString(i);
        }
        return null;
    }
    private PGobject pg(JsonNode n){try{var p=new PGobject();p.setType("jsonb");p.setValue(n.toString());return p;}catch(Exception e){throw new IllegalStateException(e);}}
    private PGobject pgOrNull(JsonNode n){return n==null||n.isNull()?null:pg(n);}
}
