package com.jsd.aird.rnd.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.ops.application.port.AuditLogFacade;
import com.jsd.aird.ops.application.port.FileStorageFacade;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.rnd.application.port.ExperimentRepository;
import com.jsd.aird.rnd.application.port.ResearchTestRepository;
import com.jsd.aird.rnd.domain.ResearchTestModels.*;
import com.jsd.aird.shared.api.PageResponse;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import com.jsd.aird.tpl.api.TemplateFormat;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

@Service
public class ResearchTestService {
    @org.springframework.beans.factory.annotation.Autowired(required=false) private com.jsd.aird.ops.api.ProjectMaterialActivity materialActivity;
    private static final long MAX_FILE_SIZE=100L*1024*1024;
    private final ResearchTestRepository repository;private final FileStorageFacade files;
    private final ExperimentImportService sourceParser;
    private final AuditLogFacade audit;
    private final AuthorizationService authorization;
    public ResearchTestService(ResearchTestRepository repository,FileStorageFacade files){this(repository,files,null,null);}
    public ResearchTestService(ResearchTestRepository repository,FileStorageFacade files,ExperimentImportService sourceParser,AuditLogFacade audit){this(repository,files,sourceParser,audit,null);}
    @Autowired public ResearchTestService(ResearchTestRepository repository,FileStorageFacade files,ExperimentImportService sourceParser,AuditLogFacade audit,AuthorizationService authorization){this.repository=repository;this.files=files;this.sourceParser=sourceParser;this.audit=audit;this.authorization=authorization;}
    public PageResponse<Summary> search(Type type,String keyword,String category,String status,String owner,UUID projectId,String format,LocalDate from,LocalDate to,int page,int size){var a=ActorContext.required();var scope=scope(type);return repository.search(a.organizationId(),new ResearchTestRepository.Search(type,keyword,category,status,owner,projectId,format,from,to,Math.max(1,page),Math.min(100,Math.max(1,size)),scope));}
    private ExperimentRepository.DataScopeFilter scope(Type type){return scope(type,false);}
    private ExperimentRepository.DataScopeFilter scope(Type type,boolean upload){
        if(authorization==null)return ExperimentRepository.DataScopeFilter.all();
        var a=ActorContext.required();
        var code=upload?(type==Type.REPORT?"research-test.report.upload.view":"research-test.standard.upload.view")
                :(type==Type.REPORT?"research-test.report.view.view":"research-test.standard.view");
        var resolved=authorization.resolveScope(new PermissionCheck(a.organizationId(),a.userId(),code,upload?"RESEARCH_TEST_UPLOAD":"RESEARCH_TEST",null,"READ"));
        if(!resolved.allowed())throw new ApiException(ApiErrorCode.PERMISSION_DENIED,"当前用户没有研发测试查看权限");
        return new ExperimentRepository.DataScopeFilter(resolved.scopeType(),a.userId(),resolved.targetIds());
    }
    public Detail detail(UUID id){var a=ActorContext.required();var item=repository.detail(a.organizationId(),id).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"研发测试记录不存在"));if(authorization!=null){var code=item.summary().recordType()==Type.REPORT?"research-test.report.view.view":"research-test.standard.view";authorization.require(new PermissionCheck(a.organizationId(),a.userId(),code,"RESEARCH_TEST",id,"READ"));}return item;}
    public String nextReportNumber(){ActorContext.required();return repository.nextReportNumber();}
    public String nextStandardNumber(){var a=ActorContext.required();return repository.nextStandardNumber(a.organizationId());}
    public Detail create(CreateCommand c){
        var a=ActorContext.required();
        validateCreate(c);
        var editModel=importedEditModel(a.organizationId(),c);
        var detail=repository.create(new ResearchTestRepository.Create(a.organizationId(),a.userId(),a.username(),c.type(),c.businessNo(),c.name(),c.category(),c.scope(),blank(c.ownerName())?a.username():c.ownerName(),c.date()==null?LocalDate.now():c.date(),upper(c.format()),upper(c.sourceType()),blank(c.visibility())?"ALL":upper(c.visibility()),c.projectId(),c.stageId(),c.taskId(),c.sourceFileId(),c.templateVersionId(),c.templateHash(),c.templateSnapshot(),editModel,c.memberSnapshot(),c.effectiveFrom(),c.effectiveTo()));
        if(c.sourceFileId()!=null&&"IMPORT".equalsIgnoreCase(c.sourceType()))files.activate(c.sourceFileId());
        audit(a, "RESEARCH_TEST_CREATED", "RESEARCH_TEST", detail.summary().id(), detail.summary().name());
        return detail;
    }
    public Detail save(UUID id,ResearchTestRepository.Draft d){detail(id);var a=ActorContext.required();if(blank(d.businessNo())||blank(d.name()))invalid("编号和名称不能为空");validateDates(d.effectiveFrom(),d.effectiveTo());var result=repository.save(a.organizationId(),id,d,a.userId(),a.username());audit(a,"RESEARCH_TEST_SAVED","RESEARCH_TEST",id,result.summary().name());return result;}
    public Detail saveReview(UUID id,ResearchTestRepository.Draft d){var item=detail(id);var a=ActorContext.required();if(authorization!=null){var code=item.summary().recordType()==Type.REPORT?"research-test.report.view.approve":"research-test.standard.approve";authorization.require(new PermissionCheck(a.organizationId(),a.userId(),code,"RESEARCH_TEST",id,"WRITE"));}if(blank(d.businessNo())||blank(d.name()))invalid("编号和名称不能为空");validateDates(d.effectiveFrom(),d.effectiveTo());var result=repository.saveReviewDraft(a.organizationId(),id,d,a.userId(),a.username());audit(a,"RESEARCH_TEST_REVIEW_SAVED","RESEARCH_TEST",id,result.summary().name());return result;}
    public Detail rename(UUID id, RenameCommand c){
        var a=ActorContext.required();
        detail(id);
        if (blank(c.name())) invalid("名称不能为空");
        var current=repository.detail(a.organizationId(), id).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"研发测试记录不存在"));
        if (current.summary().recordType()==Type.REPORT && blank(c.businessNo())) invalid("报告编号不能为空");
        if (current.summary().recordType()==Type.REPORT && blank(c.ownerName())) invalid("负责人不能为空");
        if (current.summary().recordType()==Type.REPORT && c.date()==null) invalid("日期不能为空");
        if (current.summary().recordType()==Type.STANDARD && blank(c.businessNo())) invalid("标准编号不能为空");
        if (current.summary().recordType()==Type.STANDARD && blank(c.category())) invalid("标准类别不能为空");
        if (current.summary().recordType()==Type.STANDARD && c.effectiveFrom()==null) invalid("生效日期不能为空");
        if (current.summary().recordType()==Type.STANDARD) validateDates(c.effectiveFrom(), c.effectiveTo());
        var result = repository.rename(a.organizationId(), id, c.name().trim(), blank(c.businessNo())?null:c.businessNo().trim(),
                blank(c.ownerName())?null:c.ownerName().trim(), c.date(),
                blank(c.category())?null:c.category().trim(), c.scope()==null?null:c.scope().trim(), c.effectiveFrom(), c.effectiveTo(),
                c.projectId(), c.stageId(), c.taskId(),
                c.revision(), a.userId(), a.username());
        audit(a,"RESEARCH_TEST_RENAMED","RESEARCH_TEST",id,result.summary().name());
        return result;
    }
    public Detail transition(UUID id,long revision,Status status,String comment){detail(id);var a=ActorContext.required();var result=repository.transition(a.organizationId(),id,revision,status,comment,a.userId(),a.username());audit(a,"RESEARCH_TEST_STATUS_CHANGED","RESEARCH_TEST",id,result.summary().name());return result;}
    public Detail revision(UUID id,long revision,String reason){detail(id);var a=ActorContext.required();var result=repository.createRevision(a.organizationId(),id,revision,reason,a.userId(),a.username());audit(a,"RESEARCH_TEST_REVISION_CREATED","RESEARCH_TEST",id,result.summary().name());return result;}
    public Detail copy(UUID id){detail(id);var a=ActorContext.required();var result=repository.copy(a.organizationId(),id,a.userId(),a.username());audit(a,"RESEARCH_TEST_COPIED","RESEARCH_TEST",result.summary().id(),result.summary().name());return result;}
    @Transactional public void delete(UUID id,long revision){var current=detail(id);var a=ActorContext.required();repository.delete(a.organizationId(),id,revision,a.userId(),a.username());if(materialActivity!=null)materialActivity.record("DELETED","RESEARCH_TEST",id,current.summary().projectId(),current.summary().name());audit(a,"RESEARCH_TEST_DELETED","RESEARCH_TEST",id,null);}
    public List<Version> versions(UUID id){detail(id);var a=ActorContext.required();return repository.versions(a.organizationId(),id);}
    public List<Audit> audits(UUID id){detail(id);var a=ActorContext.required();return repository.audits(a.organizationId(),id);}
    @Transactional public Upload upload(UploadCommand c){var a=ActorContext.required();validateFile(c);try(var ignored=files.open(a.organizationId(),c.fileId())){}catch(ApiException e){throw e;}catch(Exception e){throw new ApiException(ApiErrorCode.FILE_NOT_READY,"上传文件不可读取");}
        var sourceFormat=formatOf(c.originalName());
        var format=sourceFormat==TemplateFormat.IMAGE?"EXCEL":isExcel(c.originalName())?"EXCEL":"WORD";
        var edit=com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode().put("documentFormat",format.toLowerCase(Locale.ROOT)).put("sourceFileId",c.fileId().toString()).put("sourceFileName",c.originalName()).put("sourceContentType",c.contentType());
        if(sourceParser!=null){var parsed=sourceParser.parseSourceFile(a.organizationId(),c.fileId(),c.originalName(),c.sha256(),sourceFormat);if(parsed.initialEditorSnapshot()!=null&&parsed.initialEditorSnapshot().isObject())edit.set("documentSnapshot",parsed.initialEditorSnapshot());if((sourceFormat==TemplateFormat.IMAGE||sourceFormat==TemplateFormat.PDF)&&parsed.structureSummary()!=null)edit.set("ocrResult",parsed.structureSummary());}
        var detail=create(new CreateCommand(c.type(),c.type()==Type.STANDARD?standardUploadNumber():null,baseName(c.originalName()),c.category(),c.scope(),c.ownerName(),LocalDate.now(),format,"UPLOAD",c.visibility(),c.projectId(),c.stageId(),c.taskId(),c.fileId(),null,null,null,edit,null,c.type()==Type.STANDARD?(c.effectiveFrom()==null?LocalDate.now():c.effectiveFrom()):null,c.type()==Type.STANDARD?c.effectiveTo():null));
        var upload=repository.addUpload(a.organizationId(),a.userId(),detail.summary().id(),c.fileId(),c.originalName(),c.contentType(),c.size(),c.sha256());files.activate(c.fileId());audit(a,"RESEARCH_TEST_UPLOAD_CREATED","RESEARCH_TEST_UPLOAD",upload.id(),c.originalName());return upload;}
    public PageResponse<Upload> uploads(Type type,String keyword,int page,int size){var a=ActorContext.required();return repository.uploads(a.organizationId(),type,keyword,Math.max(1,page),Math.min(100,Math.max(1,size)),scope(type,true));}
    /** Revalidates the source attachment and refreshes the upload ledger row. */
    public Upload retryUpload(Type type,UUID id){
        var a=ActorContext.required();
        var current=repository.findUpload(a.organizationId(),id).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"研发测试上传记录不存在"));
        requireUploadType(a.organizationId(),current,type);
        try(var ignored=files.open(a.organizationId(),current.fileId())){}catch(ApiException e){throw e;}catch(Exception e){throw new ApiException(ApiErrorCode.FILE_NOT_READY,"上传文件不可读取");}
        var result = repository.retryUpload(a.organizationId(),id);
        audit(a,"RESEARCH_TEST_UPLOAD_RETRIED","RESEARCH_TEST_UPLOAD",id,current.originalName());
        return result;
    }
    @Transactional public void deleteUpload(Type type,UUID id){var a=ActorContext.required();var current=repository.findUpload(a.organizationId(),id).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"研发测试上传记录不存在"));requireUploadType(a.organizationId(),current,type);var parent=detail(current.recordId());repository.deleteUpload(a.organizationId(),id);if(materialActivity!=null)materialActivity.record("DELETED","RESEARCH_TEST_UPLOAD",id,parent.summary().projectId(),current.originalName());audit(a,"RESEARCH_TEST_UPLOAD_DELETED","RESEARCH_TEST_UPLOAD",id,current.originalName());}
    private void requireUploadType(UUID organizationId,Upload upload,Type expected){
        var detail=repository.detail(organizationId,upload.recordId())
                .orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"研发测试上传记录不存在"));
        if(detail.summary().recordType()!=expected)throw new ApiException(ApiErrorCode.NOT_FOUND,"研发测试上传记录不存在");
    }
    private void audit(com.jsd.aird.shared.security.Actor actor,String action,String type,UUID id,String name){if(audit==null)return;var detail=JsonNodeFactory.instance.objectNode();if(name!=null&&!name.isBlank())detail.put("objectName",name);audit.append(actor.organizationId(),actor.userId(),action,type,id,detail);}
    private JsonNode importedEditModel(UUID organizationId,CreateCommand c){
        if(sourceParser==null||c.type()!=Type.STANDARD||c.sourceFileId()==null||!"IMPORT".equalsIgnoreCase(c.sourceType()))return c.editModel();
        var sourceName=c.editModel()!=null?c.editModel().path("sourceFileName").asText(""):"";
        if(blank(sourceName))sourceName=c.name()+("EXCEL".equalsIgnoreCase(c.format())?".xlsx":".docx");
        var sourceHash=c.editModel()!=null?c.editModel().path("sourceFileSha256").asText(null):null;
        var parsed=sourceParser.parseSourceFile(organizationId,c.sourceFileId(),sourceName,sourceHash,formatOf(sourceName));
        if(parsed==null||parsed.initialEditorSnapshot()==null||!parsed.initialEditorSnapshot().isObject())return c.editModel();
        var model=c.editModel()!=null&&c.editModel().isObject()?(ObjectNode)c.editModel().deepCopy():JsonNodeFactory.instance.objectNode();
        model.set("documentSnapshot",parsed.initialEditorSnapshot());
        model.put("sourceFileName",sourceName);
        return model;
    }
    private void validateCreate(CreateCommand c){
        if(c.type()==null||blank(c.name()))invalid("类型和名称不能为空");
        if(!List.of("WORD","EXCEL").contains(upper(c.format())))invalid("文档格式仅支持 WORD 或 EXCEL");
        if(!List.of("BLANK","TEMPLATE","UPLOAD","GENERATED","IMPORT").contains(upper(c.sourceType())))invalid("来源类型不支持");
        if(c.type()==Type.STANDARD&&blank(c.businessNo()))invalid("标准编号不能为空");
        if(c.type()==Type.STANDARD&&c.effectiveFrom()==null)invalid("测试标准必须填写生效日期");
        if(c.type()==Type.STANDARD&&"IMPORT".equalsIgnoreCase(c.sourceType())&&c.sourceFileId()==null)invalid("导入型测试标准必须关联源文件");
        validateDates(c.effectiveFrom(),c.effectiveTo());
    }
    private void validateDates(LocalDate from,LocalDate to){if(from!=null&&to!=null&&to.isBefore(from))invalid("失效日期不能早于生效日期");}
    private void validateFile(UploadCommand c){if(c.fileId()==null||blank(c.originalName())||c.size()<=0)invalid("文件不能为空");if(c.size()>MAX_FILE_SIZE)invalid("单个文件不能超过 100MB");var n=c.originalName().toLowerCase(Locale.ROOT);if(!n.matches(".*\\.(pdf|doc|docx|xls|xlsx|csv|png|jpg|jpeg|gif|webp|bmp|tif|tiff)$"))invalid("不支持的文件格式");}
    private static boolean isExcel(String n){return n.toLowerCase(Locale.ROOT).matches(".*\\.(xls|xlsx|csv)$");}
    private static TemplateFormat formatOf(String name){var n=name.toLowerCase(Locale.ROOT);if(n.endsWith(".xlsx"))return TemplateFormat.XLSX;if(n.endsWith(".xls"))return TemplateFormat.XLS;if(n.endsWith(".csv"))return TemplateFormat.CSV;if(n.endsWith(".doc")||n.endsWith(".docx"))return TemplateFormat.DOCX;if(n.endsWith(".pdf"))return TemplateFormat.PDF;return TemplateFormat.IMAGE;}
    private static String baseName(String n){return n.replaceFirst("(?i)\\.[^.]+$","");}private static boolean blank(String s){return s==null||s.isBlank();}private static String upper(String s){return s==null?"":s.toUpperCase(Locale.ROOT);}private static void invalid(String m){throw new ApiException(ApiErrorCode.VALIDATION_ERROR,m);}
    private static String standardUploadNumber(){return "STD-"+LocalDate.now().format(java.time.format.DateTimeFormatter.BASIC_ISO_DATE)+"-"+UUID.randomUUID().toString().substring(0,6).toUpperCase(Locale.ROOT);}
    public record CreateCommand(Type type,String businessNo,String name,String category,String scope,String ownerName,LocalDate date,String format,String sourceType,String visibility,UUID projectId,UUID stageId,UUID taskId,UUID sourceFileId,UUID templateVersionId,String templateHash,JsonNode templateSnapshot,JsonNode editModel,JsonNode memberSnapshot,LocalDate effectiveFrom,LocalDate effectiveTo){}
    public record RenameCommand(long revision, String name, String businessNo, String ownerName, LocalDate date,
                                String category, String scope, LocalDate effectiveFrom, LocalDate effectiveTo,
                                UUID projectId, UUID stageId, UUID taskId) {}
    public record UploadCommand(Type type,UUID fileId,String originalName,String contentType,long size,String sha256,String category,String scope,String ownerName,String visibility,UUID projectId,UUID stageId,UUID taskId,LocalDate effectiveFrom,LocalDate effectiveTo){}
}
