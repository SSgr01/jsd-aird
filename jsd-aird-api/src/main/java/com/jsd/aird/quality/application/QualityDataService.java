package com.jsd.aird.quality.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.jsd.aird.ops.application.port.FileStorageFacade;
import com.jsd.aird.ops.application.port.AuditLogFacade;
import com.jsd.aird.kb.api.DocumentParser;
import com.jsd.aird.kb.api.OcrMode;
import com.jsd.aird.kb.api.ImageDocumentParser;
import com.jsd.aird.quality.application.port.QualityDataStore;
import com.jsd.aird.shared.api.PageResponse;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import com.jsd.aird.shared.excel.WorkbookInstanceParser;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.io.ByteArrayInputStream;
import java.util.Locale;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

@Service
public class QualityDataService {
    @org.springframework.beans.factory.annotation.Autowired(required=false) private org.springframework.jdbc.core.JdbcTemplate userNames;
    @org.springframework.beans.factory.annotation.Autowired(required=false) private com.jsd.aird.ops.api.ProjectMaterialActivity materialActivity;
    @org.springframework.beans.factory.annotation.Autowired(required=false) private com.jsd.aird.tpl.api.WordDocumentParser wordDocumentParser;
    private final QualityDataStore repository;
    private final ObjectMapper objectMapper;
    private final FileStorageFacade storage;
    private final QualitySourceParser sourceParser;
    private final WorkbookInstanceParser workbookParser;
    private final ImageDocumentParser imageParser;
    private final AuditLogFacade audit;
    private final com.jsd.aird.iam.api.AuthorizationService authorization;
    public QualityDataService(QualityDataStore repository, ObjectMapper objectMapper,
                              FileStorageFacade storage, QualitySourceParser sourceParser,
                              WorkbookInstanceParser workbookParser,
                              ImageDocumentParser imageParser,
                              AuditLogFacade audit,com.jsd.aird.iam.api.AuthorizationService authorization) {
        this.repository = repository;
        this.objectMapper = objectMapper;
        this.storage = storage;
        this.sourceParser = sourceParser;
        this.workbookParser = workbookParser;
        this.imageParser = imageParser;
        this.audit = audit;
        this.authorization=authorization;
    }

    public List<QualityDataDefinitions.Type> definitions() { return QualityDataDefinitions.TYPES; }
    public List<QualityDataStore.Category> categories(String type) { var a=ActorContext.required(); requireType(type); repository.ensureUncategorizedCategory(a.organizationId(),type,a.userId()); var scope=authorization.resolveScope(new com.jsd.aird.iam.api.PermissionCheck(a.organizationId(),a.userId(),"quality.view.view","QUALITY",null,"READ")); var filter=scope.allowed() ? new QualityDataStore.DataScopeFilter(scope.scopeType(),a.userId(),scope.targetIds()) : new QualityDataStore.DataScopeFilter("SELECTED",a.userId(),Set.of()); return repository.categories(a.organizationId(),a.role(),type,filter); }
    public QualityDataStore.Category createCategory(String type,String name,String description) { var a=ActorContext.required(); requireType(type); var result=repository.createCategory(a.organizationId(),a.userId(),type,name.trim(),description==null?"":description.trim()); audit(a,"QUALITY_CATEGORY_CREATED","QUALITY_CATEGORY",result.id(),result.name()); return result; }
    @Transactional public QualityDataStore.Category updateCategory(UUID id,String name,String description,String revision) { var a=ActorContext.required(); repository.lockCategory(a.organizationId(),id); var current=repository.category(a.organizationId(),id);com.jsd.aird.shared.json.RevisionToken.require(revision,current.getRevision()); if(current.systemDefault())throw new ApiException(ApiErrorCode.BAD_REQUEST,"未分类不可修改"); var result=repository.updateCategory(a.organizationId(),id,name.trim(),description==null?"":description.trim()); audit(a,"QUALITY_CATEGORY_UPDATED","QUALITY_CATEGORY",id,result.name()); return result; }
    @Transactional public void deleteCategory(UUID id,String revision,UUID replacementCategoryId) {
        var a=ActorContext.required();
        repository.lockCategory(a.organizationId(),id);
        var category=repository.category(a.organizationId(),id);
        com.jsd.aird.shared.json.RevisionToken.require(revision,category.getRevision());
        if(category.systemDefault())throw new ApiException(ApiErrorCode.BAD_REQUEST,"未分类不可删除");
        var target=replacementCategoryId!=null?replacementCategoryId:repository.ensureUncategorizedCategory(a.organizationId(),category.businessType(),a.userId());
        repository.deleteCategory(a.organizationId(),id,target);
        audit(a,"QUALITY_CATEGORY_DELETED","QUALITY_CATEGORY",id,null);
    }
    public PageResponse<QualityDataStore.RecordView> records(String type,UUID categoryId,String keyword,UUID projectId,int page,int size) { return records(type,categoryId,keyword,projectId,null,page,size); }
    public PageResponse<QualityDataStore.RecordView> records(String type,UUID categoryId,String keyword,UUID projectId,String status,int page,int size) { return records(type,categoryId,keyword,projectId,status,null,page,size); }
    public PageResponse<QualityDataStore.RecordView> records(String type,UUID categoryId,String keyword,UUID projectId,String status,String format,int page,int size) { var a=ActorContext.required(); requireType(type); if(status!=null&&!status.isBlank()&&!"coa".equals(type))throw new ApiException(ApiErrorCode.VALIDATION_ERROR,"仅 COA 支持状态筛选"); var scope=authorization.resolveScope(new com.jsd.aird.iam.api.PermissionCheck(a.organizationId(),a.userId(),"quality.view.view","QUALITY",null,"READ")); if(!scope.allowed())throw new ApiException(ApiErrorCode.PERMISSION_DENIED,"当前用户没有品管数据查看权限"); return repository.records(a.organizationId(),a.role(),type,categoryId,keyword,projectId,status==null||status.isBlank()?null:status,format,Math.max(1,page),Math.min(100,Math.max(1,size)),new QualityDataStore.DataScopeFilter(scope.scopeType(),a.userId(),scope.targetIds())); }
    public QualityDataStore.RecordView recordByBusinessNo(String type,String businessNo) { var a=ActorContext.required(); requireType(type); var item=repository.recordByBusinessNo(a.organizationId(),a.role(),type,businessNo).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"品管数据不存在或不可见")); requireView(item.id()); return item; }
    public QualityDataStore.RecordView record(UUID id) { var a=ActorContext.required(); requireView(id); return repository.record(a.organizationId(), a.role(), id); }
    public JsonNode documentSnapshot(UUID id) {
        var record = record(id);
        if (!Set.of("coa", "defect", "manual", "msds", "label").contains(record.businessType()))
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "当前品管数据不是 Word 文档");
        if (record.workbookSnapshot() != null && "UNIVER_DOCS".equals(record.workbookSnapshot().path("editorMode").asText()))
            return record.workbookSnapshot();
        if (record.sourceFileId() == null || record.sourceFileName() == null || !record.sourceFileName().toLowerCase(Locale.ROOT).endsWith(".docx"))
            throw new ApiException(ApiErrorCode.NOT_FOUND, "该记录没有可读取的 DOCX 原文");
        if (wordDocumentParser == null) throw new ApiException(ApiErrorCode.INTERNAL_ERROR, "Word 文档解析服务不可用");
        var actor = ActorContext.required();
        try (var stored = storage.open(actor.organizationId(), record.sourceFileId())) {
            return wordDocumentParser.parse(stored.stream()).initialEditorSnapshot();
        } catch (Exception exception) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "Word 文档解析失败：" + exception.getMessage());
        }
    }
    private void requireView(UUID id) { var a=ActorContext.required(); authorization.require(new com.jsd.aird.iam.api.PermissionCheck(a.organizationId(),a.userId(),"quality.view.view","QUALITY",id,"READ")); }
    @Transactional public QualityDataStore.RecordView rename(UUID id, RenameCommand command) {
        var actor = ActorContext.required();
        if (command.displayName() == null || command.displayName().isBlank())
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "名称不能为空");
        requireEditable(lockVersion(id, command.lockVersion()));
        var result = repository.rename(actor.organizationId(), actor.userId(), id, command.displayName().trim(),
                command.businessNo(), command.projectId(), command.projectName(),
                command.stageId(), command.stageName(), command.taskId(), command.taskName(),
                command.data(), command.lockVersion());
        audit(actor, "QUALITY_RECORD_RENAMED", "QUALITY_RECORD", id, result.businessNo());
        return result;
    }
    public List<QualityDataStore.VersionView> versions(UUID id) { var a=ActorContext.required(); record(id); return repository.versions(a.organizationId(), id); }
    @Transactional public QualityDataStore.VersionView publishRecord(UUID id, long expectedVersion) {
        var actor = ActorContext.required();
        var current = lockVersion(id,expectedVersion);
        // 发布只生成版本快照，不阻止尚未补齐的业务字段；字段格式仍由草稿校验保证。
        validateDraft(requireType(current.businessType()), current.data());
        var result = repository.publish(actor.organizationId(), actor.userId(), id, expectedVersion);
        audit(actor, "QUALITY_RECORD_PUBLISHED", "QUALITY_RECORD", id, result.businessNo());
        return result;
    }
    @Transactional public QualityDataStore.RecordView createRevision(UUID id, long expectedVersion) {
        var actor = ActorContext.required();
        var current = lockVersion(id, expectedVersion);
        if (!"PUBLISHED".equals(current.workflowStatus()))
            throw new ApiException(ApiErrorCode.REVIEW_STATE_CONFLICT, "只有已发布的品管数据可以创建修订");
        var result = repository.createRevision(actor.organizationId(), actor.userId(), id, expectedVersion);
        audit(actor, "QUALITY_RECORD_REVISION_CREATED", "QUALITY_RECORD", id, result.businessNo());
        return result;
    }
    @Transactional public void deleteRecord(UUID id, long expectedVersion) {
        var actor = ActorContext.required();
        authorization.require(new com.jsd.aird.iam.api.PermissionCheck(actor.organizationId(),actor.userId(),"quality.delete","QUALITY",id,"WRITE"));
        var current = lockVersion(id,expectedVersion);
        requireEditable(current);
        if (isFinalized(current.data()))
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"正式质量记录不可物理删除，请先归档或走受控作废流程");
        repository.softDeleteOne(actor.organizationId(), id, expectedVersion);
        if(materialActivity!=null)materialActivity.record("DELETED","QUALITY_"+current.businessType().toUpperCase(java.util.Locale.ROOT),id,current.projectId(),current.displayName());
        audit(actor, "QUALITY_RECORD_DELETED", "QUALITY_RECORD", id, current.businessNo());
    }

    @Transactional public void deleteBatch(List<RecordVersion> targets){
        lockVersions(targets);
        for(var target:targets)deleteRecord(target.id(),target.lockVersion());
    }

    @Transactional public void saveBatch(String type, UUID categoryId, List<RecordInput> records, List<RecordVersion> deletes) {
        var a=ActorContext.required(); var def=requireType(type);
        var targets = new java.util.ArrayList<RecordVersion>();
        records.stream().filter(row->row.id()!=null).forEach(row->targets.add(new RecordVersion(row.id(),row.lockVersion())));
        if(deletes!=null)targets.addAll(deletes);
        lockVersions(targets);
        for (var row: records) {
            var current = row.id() == null ? null : repository.record(a.organizationId(), a.role(), row.id());
            if (current != null) requireEditable(current);
            if (current != null && !current.businessNo().equals(row.businessNo()))
                throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"正式品管编号不可通过普通编辑修改");
            if (current != null && isFinalized(current.data()) && repository.versions(a.organizationId(), row.id()).isEmpty()
                    && !current.data().equals(row.data()))
                throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"正式质量记录已生效，请通过修订流程修改");
            validateDraft(def,row.data());
            repository.upsert(a.organizationId(),a.userId(),type,categoryId,row.id(),row.businessNo(),row.data(),row.workbookSnapshot(),
                    row.projectId(),row.projectName(),row.stageId(),row.stageName(),row.taskId(),row.taskName(),row.lockVersion());
        }
        if(deletes!=null)for(var target:deletes){
            authorization.require(new com.jsd.aird.iam.api.PermissionCheck(a.organizationId(),a.userId(),"quality.delete","QUALITY",target.id(),"WRITE"));
            var current=repository.record(a.organizationId(),a.role(),target.id());
            requireEditable(current);
            if(isFinalized(current.data()))throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"正式质量记录不可删除");
            repository.softDeleteOne(a.organizationId(),target.id(),target.lockVersion());
            if(materialActivity!=null)materialActivity.record("DELETED","QUALITY_"+current.businessType().toUpperCase(java.util.Locale.ROOT),target.id(),current.projectId(),current.displayName());
        }
        var detail = JsonNodeFactory.instance.objectNode().put("recordCount", records == null ? 0 : records.size());
        var auditId = records == null ? categoryId : records.stream().map(RecordInput::id).filter(java.util.Objects::nonNull).findFirst().orElse(categoryId);
        if (auditId != null) audit(a, "QUALITY_RECORD_SAVED", "QUALITY_RECORD", auditId, type, detail);
    }

    @Transactional public void move(List<RecordVersion> records,UUID categoryId) {
        var actor = ActorContext.required();
        var category=repository.category(actor.organizationId(), categoryId);
        lockVersions(records);
        for(var target:records){
            var current=repository.record(actor.organizationId(),actor.role(),target.id());
            requireEditable(current);
            if(!category.businessType().equals(current.businessType()))throw new ApiException(ApiErrorCode.VALIDATION_ERROR,"目标分类与数据类型不匹配");
            repository.moveOne(actor.organizationId(),target.id(),target.lockVersion(),categoryId);
        }
        if (categoryId != null) audit(actor, "QUALITY_RECORD_MOVED", "QUALITY_RECORD", categoryId, "批量移动",
                JsonNodeFactory.instance.objectNode().put("recordCount", records == null ? 0 : records.size()));
    }

    @Transactional public QualityDataStore.RecordView createDefectFromRecord(UUID recordId) {
        var actor = ActorContext.required();
        var source = repository.record(actor.organizationId(), actor.role(), recordId);
        if (!"record".equals(source.businessType()) || !"不合格".equals(source.data().path("judgement").asText()))
            throw new ApiException(ApiErrorCode.BAD_REQUEST,"只有判定为不合格的测试记录才能生成不良报告");
        var category = repository.categories(actor.organizationId(), "defect").stream().findFirst()
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND,"未维护不良报告单分类"));
        var data = objectMapper.createObjectNode();
        var no = "NG-" + Long.toString(System.currentTimeMillis(), 36).toUpperCase();
        data.put("defectNo", no);
        data.put("occurDate", source.data().path("testDate").asText(LocalDate.now().toString()));
        data.put("source", "测试记录：" + source.businessNo());
        data.put("sourceRecordNo", source.businessNo());
        data.put("productName", source.data().path("productName").asText(""));
        data.put("batchNumber", source.data().path("batchNumber").asText(""));
        data.put("phenomenon", source.data().path("testResult").asText("检测结果不合格"));
        data.put("quantity", "1");
        data.put("owner", actor.username());
        data.put("status", "待处理");
        validateDraft(requireType("defect"), data);
        var result = repository.upsert(actor.organizationId(), actor.userId(), "defect", category.id(), null,
                no, data, null, null, null, null, null, null, null, 0);
        audit(actor, "QUALITY_DEFECT_CREATED", "QUALITY_RECORD", result.id(), no);
        return result;
    }

    @Transactional public QualityDataStore.UploadView upload(UploadInput input) {
        var a=ActorContext.required();
        var category=repository.category(a.organizationId(),input.categoryId()); var def=requireType(category.businessType());
        validateVisibility(input);
        var no=def.prefix()+"-"+Long.toString(System.currentTimeMillis(),36).toUpperCase();
        var data=objectMapper.createObjectNode(); data.put(QualityDataDefinitions.idKey(def.id()),no); data.put("sourceFile",input.originalName());
        var title=input.originalName().replaceFirst("\\.[^.]+$","");
        if ("standard".equals(def.id())) { data.put("fileName",title);data.put("fileType",sourceFileType(input));data.put("author",uploaderName(a.organizationId(),a.userId(),a.username()));data.put("effectiveDate",LocalDate.now().toString());data.put("version","V0.1"); }
        if ("record".equals(def.id())) { data.put("testDate",LocalDate.now().toString());data.put("productName",title);data.put("batchNumber","");data.put("testItem","待解析");data.put("testResult","待解析");data.put("judgement","待判定");data.put("tester",a.username()); }
        String parseError = null;
        JsonNode workbookSnapshot = null;
        try (var stored = storage.open(a.organizationId(), input.fileId())) {
            var bytes = stored.stream().readAllBytes();
            var replay = new FileStorageFacade.StoredFile(stored.fileId(), stored.originalName(),
                    stored.contentType(), bytes.length, stored.sha256(), new ByteArrayInputStream(bytes));
            try (replay) {
                sourceParser.parse(def, data, replay);
            }
            if (isXlsx(input.originalName())) {
                workbookSnapshot = workbookParser.parseInstance(new ByteArrayInputStream(bytes)).snapshot();
            } else if (isWordDocument(def.id(), input.originalName()) && wordDocumentParser != null) {
                workbookSnapshot = wordDocumentParser.parse(new ByteArrayInputStream(bytes)).initialEditorSnapshot();
            } else if (isImage(input.originalName(), input.contentType())) {
                applyImageOcr(def, data, input, bytes);
            }
        } catch (Exception e) {
            parseError = e.getMessage() == null || e.getMessage().isBlank()
                    ? "品管文件解析失败" : e.getMessage();
        }
        if (parseError != null) {
            var failedUpload = repository.insertUpload(a.organizationId(), a.userId(), null, input);
            storage.activate(input.fileId());
            var result = repository.updateUploadStatus(a.organizationId(), failedUpload.id(), "FAILED", null,
                    parseError.substring(0, Math.min(1000, parseError.length())));
            audit(a, "QUALITY_UPLOAD_CREATED", "QUALITY_UPLOAD", result.id(), input.originalName());
            return result;
        }
        attachKnownRelations(a.organizationId(), def, data);
        var recordId=repository.insertDraft(a.organizationId(),a.userId(),def.id(),category.id(),no,data,input,workbookSnapshot);
        var upload = repository.insertUpload(a.organizationId(),a.userId(),recordId,input);
        storage.activate(input.fileId());
        audit(a, "QUALITY_UPLOAD_CREATED", "QUALITY_UPLOAD", upload.id(), input.originalName());
        return upload;
    }

    private void attachKnownRelations(UUID organizationId, QualityDataDefinitions.Type def, ObjectNode data) {
        if ("coa".equals(def.id())) {
            repository.findBusinessNoByField(organizationId, "record", "batchNumber", data.path("batchNumber").asText(""))
                    .ifPresent(no -> data.put("internalRecordNo", no));
        } else if ("record".equals(def.id())) {
            repository.findBusinessNoByField(organizationId, "standard", "fileName", data.path("productName").asText(""))
                    .ifPresent(no -> data.put("standardNo", no));
        } else if ("msds".equals(def.id())) {
            repository.findBusinessNoByField(organizationId, "manual", "productName", data.path("chemicalName").asText(""))
                    .ifPresent(no -> data.put("relatedManualNo", no));
        } else if ("label".equals(def.id())) {
            repository.findBusinessNoByField(organizationId, "msds", "chemicalName", data.path("productName").asText(""))
                    .ifPresent(no -> data.put("relatedMsdsNo", no));
        }
    }

    public PageResponse<QualityDataStore.UploadView> uploads(String keyword,String status,UUID projectId,int page,int size) {
        var a=ActorContext.required();
        var resolved=authorization.resolveScope(new com.jsd.aird.iam.api.PermissionCheck(a.organizationId(),a.userId(),"quality.upload.view","QUALITY_UPLOAD",null,"READ"));
        if(!resolved.allowed())throw new ApiException(ApiErrorCode.PERMISSION_DENIED,"当前用户没有品管上传查看权限");
        var scopeType = "SELECTED".equals(resolved.scopeType()) && resolved.targetIds().isEmpty()
                ? "CREATOR" : resolved.scopeType();
        return repository.uploads(a.organizationId(),a.userId(),a.role(),keyword,status,projectId,Math.max(1,page),Math.min(100,Math.max(1,size)),
                new com.jsd.aird.iam.api.RecordDataScope(scopeType,a.userId(),resolved.targetIds()));
    }

    @Transactional public void deleteUpload(UUID id) { var a=ActorContext.required(); var current=repository.findUpload(a.organizationId(),id).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"上传记录不存在")); repository.deleteUpload(a.organizationId(),id); if(materialActivity!=null)materialActivity.record("DELETED","QUALITY_UPLOAD",id,current.projectId(),current.originalName()); audit(a,"QUALITY_UPLOAD_DELETED","QUALITY_UPLOAD",id,null); }

    /** Re-runs source parsing for an existing upload without creating a second upload row. */
    public QualityDataStore.UploadView retryUpload(UUID id) {
        var actor = ActorContext.required();
        var current = repository.findUpload(actor.organizationId(), id)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "上传记录不存在"));
        var category = repository.category(actor.organizationId(), current.categoryId());
        var definition = requireType(category.businessType());
        var input = new UploadInput(current.fileId(), current.categoryId(), current.originalName(),
                current.contentType(), current.size(), null, current.projectId(), current.projectName(),
                current.stageId(), current.stageName(), current.taskId(), current.taskName(), current.visibility());
        var existingRecordId = current.generatedRecordId();
        var businessNo = existingRecordId == null
                ? definition.prefix() + "-" + Long.toString(System.currentTimeMillis(), 36).toUpperCase()
                : repository.record(actor.organizationId(), existingRecordId).businessNo();
        repository.updateUploadStatus(actor.organizationId(), id, "PARSING", existingRecordId, null);
        try {
            var data = initialUploadData(definition, input, uploaderName(actor.organizationId(), actor.userId(), actor.username()), businessNo);
            JsonNode workbookSnapshot = null;
            try (var stored = storage.open(actor.organizationId(), input.fileId())) {
                var bytes = stored.stream().readAllBytes();
                var replay = new FileStorageFacade.StoredFile(stored.fileId(), stored.originalName(),
                        stored.contentType(), bytes.length, stored.sha256(), new ByteArrayInputStream(bytes));
                try (replay) {
                    sourceParser.parse(definition, data, replay);
                }
                if (isXlsx(input.originalName())) {
                    workbookSnapshot = workbookParser.parseInstance(new ByteArrayInputStream(bytes)).snapshot();
                } else if (isWordDocument(definition.id(), input.originalName()) && wordDocumentParser != null) {
                    workbookSnapshot = wordDocumentParser.parse(new ByteArrayInputStream(bytes)).initialEditorSnapshot();
                } else if (isImage(input.originalName(), input.contentType())) {
                    applyImageOcr(definition, data, input, bytes);
                }
            }
            attachKnownRelations(actor.organizationId(), definition, data);
            if (existingRecordId == null) {
                existingRecordId = repository.insertDraft(actor.organizationId(), actor.userId(), definition.id(),
                        input.categoryId(), businessNo, data, input, workbookSnapshot);
            } else {
                var currentRecord = repository.record(actor.organizationId(), existingRecordId);
                requireEditable(currentRecord);
                repository.upsert(actor.organizationId(), actor.userId(), definition.id(), input.categoryId(),
                        existingRecordId, businessNo, data, workbookSnapshot,
                        currentRecord.projectId(), currentRecord.projectName(), currentRecord.stageId(), currentRecord.stageName(),
                        currentRecord.taskId(), currentRecord.taskName(), currentRecord.lockVersion());
            }
            storage.activate(input.fileId());
            var result = repository.updateUploadStatus(actor.organizationId(), id, "DRAFT_CREATED", existingRecordId, null);
            audit(actor, "QUALITY_UPLOAD_RETRIED", "QUALITY_UPLOAD", id, input.originalName());
            return result;
        } catch (Exception exception) {
            var message = exception.getMessage() == null || exception.getMessage().isBlank()
                    ? "品管文件解析失败" : exception.getMessage();
            repository.updateUploadStatus(actor.organizationId(), id, "FAILED", existingRecordId,
                    message.substring(0, Math.min(1000, message.length())));
            if (exception instanceof ApiException apiException) throw apiException;
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "品管文件解析失败：" + message);
        }
    }

    private ObjectNode initialUploadData(QualityDataDefinitions.Type definition, UploadInput input,
                                         String username, String businessNo) {
        var data = objectMapper.createObjectNode();
        data.put(QualityDataDefinitions.idKey(definition.id()), businessNo);
        data.put("sourceFile", input.originalName());
        var title = input.originalName().replaceFirst("\\.[^.]+$", "");
        if ("standard".equals(definition.id())) {
            data.put("fileName", title);
            data.put("fileType", sourceFileType(input));
            data.put("author", username);
            data.put("effectiveDate", LocalDate.now().toString());
            data.put("version", "V0.1");
        }
        if ("record".equals(definition.id())) {
            data.put("testDate", LocalDate.now().toString());
            data.put("productName", title);
            data.put("batchNumber", "");
            data.put("testItem", "待解析");
            data.put("testResult", "待解析");
            data.put("judgement", "待判定");
            data.put("tester", username);
        }
        return data;
    }

    private String uploaderName(UUID organizationId, UUID userId, String username) {
        if (userNames == null) return username;
        return userNames.query("SELECT COALESCE(NULLIF(BTRIM(display_name), ''), username) FROM iam.app_user WHERE organization_id=? AND id=?",
                rs -> rs.next() ? rs.getString(1) : username, organizationId, userId);
    }

    private void audit(com.jsd.aird.shared.security.Actor actor, String action, String type, UUID id, String name) {
        audit(actor, action, type, id, name, JsonNodeFactory.instance.objectNode());
    }
    private void audit(com.jsd.aird.shared.security.Actor actor, String action, String type, UUID id, String name, JsonNode detail) {
        if (audit == null) return;
        var payload = detail == null || !detail.isObject()
                ? JsonNodeFactory.instance.objectNode() : (ObjectNode) detail.deepCopy();
        if (name != null && !name.isBlank()) payload.put("objectName", name);
        audit.append(actor.organizationId(), actor.userId(), action, type, id, payload);
    }

    private QualityDataDefinitions.Type requireType(String type) { var d=QualityDataDefinitions.BY_ID.get(type); if(d==null) throw new ApiException(ApiErrorCode.BAD_REQUEST,"未知品管数据类型"); return d; }
    private void validateVisibility(UploadInput input) {
        if(!java.util.Set.of("ALL","RND","QUALITY","PROJECT").contains(input.visibility())) throw new ApiException(ApiErrorCode.BAD_REQUEST,"权限类型不合法");
        if("PROJECT".equals(input.visibility()) && input.projectId() == null) throw new ApiException(ApiErrorCode.BAD_REQUEST,"项目组可见必须先关联项目");
    }
    private String sourceFileType(UploadInput input) {
        var name = input.originalName() == null ? "" : input.originalName().toLowerCase(Locale.ROOT);
        if (name.endsWith(".docx") || name.endsWith(".doc")) return "Word";
        if (name.endsWith(".xls") || name.endsWith(".xlsx")) return "Excel";
        if (name.endsWith(".csv")) return "CSV";
        if (name.endsWith(".pdf")) return "PDF";
        if (name.matches(".*\\.(jpg|jpeg|png|tif|tiff)$")) return "图片";
        return "文件";
    }
    private boolean isXlsx(String name) {
        return name != null && name.toLowerCase(Locale.ROOT).endsWith(".xlsx");
    }
    private boolean isWordDocument(String type, String name) {
        return Set.of("coa", "defect", "manual", "msds", "label").contains(type)
                && name != null && name.toLowerCase(Locale.ROOT).endsWith(".docx");
    }
    private boolean isImage(String name, String contentType) {
        var lowerName = name == null ? "" : name.toLowerCase(Locale.ROOT);
        var lowerType = contentType == null ? "" : contentType.toLowerCase(Locale.ROOT);
        return lowerType.startsWith("image/") || lowerName.matches(".*\\.(jpg|jpeg|png|gif|webp|bmp|tif|tiff)$");
    }
    private void applyImageOcr(QualityDataDefinitions.Type type, ObjectNode data,
                               UploadInput input, byte[] bytes) {
        if (!imageParser.isConfigured()) {
            data.put("ocrStatus", "REVIEW_REQUIRED");
            data.put("ocrMessage", imageParser.unavailableReason());
            data.put("parseStatus", "待人工补齐");
            return;
        }
        DocumentParser.ParsedDocument parsed;
        try {
            var actor = ActorContext.required();
            parsed = imageParser.parse(new ByteArrayInputStream(bytes), input.originalName(),
                    new DocumentParser.ParseContext(actor.organizationId(), actor.userId(), input.fileId(),
                            input.contentType(), bytes.length, OcrMode.ON, false));
        } catch (RuntimeException exception) {
            data.put("ocrStatus", "FAILED");
            data.put("ocrMessage", exception.getMessage() == null || exception.getMessage().isBlank()
                    ? "MinerU 图片解析失败，请人工录入" : exception.getMessage());
            data.put("parseStatus", "待人工补齐");
            return;
        }
        var text = parsed.blocks().stream()
                .map(DocumentParser.TextBlock::content)
                .filter(item -> item != null && !item.isBlank())
                .reduce((left, right) -> left + "\n" + right).orElse("");
        applyOcrLabeledText(type, data, text);
        var result = objectMapper.createObjectNode()
                .put("format", "OCR_IMPORT")
                .put("ocrStatus", "REVIEW_REQUIRED")
                .put("parserVersion", parsed.parserVersion() == null ? "ocr" : parsed.parserVersion())
                .put("recognizedBlockCount", parsed.blocks().size());
        result.set("textBlocks", objectMapper.valueToTree(parsed.blocks()));
        data.set("ocrResult", result);
        data.put("ocrStatus", "REVIEW_REQUIRED");
        data.put("parseStatus", hasStructuredValue(type, data) ? "已解析" : "待人工补齐");
    }
    private void applyOcrLabeledText(QualityDataDefinitions.Type type, ObjectNode data, String text) {
        if (text == null || text.isBlank()) return;
        var normalized = text.replace('\u00a0', ' ').replace('\r', '\n');
        for (var field : type.fields()) {
            for (var label : List.of(field.label(), field.key())) {
                var pattern = Pattern.compile("(?is)(?:^|[\\n;；])\\s*" + Pattern.quote(label)
                        + "\\s*[:：=]\\s*([^\\n;；]{1,300})");
                var match = pattern.matcher(normalized);
                if (match.find() && !match.group(1).trim().isBlank()) {
                    data.put(field.key(), match.group(1).trim());
                    break;
                }
            }
        }
    }
    private boolean hasStructuredValue(QualityDataDefinitions.Type type, ObjectNode data) {
        return type.fields().stream().anyMatch(field -> {
            var value = data.path(field.key()).asText("").trim();
            return !value.isBlank() && !"待解析".equals(value) && !"待判定".equals(value);
        });
    }
    private void validateDraft(QualityDataDefinitions.Type def, JsonNode data) {
        if(data==null||!data.isObject()) throw new ApiException(ApiErrorCode.BAD_REQUEST,"数据内容不能为空");
        for(var f:def.fields()) {
            var value=data.path(f.key()).asText("").trim();
            if("date".equals(f.kind())&&!value.isEmpty()) try { LocalDate.parse(value); } catch(Exception e){ throw new ApiException(ApiErrorCode.BAD_REQUEST,f.label()+"日期格式不正确"); }
            if("number".equals(f.kind())&&!value.isEmpty()) try { if(Double.parseDouble(value)<0) throw new Exception(); } catch(Exception e){ throw new ApiException(ApiErrorCode.BAD_REQUEST,f.label()+"必须为非负数"); }
            if(!f.options().isEmpty()&&!value.isEmpty()&&!f.options().contains(value)) throw new ApiException(ApiErrorCode.BAD_REQUEST,f.label()+"选项无效");
        }
        if ("defect".equals(def.id()) && "已关闭".equals(data.path("status").asText())) {
            if (data.path("cause").asText("").trim().isEmpty())
                throw new ApiException(ApiErrorCode.BAD_REQUEST,"关闭不良单前必须填写原因分析");
            if (data.path("correctiveAction").asText("").trim().isEmpty())
                throw new ApiException(ApiErrorCode.BAD_REQUEST,"关闭不良单前必须填写纠正措施");
        }
    }
    private QualityDataStore.RecordView lockVersion(UUID id,long expected){
        var actor=ActorContext.required();
        requireView(id);
        if(expected<0)throw new ApiException(ApiErrorCode.VALIDATION_ERROR,"数据版本不能为空或负数");
        repository.lockRecord(actor.organizationId(),id);
        var current=repository.record(actor.organizationId(),actor.role(),id);
        if(current.lockVersion()!=expected)throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT,"品管数据已被其他用户修改");
        return current;
    }
    private void lockVersions(List<RecordVersion> targets){
        if(targets==null)return;
        if(targets.stream().map(RecordVersion::id).distinct().count()!=targets.size())throw new ApiException(ApiErrorCode.VALIDATION_ERROR,"批量数据重复");
        targets.stream().sorted(java.util.Comparator.comparing(RecordVersion::id)).forEach(target->lockVersion(target.id(),target.lockVersion()));
    }
    public record RecordVersion(@jakarta.validation.constraints.NotNull UUID id,
            @jakarta.validation.constraints.NotNull @jakarta.validation.constraints.PositiveOrZero Long lockVersion) {}
    private boolean isFinalized(JsonNode data) {
        var status = data == null ? "" : data.path("status").asText("").trim();
        return Set.of("已签发", "有效", "已关闭", "已归档").contains(status);
    }
    private void requireEditable(QualityDataStore.RecordView record) {
        if ("SUBMITTED".equals(record.workflowStatus()) || "APPROVED".equals(record.workflowStatus()))
            throw new ApiException(ApiErrorCode.REVIEW_STATE_CONFLICT, "当前品管数据已锁定，请创建修订后修改");
    }
    public record RecordInput(UUID id,String businessNo,JsonNode data,JsonNode workbookSnapshot,
                              UUID projectId,String projectName,UUID stageId,String stageName,
                              UUID taskId,String taskName,long lockVersion) {}
    public record UploadInput(UUID fileId,UUID categoryId,String originalName,String contentType,long size,String sha256,UUID projectId,String projectName,UUID stageId,String stageName,UUID taskId,String taskName,String visibility) {}
    public record RenameCommand(long lockVersion, String displayName, String businessNo, JsonNode data,
                                UUID projectId, String projectName,
                                UUID stageId, String stageName, UUID taskId, String taskName) {}
}
