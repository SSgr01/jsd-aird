package com.jsd.aird.rnd.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.ops.application.port.FileStorageFacade;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.ops.application.port.AuditLogFacade;
import com.jsd.aird.rnd.application.port.ExperimentRepository;
import com.jsd.aird.rnd.domain.ExperimentModels.Audit;
import com.jsd.aird.rnd.domain.ExperimentModels.Category;
import com.jsd.aird.rnd.domain.ExperimentModels.Detail;
import com.jsd.aird.rnd.domain.ExperimentModels.Summary;
import com.jsd.aird.rnd.domain.ExperimentModels.Version;
import com.jsd.aird.rnd.domain.ExperimentSourceType;
import com.jsd.aird.rnd.domain.ExperimentStatus;
import com.jsd.aird.shared.api.PageResponse;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import com.jsd.aird.shared.json.JsonCanonicalizer;
import com.jsd.aird.tpl.api.TemplateDataImportFacade;
import com.jsd.aird.tpl.api.TemplateWorkbookValues;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import com.jsd.aird.shared.security.Actor;
import java.util.Locale;
import java.util.UUID;

@Service
public class ExperimentService {
    private final ExperimentRepository repository;
    private final ObjectMapper json;
    private final FileStorageFacade files;
    private final ExperimentEditModelNormalizer editModels;
    private final AuditLogFacade audit;
    private final TemplateDataImportFacade templates;
    private final JsonCanonicalizer canonicalizer;
    private final AuthorizationService authorization;
    private com.jsd.aird.shared.excel.WorkbookFieldDefinitionReviews fieldDefinitionReviews;
    @Autowired
    public void setFieldDefinitionReviews(com.jsd.aird.shared.excel.WorkbookFieldDefinitionReviews reviews) { this.fieldDefinitionReviews = reviews; }

    public ExperimentService(ExperimentRepository repository, ObjectMapper json, FileStorageFacade files,
                             ExperimentEditModelNormalizer editModels) {
        this(repository, json, files, editModels, null, null, null);
    }

    public ExperimentService(ExperimentRepository repository, ObjectMapper json, FileStorageFacade files,
                             ExperimentEditModelNormalizer editModels, AuditLogFacade audit) {
        this(repository, json, files, editModels, audit, null, null);
    }

    public ExperimentService(ExperimentRepository repository, ObjectMapper json, FileStorageFacade files,
                             ExperimentEditModelNormalizer editModels, AuditLogFacade audit,
                             TemplateDataImportFacade templates, JsonCanonicalizer canonicalizer) {
        this(repository, json, files, editModels, audit, templates, canonicalizer, null);
    }

    @Autowired
    public ExperimentService(ExperimentRepository repository, ObjectMapper json, FileStorageFacade files,
                             ExperimentEditModelNormalizer editModels, AuditLogFacade audit,
                             TemplateDataImportFacade templates, JsonCanonicalizer canonicalizer,
                             AuthorizationService authorization) {
        this.repository = repository;
        this.json = json;
        this.files = files;
        this.editModels = editModels;
        this.audit = audit;
        this.templates = templates;
        this.canonicalizer = canonicalizer;
        this.authorization = authorization;
    }

    public PageResponse<Summary> search(ExperimentRepository.Search query) {
        var actor = ActorContext.required();
        var normalized = normalize(query);
        if (authorization != null) normalized = normalized.withScope(experimentReadScope(actor));
        var items = repository.search(actor.organizationId(), normalized);
        var total = repository.count(actor.organizationId(), normalized);
        return new PageResponse<>(items, normalized.page(), normalized.size(), total,
                (total + normalized.size() - 1) / normalized.size());
    }

    public List<String> searchOwnerNames(String keyword) {
        var actor = ActorContext.required();
        return repository.searchOwnerNames(actor.organizationId(), keyword == null ? "" : keyword.strip(),
                experimentReadScope(actor));
    }

    private ExperimentRepository.DataScopeFilter experimentReadScope(Actor actor) {
        if (authorization == null) return new ExperimentRepository.DataScopeFilter("ALL", actor.userId(), java.util.Set.of());
        var scope = authorization.resolveScope(new PermissionCheck(actor.organizationId(), actor.userId(),
                "eln.view.view", "EXPERIMENT", null, "READ"));
        if (!scope.allowed()) throw new ApiException(ApiErrorCode.PERMISSION_DENIED, "当前用户没有实验查看权限");
        return new ExperimentRepository.DataScopeFilter(scope.scopeType(), actor.userId(), scope.targetIds());
    }

    public Detail detail(UUID id) {
        var actor = ActorContext.required();
        requireView(id);
        try (var timing = new com.jsd.aird.shared.observability.OperationTiming("experiment-read")) {
            var loaded = timing.phase("database-read", () -> repository.detail(actor.organizationId(), id)
                    .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "实验不存在")));
            return timing.phase("normalize", () -> normalize(loaded));
        }
    }

    public ObjectNode analysisReference(UUID id, long revision) {
        var actor = ActorContext.required();
        requireView(id);
        var detail = repository.detail(actor.organizationId(), id)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "实验不存在"));
        if (detail.summary().revision() != revision)
            throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT, "实验已更新，请刷新列表后重新选择");
        return json.createObjectNode().put("kind", "EXPERIMENT").put("resource_id", id.toString())
                .put("version_id", detail.currentVersionId().toString()).put("version_hash", canonicalizer.hash(detail.editModel()));
    }

    public List<ExperimentRepository.SourceReference> sourceReferences(UUID id) {
        var actor = ActorContext.required();
        requireView(id);
        repository.detail(actor.organizationId(), id)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "实验不存在"));
        return repository.sourceReferences(actor.organizationId(), id);
    }

    private void requireView(UUID id) {
        if (authorization == null) return;
        var actor = ActorContext.required();
        authorization.require(new PermissionCheck(actor.organizationId(), actor.userId(),
                "eln.view.view", "EXPERIMENT", id, "READ"));
    }

    @Transactional
    public Summary create(CreateCommand command) {
        var actor = ActorContext.required();
        if (command == null || command.title() == null || command.title().isBlank()) {
            throw validation("实验名称不能为空");
        }

        var title = command.title().strip();
        var id = UUID.randomUUID();
        var versionId = UUID.randomUUID();
        var experimentNo = command.experimentNo() == null || command.experimentNo().isBlank()
                ? "EXP-" + LocalDate.now().getYear() + "-"
                        + id.toString().substring(0, 8).toUpperCase(Locale.ROOT)
                : command.experimentNo().strip();
        var ownerName = defaultText(command.ownerName(), actor.username());
        var sourceType = sourceType(command.sourceType(), true);
        var editModel = command.editModel() == null
                ? editModels.empty(title, versionId)
                : editModels.normalize(object(command.editModel(), "editModel"), versionId);
        var templateSnapshot = command.templateSnapshot();
        var templateSnapshotHash = command.templateSnapshotHash();
        if (ExperimentSourceType.TEMPLATE.name().equals(sourceType) && command.templateVersionId() == null) {
            throw validation("请选择已发布的 V9 实验数据模板");
        }
        if (ExperimentSourceType.TEMPLATE.name().equals(sourceType) && command.templateVersionId() != null && templates != null) {
            var definition = templates.getPublished(actor.organizationId(), command.templateVersionId());
            if (definition.importContractVersion() != 9
                    || !"EXPERIMENT_DATA".equals(definition.importContract().path("templateUsage").asText())) {
                throw validation("在线模板实验必须选择已发布的 V9 实验数据模板");
            }
            var published = templates.getExperimentTemplateVersion(actor.organizationId(), command.templateVersionId());
            templateSnapshot = published.snapshot().deepCopy();
            templateSnapshotHash = published.snapshotHash();
            editModel.set("documentSnapshot", TemplateWorkbookValues.blankCopy(templateSnapshot,
                    templates.getBindings(actor.organizationId(), command.templateVersionId())));
            editModel.put("documentFormat", "excel");
            editModel.putObject("templateDataReview").put("required", true).put("confirmed", false);
        }
        if(!"CONTENT_ONLY".equals(editModel.path("importProcessingMode").asText())
                && com.jsd.aird.shared.lab.LabWorkbook.supported(templateSnapshot)) {
            if(ExperimentSourceType.TEMPLATE.name().equals(sourceType)) {
                var fresh=com.jsd.aird.shared.lab.LabWorkbook.sheet(editModel.path("documentSnapshot"));
                for(var col:fresh.path("columnData"))if(col.path("custom").path("lab") instanceof ObjectNode meta)meta.remove("sampleKey");
                for(var row:fresh.path("cellData"))for(var cell:row)if(cell.path("custom").path("lab") instanceof ObjectNode meta)meta.remove("lineId");
            }
            var working=com.jsd.aird.shared.lab.LabWorkbook.prepare(json,editModel.path("documentSnapshot"),templateSnapshot,id.toString());
            var sheet=com.jsd.aird.shared.lab.LabWorkbook.sheet(working);
            for(var entry:java.util.Map.of("basic.title",title,"basic.owner",ownerName,"basic.date",(command.experimentDate()==null?LocalDate.now():command.experimentDate()).toString()).entrySet()) {
                var at=com.jsd.aird.shared.lab.LabWorkbook.findField(sheet,entry.getKey());
                if(at!=null&&com.jsd.aird.shared.lab.LabWorkbook.value(sheet,at[0],at[1]).isBlank())com.jsd.aird.shared.lab.LabWorkbook.cell(sheet,at[0],at[1]).put("v",entry.getValue());
            }
            if(command.templateVersionId()!=null && templates!=null) {
                var structureDefinition=templates.getVersion(actor.organizationId(),command.templateVersionId());
                com.jsd.aird.shared.excel.WorkbookStructure.seed(json,working,structureDefinition.schema(),structureDefinition.mappings(),id.toString());
                working=com.jsd.aird.shared.lab.LabWorkbook.prepare(json,working,templateSnapshot,id.toString());
            }
            editModel=com.jsd.aird.shared.lab.LabWorkbook.extract(json,working,editModel,id.toString());
        }
        if (ExperimentSourceType.EXCEL_IMPORT.name().equals(sourceType)
                && !"CONTENT_ONLY".equals(editModel.path("importProcessingMode").asText())) {
            editModel.putObject("importDataReview").put("confirmed", false);
        }
        if (command.sourceFileId() != null) {
            // Keep the relational source reference and the version snapshot
            // aligned for newly-created experiments.
            editModel.put("sourceFileId", command.sourceFileId().toString());
        }

        var summary = repository.create(new ExperimentRepository.Create(
                id,
                actor.organizationId(),
                experimentNo,
                title,
                command.categoryId(),
                blankToNull(command.categoryName()),
                sourceType,
                ExperimentStatus.DRAFT,
                command.projectId(),
                command.stageId(),
                command.taskId(),
                actor.userId(),
                ownerName,
                command.experimentDate() == null ? LocalDate.now() : command.experimentDate(),
                versionId,
                command.templateVersionId(),
                blankToNull(templateSnapshotHash),
                object(templateSnapshot, "templateSnapshot"),
                editModel,
                actor.userId(),
                actor.username()
        ));
        if (command.sourceFileId() != null) {
            files.activate(command.sourceFileId());
        }
        return summary;
    }

    /**
     * Replaces the parsed payload of an existing import-owned draft without
     * creating another experiment aggregate. Retry therefore keeps the
     * original experiment identity and experiment number.
     */
    @Transactional
    public Summary replaceImportedDraft(UUID id, CreateCommand command) {
        var actor = ActorContext.required();
        // An import job can outlive its draft: deleting an experiment is a
        // soft delete and the job keeps the old experiment_id for traceability.
        // A retry must not turn that normal lifecycle state into a failed async
        // job. Only reuse a live, editable draft; otherwise start a new one.
        var current = repository.detailForUpdate(actor.organizationId(), id).orElse(null);
        if (current == null || !current.summary().status().isEditable()) {
            return create(command);
        }

        var summary = current.summary();
        var title = defaultText(command == null ? null : command.title(), summary.title());
        var ownerName = defaultText(command == null ? null : command.ownerName(),
                defaultText(summary.ownerName(), actor.username()));
        var experimentDate = command == null || command.experimentDate() == null
                ? summary.experimentDate() : command.experimentDate();
        var saved = save(id, summary.revision(), new DraftCommand(
                summary.experimentNo(),
                title,
                command == null || command.categoryId() == null ? summary.categoryId() : command.categoryId(),
                command == null || command.categoryName() == null ? summary.categoryName() : command.categoryName(),
                command == null || command.projectId() == null ? summary.projectId() : command.projectId(),
                command == null || command.stageId() == null ? summary.stageId() : command.stageId(),
                command == null || command.taskId() == null ? summary.taskId() : command.taskId(),
                ownerName,
                experimentDate,
                command == null ? null : command.templateVersionId(),
                command == null ? null : command.templateSnapshotHash(),
                command == null ? current.templateSnapshot() : command.templateSnapshot(),
                command == null ? current.editModel() : command.editModel()
        ));
        return saved.summary();
    }

    public Summary copy(UUID id) {
        requireView(id);
        var actor = ActorContext.required();
        var result = repository.copy(actor.organizationId(), id, actor.userId(), actor.username());
        return result;
    }

    public Detail save(UUID id, long revision, DraftCommand command) {
        return saveInternal(id, revision, command, false);
    }

    public Detail saveReview(UUID id, long revision, DraftCommand command) {
        return saveInternal(id, revision, command, false, null, true);
    }

    private Detail saveInternal(UUID id, long revision, DraftCommand command, boolean confirmingData) {
        return saveInternal(id, revision, command, confirmingData, null);
    }

    private Detail saveInternal(UUID id, long revision, DraftCommand command, boolean confirmingData, Detail loaded) {
        return saveInternal(id, revision, command, confirmingData, loaded, false);
    }

    private Detail saveInternal(UUID id, long revision, DraftCommand command, boolean confirmingData, Detail loaded,
                                boolean reviewEdit) {
        try (var timing = new com.jsd.aird.shared.observability.OperationTiming(confirmingData ? "experiment-confirm" : "experiment-save")) {
            return saveInternal(id, revision, command, confirmingData, loaded, timing, reviewEdit);
        }
    }

    private Detail saveInternal(UUID id, long revision, DraftCommand command, boolean confirmingData, Detail loaded,
            com.jsd.aird.shared.observability.OperationTiming timing, boolean reviewEdit) {
        var actor = ActorContext.required();
        if (command == null || command.experimentNo() == null || command.experimentNo().isBlank()) {
            throw validation("实验编号不能为空");
        }
        if (command.title() == null || command.title().isBlank()) {
            throw validation("实验名称不能为空");
        }
        var current = loaded == null ? detail(id) : loaded;
        timing.checkpoint("read");
        if (current.summary().revision() != revision)
            throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT, "实验已被其他会话修改，请刷新后重试");
        var imported = "EXCEL_IMPORT".equals(current.summary().sourceType())
                || "OCR_IMPORT".equals(current.summary().sourceType());
        if (!imported && (command.ownerName() == null || command.ownerName().isBlank())) {
            throw validation("实验负责人不能为空");
        }
        if (!imported && command.experimentDate() == null) {
            throw validation("实验日期不能为空");
        }

        // A confirmation only annotates the authoritative normalized model we
        // just validated. Do not prepare/project its workbook a second time.
        var model = confirmingData ? (ObjectNode) object(command.editModel(), "editModel").deepCopy()
                : editModels.normalize(object(command.editModel(), "editModel"), id);
        // Only the server's original-source annotation can relax historical metadata requirements.
        if(current.editModel().has("sourceMetadataGaps"))model.set("sourceMetadataGaps",current.editModel().path("sourceMetadataGaps").deepCopy());
        else model.remove("sourceMetadataGaps");
        // Content-only imports retain the source layout, including compact result exports.
        // They have no full template baseline from which to expand a laboratory workbook.
        var contentOnly = isContentOnlyImport(current);
        if (contentOnly) model.put("importProcessingMode", "CONTENT_ONLY");
        if(!confirmingData && !contentOnly && com.jsd.aird.shared.lab.LabWorkbook.supported(current.templateSnapshot())) {
            var working=ExperimentWorkbookPreparation.prepare(json,templates,actor.organizationId(),current.templateVersionId(),
                    current.templateSnapshot(),model.path("documentSnapshot"),id);
            var reviews=new com.jsd.aird.shared.lab.LabNumericReviews(current.editModel(),
                    command.editModel().path("numericReviewRequests"),actor.userId().toString());
            model.remove("numericReviewRequests");
            var previousWorkbook = current.editModel().path("documentSnapshot");
            model=com.jsd.aird.shared.lab.LabWorkbook.extract(json,working,model,id.toString(),reviews,current.editModel());
            validateNewRecipeValues(current.editModel(),model,previousWorkbook,true);
            reviews.validate();
        }
        if(!confirmingData && com.jsd.aird.shared.excel.WorkbookStructure.instance(model.path("documentSnapshot")).isObject())
            model=com.jsd.aird.shared.excel.WorkbookStructure.project(json,model.path("documentSnapshot"),model);
        var templateVersionId = command.templateVersionId();
        var templateSnapshotHash = command.templateSnapshotHash();
        var templateSnapshot = object(command.templateSnapshot(), "templateSnapshot");
        if (isOnlineTemplate(current)) {
            if (!current.templateVersionId().equals(templateVersionId))
                throw validation("在线实验模板版本不可变更");
            templateSnapshotHash = current.templateSnapshotHash();
            templateSnapshot = (ObjectNode) current.templateSnapshot().deepCopy();
            if (!confirmingData) {
                var marker = current.editModel().path("templateDataReview").isObject()
                        ? (ObjectNode) current.editModel().path("templateDataReview").deepCopy()
                        : json.createObjectNode().put("required", true).put("confirmed", false);
                var unchanged = templateReviewMatches(marker, current.templateVersionId(), model)
                        || templateReviewMatches(marker, current.templateVersionId(), current.editModel())
                        && dataHash(current.templateVersionId(), reviewData(current.editModel()))
                            .equals(dataHash(current.templateVersionId(), reviewData(model)));
                marker.put("confirmed", unchanged);
                if (unchanged) marker.put("confirmedRevision", revision + 1).put("hashVersion", 2)
                        .put("dataHash", dataHash(current.templateVersionId(), reviewData(model)));
                else marker.remove("confirmedRevision");
                marker.put("required", true);
                model.set("templateDataReview", marker);
            }
        }
        if (!contentOnly && ("EXCEL_IMPORT".equals(current.summary().sourceType()) || isTemplateImport(current)) && !confirmingData) {
            var previous = current.editModel().path("importDataReview");
            var marker = previous.isObject() ? (ObjectNode)previous.deepCopy() : json.createObjectNode();
            var unchanged = importReviewMatches(previous, model.path("documentSnapshot"))
                    || importReviewMatches(previous, current.editModel().path("documentSnapshot"))
                    && com.jsd.aird.shared.excel.WorkbookReviewContent.equivalent(json,
                            current.editModel().path("documentSnapshot"),model.path("documentSnapshot"));
            if(!command.editModel().path("numericReviewRequests").isEmpty())unchanged=false;
            marker.put("confirmed", unchanged);
            if (unchanged) {
                marker.put("confirmedRevision", revision + 1);
                marker.put("hashVersion", 2).put("dataHash", importDataHash(model.path("documentSnapshot")));
            }
            model.set("importDataReview", marker);
        }
        if (confirmingData) {
            // Hash the final normalized/extracted model that is actually persisted.
            if (model.path("importDataReview").path("confirmed").asBoolean())
                model.withObject("importDataReview").put("hashVersion", 2)
                        .put("dataHash", importDataHash(model.path("documentSnapshot")));
            if (model.path("templateDataReview").path("confirmed").asBoolean())
                model.withObject("templateDataReview").put("hashVersion", 2)
                        .put("dataHash", dataHash(current.templateVersionId(), reviewData(model)));
        }
        if (fieldDefinitionReviews != null) fieldDefinitionReviews.remember(actor.organizationId(), current.templateVersionId(),
                com.jsd.aird.shared.excel.WorkbookStructure.instance(model.path("documentSnapshot")), actor.userId());
        timing.checkpoint("prepare");
        var draft = new ExperimentRepository.Draft(
                        command.experimentNo().strip(),
                        command.title().strip(),
                        command.categoryId(),
                        blankToNull(command.categoryName()),
                        command.projectId(),
                        command.stageId(),
                        command.taskId(),
                        blankToNull(command.ownerName()),
                        command.experimentDate(),
                        templateVersionId,
                        blankToNull(templateSnapshotHash),
                        templateSnapshot,
                        model
                );
        var saved = reviewEdit ? repository.saveReviewDraft(
                actor.organizationId(), id, revision, draft, actor.userId(), actor.username()) : repository.saveDraft(
                actor.organizationId(),
                id,
                revision,
                draft,
                actor.userId(),
                actor.username()
        );
        timing.checkpoint("database-write");
        var result = normalize(saved);
        timing.checkpoint("acknowledge");
        return result;
    }

    public TemplateDataReview templateDataReview(UUID id) {
        return templateDataReview(detail(id));
    }

    private TemplateDataReview templateDataReview(Detail detail) {
        var id = detail.summary().id();
        var templateImport = isTemplateImport(detail);
        if (detail.templateVersionId() == null || templates == null
                || (!templateImport && !isOnlineTemplate(detail))) {
            throw validation("当前实验没有绑定实验数据模板");
        }
        var actor = ActorContext.required();
        var definition = templates.getVersion(actor.organizationId(), detail.templateVersionId());
        var bindings = templates.getBindings(actor.organizationId(), detail.templateVersionId());
        var reviewSnapshot=detail.editModel().path("documentSnapshot").deepCopy();
        var reviewInstance=com.jsd.aird.shared.excel.WorkbookStructure.instance(reviewSnapshot);
        if(reviewInstance.isObject()&&com.jsd.aird.shared.lab.LabWorkbook.supported(reviewSnapshot)) {
            // Saved unified workbooks already use the published structure. Keep
            // validation, but avoid reopening/rebinding/extracting that workbook.
            reviewInstance=com.jsd.aird.shared.excel.WorkbookStructure.validate(json,reviewSnapshot,reviewInstance);
            var execution=templates.describePreparedWorkbook(actor.organizationId(),detail.templateVersionId(),reviewSnapshot,reviewInstance);
            definition=execution.definition();bindings=execution.bindings();
        }
        var values = detail.editModel().path("dynamicValues");
        var marker = detail.editModel().path("templateDataReview");
        var confirmed = templateImport
                ? importDataConfirmed(detail)
                : templateReviewMatches(marker, detail.templateVersionId(), detail.editModel());
        return new TemplateDataReview(detail.templateVersionId(), definition.contractHash(), definition.fields(),
                bindings, values.deepCopy(), confirmed,
                reviewInstance.path("version").asInt()==2 ? reviewInstance.deepCopy() :
                com.jsd.aird.shared.excel.WorkbookStructure.seed(json,reviewSnapshot,definition.schema(),definition.mappings(),id.toString()));
    }

    public Detail confirmTemplateData(UUID id, long revision) {
        var current = detail(id);
        requireQuantities(current.editModel());
        if (current.summary().revision() != revision) throw validation("实验版本已变化，请刷新后确认数据");
        for(var issue:current.editModel().path("templateInstance").path("issues"))
            if(!com.jsd.aird.shared.lab.LabRecipeValues.TOTAL_WARNING.equals(issue.path("code").asText()))
                throw validation("配方或字段仍有待确认内容，请修正后确认数据");
        if ("EXCEL_IMPORT".equals(current.summary().sourceType()) || isTemplateImport(current)) {
            var model = (ObjectNode) current.editModel().deepCopy();
            var snapshot = model.path("documentSnapshot");
            if (!hasWorkbookData(snapshot))
                throw validation("导入实验没有可确认的工作表数据");
            if (isTemplateImport(current)) {
                var review = templateDataReview(current);
                if (review.fields().isEmpty() || review.bindings().isEmpty())
                    throw validation("实验模板没有可确认的字段绑定");
                for (var field : review.fields()) {
                    if (!field.required()) continue;
                    var binding = review.bindings().stream()
                            .filter(item -> (field.dataPath() != null && field.dataPath().equals(item.dataPath()))
                                    || (field.fieldCode() != null && field.fieldCode().equals(item.fieldCode())))
                            .findFirst().orElse(null);
                    if(binding!=null&&!hasBoundWorkbookValue(snapshot,binding.locator())
                            &&com.jsd.aird.shared.lab.LabSourceMetadata.sourceOmitted(current.editModel().path("sourceMetadataGaps"),binding.locator()))continue;
                    if (binding == null || !hasBoundWorkbookValue(snapshot, binding.locator()))
                        throw validation("必填数据尚未填写：" + field.displayName());
                }
            }
            model.withObject("importDataReview").put("confirmed", true)
                    .put("confirmedRevision", revision + 1);
            var summary = current.summary();
            return saveInternal(id, revision, new DraftCommand(summary.experimentNo(), summary.title(),
                    summary.categoryId(), summary.categoryName(), summary.projectId(), summary.stageId(),
                    summary.taskId(), summary.ownerName(), summary.experimentDate(), current.templateVersionId(),
                    current.templateSnapshotHash(), current.templateSnapshot(), model), true, current);
        }
        var review = templateDataReview(current);
        for (var field : review.fields()) {
            var value = valueAt(review.values(), field);
            if (field.required() && !hasRequiredValue(value))
                throw validation("必填数据尚未填写：" + field.displayName());
            if (hasValue(value) && List.of("NUMBER", "DECIMAL", "INTEGER", "FLOAT", "DOUBLE")
                    .contains(field.dataType() == null ? "" : field.dataType().toUpperCase(Locale.ROOT))
                    && !numericValuesValid(value))
                throw validation("字段数值格式不正确：" + field.displayName());
        }
        var model = (ObjectNode) current.editModel().deepCopy();
        model.withObject("templateDataReview").put("required", true).put("confirmed", true)
                .put("confirmedRevision", revision + 1);
        var summary = current.summary();
        return saveInternal(id, revision, new DraftCommand(summary.experimentNo(), summary.title(),
                summary.categoryId(), summary.categoryName(), summary.projectId(), summary.stageId(),
                summary.taskId(), summary.ownerName(), summary.experimentDate(), current.templateVersionId(),
                current.templateSnapshotHash(), current.templateSnapshot(), model), true, current);
    }

    private JsonNode valueAt(JsonNode values, TemplateDataImportFacade.FieldDefinition field) {
        var path = field.dataPath();
        if (path == null || path.isBlank()) return values.path(field.fieldCode());
        List<JsonNode> current = List.of(values);
        var repeated = false;
        for (var encoded : path.split("/")) {
            if (encoded.isBlank()) continue;
            var segment = encoded.replace("~1", "/").replace("~0", "~");
            var next = new ArrayList<JsonNode>();
            for (var node : current) {
                if ("*".equals(segment)) {
                    repeated = true;
                    if (node.isArray()) node.forEach(next::add);
                    else next.add(JsonNodeFactory.instance.nullNode());
                } else {
                    var value = node.path(segment);
                    if (!value.isMissingNode() || repeated) next.add(value);
                }
            }
            current = next;
        }
        if (current.isEmpty()) return values.path(field.fieldCode());
        if (!repeated) return current.getFirst();
        var collected = json.createArrayNode();
        current.forEach(collected::add);
        return collected;
    }

    private boolean hasRequiredValue(JsonNode value) {
        if (value != null && value.isArray()) {
            if (value.isEmpty()) return false;
            for (var item : value) if (!hasRequiredValue(item)) return false;
            return true;
        }
        return hasValue(value);
    }

    private boolean hasValue(JsonNode value) {
        if (value == null || value.isMissingNode() || value.isNull()) return false;
        if (value.isArray()) {
            for (var item : value) if (hasValue(item)) return true;
            return false;
        }
        if (value.isObject()) {
            for (var item : value) if (hasValue(item)) return true;
            return false;
        }
        return !value.asText("").isBlank();
    }

    private boolean numericValuesValid(JsonNode value) {
        if (value == null || value.isNull() || value.isMissingNode()) return true;
        if (value.isArray()) {
            for (var item : value) if (!numericValuesValid(item)) return false;
            return true;
        }
        if (value.isObject()) {
            for (var item : value) if (!numericValuesValid(item)) return false;
            return true;
        }
        if (value.asText("").isBlank()) return true;
        try { new java.math.BigDecimal(value.asText().trim()); return true; }
        catch (NumberFormatException exception) { return false; }
    }

    private String dataHash(UUID versionId, JsonNode values) {
        if (canonicalizer == null) return "";
        var envelope = json.createObjectNode().put("templateVersionId", versionId.toString());
        envelope.set("values", values == null ? json.createObjectNode() : values);
        return canonicalizer.hash(envelope);
    }

    private String importDataHash(JsonNode snapshot) {
        return canonicalizer.hash(com.jsd.aird.shared.excel.WorkbookReviewContent.workbook(json, snapshot));
    }

    private boolean importReviewMatches(JsonNode marker, JsonNode snapshot) {
        return marker.path("confirmed").asBoolean(false) && canonicalizer != null
                && marker.path("dataHash").asText("").equals(marker.path("hashVersion").asInt() == 2
                    ? importDataHash(snapshot) : canonicalizer.hash(snapshot));
    }

    private boolean templateReviewMatches(JsonNode marker, UUID versionId, JsonNode model) {
        return marker.path("confirmed").asBoolean(false) && versionId != null
                && marker.path("dataHash").asText("").equals(dataHash(versionId,
                    marker.path("hashVersion").asInt() == 2 ? reviewData(model) : legacyReviewData(model)));
    }

    private JsonNode reviewData(JsonNode model) {
        var result = legacyReviewData(model).deepCopy();
        if (result instanceof ObjectNode object && model.path("templateInstance").isObject())
            object.set("templateInstance", ExperimentReviewContent.instance(json, model.path("templateInstance")));
        return result;
    }

    private JsonNode legacyReviewData(JsonNode model) {
        if(!model.path("templateInstance").isObject())return model.path("dynamicValues");
        var result=json.createObjectNode();
        for(var key:List.of("dynamicValues","templateInstance","formulaItems","processSteps","testResults"))result.set(key,model.path(key));
        return result;
    }

    public JsonNode presentation(UUID id,long revision) {
        var current=detail(id);
        if(current.summary().revision()!=revision)throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT,"实验版本已变化，请刷新后预览");
        var snapshot=current.editModel().path("documentSnapshot");
        var projection=com.jsd.aird.shared.lab.LabWorkbook.present(json,snapshot);
        var result=json.createObjectNode().put("revision",revision);
        result.set("snapshot",projection.snapshot());result.set("locationMap",projection.locationMap());return result;
    }

    private boolean isContentOnlyImport(Detail detail) {
        return ("EXCEL_IMPORT".equals(detail.summary().sourceType())
                    || "OCR_IMPORT".equals(detail.summary().sourceType()))
                && "CONTENT_ONLY".equals(detail.editModel().path("importProcessingMode").asText());
    }

    private boolean isTemplateImport(Detail detail) {
        return ("EXCEL_IMPORT".equals(detail.summary().sourceType())
                    || "OCR_IMPORT".equals(detail.summary().sourceType()))
                && detail.templateVersionId() != null
                && !detail.editModel().path("sourceImportJobId").asText("").isBlank();
    }

    private boolean isOnlineTemplate(Detail detail) {
        return "TEMPLATE".equals(detail.summary().sourceType()) && detail.templateVersionId() != null;
    }

    private boolean importDataConfirmed(Detail detail) {
        var marker = detail.editModel().path("importDataReview");
        return importReviewMatches(marker, detail.editModel().path("documentSnapshot"));
    }

    private boolean hasBoundWorkbookValue(JsonNode snapshot, JsonNode locator) {
        var sheets = snapshot.path("sheets");
        var sheet = sheets.path(locator.path("sheetId").asText(""));
        if (sheet.isMissingNode()) {
            for (var candidate : sheets) {
                if (locator.path("sheetName").asText("").equals(candidate.path("name").asText(""))) {
                    sheet = candidate;
                    break;
                }
            }
        }
        if (sheet.isMissingNode()) return false;
        var address = locator.path("valueRange").asText("");
        if (address.isBlank()) address = locator.path("address").asText("");
        if (address.isBlank()) address = locator.path("logicalInputRange").asText("");
        if (address.isBlank()) address = locator.path("anchorAddress").asText("");
        if (address.isBlank()) address = locator.path("dataRange").asText("");
        if (address.isBlank()) return false;
        var bounds = address.replace("$", "").split(":", -1);
        var first = workbookCoordinate(bounds[0]);
        var last = workbookCoordinate(bounds[bounds.length - 1]);
        if (first == null || last == null || (long) (last[0] - first[0] + 1) * (last[1] - first[1] + 1) > 10_000)
            return false;
        var labelRange = locator.path("labelRange").asText("").replace("$", "").split(":", -1);
        var labelFirst = workbookCoordinate(labelRange[0]);
        var labelLast = workbookCoordinate(labelRange[labelRange.length - 1]);
        var inline = "INLINE_TEXT".equalsIgnoreCase(locator.path("valueMode").asText(""))
                || "AFTER_DELIMITER".equalsIgnoreCase(locator.path("valuePart").asText(""));
        for (int row = first[0]; row <= last[0]; row++) {
            for (int column = first[1]; column <= last[1]; column++) {
                if (!inline && labelFirst != null && labelLast != null && row >= labelFirst[0] && row <= labelLast[0]
                        && column >= labelFirst[1] && column <= labelLast[1]) continue;
                var value = sheet.path("cellData").path(String.valueOf(row)).path(String.valueOf(column)).path("v");
                if (inline) {
                    var text = value.asText("");
                    var separator = Math.max(text.indexOf('：'), text.indexOf(':'));
                    if (separator < 0 || text.substring(separator + 1).isBlank()) continue;
                }
                if (hasValue(value)) return true;
            }
        }
        return false;
    }

    private int[] workbookCoordinate(String address) {
        if (address == null || !address.matches("(?i)[A-Z]+[1-9][0-9]*")) return null;
        var column = 0;
        var index = 0;
        while (index < address.length() && Character.isLetter(address.charAt(index))) {
            column = column * 26 + Character.toUpperCase(address.charAt(index)) - 'A' + 1;
            index++;
        }
        return new int[] {Integer.parseInt(address.substring(index)) - 1, column - 1};
    }

    private boolean hasWorkbookData(JsonNode snapshot) {
        var sheets = snapshot.path("sheets");
        if (!sheets.isObject()) return false;
        for (var sheet : sheets) {
            for (var row : sheet.path("cellData")) {
                for (var cell : row) {
                    if (hasValue(cell.path("v"))) return true;
                }
            }
        }
        return false;
    }

    public record TemplateDataReview(UUID templateVersionId, String contractHash,
            List<TemplateDataImportFacade.FieldDefinition> fields,
            List<TemplateDataImportFacade.ImportBinding> bindings, JsonNode values, boolean confirmed,JsonNode templateInstance) {
        public TemplateDataReview(UUID templateVersionId,String contractHash,List<TemplateDataImportFacade.FieldDefinition> fields,List<TemplateDataImportFacade.ImportBinding> bindings,JsonNode values,boolean confirmed){this(templateVersionId,contractHash,fields,bindings,values,confirmed,null);}
    }

    public void delete(UUID id, long revision) {
        requireView(id);
        var actor = ActorContext.required();
        repository.delete(actor.organizationId(), id, revision, actor.userId(), actor.username());
    }

    private void requireQuantities(JsonNode model) {
        for(var issue:model.path("templateInstance").path("issues"))
            if(com.jsd.aird.shared.lab.LabRecipeValues.INVALID.equals(issue.path("code").asText()))
                throw validation(issue.path("sheetName").asText()+"!"+issue.path("address").asText()+"："+com.jsd.aird.shared.lab.LabRecipeValues.MESSAGE);
        for(var entry:model.path("formulaItems"))if(entry.path("reviewRequired").asBoolean())
            throw validation("请在数值识别中确认配方用量："+entry.path("sourceRefs").path(0).path("cellRange").asText());
    }

    /** A value saved before strict recipe validation remains historical evidence until the user edits it. */
    private void validateNewRecipeValues(JsonNode previous, ObjectNode model, JsonNode previousWorkbook, boolean editing) {
        var oldValues=com.jsd.aird.shared.lab.LabRecipeValues.invalidValues(json,previousWorkbook);
        var oldBlockers=new java.util.HashSet<String>();
        for(var issue:previous.path("templateInstance").path("issues"))
            if(com.jsd.aird.shared.lab.LabRecipeValues.INVALID.equals(issue.path("code").asText())) oldBlockers.add(issue.path("recipeKey").asText());
        if(!(model.path("templateInstance").path("issues") instanceof com.fasterxml.jackson.databind.node.ArrayNode issues))return;
        for(int i=issues.size()-1;i>=0;i--) {
            var issue=issues.get(i);
            if(!com.jsd.aird.shared.lab.LabRecipeValues.INVALID.equals(issue.path("code").asText()))continue;
            var key=issue.path("recipeKey").asText();
            var old=oldValues.get(key);
            if(editing && !com.jsd.aird.shared.lab.LabRecipeValues.sameInvalidValue(old,issue))
                throw validation(issue.path("sheetName").asText()+"!"+issue.path("address").asText()+"："+com.jsd.aird.shared.lab.LabRecipeValues.MESSAGE);
            if(!oldBlockers.contains(key))issues.remove(i);
        }
    }

    public Detail publish(UUID id, long revision) {
        requireView(id);
        requireQuantities(detail(id).editModel());
        var actor = ActorContext.required();
        var result = normalize(repository.publish(actor.organizationId(), id, revision, actor.userId(), actor.username()));
        return result;
    }

    public Detail transition(UUID id, long revision, ExperimentStatus target, String comment) {
        requireView(id);
        if (target == null) {
            throw validation("实验目标状态不能为空");
        }
        if (target == ExperimentStatus.PENDING_REVIEW) {
            var current = detail(id);
            var model = current.editModel();
            requireQuantities(model);
            // Content-only imports are edited like blank documents. Old review
            // markers or recognition results must not add a hidden submit gate.
            var contentOnly = isContentOnlyImport(current);
            if (!contentOnly && ("EXCEL_IMPORT".equals(current.summary().sourceType()) || isTemplateImport(current))) {
                var marker = model.path("importDataReview");
                if (!importReviewMatches(marker, model.path("documentSnapshot"))) {
                    throw validation("请先确认本次导入的实验数据，再提交审核");
                }
            }
            if (isOnlineTemplate(current)) {
                var review = templateDataReview(current);
                if (!review.confirmed()) throw validation("请先确认本次实验数据，再提交审核");
            }
            if (!contentOnly && model.path("recognizedFields").isArray()) {
                var fields = model.path("recognizedFields");
                if (fields.isEmpty()) throw validation("Excel 尚未识别出可绑定字段，请重新识别");
                for (var field : fields) {
                    if (!field.path("confirmed").asBoolean(false)) {
                        throw validation("请先确认 Excel 识别字段，再提交审核");
                    }
                    var locator = field.path("locator");
                    if (field.path("name").asText("").isBlank()
                            || field.path("fieldCode").asText("").isBlank()
                            || field.path("dataPath").asText("").isBlank()
                            || (locator.path("address").asText("").isBlank()
                                && locator.path("anchorAddress").asText("").isBlank()
                                && locator.path("range").asText("").isBlank()
                                && locator.path("valueRange").asText("").isBlank()
                                && locator.path("dataRange").asText("").isBlank())) {
                        throw validation("Excel 字段绑定缺少名称、编码、数据路径或填写位置");
                    }
                }
                for (var region : model.path("recognizedRegions")) {
                    if (!region.path("confirmed").asBoolean(false)) {
                        throw validation("请先确认 Excel 识别区域，再提交审核");
                    }
                    var locator = region.path("locator");
                    if (locator.path("range").asText("").isBlank()
                            && locator.path("address").asText("").isBlank()
                            && locator.path("dataRange").asText("").isBlank()) {
                        throw validation("Excel 识别区域缺少位置，请重新识别");
                    }
                }
            }
        }
        var actor = ActorContext.required();
        var result = normalize(repository.transition(
                actor.organizationId(), id, revision, target, comment, actor.userId(), actor.username()));
        return result;
    }

    public Detail revision(UUID id, long revision, String reason) {
        requireView(id);
        var actor = ActorContext.required();
        var result = normalize(repository.createRevision(
                actor.organizationId(), id, revision, reason, actor.userId(), actor.username()));
        return result;
    }

    public Detail rollback(UUID id, long revision, int targetVersion, String reason) {
        requireView(id);
        var actor = ActorContext.required();
        var result = normalize(repository.rollback(
                actor.organizationId(), id, revision, targetVersion, reason, actor.userId(), actor.username()));
        return result;
    }

    public List<Version> versions(UUID id) {
        requireView(id);
        var actor = ActorContext.required();
        return repository.versions(actor.organizationId(), id).stream().map(this::normalize).toList();
    }

    public JsonNode compare(UUID id, int from, int to) {
        requireView(id);
        var actor = ActorContext.required();
        return repository.compare(actor.organizationId(), id, from, to);
    }

    public List<Audit> audits(UUID id) {
        requireView(id);
        var actor = ActorContext.required();
        return repository.audits(actor.organizationId(), id);
    }

    public List<Category> categories(boolean includeInactive) {
        var actor = ActorContext.required();
        return repository.categories(actor.organizationId(), includeInactive);
    }

    public Category createCategory(String code, String name, String description) {
        var actor = ActorContext.required();
        var result = repository.createCategory(
                actor.organizationId(), requiredText(code, "分类编码不能为空"),
                requiredText(name, "分类名称不能为空"), defaultText(description, ""),
                actor.userId());
        audit(actor, "EXPERIMENT_CATEGORY_CREATED", "EXPERIMENT_CATEGORY", result.id(), result.name());
        return result;
    }

    public Category updateCategory(UUID id, long revision, String name, String description) {
        var actor = ActorContext.required();
        var result = repository.updateCategory(
                actor.organizationId(), id, revision, requiredText(name, "分类名称不能为空"),
                requiredText(description, "分类说明不能为空"), actor.userId());
        audit(actor, "EXPERIMENT_CATEGORY_UPDATED", "EXPERIMENT_CATEGORY", id, result.name());
        return result;
    }

    public Category categoryActive(UUID id, long revision, boolean active) {
        var actor = ActorContext.required();
        var result = repository.setCategoryActive(actor.organizationId(), id, revision, active);
        audit(actor, "EXPERIMENT_CATEGORY_STATUS_CHANGED", "EXPERIMENT_CATEGORY", id, result.name());
        return result;
    }

    /** 删除实验分类；分类下的实验会迁移到 replacementCategoryId（为空表示移出分类）。 */
    @org.springframework.transaction.annotation.Transactional
    public void deleteCategory(UUID id,long expectedVersion, UUID replacementCategoryId) {
        var actor = ActorContext.required();
        var organizationId = actor.organizationId();
        if (id.equals(replacementCategoryId)) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "不能迁移到当前分类");
        }
        var category = repository.categories(organizationId, true).stream()
                .filter(value -> value.id().equals(id)).findFirst()
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "实验分类不存在"));
        if (repository.deleteCategory(organizationId, id, expectedVersion,replacementCategoryId) == 0) {
            throw new ApiException(ApiErrorCode.NOT_FOUND, "实验分类不存在");
        }
        audit(actor, "EXPERIMENT_CATEGORY_DELETED", "EXPERIMENT_CATEGORY", id, category.name());
    }

    private void audit(com.jsd.aird.shared.security.Actor actor, String action, String type, UUID id, String name) {
        if (audit == null) return;
        ObjectNode detail = JsonNodeFactory.instance.objectNode();
        if (name != null && !name.isBlank()) detail.put("objectName", name);
        audit.append(actor.organizationId(), actor.userId(), action, type, id, detail);
    }

    private ExperimentRepository.Search normalize(ExperimentRepository.Search query) {
        if (query == null) {
            throw validation("实验查询条件不能为空");
        }
        if (query.dateFrom() != null && query.dateTo() != null && query.dateFrom().isAfter(query.dateTo())) {
            throw validation("实验开始日期不能晚于结束日期");
        }
        var page = Math.max(1, query.page());
        var size = Math.min(100, Math.max(1, query.size()));
        return new ExperimentRepository.Search(
                blankToNull(query.keyword()),
                status(query.status()),
                searchSourceType(query.sourceType()),
                query.projectId(),
                query.stageId(),
                query.taskId(),
                query.categoryId(),
                blankToNull(query.ownerName()),
                query.dateFrom(),
                query.dateTo(),
                page,
                size
        ).withUncategorized(query.uncategorized());
    }

    private String status(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return ExperimentStatus.valueOf(value.strip().toUpperCase(Locale.ROOT)).name();
        } catch (IllegalArgumentException exception) {
            throw validation("实验状态不合法");
        }
    }

    private String searchSourceType(String value) {
        if (value == null || value.isBlank()) return null;
        var filter = value.strip().toUpperCase(Locale.ROOT);
        return switch (filter) {
            case "TEMPLATE_IMPORT", "CONTENT_ONLY", "EXPERT_CONVERSION", "LEGACY_IMPORT", "ONLINE", "FILE_IMPORT" -> filter;
            default -> sourceType(filter, false);
        };
    }

    private String sourceType(String value, boolean defaultManual) {
        if (!defaultManual && (value == null || value.isBlank())) {
            return null;
        }
        try {
            return ExperimentSourceType.fromNullable(value).name();
        } catch (IllegalArgumentException exception) {
            throw validation(exception.getMessage());
        }
    }

    private Detail normalize(Detail detail) {
        var model = editModels.normalize(detail.editModel(), detail.currentVersionId());
        if(detail.summary().status()==ExperimentStatus.DRAFT && !model.path("sourceImportJobId").asText().isBlank()
                && !model.path("importDataReview").path("confirmed").asBoolean() && canonicalizer!=null) {
            var evidence=repository.initialReviewedImport(ActorContext.required().organizationId(),detail.summary().id()).orElse(null);
            var initial=evidence==null?null:evidence.path("initialModel").path("documentSnapshot");
            if(initial!=null && initial.isObject() && com.jsd.aird.shared.excel.WorkbookReviewContent.equivalent(json,initial,model.path("documentSnapshot"))) {
                var marker=model.putObject("importDataReview");
                for(var key:List.of("importJobId","revision","confirmedBy","confirmedAt"))marker.set(key,evidence.path(key));
                marker.put("confirmed",true).put("hashVersion",2).put("confirmedRevision",detail.summary().revision())
                        .put("dataHash",importDataHash(model.path("documentSnapshot")));
            }
        }
        var structure = com.jsd.aird.shared.excel.WorkbookStructure.instance(model.path("documentSnapshot"));
        var actor = ActorContext.required();
        if (fieldDefinitionReviews != null && fieldDefinitionReviews.apply(actor.organizationId(), detail.templateVersionId(), structure)) {
            com.jsd.aird.shared.excel.WorkbookStructure.validate(json, model.path("documentSnapshot"), structure);
            if (com.jsd.aird.shared.lab.LabWorkbook.supported(detail.templateSnapshot())) {
                var snapshot = com.jsd.aird.shared.lab.LabWorkbook.prepare(json, model.path("documentSnapshot"), detail.templateSnapshot(), detail.summary().id().toString());
                var previousModel=model;
                model = com.jsd.aird.shared.lab.LabWorkbook.extract(json, snapshot, model, detail.summary().id().toString(),
                        new com.jsd.aird.shared.lab.LabNumericReviews(model,null,""),previousModel);
                validateNewRecipeValues(previousModel,(ObjectNode)model,previousModel.path("documentSnapshot"),false);
            }
            model = com.jsd.aird.shared.excel.WorkbookStructure.project(json, model.path("documentSnapshot"), model);
        }
        // Workflow transitions increment revision without changing reviewed data.
        // Expose the effective revision consistently, including existing records.
        for (var key : List.of("importDataReview", "templateDataReview")) {
            if (!model.path(key).isObject() || !model.path(key).path("confirmed").asBoolean()) continue;
            var marker = (ObjectNode) model.path(key);
            boolean confirmed = key.equals("importDataReview")
                    ? importReviewMatches(marker, model.path("documentSnapshot"))
                    : templateReviewMatches(marker, detail.templateVersionId(), model);
            marker.put("confirmed", confirmed);
            if (confirmed) marker.put("confirmedRevision", detail.summary().revision());
        }
        return new Detail(detail.summary(), detail.currentVersionId(), detail.sourceFileId(), detail.templateVersionId(),
                detail.templateSnapshotHash(), detail.templateSnapshot(),
                model,
                detail.reviews(), detail.attachments());
    }

    private Version normalize(Version version) {
        return new Version(version.id(), version.versionNo(), version.status(), version.templateVersionId(),
                version.snapshotHash(), version.templateSnapshot(),
                editModels.normalize(version.editModel(), version.id()), version.revisionReason(),
                version.submittedAt(), version.publishedAt(), version.createdAt(), version.createdBy());
    }

    private JsonNode object(JsonNode value, String fieldName) {
        if (value == null) {
            return json.createObjectNode();
        }
        if (!value.isObject()) {
            throw validation(fieldName + "必须是JSON对象");
        }
        return value;
    }

    private static String requiredText(String value, String message) {
        if (value == null || value.isBlank()) {
            throw validation(message);
        }
        return value.strip();
    }

    private static String defaultText(String value, String defaultValue) {
        return value == null || value.isBlank() ? defaultValue : value.strip();
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }

    private static ApiException validation(String message) {
        return new ApiException(ApiErrorCode.VALIDATION_ERROR, message);
    }

    public record CreateCommand(
            String experimentNo,
            String title,
            UUID categoryId,
            String categoryName,
            String sourceType,
            UUID projectId,
            UUID stageId,
            UUID taskId,
            String ownerName,
            LocalDate experimentDate,
            UUID sourceFileId,
            UUID templateVersionId,
            String templateSnapshotHash,
            JsonNode templateSnapshot,
            JsonNode editModel
    ) {}

    public record DraftCommand(
            String experimentNo,
            String title,
            UUID categoryId,
            String categoryName,
            UUID projectId,
            UUID stageId,
            UUID taskId,
            String ownerName,
            LocalDate experimentDate,
            UUID templateVersionId,
            String templateSnapshotHash,
            JsonNode templateSnapshot,
            JsonNode editModel
    ) {}
}
