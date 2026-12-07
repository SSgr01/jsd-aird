package com.jsd.aird.tpl.application;

import java.io.ByteArrayInputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.ops.application.port.JobDeadline;
import com.jsd.aird.ops.application.port.FileObjectRepository;
import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.json.JsonCanonicalizer;
import com.jsd.aird.shared.security.ActorContext;
import com.jsd.aird.tpl.api.OfficeStructureParser;
import com.jsd.aird.tpl.api.RecognitionModelClient;
import com.jsd.aird.tpl.application.port.TemplateImportRepository;
import com.jsd.aird.tpl.application.port.TemplateRepository;
import com.jsd.aird.tpl.application.port.TemplateVisualRenderer;
import com.jsd.aird.tpl.api.WorkbookSnapshotStructureParser;
import com.jsd.aird.tpl.api.TemplateFormat;
import com.jsd.aird.tpl.domain.TemplateStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;

@Service
public class TemplateImportService {

    private static final Logger log = LoggerFactory.getLogger(TemplateImportService.class);

    private final TemplateImportRepository repository;
    private final FileObjectRepository fileRepository;
    private final ObjectStorage objectStorage;
    private final List<OfficeStructureParser> parsers;
    private final ObjectMapper objectMapper;
    private final RecognitionModelClient recognitionModelClient;
    private final RuleBasedRecognitionEngine ruleRecognitionEngine;
    private final WorkbookSnapshotStructureParser snapshotStructureParser;
    private final WorkbookQualityAnalyzer qualityAnalyzer;
    private final JsonCanonicalizer canonicalizer;
    private final TemplateRepository templateRepository;
    private final TemplateVisualRenderer visualRenderer;
    private final ModelSemanticViewBuilder semanticViewBuilder;
    private final RecognitionCoverageValidator coverageValidator;
    private final StructureProposalResolver structureProposalResolver;
    private final PhysicalStructureFieldCompiler physicalFieldCompiler;
    private final ColumnTableLayoutCompiler columnTableLayoutCompiler;
    private final ExperimentMatrixCandidateDetector experimentMatrixCandidateDetector;
    private final com.jsd.aird.iam.api.AuthorizationService authorization;

    public TemplateImportService(
            TemplateImportRepository repository,
            FileObjectRepository fileRepository,
            ObjectStorage objectStorage,
            List<OfficeStructureParser> parsers,
            ObjectMapper objectMapper,
            RecognitionModelClient recognitionModelClient,
            RuleBasedRecognitionEngine ruleRecognitionEngine,
            WorkbookSnapshotStructureParser snapshotStructureParser,
            WorkbookQualityAnalyzer qualityAnalyzer,
            JsonCanonicalizer canonicalizer,
            TemplateRepository templateRepository,
            TemplateVisualRenderer visualRenderer,
            com.jsd.aird.iam.api.AuthorizationService authorization
    ) {
        this.repository = repository;
        this.fileRepository = fileRepository;
        this.objectStorage = objectStorage;
        this.parsers = List.copyOf(parsers);
        this.objectMapper = objectMapper;
        this.recognitionModelClient = recognitionModelClient;
        this.ruleRecognitionEngine = ruleRecognitionEngine;
        this.snapshotStructureParser = snapshotStructureParser;
        this.qualityAnalyzer = qualityAnalyzer;
        this.canonicalizer = canonicalizer;
        this.templateRepository = templateRepository;
        this.visualRenderer = visualRenderer;
        this.semanticViewBuilder = new ModelSemanticViewBuilder(objectMapper);
        this.coverageValidator = new RecognitionCoverageValidator(objectMapper);
        this.structureProposalResolver = new StructureProposalResolver(objectMapper);
        this.physicalFieldCompiler = new PhysicalStructureFieldCompiler(objectMapper);
        this.columnTableLayoutCompiler = new ColumnTableLayoutCompiler(objectMapper);
        this.experimentMatrixCandidateDetector = new ExperimentMatrixCandidateDetector(objectMapper);
        this.authorization = authorization;
    }

    @Transactional
    public TemplateImportRepository.ImportJobView create(UUID fileId, TemplateFormat format) {
        return create(fileId, format, null, false, "UPLOAD");
    }

    /** Runs the same Excel recognition pipeline for an experiment-owned upload. */
    @Transactional(rollbackFor = Exception.class)
    public ExperimentWorkbookRecognition recognizeForExperiment(
            UUID organizationId, UUID actorId, UUID fileId, UUID originalFileId
    ) {
        var file = fileRepository.find(organizationId, fileId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.FILE_NOT_READY));
        var importJobId = UUID.randomUUID();
        repository.enqueueStandalone(new TemplateImportRepository.NewImportJob(
                importJobId, UUID.randomUUID(), organizationId, fileId, TemplateFormat.XLSX,
                actorId, "OFFICE_FILE", "WORKBOOK", null, null, null, null,
                file.sha256(), true, null, "EXPERIMENT_UPLOAD",
                originalFileId, fileId, originalFileId.equals(fileId) ? "XLSX" : "XLS",
                "XLSX", originalFileId.equals(fileId) ? "PASSTHROUGH" : "NORMALIZED",
                "实验 Excel 识别"
        ));
        try {
            var result = process(importJobId, organizationId, fileId, TemplateFormat.XLSX);
            carryTemplateReviewDecisions(organizationId, actorId, file.sha256(), importJobId);
            return new ExperimentWorkbookRecognition(result.path("initialEditorSnapshot"), result,
                    repository.listSuggestions(organizationId, importJobId));
        } catch (RuntimeException exception) {
            repository.fail(importJobId, exception.getMessage());
            throw exception;
        }
    }

    /**
     * Runs the same Excel recognition pipeline over a stored workbook snapshot.
     * Image experiment imports OCR-project the photo into a workbook snapshot;
     * staging that snapshot as a JSON file lets this path reuse the whole
     * recognition pipeline without converting the snapshot back to XLSX.
     */
    @Transactional(rollbackFor = Exception.class)
    public ExperimentWorkbookRecognition recognizeForExperimentSnapshot(
            UUID organizationId, UUID actorId, UUID snapshotFileId, UUID originalFileId
    ) {
        var file = fileRepository.find(organizationId, snapshotFileId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.FILE_NOT_READY));
        var importJobId = UUID.randomUUID();
        repository.enqueueStandalone(new TemplateImportRepository.NewImportJob(
                importJobId, UUID.randomUUID(), organizationId, snapshotFileId, TemplateFormat.XLSX,
                actorId, "OFFICE_FILE", "WORKBOOK", null, null, null, null,
                file.sha256(), true, null, "EXPERIMENT_UPLOAD",
                originalFileId, snapshotFileId, "IMAGE", "SNAPSHOT", "NORMALIZED",
                "实验图片 OCR 工作簿识别"
        ));
        try {
            var result = processSnapshot(importJobId, organizationId, snapshotFileId);
            carryTemplateReviewDecisions(organizationId, actorId, file.sha256(), importJobId);
            return new ExperimentWorkbookRecognition(result.path("initialEditorSnapshot"), result,
                    repository.listSuggestions(organizationId, importJobId));
        } catch (RuntimeException exception) {
            repository.fail(importJobId, exception.getMessage());
            throw exception;
        }
    }

    /** Keep the review result of an already imported identical template workbook. */
    private void carryTemplateReviewDecisions(
            UUID organizationId, UUID actorId, String sourceSha256, UUID experimentImportJobId
    ) {
        var templateJob = repository.findReviewedTemplateSource(organizationId, sourceSha256, TemplateFormat.XLSX)
                .orElse(null);
        if (templateJob == null) return;
        var reviewedJob = repository.findLatestForVersion(organizationId, templateJob.generatedTemplateVersionId())
                .orElse(templateJob);
        var accepted = repository.listSuggestions(organizationId, reviewedJob.id()).stream()
                .filter(item -> "ACCEPTED".equals(item.decision()))
                .map(this::reviewPositionKey)
                .filter(key -> !key.isBlank())
                .collect(java.util.stream.Collectors.toSet());
        if (accepted.isEmpty()) return;
        for (var suggestion : repository.listSuggestions(organizationId, experimentImportJobId)) {
            if (!"PENDING".equals(suggestion.decision())
                    || !accepted.contains(reviewPositionKey(suggestion))) continue;
            repository.decideSuggestion(organizationId, suggestion.recognitionRunId(),
                    suggestion.id(), "ACCEPTED", actorId);
        }
    }

    private String reviewPositionKey(TemplateImportRepository.RecognitionSuggestionView suggestion) {
        var payload = suggestion.payload();
        var locator = payload.path("locator");
        var position = locator.path("labelRange").asText("");
        if (position.isBlank()) position = locator.path("labelAddress").asText("");
        if (position.isBlank()) position = locator.path("range").asText("");
        if (position.isBlank()) position = locator.path("address").asText("");
        if (position.isBlank()) position = locator.path("valueRange").asText("");
        if (position.isBlank()) return "";
        return suggestion.suggestionType() + "|" + locator.path("sheetId").asText("")
                + "|" + position.toUpperCase(Locale.ROOT) + "|"
                + payload.path("fieldName").asText("").strip();
    }

    public record ExperimentWorkbookRecognition(
            JsonNode snapshot, JsonNode result,
            List<TemplateImportRepository.RecognitionSuggestionView> suggestions
    ) { }

    @Transactional
    public TemplateImportRepository.ImportJobView create(
            UUID fileId, TemplateFormat format, UUID categoryId, boolean duplicateOverride, String operationSource
    ) {
        return create(fileId, format, categoryId, duplicateOverride, operationSource,
                fileId, fileId, format.name(), format.name(), "PASSTHROUGH", "当前文件已是标准模板工作区格式");
    }

    @Transactional
    public TemplateImportRepository.ImportJobView create(
            UUID fileId, TemplateFormat format, UUID categoryId, boolean duplicateOverride, String operationSource,
            UUID originalSourceFileId, UUID normalizedSourceFileId, String originalFormat,
            String normalizedFormat, String normalizationStatus, String normalizationMessage
    ) {
        var actor = ActorContext.required();
        var file = fileRepository.find(actor.organizationId(), fileId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.FILE_NOT_READY));
        if (originalSourceFileId != null) fileRepository.find(actor.organizationId(), originalSourceFileId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.FILE_NOT_READY));
        if (categoryId != null) templateRepository.findCategory(actor.organizationId(), categoryId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "分类不存在"));
        var duplicate = repository.findDuplicate(actor.organizationId(), file.sha256(), format).orElse(null);
        if (duplicate != null && !duplicateOverride) {
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,
                    "该文件已经上传过，请查看原识别任务或确认重新解析：" + duplicate.id());
        }
        var importJobId = UUID.randomUUID();
        repository.enqueue(new TemplateImportRepository.NewImportJob(
                importJobId,
                UUID.randomUUID(),
                actor.organizationId(),
                fileId,
                format,
                actor.userId(),
                "OFFICE_FILE", "WORKBOOK", null, null, null,
                categoryId, file.sha256(), duplicateOverride,
                duplicate == null ? null : duplicate.id(),
                operationSource == null || operationSource.isBlank() ? "UPLOAD" : operationSource,
                originalSourceFileId == null ? fileId : originalSourceFileId,
                normalizedSourceFileId == null ? fileId : normalizedSourceFileId,
                originalFormat == null ? format.name() : originalFormat,
                normalizedFormat == null ? format.name() : normalizedFormat,
                normalizationStatus == null ? "PASSTHROUGH" : normalizationStatus,
                normalizationMessage == null ? "" : normalizationMessage
        ));
        templateRepository.appendAudit(actor.organizationId(), actor.userId(),
                duplicateOverride ? "TEMPLATE_IMPORT_DUPLICATE_OVERRIDDEN" : "TEMPLATE_IMPORT_CREATED",
                "TEMPLATE_IMPORT_JOB", importJobId,
                objectMapper.createObjectNode()
                        .put("format", format.name())
                        .put("categoryId", categoryId == null ? "" : categoryId.toString())
                        .put("sourceSha256", file.sha256())
                        .put("duplicateSourceJobId", duplicate == null ? "" : duplicate.id().toString())
                        .put("operationSource", operationSource == null ? "UPLOAD" : operationSource));
        return repository.find(actor.organizationId(), importJobId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "导入任务不存在"));
    }

    @Transactional
    public TemplateImportRepository.ImportJobView retryCurrentDraft(
            UUID importJobId, String source, String baseWorkspaceHash
    ) {
        var actor = ActorContext.required();
        if (!Set.of("CURRENT_DRAFT_SNAPSHOT", "ORIGINAL_FILE").contains(source)) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "重试来源不受支持");
        }
        var job = repository.find(actor.organizationId(), importJobId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "导入任务不存在"));
        if (!List.of("PARSED", "FAILED").contains(job.status())) {
            throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT, "该导入任务已有识别正在运行");
        }
        UUID versionId = repository.findGeneratedVersionId(importJobId).orElse(null);
        TemplateRepository.TemplateWorkspace workspace = null;
        UUID sourceFileId;
        String sourceKind;
        TemplateFormat sourceFormat;
        if ("CURRENT_DRAFT_SNAPSHOT".equals(source)) {
            if (versionId == null) {
                throw new ApiException(ApiErrorCode.BAD_REQUEST, "请先由该导入任务生成模板草稿，或选择原始文件重试");
            }
            workspace = templateRepository.findWorkspace(actor.organizationId(), versionId)
                    .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "模板草稿不存在"));
            if (workspace.status() != TemplateStatus.DRAFT || workspace.format() != TemplateFormat.XLSX) {
                throw new ApiException(ApiErrorCode.TEMPLATE_VERSION_IMMUTABLE, "只有 Excel 草稿可以重试识别");
            }
            if (baseWorkspaceHash == null || !baseWorkspaceHash.equals(workspace.workspaceHash())) {
                throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT, "草稿已发生变化，请刷新列表后重试");
            }
            sourceFileId = workspace.snapshotFileId();
            sourceKind = "UNIVER_SNAPSHOT";
            sourceFormat = TemplateFormat.XLSX;
            // Older imported drafts were created before editor snapshots were persisted.
            // Keep the existing retry action usable for those jobs by replaying the
            // original workbook; a saved current snapshot always remains preferred.
            if (sourceFileId == null) {
                sourceFileId = repository.findOriginalSourceFileId(actor.organizationId(), versionId)
                        .orElseThrow(() -> new ApiException(ApiErrorCode.FILE_NOT_READY,
                                "当前草稿没有快照，且原始 Excel 已不可用"));
                sourceKind = "OFFICE_FILE";
            }
        } else {
            sourceFileId = job.sourceFileId();
            sourceKind = "OFFICE_FILE";
            sourceFormat = job.format();
        }
        fileRepository.find(actor.organizationId(), sourceFileId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.FILE_NOT_READY));
        var asyncJobId = UUID.randomUUID();
        var enqueued = repository.enqueueRerun(new TemplateImportRepository.RerunImportJob(
                importJobId, asyncJobId, actor.organizationId(), sourceFileId,
                sourceFormat, actor.userId(), job.recognitionRunId(),
                "CURRENT_DRAFT_SNAPSHOT".equals(source)
                        ? "MANUAL_RERUN_CURRENT_DRAFT" : "MANUAL_RERUN_ORIGINAL_FILE", sourceKind
        ));
        if (!enqueued) {
            throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT, "该导入任务已有识别正在运行");
        }
        templateRepository.appendAudit(
                actor.organizationId(), actor.userId(), "TEMPLATE_IMPORT_RETRIED",
                "TEMPLATE_VERSION", versionId == null ? importJobId : versionId,
                objectMapper.createObjectNode()
                        .put("importJobId", importJobId.toString())
                        .put("parentRunId", job.recognitionRunId() == null ? "" : job.recognitionRunId().toString())
                        .put("source", source)
                        .put("baseWorkspaceHash", baseWorkspaceHash == null ? "" : baseWorkspaceHash)
        );
        return repository.find(actor.organizationId(), importJobId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "识别任务不存在"));
    }

    public TemplateImportRepository.ImportJobView get(UUID importJobId) {
        var actor = ActorContext.required();
        authorization.require(new com.jsd.aird.iam.api.PermissionCheck(actor.organizationId(), actor.userId(),
                "template.upload.view", "TEMPLATE_IMPORT", importJobId, "READ"));
        return repository.find(actor.organizationId(), importJobId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "导入任务不存在"));
    }

    public JsonNode renderContext(UUID importJobId) {
        var job = get(importJobId);
        var context = objectMapper.createObjectNode()
                .put("importJobId", importJobId.toString())
                .put("sourceFileId", job.sourceFileId().toString())
                .put("ready", job.result() != null
                        && job.result().path("initialEditorSnapshot").isObject())
                .put("visualStatus", job.result() == null
                        ? "NOT_STARTED"
                        : job.result().path("visualRender").path("status").asText("JSON_FALLBACK"));
        if (job.result() != null && job.result().path("visualRender").isObject()) {
            context.set("visualRender", job.result().path("visualRender").deepCopy());
        }
        if (job.result() != null && job.result().path("initialEditorSnapshot").isObject()) {
            context.set("snapshot", job.result().path("initialEditorSnapshot").deepCopy());
        } else {
            context.set("snapshot", objectMapper.createObjectNode());
        }
        return context;
    }

    /**
     * Returns the safe, structured Word projection produced during import.  The
     * projection intentionally excludes raw OOXML and is suitable for the web
     * structure tree, compatibility panel, and field-location workflow.
     */
    public JsonNode documentStructure(UUID importJobId) {
        var job = get(importJobId);
        if (job.format() != TemplateFormat.DOCX) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "只有 Word 导入任务提供文档结构");
        }
        var documentIr = job.structureSummary() == null
                ? null : job.structureSummary().path("documentIR");
        if (documentIr == null || !documentIr.isObject()) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "Word 文档结构尚未生成");
        }
        return documentIr.deepCopy();
    }

    public List<TemplateImportRepository.ImportJobView> list() {
        var actor = ActorContext.required();
        return repository.list(actor.organizationId(), uploadScope());
    }

    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public com.jsd.aird.shared.api.PageResponse<TemplateImportRepository.ImportJobView> page(
            String status, String keyword, int page, int size) {
        var actor = ActorContext.required();
        return repository.page(actor.organizationId(), uploadScope(), status, keyword,
                Math.max(1, page), Math.max(1, Math.min(size, 100)));
    }

    public List<TemplateImportRepository.ImportTarget> listTargets() {
        var actor = ActorContext.required();
        return repository.listTargets(actor.organizationId(), uploadScope());
    }

    private com.jsd.aird.iam.api.RecordDataScope uploadScope() {
        var actor = ActorContext.required();
        var scope = authorization.resolveScope(new com.jsd.aird.iam.api.PermissionCheck(actor.organizationId(),
                actor.userId(), "template.upload.view", "TEMPLATE_IMPORT", null, "READ"));
        if (!scope.allowed()) throw new ApiException(ApiErrorCode.PERMISSION_DENIED, "没有模板上传文件查看权限");
        return new com.jsd.aird.iam.api.RecordDataScope(scope.scopeType(), actor.userId(), scope.targetIds());
    }

    public List<TemplateImportRepository.RecognitionSuggestionView> listSuggestions(UUID importJobId) {
        var actor = ActorContext.required();
        get(importJobId);
        return repository.listSuggestions(actor.organizationId(), importJobId);
    }

    public List<TemplateImportRepository.RecognitionCallView> listRecognitionCalls(UUID importJobId) {
        var actor = ActorContext.required();
        get(importJobId);
        return repository.listRecognitionCalls(actor.organizationId(), importJobId);
    }

    @Transactional
    public void delete(UUID importJobId) {
        var actor = ActorContext.required();
        var job = repository.find(actor.organizationId(), importJobId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "导入任务不存在"));
        if (!java.util.Set.of("PARSED", "FAILED", "CANCELLED").contains(job.status())) {
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "处理中记录不可删除，请等待识别结束");
        }
        if (repository.delete(actor.organizationId(), importJobId) == 0) {
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "记录状态已变化，请刷新后重试");
        }
    }

    @Transactional
    public List<TemplateImportRepository.RecognitionSuggestionView> confirmAll(UUID importJobId) {
        var actor = ActorContext.required();
        var job = repository.find(actor.organizationId(), importJobId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "导入任务不存在"));
        var result = job.result();
        var canonicalStatus = result == null ? "PROVISIONAL"
                : result.path("canonicalStatus").asText("PROVISIONAL");
        // Field confirmation is what moves recognitionStatus/publicationReadiness
        // to their final values. Requiring those final values here created a
        // circular gate: a structurally confirmed workbook could never use the
        // "confirm all fields" action because its fields were still pending.
        // Only the canonical structure must already be resolved; this endpoint
        // then confirms every formally confirmable field beneath it.
        if (!"CONFIRMED".equals(canonicalStatus)) {
            throw new ApiException(ApiErrorCode.BINDING_INVALID,
                    "识别结果仍需人工结构确认，不能批量确认全部候选");
        }
        // Structure confirmation and user field confirmation are deliberately
        // separate boundaries. First persist already-resolved canonical
        // parents, then confirm their clear fields. `reviewRequired=true` is
        // expected here: the explicit click is the review decision.
        var suggestions = repository.listSuggestions(actor.organizationId(), importJobId);
        for (var suggestion : suggestions) {
            if (!"PENDING".equals(suggestion.decision())
                    || !RecognitionCandidatePolicy.isStructural(suggestion.payload())
                    || !RecognitionCandidatePolicy.isFormallyConfirmable(suggestion.payload())) continue;
            repository.decideSuggestion(actor.organizationId(), job.recognitionRunId(), suggestion.id(),
                    "ACCEPTED", actor.userId());
        }
        for (var suggestion : suggestions) {
            if (!"PENDING".equals(suggestion.decision())
                    || !RecognitionCandidatePolicy.isOneClickFieldConfirmable(suggestion.payload())
                    || !hasConfirmedOrConfirmableParent(suggestion, suggestions)) continue;
            repository.decideSuggestion(actor.organizationId(), job.recognitionRunId(), suggestion.id(),
                    "ACCEPTED", actor.userId());
        }
        return repository.listSuggestions(actor.organizationId(), importJobId);
    }

    private boolean hasConfirmedOrConfirmableParent(
            TemplateImportRepository.RecognitionSuggestionView suggestion,
            List<TemplateImportRepository.RecognitionSuggestionView> suggestions
    ) {
        var payload = suggestion.payload();
        if (!"CHILD".equals(payload.path("suggestionLevel").asText(""))) return true;
        var parentBindingId = payload.path("parentBindingId").asText("");
        var parentRelationId = payload.path("parentRelationId").asText("");
        var parentBlockId = payload.path("parentBlockId").asText("");
        if (parentBindingId.isBlank() && parentRelationId.isBlank() && parentBlockId.isBlank()) return false;
        return suggestions.stream().anyMatch(parent -> {
            var parentPayload = parent.payload();
            var identityMatches = (!parentBindingId.isBlank()
                    && parentBindingId.equals(parentPayload.path("bindingId").asText("")))
                    || (!parentRelationId.isBlank()
                    && parentRelationId.equals(parentPayload.path("relationId").asText("")))
                    || (!parentBlockId.isBlank()
                    && parentBlockId.equals(parentPayload.path("blockId").asText("")));
            return identityMatches
                    && RecognitionCandidatePolicy.isStructural(parentPayload)
                    && ("ACCEPTED".equals(parent.decision())
                    || RecognitionCandidatePolicy.isFormallyConfirmable(parentPayload));
        });
    }

    @Transactional
    public TemplateImportRepository.RecognitionSuggestionView decideSuggestion(
            UUID importJobId,
            UUID suggestionId,
            String decision
    ) {
        if (!"ACCEPTED".equals(decision) && !"REJECTED".equals(decision)) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "建议处理结果只能是 ACCEPTED 或 REJECTED");
        }
        var actor = ActorContext.required();
        var job = repository.find(actor.organizationId(), importJobId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "导入任务不存在"));
        if (job.recognitionRunId() == null) {
            throw new ApiException(ApiErrorCode.NOT_FOUND, "识别运行尚未创建");
        }
        var suggestion = repository.listSuggestions(actor.organizationId(), importJobId).stream()
                .filter(item -> suggestionId.equals(item.id())).findFirst()
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "识别建议不存在"));
        if (RecognitionCandidatePolicy.isStructural(suggestion.payload())
                || suggestion.payload().path("resolutionGroupId").asText("").length() > 0
                || suggestion.payload().path("structureConflict").asBoolean(false)) {
            throw new ApiException(ApiErrorCode.BINDING_INVALID,
                    "结构候选必须通过结构冲突组选择，不能单独确认");
        }
        return repository.decideSuggestion(
                        actor.organizationId(), job.recognitionRunId(), suggestionId, decision, actor.userId()
                )
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "识别建议不存在"));
    }

    public JsonNode process(UUID importJobId, UUID organizationId, UUID fileId, TemplateFormat format) {
        return process(importJobId, organizationId, fileId, format, null, "INITIAL_RECOGNITION");
    }

    public JsonNode process(
            UUID importJobId,
            UUID organizationId,
            UUID fileId,
            TemplateFormat format,
            UUID parentRunId,
            String runReason
    ) {
        repository.updateProgress(importJobId, 15, "LOADING_FILE");
        var file = fileRepository.find(organizationId, fileId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.FILE_NOT_READY));
        var parser = parsers.stream()
                .filter(candidate -> candidate.format() == format)
                .findFirst()
                .orElseThrow(() -> new IllegalStateException("No parser for " + format));
        try (var stored = objectStorage.get(file.objectKey())) {
            repository.updateProgress(importJobId, 35, "READING_STRUCTURE");
            var parsed = parser.parse(stored.stream());
            return recognizeParsed(
                    importJobId, organizationId, format, file.originalName(), parsed,
                    "WORKBOOK", null, null, parentRunId,
                    runReason == null || runReason.isBlank() ? "INITIAL_RECOGNITION" : runReason
            );
        } catch (ApiException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IllegalStateException("Import parsing failed", exception);
        }
    }

    public JsonNode processSnapshot(UUID importJobId, UUID organizationId, UUID fileId) {
        return processSnapshot(importJobId, organizationId, fileId, "WORKBOOK", null, null, null);
    }

    public JsonNode processSnapshot(
            UUID importJobId,
            UUID organizationId,
            UUID fileId,
            String scope,
            String sheetId,
            String address,
            JsonNode snapshotFragment
    ) {
        return processSnapshot(importJobId, organizationId, fileId, scope, sheetId, address,
                snapshotFragment, null, "INITIAL_RECOGNITION");
    }

    public void markTerminalFailure(UUID importJobId, String message) {
        repository.fail(importJobId, message);
    }

    public JsonNode processSnapshot(
            UUID importJobId,
            UUID organizationId,
            UUID fileId,
            String scope,
            String sheetId,
            String address,
            JsonNode snapshotFragment,
            UUID parentRunId,
            String runReason
    ) {
        repository.updateProgress(importJobId, 15, "LOADING_FILE");
        var file = fileRepository.find(organizationId, fileId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.FILE_NOT_READY));
        try (var stored = objectStorage.get(file.objectKey())) {
            repository.updateProgress(importJobId, 35, "READING_STRUCTURE");
            OfficeStructureParser.ParseResult parsed;
            if (snapshotFragment != null && snapshotFragment.isObject()
                    && snapshotFragment.path("operations").isArray()) {
                var snapshot = objectMapper.readTree(stored.stream());
                if (snapshotFragment.path("operations").size() > 200
                        || !validFragmentScope(snapshotFragment, scope, sheetId, address)
                        || !qualityAnalyzer.apply(snapshot, snapshotFragment)) {
                    throw new ApiException(ApiErrorCode.BAD_REQUEST, "增量识别的工作簿片段已失效，请保存后重试");
                }
                parsed = snapshotStructureParser.parse(new ByteArrayInputStream(
                        objectMapper.writeValueAsBytes(snapshot)
                ));
            } else {
                parsed = snapshotStructureParser.parse(stored.stream());
            }
            return recognizeParsed(
                    importJobId, organizationId, TemplateFormat.XLSX, file.originalName(), parsed,
                    scope, sheetId, address, parentRunId, runReason
            );
        } catch (ApiException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IllegalStateException("Snapshot recognition failed", exception);
        }
    }

    private JsonNode recognizeParsed(
            UUID importJobId,
            UUID organizationId,
            TemplateFormat format,
            String sourceFileName,
            OfficeStructureParser.ParseResult parsed,
            String scope,
            String requestedSheetId,
            String requestedAddress
    ) {
        return recognizeParsed(importJobId, organizationId, format, sourceFileName, parsed,
                scope, requestedSheetId, requestedAddress, null, "INITIAL_RECOGNITION");
    }

    private JsonNode recognizeParsed(
            UUID importJobId,
            UUID organizationId,
            TemplateFormat format,
            String sourceFileName,
            OfficeStructureParser.ParseResult parsed,
            String scope,
            String requestedSheetId,
            String requestedAddress,
            UUID parentRunId,
            String runReason
    ) {
        MDC.put("importJobId", importJobId.toString());
        try {
            return recognizeParsedInternal(importJobId, organizationId, format, sourceFileName, parsed,
                    scope, requestedSheetId, requestedAddress, parentRunId, runReason);
        } finally {
            MDC.remove("recognitionCallId");
            MDC.remove("recognitionRunId");
            MDC.remove("importJobId");
        }
    }

    private JsonNode recognizeParsedInternal(
            UUID importJobId,
            UUID organizationId,
            TemplateFormat format,
            String sourceFileName,
            OfficeStructureParser.ParseResult parsed,
            String scope,
            String requestedSheetId,
            String requestedAddress,
            UUID parentRunId,
            String runReason
    ) {
        var issues = new java.util.ArrayList<>(parsed.issues());
        var workingParsed = parsed;
        var structureVersion = workingParsed.structureSummary().path("structureVersion").asInt();
        if (format == TemplateFormat.XLSX && structureVersion != 6) {
            throw new IllegalStateException("Excel 识别仅支持 structureVersion 6");
        }
        var qualityAnalysis = format == TemplateFormat.XLSX
                ? qualityAnalyzer.analyze(
                        workingParsed.structureSummary(), workingParsed.initialEditorSnapshot(),
                        mappedLocations(importJobId, organizationId), false
                )
                : new WorkbookQualityAnalyzer.Analysis(
                        workingParsed.initialEditorSnapshot(), List.of(), false
                );
        var beforeSnapshotHash = canonicalizer.hash(workingParsed.initialEditorSnapshot());
        var modelRegions = modelRegions(
                workingParsed.structureSummary(), format, scope, requestedSheetId, requestedAddress
        );
        // Structure primitive discovery is CPU-heavy on large bordered sheets.
        // Keep one physical snapshot for the recognition run instead of
        // re-discovering the same regions before and after the model calls.
        var physicalRegionFacts = coverageValidator.physicalRegions(workingParsed.structureSummary());
        log.info("workbook_parsed importJobId={} format={} scope={} sheets={} semanticCells={} formulas={} mergedRanges={}",
                importJobId, format, scope, workingParsed.structureSummary().path("sheets").size(),
                semanticCellCount(workingParsed.structureSummary()),
                workingParsed.structureSummary().path("formulas").size(),
                workingParsed.structureSummary().path("mergedRanges").size());
        var recognitionRunId = repository.startRecognitionRun(
                importJobId, scope, structureVersion,
                workingParsed.initialEditorSnapshot().path("snapshotFormatVersion").asInt(3),
                modelRegions.size(), parentRunId, runReason
        );
        repository.updateRecognitionRunSnapshot(
                recognitionRunId, beforeSnapshotHash,
                runReason == null || runReason.isBlank() ? "INITIAL_RECOGNITION" : runReason);
        repository.saveRenderSnapshot(importJobId, workingParsed.initialEditorSnapshot());
        repository.updateProgress(importJobId, 48, "RECOGNIZING_FIELDS");
        repository.updateProgress(importJobId, 52, "RENDERING_OPTIONAL_VISUAL");
        var visualRender = format == TemplateFormat.XLSX && !repository.isExperimentUpload(importJobId)
                ? visualRenderer.render(importJobId)
                : TemplateVisualRenderer.RenderResult.unavailable(
                        "NOT_APPLICABLE", "当前格式不执行 Excel 视觉渲染"
                );
        var visualInput = visualRender.rendered() ? visualRender.modelNode(objectMapper) : null;
        var ruleBatch = ruleRecognitionEngine.recognize(format, sourceFileName, workingParsed.structureSummary());
        var deterministicSimpleRowTable = format == TemplateFormat.XLSX
                && ruleRecognitionEngine.isSimpleRowTableWorkbook(workingParsed.structureSummary());
        var suggestionCount = ruleBatch.suggestions().size();
        var modelStatus = "NOT_CONFIGURED";
        var recognitionStatus = "REVIEW_REQUIRED";
        var recognitionCoverage = coverageValidator.physicalReport(
                workingParsed.structureSummary(), physicalRegionFacts, "模型语义识别尚未完成"
        );
        var modelQualityIssues = new java.util.ArrayList<RecognitionModelClient.QualityIssueSuggestion>();
        modelQualityIssues.addAll(ruleBatch.qualityIssues());
        var modelCallCount = 0;
        var succeededCalls = 0;
        var failedCalls = 0;
        var truncatedCalls = 0;
        MDC.put("recognitionRunId", recognitionRunId.toString());
        log.info("recognition_run_started runId={} importJobId={} format={} scope={} sheets={}",
                recognitionRunId, importJobId, format, scope,
                workingParsed.structureSummary().path("sheets").size());
        if (recognitionModelClient.isConfigured() && format == TemplateFormat.XLSX
                && !deterministicSimpleRowTable) {
            repository.updateProgress(importJobId, 65, "DISCOVERING_STRUCTURE_REGIONS");
            var staged = recognizeInStages(importJobId, recognitionRunId, format, sourceFileName,
                    workingParsed.structureSummary(), scope, requestedSheetId, requestedAddress, visualInput,
                    "STRUCTURE_DISCOVERY", "REGION_FIELDS", physicalRegionFacts);
            modelCallCount += staged.callCount();
            succeededCalls += staged.succeededCalls();
            failedCalls += staged.failedCalls();
            truncatedCalls += staged.truncatedCalls();
            modelQualityIssues.addAll(staged.batch().qualityIssues());
            // Persist physical parents before model children.  Model payloads
            // carry logical parentRelationId values; the repository resolves
            // those to the ids generated for this run and inserts children
            // only after their parents exist.
            repository.replacePhysicalSuggestions(importJobId, recognitionRunId,
                    batchByOrigin(staged.batch(), "PHYSICAL"));
            repository.replaceModelSuggestions(importJobId, recognitionRunId,
                    batchByOrigin(staged.batch(), "MODEL"));
            ruleBatch = removeRuleDuplicates(ruleBatch, staged.batch());
            suggestionCount = ruleBatch.suggestions().size() + staged.batch().suggestions().size();
            recognitionStatus = staged.recognitionStatus();
            recognitionCoverage = staged.coverageReport();
            var hasRecoveryDiagnostics = modelQualityIssues.stream().anyMatch(issue ->
                    issue.evidence() != null && issue.evidence().isArray()
                            && issue.evidence().findValue("internalRecovery") != null);
            modelStatus = truncatedCalls > 0 ? "TRUNCATED"
                    : failedCalls == 0 && !hasRecoveryDiagnostics ? "COMPLETED"
                    : failedCalls == 0 ? "PARTIAL"
                    : staged.batch().suggestions().isEmpty() && ruleBatch.suggestions().isEmpty() ? "FAILED" : "PARTIAL";
            if (!"COMPLETE".equals(recognitionStatus) && "COMPLETED".equals(modelStatus)) {
                modelStatus = "PARTIAL";
            }
            repository.completeRecognitionRun(recognitionRunId,
                    "TRUNCATED".equals(modelStatus) ? "PARTIAL" : modelStatus);
            if (failedCalls > 0) {
                issues.add(new OfficeStructureParser.ParseIssue(
                        "WARNING", "MODEL_RECOGNITION_FAILED",
                        "完整工作簿语义识别暂时失败，请检查模型协议或稍后重新识别。",
                        objectMapper.createObjectNode()
                ));
            }
        } else if (format == TemplateFormat.DOCX) {
            repository.updateProgress(importJobId, 65, "RECOGNIZING_WORD_FIELDS");
            if (recognitionModelClient.isConfigured()) {
                var staged = recognizeDocxFields(
                        importJobId, recognitionRunId, sourceFileName,
                        workingParsed.structureSummary(), ruleBatch);
                modelCallCount = staged.callCount();
                succeededCalls = staged.succeededCalls();
                failedCalls = staged.failedCalls();
                truncatedCalls = staged.truncatedCalls();
                modelQualityIssues.addAll(staged.qualityIssues());
                repository.replaceModelSuggestions(importJobId, recognitionRunId,
                        batchByOrigin(staged.batch(), "MODEL"));
                ruleBatch = removeRuleDuplicates(ruleBatch, staged.batch());
                suggestionCount = ruleBatch.suggestions().size() + staged.batch().suggestions().size();
                recognitionCoverage = staged.coverage();
                recognitionStatus = "REVIEW_REQUIRED";
                modelStatus = truncatedCalls > 0 ? "TRUNCATED"
                        : failedCalls == 0 ? "COMPLETED"
                        : staged.batch().suggestions().isEmpty() ? "FAILED" : "PARTIAL";
                repository.completeRecognitionRun(recognitionRunId,
                        Set.of("FAILED", "TRUNCATED").contains(modelStatus) ? "PARTIAL" : modelStatus);
            } else {
                recognitionStatus = ruleBatch.suggestions().isEmpty()
                        && ruleBatch.qualityIssues().isEmpty() ? "COMPLETE" : "REVIEW_REQUIRED";
                recognitionCoverage = docxRecognitionCoverage(
                        workingParsed.structureSummary(), ruleBatch, recognitionStatus);
                modelStatus = "NOT_CONFIGURED";
                repository.completeRecognitionRun(recognitionRunId, "COMPLETED");
                issues.add(new OfficeStructureParser.ParseIssue(
                        "INFO", "MODEL_NOT_CONFIGURED",
                        "未配置智能识别服务，Word 字段仅使用内容控件、明确标签和表格结构规则识别。",
                        objectMapper.createObjectNode()
                ));
            }
        } else if (deterministicSimpleRowTable) {
            // A one-header-row table already contains an unambiguous
            // physical contract. Do not spend an LLM call on it: the rule
            // candidate contains the whole repeat area and every column's
            // input range (A2:A200, B2:B200, ...), not just one sample row.
            repository.completeRecognitionRun(recognitionRunId, "COMPLETED");
            recognitionStatus = "COMPLETE";
            recognitionCoverage = coverageValidator.physicalReport(
                    workingParsed.structureSummary(), physicalRegionFacts,
                    "已按单行表头规则识别为按行重复数据表，无需大模型结构识别"
            );
            modelStatus = "NOT_APPLICABLE";
            modelCallCount = 0;
            succeededCalls = 0;
            failedCalls = 0;
            truncatedCalls = 0;
        } else {
            repository.completeRecognitionRun(recognitionRunId, "COMPLETED");
            recognitionStatus = "REVIEW_REQUIRED";
            recognitionCoverage = coverageValidator.physicalReport(
                    workingParsed.structureSummary(), physicalRegionFacts,
                    "未配置模型服务，物理结构未完成业务语义确认"
            );
            var physicalBatch = physicalStructureBatch(workingParsed.structureSummary());
            repository.replacePhysicalSuggestions(importJobId, recognitionRunId, physicalBatch);
            suggestionCount += physicalBatch.suggestions().size();
            if (!recognitionModelClient.isConfigured()) {
                issues.add(new OfficeStructureParser.ParseIssue(
                        "INFO", "MODEL_NOT_CONFIGURED",
                        "未配置智能识别服务，本次仅使用物理事实解析。",
                        objectMapper.createObjectNode()
                ));
            } else {
                modelStatus = "NOT_APPLICABLE";
            }
        }
        var qualityResolution = resolveQualityIssues(
                qualityAnalysis, modelQualityIssues, "WORKBOOK".equals(scope)
        );
        if (qualityResolution.changed()) {
            workingParsed = reparsePatched(qualityResolution.snapshot(), workingParsed);
            var repairedSnapshotHash = canonicalizer.hash(workingParsed.initialEditorSnapshot());
            repository.updateRecognitionRunSnapshot(
                    recognitionRunId, repairedSnapshotHash, "RECOGNIZED_AFTER_REPAIR");
            repository.saveRenderSnapshot(importJobId, workingParsed.initialEditorSnapshot());
            repository.updateProgress(importJobId, 52, "RERENDERING_AFTER_REPAIR");
            visualRender = format == TemplateFormat.XLSX && !repository.isExperimentUpload(importJobId)
                    ? visualRenderer.render(importJobId)
                    : TemplateVisualRenderer.RenderResult.unavailable(
                            "NOT_APPLICABLE", "当前格式不执行 Excel 视觉渲染"
                    );
            visualInput = visualRender.rendered() ? visualRender.modelNode(objectMapper) : null;
            ruleBatch = ruleRecognitionEngine.recognize(format, sourceFileName, workingParsed.structureSummary());
            deterministicSimpleRowTable = format == TemplateFormat.XLSX
                    && ruleRecognitionEngine.isSimpleRowTableWorkbook(workingParsed.structureSummary());
            // A quality patch can change merges, labels or table boundaries. Reuse the
            // same audit run but replace model candidates with results based on the
            // final physical snapshot; stale pre-repair candidates must not survive.
            modelQualityIssues.clear();
            if (recognitionModelClient.isConfigured() && format == TemplateFormat.XLSX
                    && !deterministicSimpleRowTable && !modelRegions.isEmpty()) {
                // An automatic physical patch invalidates the previous model
                // proposal. Do not silently run a second recognition pipeline
                // inside the same audit run; the user can explicitly start a
                // fresh run against the patched snapshot.
                repository.replaceModelSuggestions(importJobId, recognitionRunId,
                        new RecognitionModelClient.RecognitionBatch(List.of(), List.of(), "", "", "", "", null));
                var physicalBatch = physicalStructureBatch(workingParsed.structureSummary());
                repository.replacePhysicalSuggestions(importJobId, recognitionRunId, physicalBatch);
                suggestionCount = ruleBatch.suggestions().size() + physicalBatch.suggestions().size();
                modelStatus = "PARTIAL";
                recognitionStatus = "REVIEW_REQUIRED";
                recognitionCoverage = coverageValidator.physicalReport(
                        workingParsed.structureSummary(),
                        coverageValidator.physicalRegions(workingParsed.structureSummary()),
                        "结构已自动修复；请基于新快照重新发起识别"
                );
            } else {
                var physicalBatch = physicalStructureBatch(workingParsed.structureSummary());
                repository.replacePhysicalSuggestions(importJobId, recognitionRunId, physicalBatch);
                suggestionCount = ruleBatch.suggestions().size() + physicalBatch.suggestions().size();
            }
            var repairedQualityAnalysis = qualityAnalyzer.analyze(
                    workingParsed.structureSummary(), workingParsed.initialEditorSnapshot(),
                    mappedLocations(importJobId, organizationId), false
            );
            qualityResolution = resolveQualityIssues(repairedQualityAnalysis, modelQualityIssues, false);
        }
        if (!"COMPLETE".equals(recognitionStatus)
                && issues.stream().noneMatch(issue -> "RECOGNITION_INCOMPLETE".equals(issue.code()))) {
            issues.add(new OfficeStructureParser.ParseIssue(
                    "WARNING", "RECOGNITION_INCOMPLETE",
                    "物理结构已解析，但语义识别覆盖不完整；结果只能作为待确认候选。",
                    recognitionCoverage.deepCopy()
            ));
        }
        repository.replaceRuleSuggestions(importJobId, recognitionRunId, ruleBatch);
        repository.replaceQualityIssues(
                importJobId, recognitionRunId, aggregateQualityIssues(qualityResolution.issues()), beforeSnapshotHash,
                canonicalizer.hash(qualityResolution.snapshot())
        );
        var completed = new OfficeStructureParser.ParseResult(
                workingParsed.structureSummary(), qualityResolution.snapshot(), List.copyOf(issues)
        );
        repository.updateProgress(importJobId, 86, "BUILDING_DRAFT");
        repository.complete(importJobId, completed);
        var result = objectMapper.createObjectNode();
        result.set("initialEditorSnapshot", qualityResolution.snapshot());
        result.set("visualRender", visualRender.auditNode(objectMapper));
        result.put("modelStatus", modelStatus);
        result.put("recognitionStatus", recognitionStatus);
        result.put("reviewResolutionStatus", "COMPLETE".equals(recognitionStatus) ? "NOT_REQUIRED" : "OPEN");
        result.put("resolutionSource", "COMPLETE".equals(recognitionStatus) ? "AUTO" : "");
        result.put("canonicalStatus", "COMPLETE".equals(recognitionStatus) ? "CONFIRMED" : "PROVISIONAL");
        result.put("publicationReadiness", "COMPLETE".equals(recognitionStatus) ? "READY" : "NOT_READY");
        result.set("recognitionCoverage", recognitionCoverage);
        result.put("suggestionCount", suggestionCount);
        result.put("qualityIssueCount", qualityResolution.issues().size());
        result.put("autoFixedCount", qualityResolution.issues().stream()
                .filter(issue -> "AUTO_APPLIED".equals(issue.status())).count());
        repository.saveImportResult(importJobId, result);
        if ("PARTIAL".equals(modelStatus) || "FAILED".equals(modelStatus) || "TRUNCATED".equals(modelStatus)) {
            log.warn("recognition_run_partial runId={} importJobId={} status={} modelCalls={} succeededCalls={} failedCalls={} modelSuggestions={} ruleSuggestions={} qualityIssues={}",
                    recognitionRunId, importJobId, modelStatus, modelCallCount, succeededCalls, failedCalls,
                    Math.max(0, suggestionCount - ruleBatch.suggestions().size()),
                    ruleBatch.suggestions().size(), qualityResolution.issues().size());
        }
        log.info("recognition_run_finished runId={} importJobId={} status={} callCount={} succeededCalls={} failedCalls={} suggestionCount={} qualityIssueCount={}",
                recognitionRunId, importJobId, modelStatus, modelCallCount, succeededCalls, failedCalls,
                suggestionCount, qualityResolution.issues().size());
        return result;
    }

    private RecognitionModelClient.QualityIssueSuggestion withCall(
            RecognitionModelClient.QualityIssueSuggestion issue, UUID callId
    ) {
        return new RecognitionModelClient.QualityIssueSuggestion(
                issue.issueType(), issue.severity(), issue.sheetId(), issue.sheetName(), issue.address(),
                issue.title(), issue.description(), issue.businessImpact(), issue.confidence(),
                issue.autoFixable(), issue.suggestedPatch(), issue.inversePatch(), issue.evidence(),
                issue.status(), issue.regionId(), callId
        );
    }

    private StagedModelResult recognizeInStages(
            UUID importJobId, UUID recognitionRunId, TemplateFormat format, String sourceFileName,
            JsonNode structure, String scope, String requestedSheetId, String requestedAddress,
            JsonNode visualInput, String structurePhase, String regionPhase,
            List<JsonNode> physicalRegionFacts
    ) {
        var accumulator = new ModelStageAccumulator();
        RecognitionModelClient.RecognitionBatch global = null;
        var globalSucceeded = false;
        var globalFailed = false;
        try {
            global = recognitionModelClient.recognize(new RecognitionModelClient.RecognitionRequest(
                    importJobId, recognitionRunId, format, sourceFileName, "workbook-structure",
                    globalContext(structure, scope, requestedSheetId, requestedAddress), visualInput, structurePhase
            ));
            globalSucceeded = true;
            collectStage(accumulator, recognitionRunId, global, true, List.of(), null);
        } catch (RecognitionModelClient.RecognitionCallException exception) {
            globalFailed = true;
            collectFailure(accumulator, recognitionRunId, importJobId, "workbook-structure", structurePhase,
                    exception, "结构原语发现调用失败");
        } catch (Exception exception) {
            globalFailed = true;
            collectFailure(accumulator, recognitionRunId, importJobId, "workbook-structure", structurePhase,
                    exception, "结构原语发现未执行，请检查模型配置与响应协议");
        }

        var semanticModel = global == null ? null : global.suggestions().stream()
                .filter(item -> "SEMANTIC_MODEL".equals(item.suggestionType()))
                .findFirst().map(RecognitionModelClient.ModelSuggestion::payload).orElse(null);
        var resolvedStructure = physicalCanonicalRegions(structure, global, physicalRegionFacts);
        var regions = resolvedStructure.regions();
        var semanticTargets = resolvedStructure.canonicalSemanticTargets();
        var conflictGroups = new HashSet<String>();
        for (var region : regions) {
            JobDeadline.check();
            var groupId = region.path("resolutionGroupId").asText("");
            if (!groupId.isBlank() && region.path("structureConflict").asBoolean(false)
                    && conflictGroups.add(groupId)) {
                accumulator.qualityIssues.add(new RecognitionModelClient.QualityIssueSuggestion(
                        "STRUCTURE_CANDIDATE_CONFLICT", "WARNING", region.path("sheetId").asText(""), "",
                        region.path("range").asText(""), "结构候选存在冲突",
                        "物理结构提议与模型结构提议无法自动确认，必须选择一个结构方案。",
                        "该区域不会自动发布。", 0.95, false, null, null,
                        objectMapper.createObjectNode().put("resolutionGroupId", groupId)
                                .set("modelAlternatives", region.path("modelAlternatives").deepCopy()),
                         "DETECTED", groupId, null));
            }
        }
        var canonicalRegions = regions.stream()
                .filter(region -> "CONFIRMED".equals(region.path("canonicalStatus").asText())
                        && "CONFIRMED".equals(region.path("structureStatus").asText()))
                .toList();
        repository.updateRecognitionRunRegionCount(recognitionRunId, canonicalRegions.size());

        // All region semantics are sent in one batch. Geometry is immutable
        // context; the semantic model cannot create a new table or alter a
        // resolved range.
        if (!semanticTargets.isEmpty() && globalSucceeded) {
            try {
                var batchContext = semanticViewBuilder.build(structure, scope, requestedSheetId, requestedAddress);
                var semanticRegions = batchContext.putArray("semanticRegions");
                for (var region : semanticTargets) {
                    JobDeadline.check();
                    semanticRegions.add(semanticRegionContext(region, structure));
                }
                var batch = recognitionModelClient.recognize(new RecognitionModelClient.RecognitionRequest(
                        importJobId, recognitionRunId, format, sourceFileName, "workbook-regions",
                        batchContext, visualInput, regionPhase
                ));
                collectStage(accumulator, recognitionRunId, batch, false, semanticTargets, structure);
                addMissingSemanticFallbacks(accumulator, semanticTargets, structure);
                for (var region : canonicalRegions) {
                    JobDeadline.check();
                    accumulator.regionStates.put(regionKey(region), "SUCCEEDED");
                }
                repository.updateProgress(importJobId, 84, "RECOGNIZING_REGION_FIELDS");
            } catch (RecognitionModelClient.RecognitionCallException exception) {
                for (var region : canonicalRegions) accumulator.regionStates.put(regionKey(region), "FAILED");
                collectFailure(accumulator, recognitionRunId, importJobId, "workbook-regions", regionPhase,
                        exception, "批量区域语义识别调用失败");
            } catch (Exception exception) {
                for (var region : canonicalRegions) accumulator.regionStates.put(regionKey(region), "FAILED");
                collectFailure(accumulator, recognitionRunId, importJobId, "workbook-regions", regionPhase,
                        exception, "批量区域语义识别未执行，请检查模型配置与响应协议");
            }
        } else {
            for (var region : canonicalRegions) accumulator.regionStates.put(regionKey(region), "NOT_SCHEDULED");
        }
        var coverage = coverageValidator.assess(
                structure, regions, accumulator.regionStates, accumulator.suggestions,
                globalSucceeded, globalFailed, physicalRegionFacts
        );
        // A malformed or rejected model structure proposal is diagnostic only
        // when the physical structure is already unique, fully covered and
        // semantically populated.  In that case the model did not invalidate
        // the determinate physical contract and must not downgrade an otherwise
        // complete run to PARTIAL.  Real direction conflicts remain incomplete
        // in the coverage report and therefore still require review.
        var structureDiagnostics = shouldForceStructureReview(
                coverage.status(), accumulator.qualityIssues.stream().anyMatch(issue ->
                        issue.issueType().startsWith("INVALID_STRUCTURE")
                                || issue.issueType().startsWith("STRUCTURE_")
                                || "SEMANTIC_REGION_NOT_CANONICAL".equals(issue.issueType())));
        if (!"COMPLETE".equals(coverage.status()) || structureDiagnostics) {
            markSemanticSuggestionsForReview(accumulator, coverage.status());
        }
        // Keep the physical structure visible for review even when the model
        // omits the region or the region call fails. This is not considered a
        // semantic success by the coverage assessment above.
        addPhysicalStructureSuggestions(accumulator, regions, structure);
        // The region model may echo deterministic repeat children using a
        // shortened candidateRef (for example `|physical-child|...`) while
        // the physical compiler uses a relation-qualified ref.  Collapse
        // those aliases after both stages have contributed so the persisted
        // result contains one child per physical field.
        deduplicateRepeatChildSuggestions(accumulator.suggestions);
        var last = accumulator.lastBatch;
        var batch = new RecognitionModelClient.RecognitionBatch(
                List.copyOf(accumulator.suggestions), List.copyOf(accumulator.qualityIssues),
                last == null ? "openai-compatible" : last.provider(),
                last == null ? "global-semantic-model" : last.model(),
                last == null ? "template-global-semantic-v3" : last.promptVersion(),
                last == null ? "" : last.requestHash(), last == null ? "" : last.responseHash()
        );
        var stagedStatus = structureDiagnostics ? "REVIEW_REQUIRED" : coverage.status();
        return new StagedModelResult(batch, accumulator.callCount, accumulator.succeededCalls,
                accumulator.failedCalls, accumulator.truncatedCalls,
                coverage.report(), stagedStatus);
    }

    private DocxStageResult recognizeDocxFields(
            UUID importJobId,
            UUID recognitionRunId,
            String sourceFileName,
            JsonNode structure,
            RecognitionModelClient.RecognitionBatch deterministicBatch
    ) {
        var suggestions = new ArrayList<RecognitionModelClient.ModelSuggestion>();
        var issues = new ArrayList<RecognitionModelClient.QualityIssueSuggestion>();
        var callCount = 0;
        var succeeded = 0;
        var failed = 0;
        var truncated = 0;
        var context = objectMapper.createObjectNode().put("format", "DOCX").put("regionId", "docx-document");
        context.set("documentIR", structure.path("documentIR").isObject()
                ? structure.path("documentIR").deepCopy() : structure.deepCopy());
        context.set("deterministicCandidates", docxSemanticCandidateContext(deterministicBatch));
        try {
            var batch = recognitionModelClient.recognize(new RecognitionModelClient.RecognitionRequest(
                    importJobId, recognitionRunId, TemplateFormat.DOCX, sourceFileName,
                    "docx-document", context, null, "DOCX_FIELD_SEMANTICS"));
            for (var trace : batch.callTraces()) {
                repository.saveRecognitionCall(recognitionRunId, trace);
                callCount++;
                if ("SUCCEEDED".equals(trace.status())) succeeded++;
                if (trace.responseTruncated() || "MODEL_OUTPUT_TRUNCATED".equals(trace.outcomeCode())) truncated++;
            }
            var candidatesByRef = new LinkedHashMap<String, RecognitionModelClient.ModelSuggestion>();
            deterministicBatch.suggestions().stream()
                    .filter(item -> "SCALAR_FIELD".equals(item.suggestionType()))
                    .forEach(item -> {
                        var candidateRef = item.payload().path("candidateRef").asText("");
                        if (!candidateRef.isBlank()) candidatesByRef.putIfAbsent(candidateRef, item);
                    });
            var callId = batch.callTrace() == null ? null : batch.callTrace().callId();
            for (var suggestion : batch.suggestions()) {
                var semantic = suggestion.payload();
                var candidateRef = semantic.path("candidateRef").asText("");
                var deterministic = candidatesByRef.get(candidateRef);
                if (deterministic == null || !(deterministic.payload().deepCopy() instanceof ObjectNode object)) {
                    continue;
                }
                var expectedLocator = deterministic.payload().path("locator");
                var labelAnchor = semantic.path("locator").path("labelAnchor").asText(
                        semantic.path("labelAnchor").asText(candidateRef));
                var valueAnchor = semantic.path("locator").path("valueAnchor").asText(
                        semantic.path("valueAnchor").asText(candidateRef));
                if (!expectedLocator.path("labelAnchor").asText(candidateRef).equals(labelAnchor)
                        || !expectedLocator.path("valueAnchor").asText(candidateRef).equals(valueAnchor)) {
                    continue;
                }
                var fieldName = semantic.path("fieldName").asText("").strip();
                if (!fieldName.isBlank()) object.put("fieldName", fieldName);
                var valueType = semantic.path("valueType").asText("").strip().toLowerCase(Locale.ROOT);
                if (Set.of("string", "integer", "decimal", "boolean", "date", "datetime")
                        .contains(valueType)) object.put("valueType", valueType);
                var unit = semantic.path("unit").asText("").strip();
                if (!unit.isBlank()) object.put("unit", unit);
                var groupName = semantic.path("groupName").asText("").strip();
                if (!groupName.isBlank()) object.put("groupName", groupName);
                object.put("source", "DOCX_MODEL_ENRICHED")
                        .put("recognitionOrigin", "MODEL")
                        .put("reviewRequired", true);
                suggestions.add(new RecognitionModelClient.ModelSuggestion(
                        "SCALAR_FIELD", object, suggestion.confidence(), suggestion.evidence()));
            }
            for (var issue : batch.qualityIssues()) issues.add(withCall(issue, callId));
        } catch (RecognitionModelClient.RecognitionCallException exception) {
            failed++;
            for (var trace : exception.traces()) {
                repository.saveRecognitionCall(recognitionRunId, trace);
                callCount++;
                if ("SUCCEEDED".equals(trace.status())) succeeded++;
                if (trace.responseTruncated() || "MODEL_OUTPUT_TRUNCATED".equals(trace.outcomeCode())) truncated++;
            }
        } catch (Exception exception) {
            failed++;
        }
        var batch = new RecognitionModelClient.RecognitionBatch(
                List.copyOf(suggestions), List.copyOf(issues), "openai-compatible", "",
                "docx-three-region-v2", "", "");
        var coverage = docxRecognitionCoverage(structure, deterministicBatch, "REVIEW_REQUIRED");
        return new DocxStageResult(batch, List.copyOf(issues), callCount, succeeded, failed, truncated, coverage);
    }

    private JsonNode docxSemanticCandidateContext(RecognitionModelClient.RecognitionBatch batch) {
        var result = objectMapper.createArrayNode();
        batch.suggestions().stream()
                .filter(item -> "SCALAR_FIELD".equals(item.suggestionType()))
                .forEach(item -> {
                    var payload = item.payload();
                    var locator = payload.path("locator");
                    result.add(objectMapper.createObjectNode()
                            .put("candidateRef", payload.path("candidateRef").asText(""))
                            .put("fieldName", payload.path("fieldName").asText(""))
                            .put("valueType", payload.path("valueType").asText("string"))
                            .put("unit", payload.path("unit").asText(""))
                            .put("groupName", payload.path("groupName").asText(""))
                            .put("blockType", payload.path("blockType").asText("FORM_REGION"))
                            .put("mappingKind", payload.path("mappingKind").asText("SCALAR"))
                            .put("labelAnchor", locator.path("labelAnchor").asText(
                                    payload.path("candidateRef").asText("")))
                            .put("valueAnchor", locator.path("valueAnchor").asText(
                                    payload.path("candidateRef").asText(""))));
                });
        return result;
    }

    private ObjectNode docxRecognitionCoverage(
            JsonNode structure, RecognitionModelClient.RecognitionBatch batch, String status
    ) {
        var documentIr = structure.path("documentIR").isObject()
                ? structure.path("documentIR") : structure;
        var regions = new LinkedHashMap<String, String>();
        batch.suggestions().forEach(item -> {
            var regionId = item.payload().path("regionId").asText("");
            if (!regionId.isBlank()) regions.putIfAbsent(regionId,
                    item.payload().path("blockType").asText(item.payload().path("kind").asText("")));
        });
        var fieldCount = (int) batch.suggestions().stream()
                .filter(item -> "SCALAR_FIELD".equals(item.suggestionType())).count();
        var placedFieldCount = (int) batch.suggestions().stream()
                .filter(item -> "SCALAR_FIELD".equals(item.suggestionType()))
                .filter(item -> "DOCX_CONTENT_CONTROL".equals(item.payload().path("locatorType").asText("")))
                .count();
        var pendingPlacementCount = Math.max(0, fieldCount - placedFieldCount);
        var regionCount = regions.size();
        var expectedUnits = regionCount + fieldCount;
        var coveredUnits = regionCount + placedFieldCount;
        var effectiveStatus = pendingPlacementCount == 0 && batch.qualityIssues().isEmpty()
                ? "COMPLETE" : status;
        var result = objectMapper.createObjectNode()
                .put("status", effectiveStatus)
                .put("mode", "DOCUMENT_FIELDS")
                .put("physicalRegionCount", regionCount)
                .put("expectedRegionCount", regionCount)
                .put("coveredRegionCount", regionCount)
                .put("unresolvedRegionCount", 0)
                .put("fieldCandidateCount", fieldCount)
                .put("placedContentControlCount", placedFieldCount)
                .put("pendingContentControlCount", pendingPlacementCount)
                .put("coverageRatio", expectedUnits == 0 ? 1.0 : coveredUnits / (double) expectedUnits)
                .put("stableAnchorCount", documentIr.path("anchors").size())
                .put("contentControlCount", documentIr.path("contentControls").size());
        var coverageIssues = result.putArray("issues");
        if (pendingPlacementCount > 0) coverageIssues.add("DOCX_CONTENT_CONTROL_PLACEMENT_REQUIRED");
        for (var issue : batch.qualityIssues()) coverageIssues.add(issue.issueType());
        var regionDetails = result.putArray("regions");
        regions.forEach((regionId, type) -> regionDetails.add(objectMapper.createObjectNode()
                .put("regionId", regionId).put("type", type)));
        return result;
    }

    private ObjectNode semanticRegionContext(JsonNode region, JsonNode physicalFacts) {
        var result = objectMapper.createObjectNode()
                .put("regionId", region.path("blockId").asText(region.path("temporaryId").asText(
                        region.path("candidateId").asText())))
                .put("sheetId", region.path("sheetId").asText())
                .put("range", region.path("range").asText())
                .put("type", region.path("type").asText("UNKNOWN"))
                .put("candidateRef", region.path("candidateId").asText(
                        region.path("candidateRef").asText(region.path("blockId").asText(""))))
                .put("businessName", region.path("businessName").asText(""))
                .put("canonicalStatus", region.path("canonicalStatus").asText("PROVISIONAL"))
                .put("recordAxis", region.path("structure").path("recordAxis").asText("UNKNOWN"));
        result.set("structure", region.path("structure").deepCopy());
        // Expose deterministic field candidates as immutable semantic input.
        // The model may enrich their name/type/unit/group, but it cannot
        // invent coordinates or a new field identity.
        var parent = objectMapper.createObjectNode()
                .put("kind", result.path("type").asText("UNKNOWN"))
                .put("blockId", result.path("regionId").asText())
                .put("regionId", result.path("regionId").asText())
                .put("candidateRef", result.path("candidateRef").asText());
        parent.set("locator", objectMapper.createObjectNode()
                .put("sheetId", result.path("sheetId").asText())
                .put("range", result.path("range").asText()));
        var fieldCandidates = result.putArray("fieldCandidates");
        for (var field : physicalFieldCompiler.children(parent, region, physicalFacts)) {
            var payload = field.payload();
            var candidate = payload.deepCopy();
            if (candidate instanceof ObjectNode object) {
                object.put("candidateRef", payload.path("relationId").asText(
                        payload.path("fieldId").asText("")));
                fieldCandidates.add(object);
            }
        }
        if ("COLUMN_TABLE".equals(result.path("type").asText())) {
            enrichColumnSemanticGeometry(result, physicalFacts);
        }
        result.set("matrixCandidates", experimentMatrixCandidateDetector.detect(result, physicalFacts));
        result.set("resolution", region.path("resolution").deepCopy());
        for (var key : List.of("candidateOnly", "physicalStructureOnly", "reviewRequired",
                "structureConflict", "resolutionGroupId", "resolutionAlternativeId", "pendingReason",
                "structureStatus", "resolutionStatus", "resolutionReason", "structureAlternativeSets",
                "resolution")) {
            if (region.has(key)) result.set(key, region.path(key).deepCopy());
        }
        return result;
    }

    private void enrichColumnSemanticGeometry(ObjectNode region, JsonNode physicalFacts) {
        columnTableLayoutCompiler.enrich(region, physicalFacts);
    }

    private void markSemanticSuggestionsForReview(ModelStageAccumulator accumulator, String status) {
        for (int index = 0; index < accumulator.suggestions.size(); index++) {
            var suggestion = accumulator.suggestions.get(index);
            var payload = suggestion.payload().deepCopy();
            if (!(payload instanceof ObjectNode object)
                    || "PHYSICAL_STRUCTURE".equals(object.path("recognitionOrigin").asText(""))) continue;
            object.put("reviewRequired", true)
                    .put("autoAccept", false)
                    .put("recognitionCoverageStatus", status);
            if (object.path("pendingReason").asText("").isBlank()) {
                object.put("pendingReason", "RECOGNITION_COVERAGE_INCOMPLETE");
            }
            accumulator.suggestions.set(index, new RecognitionModelClient.ModelSuggestion(
                    suggestion.suggestionType(), object, suggestion.confidence(), suggestion.evidence()));
        }
    }

    private ResolvedStructureRegions physicalCanonicalRegions(
            JsonNode structure, RecognitionModelClient.RecognitionBatch global,
            List<JsonNode> physicalRegionFacts
    ) {
        var semanticModel = global == null ? null : global.suggestions().stream()
                .filter(item -> "SEMANTIC_MODEL".equals(item.suggestionType()))
                .findFirst().map(RecognitionModelClient.ModelSuggestion::payload).orElse(null);
        var resolved = structureProposalResolver.resolve(
                structure, physicalRegionFacts, semanticModel);
        var result = new ArrayList<JsonNode>();
        for (var region : resolved.path("regions")) {
            var decorated = decorateStructureRegion(region);
            if (decorated instanceof ObjectNode object
                    && "COLUMN_TABLE".equals(object.path("type").asText(""))) {
                columnTableLayoutCompiler.enrich(object, structure);
            }
            result.add(decorated);
        }
        var targets = new ArrayList<JsonNode>();
        var targetNode = resolved.path("canonicalSemanticTargets").isArray()
                ? resolved.path("canonicalSemanticTargets") : resolved.path("semanticTargets");
        for (var target : targetNode) {
            var decorated = decorateStructureRegion(target);
            if (decorated instanceof ObjectNode object
                    && "COLUMN_TABLE".equals(object.path("type").asText(""))) {
                columnTableLayoutCompiler.enrich(object, structure);
            }
            targets.add(decorated);
        }
        return new ResolvedStructureRegions(List.copyOf(result), List.copyOf(targets));
    }

    private JsonNode decorateStructureRegion(JsonNode region) {
        var copy = region.deepCopy();
        if (copy instanceof ObjectNode object) {
            var type = object.path("type").asText(object.path("blockType").asText("UNKNOWN"));
            var sheetId = object.path("sheetId").asText("");
            var range = object.path("range").asText("");
            var blockId = object.path("blockId").asText(
                    RecognitionIdentity.blockId(sheetId, range, type, ""));
            object.put("blockId", blockId)
                    .put("regionId", object.path("regionId").asText(blockId))
                    .put("temporaryId", object.path("temporaryId").asText("structure-"
                            + RecognitionIdentity.shortHash(sheetId + "|" + range + "|" + type, 12)))
                    .put("candidateRef", object.path("candidateRef").asText(
                            object.path("candidateId").asText(object.path("proposalId").asText(blockId))))
                    .put("businessName", object.path("businessName").asText(
                            "FORM_REGION".equals(type) ? "基本信息区域" : "重复记录区域"))
                    .put("structureSource", object.path("source").asText("STRUCTURE_PROPOSAL"));
            if (object.path("structure").isObject()) object.with("structure").put("range", range);
        }
        return copy;
    }

    private void mergeAssessedGeometry(ObjectNode canonical, JsonNode assessment) {
        var structure = canonical.with("structure");
        for (var key : List.of("rowHeaderRange", "columnHeaderRange", "crossDataRange", "recordAxis")) {
            var value = assessment.path(key).asText("");
            if (!value.isBlank() && !"UNKNOWN".equals(value)) structure.put(key, value);
        }
    }

    private List<JsonNode> mergeRecognitionRegions(
            List<JsonNode> physicalRegions, JsonNode semanticModel
    ) {
        var result = new LinkedHashMap<String, JsonNode>();
        for (var region : physicalRegions) result.put(regionKey(region), region);
        if (semanticModel != null) {
            for (var region : fieldRegions(semanticModel)) {
                var overlapsPhysical = physicalRegions.stream().anyMatch(physical ->
                        rangesOverlap(physical.path("range").asText(""), region.path("range").asText("")));
                if (overlapsPhysical && !isStaticStructureType(region.path("type").asText(""))) continue;
                result.putIfAbsent(regionKey(region), region);
            }
        }
        return List.copyOf(result.values());
    }

    private String regionKey(JsonNode region) {
        return region.path("sheetId").asText("") + "|"
                + region.path("range").asText("") + "|"
                + region.path("type").asText(region.path("blockType").asText(""));
    }

    private void addPhysicalStructureSuggestions(
            ModelStageAccumulator accumulator, List<JsonNode> physicalRegions, JsonNode structure
    ) {
        for (var region : physicalRegions) {
            JobDeadline.check();
            var key = regionKey(region);
            if ("UNKNOWN".equals(region.path("type").asText(region.path("blockType").asText("")))) {
                accumulator.qualityIssues.add(new RecognitionModelClient.QualityIssueSuggestion(
                        "STRUCTURE_DIRECTION_UNCLEAR", "WARNING", region.path("sheetId").asText(""), "",
                        region.path("range").asText(""), "二维表记录方向无法判断",
                        "物理证据不足以唯一判断按行或按列重复方向，未生成正式区域字段。",
                        "请人工选择结构方向后再识别字段。", physicalConfidence(region), false, null, null,
                        objectMapper.createObjectNode().put("source", "PHYSICAL_STRUCTURE")
                                .put("candidateId", region.path("candidateId").asText("")),
                        "DETECTED", region.path("candidateId").asText(""), null));
                continue;
            }
            var candidateId = region.path("candidateId").asText(region.path("blockId").asText(""));
            if (shouldReplaceDeterminatePhysicalComponent(region)) {
                replaceWithDeterminatePhysicalComponent(accumulator, region, structure);
                continue;
            }
            var existingParent = accumulator.suggestions.stream()
                    .filter(item -> !"SEMANTIC_MODEL".equals(item.suggestionType()))
                    .filter(item -> {
                        var sameCandidate = !candidateId.isBlank()
                                && candidateId.equals(item.payload().path("candidateRef").asText(""));
                        var sameGeometry = (("FORM_REGION".equals(region.path("type").asText(""))
                                ? "SCALAR_FIELD".equals(item.suggestionType())
                                : isTableSuggestion(item))
                                && key.equals(regionKeyFromPayload(item.payload(), region)));
                        return sameCandidate || sameGeometry;
                    })
                    .findFirst().orElse(null);
            if (existingParent != null && !region.path("structureConflict").asBoolean(false)) {
                if (existingParent.payload() instanceof ObjectNode parent
                        && Set.of("ROW_TABLE", "COLUMN_TABLE")
                                .contains(parent.path("kind").asText(region.path("type").asText("")))) {
                    var physicalChildren = physicalFieldCompiler.children(parent, region, structure);
                    // Rebuild the child set from physical geometry on every
                    // pass.  Model children can have a shortened candidate
                    // id, no coordinates, or a stale parent link; retaining
                    // them alongside the physical set is what previously
                    // produced two copies of every table field.  Preserve
                    // semantic presentation only by merging it into the
                    // matching physical child, then discard all leftovers.
                    var parentRelation = parent.path("relationId").asText("");
                    var regionId = parent.path("regionId").asText(
                            parent.path("blockId").asText(""));
                    var existingChildren = accumulator.suggestions.stream()
                            .filter(item -> "CHILD".equals(item.payload().path("suggestionLevel").asText()))
                            .filter(item -> parentRelation.equals(item.payload().path("parentRelationId").asText(""))
                                    || (!regionId.isBlank() && regionId.equals(
                                    item.payload().path("regionId").asText(""))))
                            .toList();
                    var remainingChildren = new ArrayList<>(existingChildren);
                    var rebuiltChildren = new ArrayList<RecognitionModelClient.ModelSuggestion>();
                    for (var physicalChild : physicalChildren) {
                        var physicalPayload = physicalChild.payload().deepCopy() instanceof ObjectNode object
                                ? object : null;
                        if (physicalPayload == null) continue;
                        var physicalCandidateRef = physicalPayload.path("candidateRef").asText("");
                        var physicalName = normalizedFieldName(physicalPayload.path("fieldName").asText(""));
                        var semanticDuplicate = remainingChildren.stream()
                                .filter(item -> equivalentPhysicalCandidate(physicalCandidateRef,
                                        item.payload().path("candidateRef").asText(""))
                                        || (!physicalName.isBlank() && physicalName.equals(
                                        normalizedFieldName(item.payload().path("fieldName").asText("")))))
                                .findFirst().orElse(null);
                        var confidence = physicalChild.confidence();
                        if (semanticDuplicate != null) {
                            mergeSemanticFieldPresentation(physicalPayload, semanticDuplicate.payload());
                            confidence = Math.max(confidence, semanticDuplicate.confidence());
                            remainingChildren.remove(semanticDuplicate);
                        }
                        rebuiltChildren.add(new RecognitionModelClient.ModelSuggestion(
                                physicalChild.suggestionType(), physicalPayload, confidence,
                                physicalChild.evidence()));
                    }
                    accumulator.suggestions.removeIf(existingChildren::contains);
                    accumulator.suggestions.addAll(rebuiltChildren);
                }
                continue;
            }
            var payload = physicalStructurePayload(region, structure);
            if (payload == null) continue;
            physicalFieldCompiler.enrichParent(payload, region, structure);
            var suggestionType = "FORM_REGION".equals(region.path("type").asText(""))
                    && "SCALAR".equals(payload.path("kind").asText(""))
                    ? "SCALAR_FIELD" : payload.path("kind").asText(region.path("type").asText(""));
            var parentSuggestion = new RecognitionModelClient.ModelSuggestion(
                    suggestionType, payload,
                    physicalConfidence(region),
                    objectMapper.createArrayNode().add(objectMapper.createObjectNode()
                            .put("source", "PHYSICAL_STRUCTURE_PRIMITIVE")
                            .put("reviewRequired", true)
                            .put("reason", "模型未返回完整的区域语义结构")));
            accumulator.suggestions.add(parentSuggestion);
            if (Set.of("ROW_TABLE", "COLUMN_TABLE", "FORM_REGION")
                    .contains(payload.path("kind").asText(""))) {
                accumulator.suggestions.addAll(physicalFieldCompiler.children(payload, region, structure));
            }
            if (region.path("structureConflict").asBoolean(false)) {
                var alternatives = region.path("modelAlternatives");
                if (alternatives.isArray()) for (var proposal : alternatives) {
                    var proposedType = proposal.path("type").asText("");
                    var proposedRange = proposal.path("range").asText("");
                    if (proposedType.isBlank() || proposedRange.isBlank()
                            || !Set.of("ROW_TABLE", "COLUMN_TABLE", "FORM_REGION").contains(proposedType)) continue;
                    var alternative = objectMapper.createObjectNode()
                            .put("kind", proposedType).put("tableKind", proposedType)
                            .put("blockType", proposedType).put("fieldName", "模型候选结构")
                            .put("candidateRef", proposal.path("proposalId").asText())
                            .put("resolutionGroupId", region.path("resolutionGroupId").asText())
                            .put("resolutionAlternativeId", proposal.path("resolutionAlternativeId").asText(
                                    region.path("resolutionGroupId").asText() + "-model-partition"))
                            .put("structureConflict", true).put("structureStatus", "CONFLICT")
                            .put("candidateOnly", true).put("reviewRequired", true)
                            .put("pendingReason", "STRUCTURE_CONFLICT")
                            .put("recognitionOrigin", "MODEL_STRUCTURE_ASSESSMENT")
                             .put("alternativeRole", "MODEL");
                    var details = proposal.path("proposal").isObject() ? proposal.path("proposal") : proposal;
                    for (var detailKey : List.of("cornerRange", "rowHeaderRange", "columnHeaderRange",
                            "crossDataRange", "headerRange", "dataRange", "totalRange", "recordAxis",
                            "recordHeight", "recordWidth", "recordStride")) {
                        if (!details.has(detailKey)) continue;
                        if (details.path(detailKey).isIntegralNumber()) {
                            alternative.put(detailKey, details.path(detailKey).asInt());
                        } else {
                            var value = details.path(detailKey).asText("");
                            if (!value.isBlank()) alternative.put(detailKey, value);
                        }
                    }
                    alternative.put("canonicalStatus", "PROVISIONAL")
                            .put("structureStatus", "CONFLICT")
                            .put("publishable", false);
                    alternative.set("locator", objectMapper.createObjectNode()
                            .put("sheetId", region.path("sheetId").asText())
                            .put("range", proposedRange).put("address", proposedRange)
                            .put("locatorType", "TABLE_REGION"));
                    alternative.set("columns", objectMapper.createArrayNode());
                    accumulator.suggestions.add(new RecognitionModelClient.ModelSuggestion(
                            proposedType, alternative, 0.5,
                            objectMapper.createArrayNode().add(objectMapper.createObjectNode()
                                    .put("source", "MODEL_STRUCTURE_PROPOSAL")
                                    .put("verdict", "CONFLICT"))));
                }
            }
        }
        pruneUnboundDuplicateFields(accumulator.suggestions);
    }

    static boolean shouldForceStructureReview(String coverageStatus, boolean hasStructureDiagnostics) {
        return !"COMPLETE".equals(coverageStatus) && hasStructureDiagnostics;
    }

    static boolean shouldReplaceDeterminatePhysicalComponent(JsonNode region) {
        return !region.path("structureConflict").asBoolean(false)
                && (region.path("physicalConfirmed").asBoolean(false)
                || region.path("structure").path("physicalConfirmed").asBoolean(false));
    }

    private void replaceWithDeterminatePhysicalComponent(
            ModelStageAccumulator accumulator, JsonNode region, JsonNode structure
    ) {
        var sheetId = region.path("sheetId").asText("");
        var range = region.path("range").asText("");
        var type = region.path("type").asText("");
        var semanticParent = accumulator.suggestions.stream()
                .filter(item -> isTableSuggestion(item))
                .filter(item -> sheetId.equals(item.payload().path("locator").path("sheetId").asText(
                        item.payload().path("sheetId").asText(""))))
                .filter(item -> fieldRanges(item.payload()).stream().anyMatch(itemRange ->
                        rangesOverlap(range, itemRange)))
                .max(java.util.Comparator.comparingDouble(
                        RecognitionModelClient.ModelSuggestion::confidence)).orElse(null);
        var semantic = accumulator.suggestions.stream()
                .filter(item -> !"SEMANTIC_MODEL".equals(item.suggestionType()))
                .filter(item -> sheetId.equals(item.payload().path("locator").path("sheetId").asText(
                        item.payload().path("sheetId").asText(""))))
                .filter(item -> fieldRanges(item.payload()).stream().anyMatch(itemRange ->
                        rangesOverlap(range, itemRange)))
                .filter(item -> !isTableSuggestion(item))
                .toList();
        accumulator.suggestions.removeIf(item -> {
            if ("SEMANTIC_MODEL".equals(item.suggestionType())) return false;
            var itemSheet = item.payload().path("locator").path("sheetId").asText(
                    item.payload().path("sheetId").asText(""));
            return sheetId.equals(itemSheet) && fieldRanges(item.payload()).stream()
                    .anyMatch(itemRange -> rangesOverlap(range, itemRange));
        });

        var parent = physicalStructurePayload(region, structure);
        if (parent == null) return;
        physicalFieldCompiler.enrichParent(parent, region, structure);
        parent.put("physicalConfirmed", true)
                .put("canonicalStatus", "CONFIRMED")
                .put("structureStatus", "CONFIRMED")
                .put("candidateOnly", false)
                .put("physicalStructureOnly", false)
                .put("structureConflict", false)
                .put("reviewRequired", false)
                .put("autoAccept", true)
                .put("publishable", true)
                .put("recognitionOrigin", "DETERMINATE_PHYSICAL_COMPONENT");
        if (semanticParent != null) mergeExperimentSemanticMetadata(parent, semanticParent.payload());
        appendDeterministicFormulaProjections(parent, region, structure);
        var parentType = "FORM_REGION".equals(type) && "SCALAR".equals(parent.path("kind").asText(""))
                ? "SCALAR_FIELD" : parent.path("kind").asText(type);
        accumulator.suggestions.add(new RecognitionModelClient.ModelSuggestion(
                parentType, parent, physicalConfidence(region),
                objectMapper.createArrayNode().add(objectMapper.createObjectNode()
                        .put("source", "DETERMINATE_PHYSICAL_COMPONENT"))));

        for (var physicalChild : physicalFieldCompiler.children(parent, region, structure)) {
            JobDeadline.check();
            if (!(physicalChild.payload().deepCopy() instanceof ObjectNode payload)) continue;
            var valueRange = childSourceRange(payload);
            var labelRange = payload.path("locator").path("labelRange").asText("");
            var bestSemantic = semantic.stream()
                    .filter(item -> (!valueRange.isBlank() && fieldRanges(item.payload()).stream()
                            .anyMatch(itemRange -> sameRange(itemRange, valueRange)))
                            || (!labelRange.isBlank() && fieldRanges(item.payload()).stream()
                            .anyMatch(itemRange -> sameRange(itemRange, labelRange))))
                    .max(java.util.Comparator.comparingDouble(
                            RecognitionModelClient.ModelSuggestion::confidence)).orElse(null);
            if (bestSemantic != null) mergeSemanticFieldPresentation(payload, bestSemantic.payload());
            new ExperimentSemanticResolver(objectMapper).resolveField(payload, payload, parent);
            var semanticAutoAccept = "AUTO_CONFIRMED".equals(
                    payload.path("experimentSemanticStatus").asText(""))
                    && payload.path("experimentSemanticIssue").asText("").isBlank();
            payload.put("autoAccept", semanticAutoAccept);
            payload.put("canonicalStatus", "CONFIRMED")
                    .put("structureStatus", "CONFIRMED")
                    .put("candidateOnly", false)
                    .put("physicalStructureOnly", false)
                    .put("structureConflict", false)
                    .put("reviewRequired", !semanticAutoAccept)
                    .put("recognitionOrigin", "DETERMINATE_PHYSICAL_FIELD");
            if (semanticAutoAccept) payload.remove("pendingReason");
            else payload.put("pendingReason", "FIELD_CONFIRMATION_REQUIRED");
            accumulator.suggestions.add(new RecognitionModelClient.ModelSuggestion(
                    physicalChild.suggestionType(), payload,
                    Math.max(physicalChild.confidence(), bestSemantic == null ? 0 : bestSemantic.confidence()),
                    physicalChild.evidence()));
        }
    }

    private boolean sameRange(String first, String second) {
        var left = parseRange(first);
        var right = parseRange(second);
        return left != null && right != null && java.util.Arrays.equals(left, right);
    }

    private void mergeSemanticFieldPresentation(ObjectNode target, JsonNode semantic) {
        // Keep the physical leaf name and the hierarchical label path as two
        // different concepts.  Writing "group > field > method" back into
        // fieldName made the UI repeat the hierarchy and made standard-field
        // matching treat every method variant as a completely different name.
        var physicalName = target.path("fieldName").asText("").strip();
        if (physicalName.isBlank() && target.path("labelPathSegments").isArray()
                && !target.path("labelPathSegments").isEmpty()) {
            physicalName = target.path("labelPathSegments")
                    .get(target.path("labelPathSegments").size() - 1).asText("").strip();
        }
        if (!physicalName.isBlank() && !physicalName.startsWith("=")) {
            target.put("fieldName", physicalName);
        }
        for (var key : List.of("description", "unit", "valueType", "standardFieldId",
                "standardFieldName", "standardFieldVersion", "standardSelectionStatus")) {
            if (semantic.has(key) && !semantic.path(key).asText("").isBlank()) {
                target.set(key, semantic.path(key).deepCopy());
            }
        }
        mergeExperimentSemanticMetadata(target, semantic);
        // The physical workbook hierarchy is authoritative. A model response
        // may supply a path only when geometry did not; it must never replace
        // a complete physical path with a shorter or empty path.
        if ((!target.path("labelPathSegments").isArray()
                || target.path("labelPathSegments").isEmpty())
                && semantic.path("labelPathSegments").isArray()
                && !semantic.path("labelPathSegments").isEmpty()) {
            target.set("labelPathSegments", semantic.path("labelPathSegments").deepCopy());
        }
        if (target.path("labelPath").asText("").isBlank()
                && !semantic.path("labelPath").asText("").isBlank()) {
            target.put("labelPath", semantic.path("labelPath").asText());
        }
    }

    private void mergeExperimentSemanticMetadata(ObjectNode target, JsonNode semantic) {
        for (var key : List.of("experimentField", "experimentItemLabel",
                "experimentSemanticConfidence", "experimentSemanticStatus",
                "experimentSemanticSource", "experimentSemanticAlternatives",
                "experimentSemanticIssue", "autoAccept", "listProjections")) {
            if (semantic.has(key)) target.set(key, semantic.path(key).deepCopy());
        }
    }

    private void appendDeterministicFormulaProjections(
            ObjectNode parent, JsonNode region, JsonNode structure
    ) {
        var projections = parent.path("listProjections").isArray()
                ? (ArrayNode) parent.path("listProjections") : parent.putArray("listProjections");
        var resolver = new ExperimentSemanticResolver(objectMapper);
        for (var candidate : experimentMatrixCandidateDetector.detect(region, structure)) {
            if (!resolver.exactFormulaGroup(candidate)) continue;
            var id = candidate.path("candidateRef").asText("");
            var exists = false;
            for (var projection : projections) {
                if (id.equals(projection.path("listProjectionId").asText(""))) {
                    exists = true;
                    break;
                }
            }
            if (exists || id.isBlank()) continue;
            projections.add(objectMapper.createObjectNode()
                    .put("listProjectionId", id)
                    .put("domain", "FORMULA")
                    .put("componentId", candidate.path("componentId").asText(
                            region.path("regionId").asText("")))
                    .put("recordAxis", candidate.path("recordAxis").asText("COLUMN"))
                    .put("itemAxis", candidate.path("itemAxis").asText("ROW"))
                    .put("labelRange", candidate.path("labelRange").asText(""))
                    .put("valueRange", candidate.path("valueRange").asText(""))
                    .put("totalRange", candidate.path("totalRange").asText(""))
                    .put("labelSemantic", "MATERIAL_NAME")
                    .put("valueSemantic", "RATIO")
                    .put("semanticStatus", "AUTO_CONFIRMED")
                    .put("confidence", candidate.path("geometryConfidence").asDouble(0.95d)));
        }
    }

    private void pruneUnboundDuplicateFields(List<RecognitionModelClient.ModelSuggestion> suggestions) {
        var boundKeys = new java.util.HashSet<String>();
        for (var suggestion : suggestions) {
            var payload = suggestion.payload();
            if (isTableSuggestion(suggestion) || childSourceRange(payload).isBlank()) continue;
            var key = unboundFieldKey(payload);
            if (!key.isBlank()) boundKeys.add(key);
        }
        suggestions.removeIf(suggestion -> {
            var payload = suggestion.payload();
            if (isTableSuggestion(suggestion) || !childSourceRange(payload).isBlank()) return false;
            var unbound = payload.path("positionPending").asBoolean(false)
                    || "UNBOUND".equals(payload.path("locator").path("valueMode").asText(""))
                    || "FIELD_POSITION_REQUIRED".equals(payload.path("pendingReason").asText(""));
            return unbound && boundKeys.contains(unboundFieldKey(payload));
        });
    }

    private String unboundFieldKey(JsonNode payload) {
        var candidate = payload.path("candidateRef").asText(payload.path("regionId").asText(""));
        var label = RecognitionIdentity.normalizeRange(payload.path("locator").path("labelRange").asText(
                payload.path("locator").path("labelAddress").asText("")));
        return candidate.isBlank() || label.isBlank() ? "" : candidate + "|" + label;
    }

    private boolean samePhysicalChild(JsonNode left, JsonNode right) {
        var leftBinding = left.path("bindingId").asText("");
        var rightBinding = right.path("bindingId").asText("");
        if (!leftBinding.isBlank() && leftBinding.equals(rightBinding)) return true;
        var leftCode = left.path("fieldCode").asText("");
        var rightCode = right.path("fieldCode").asText("");
        if (!leftCode.isBlank() && leftCode.equalsIgnoreCase(rightCode)) return true;
        var leftRange = childSourceRange(left);
        var rightRange = childSourceRange(right);
        return !leftRange.isBlank() && leftRange.equalsIgnoreCase(rightRange)
                && normalizedFieldName(left.path("fieldName").asText(""))
                .equals(normalizedFieldName(right.path("fieldName").asText("")));
    }

    /**
     * Semantic table children sometimes carry the deterministic candidate
     * suffix without the enclosing parent relation ("|physical-child|...").
     * Treat that as the same candidate while replacing it with the physical
     * child so an AI-only, coordinate-less duplicate cannot survive review.
     */
    private boolean equivalentPhysicalCandidate(String left, String right) {
        if (left == null || right == null || left.isBlank() || right.isBlank()) return false;
        if (left.equals(right)) return true;
        var marker = "|physical-child|";
        var leftMarker = left.indexOf(marker);
        var rightMarker = right.indexOf(marker);
        return leftMarker >= 0 && rightMarker >= 0
                && left.substring(leftMarker).equals(right.substring(rightMarker));
    }

    private void deduplicateRepeatChildSuggestions(
            List<RecognitionModelClient.ModelSuggestion> suggestions) {
        var firstByKey = new LinkedHashMap<String, Integer>();
        var remove = new HashSet<Integer>();
        for (var index = 0; index < suggestions.size(); index++) {
            var item = suggestions.get(index);
            if (!"CHILD".equals(item.payload().path("suggestionLevel").asText())
                    || !"TABLE_CHILD_FIELD".equals(item.suggestionType())) {
                continue;
            }
            var ref = item.payload().path("candidateRef").asText("");
            var marker = "|physical-child|";
            var suffix = ref.contains(marker) ? ref.substring(ref.indexOf(marker) + marker.length()) : ref;
            if (suffix.isBlank()) continue;
            var parent = item.payload().path("parentRelationId").asText(
                    item.payload().path("regionId").asText(""));
            var key = parent + "|" + suffix;
            var previousIndex = firstByKey.putIfAbsent(key, index);
            if (previousIndex == null) continue;
            var previous = suggestions.get(previousIndex);
            var previousHasRange = hasChildGeometry(previous.payload());
            var currentHasRange = hasChildGeometry(item.payload());
            if (!previousHasRange && currentHasRange) {
                if (item.payload() instanceof ObjectNode currentPayload) {
                    mergeSemanticFieldPresentation(currentPayload, previous.payload());
                }
                suggestions.set(previousIndex, item);
                remove.add(index);
            } else {
                if (previous.payload() instanceof ObjectNode previousPayload) {
                    mergeSemanticFieldPresentation(previousPayload, item.payload());
                }
                remove.add(index);
            }
        }
        if (!remove.isEmpty()) {
            var kept = new ArrayList<RecognitionModelClient.ModelSuggestion>(suggestions.size() - remove.size());
            for (var index = 0; index < suggestions.size(); index++) {
                if (!remove.contains(index)) kept.add(suggestions.get(index));
            }
            suggestions.clear();
            suggestions.addAll(kept);
        }
    }

    private boolean hasChildGeometry(JsonNode payload) {
        return !payload.path("range").asText("").isBlank()
                || !payload.path("valueRange").asText("").isBlank()
                || !payload.path("labelRange").asText("").isBlank()
                || !payload.path("dataRange").asText("").isBlank()
                || !payload.path("locator").path("range").asText("").isBlank()
                || !payload.path("locator").path("address").asText("").isBlank()
                || !payload.path("locator").path("labelRange").asText("").isBlank()
                || !payload.path("locator").path("valueRange").asText("").isBlank()
                || !payload.path("locator").path("logicalInputRange").asText("").isBlank();
    }

    private String childSourceRange(JsonNode payload) {
        for (var path : List.of(
                "/locator/valueRange", "/locator/sourceRange", "/locator/logicalInputRange",
                "/valueRange", "/sourceRange")) {
            var value = payload.at(path).asText("");
            if (!value.isBlank()) return value;
        }
        return "";
    }

    private void addMissingSemanticFallbacks(
            ModelStageAccumulator accumulator, List<JsonNode> semanticTargets, JsonNode structure
    ) {
        for (var target : semanticTargets) {
            var targetId = target.path("blockId").asText(target.path("regionId").asText(
                    target.path("candidateId").asText(target.path("proposalId").asText(""))));
            var candidateRef = target.path("candidateRef").asText(target.path("candidateId").asText(targetId));
            var matched = accumulator.suggestions.stream()
                    .filter(item -> !"SEMANTIC_MODEL".equals(item.suggestionType()))
                    .anyMatch(item -> targetId.equals(item.payload().path("regionId").asText(""))
                            || targetId.equals(item.payload().path("blockId").asText(""))
                            || candidateRef.equals(item.payload().path("candidateRef").asText("")));
            if (matched) continue;
            var payload = physicalStructurePayload(target, structure);
            if (payload == null) continue;
            payload.put("candidateOnly", true)
                    .put("reviewRequired", true)
                    .put("publishable", false)
                    .put("semanticFallback", true)
                    .put("nameSource", "PHYSICAL_HEADER_FALLBACK")
                    .put("pendingReason", "SEMANTIC_REGION_NOT_RETURNED");
            accumulator.suggestions.add(new RecognitionModelClient.ModelSuggestion(
                    "FORM_REGION".equals(target.path("type").asText()) ? "SCALAR_FIELD"
                            : target.path("type").asText(""),
                    payload, target.path("confidence").asDouble(0.5),
                    objectMapper.createArrayNode().add(objectMapper.createObjectNode()
                            .put("source", "PHYSICAL_SEMANTIC_FALLBACK")
                            .put("regionId", targetId))));
            if ("FORM_REGION".equals(payload.path("kind").asText(""))) {
                accumulator.suggestions.addAll(physicalFieldCompiler.children(payload, target, structure));
            }
        }
    }

    private String regionKeyFromPayload(JsonNode payload, JsonNode region) {
        var payloadType = payload.path("kind").asText(payload.path("tableKind").asText(
                region.path("type").asText("")));
        // FORM_REGION is represented as a scalar suggestion after semantic
        // compilation. Keep it comparable with the physical form candidate.
        if ("FORM_REGION".equals(region.path("type").asText(""))
                && "SCALAR".equals(payloadType)) {
            payloadType = "FORM_REGION";
        }
        return payload.path("locator").path("sheetId").asText(region.path("sheetId").asText("")) + "|"
                + payload.path("locator").path("range").asText(region.path("range").asText("")) + "|"
                + payloadType;
    }

    private double physicalConfidence(JsonNode region) {
        return region.path("confidence").asDouble(0.86);
    }

    private ObjectNode physicalStructurePayload(JsonNode region, JsonNode structure) {
        var type = region.path("type").asText("");
        var sheetId = region.path("sheetId").asText("");
        var range = region.path("range").asText("");
        var details = region.path("structure");
        var structureOrigin = "MODEL".equals(region.path("source").asText())
                ? "MODEL_STRUCTURE_PROPOSAL" : "PHYSICAL_STRUCTURE";
        var physicalOnly = !"MODEL".equals(region.path("source").asText());
        var resolved = "CONFIRMED".equals(region.path("canonicalStatus").asText())
                && "CONFIRMED".equals(region.path("structureStatus").asText());
        if ("FORM_REGION".equals(type)) {
            var labelRange = details.path("labelRange").asText("");
            var valueRange = details.path("valueRange").asText("");
            if (labelRange.isBlank() || valueRange.isBlank()) {
                var payload = objectMapper.createObjectNode()
                        .put("kind", "FORM_REGION")
                        .put("blockType", "FORM_REGION")
                        .put("blockId", region.path("blockId").asText(""))
                        .put("regionId", region.path("blockId").asText(""))
                        .put("candidateRef", region.path("candidateId").asText(region.path("blockId").asText("")))
                        .put("blockName", region.path("businessName").asText("基本信息区域"))
                        .put("fieldName", region.path("businessName").asText("基本信息区域"))
                        .put("valueType", "object")
                        .put("role", "REPEAT_REGION")
                        .put("candidateOnly", !resolved)
                        .put("reviewRequired", !resolved)
                        .put("physicalStructureOnly", physicalOnly)
                        .put("canonicalStatus", region.path("canonicalStatus").asText("PROVISIONAL"))
                        .put("structureStatus", region.path("structureStatus").asText("PROVISIONAL"))
                        .put("recognitionOrigin", structureOrigin)
                        .put("pendingReason", resolved ? "" : "MODEL_RECOGNITION_REQUIRED")
                        .put("publishable", false);
                payload.set("locator", objectMapper.createObjectNode()
                        .put("sheetId", sheetId).put("address", range).put("range", range)
                        .put("locatorType", "TABLE_REGION"));
                var formStructure = objectMapper.createObjectNode()
                        .put("recordAxis", details.path("recordAxis").asText("UNKNOWN"));
                if (details.path("fieldSurfaces").isArray()) {
                    formStructure.set("fieldSurfaces", details.path("fieldSurfaces").deepCopy());
                }
                if (details.path("staticContents").isArray()) {
                    formStructure.set("staticContents", details.path("staticContents").deepCopy());
                }
                payload.set("structure", formStructure);
                copyResolutionMetadata(payload, region,
                        "MODEL".equals(region.path("source").asText()) ? "MODEL" : "PHYSICAL");
                return payload;
            }
            var relationId = RecognitionIdentity.relationId(sheetId, labelRange, valueRange, "FORM_REGION");
            var fieldId = RecognitionIdentity.fieldId(relationId);
            var payload = objectMapper.createObjectNode()
                    .put("kind", "SCALAR")
                    .put("relationId", relationId)
                    .put("fieldId", fieldId.toString())
                    .put("bindingId", RecognitionIdentity.bindingId(fieldId, "CELL_RANGE", sheetId + "|" + valueRange).toString())
                    .put("blockId", region.path("blockId").asText(""))
                    .put("regionId", region.path("blockId").asText(""))
                    .put("candidateRef", region.path("candidateId").asText(region.path("blockId").asText("")))
                    .put("blockType", "FORM_REGION")
                    .put("blockName", region.path("businessName").asText("基本信息区域"))
                    .put("fieldName", labelText(structure, sheetId, labelRange, "待确认字段"))
                    .put("valueType", "string")
                    .put("role", "FIELD")
                    .put("required", false)
                     .put("editability", "EDITABLE")
                     .put("valueSource", "USER_INPUT")
                     .put("canonicalStatus", region.path("canonicalStatus").asText("PROVISIONAL"))
                     .put("structureStatus", region.path("structureStatus").asText("PROVISIONAL"))
                      .put("recognitionOrigin", structureOrigin);
            if (resolved) {
                payload.put("reviewRequired", false).put("publishable", true);
            } else {
                payload.put("candidateOnly", true).put("reviewRequired", true)
                        .put("physicalStructureOnly", physicalOnly)
                        .put("pendingReason", "MODEL_RECOGNITION_REQUIRED");
            }
            payload.set("locator", objectMapper.createObjectNode()
                    .put("sheetId", sheetId).put("address", valueRange).put("range", region.path("range").asText(valueRange))
                    .put("labelRange", labelRange).put("valueRange", valueRange).put("labelAddress", labelRange)
                    .put("locatorType", "CELL_RANGE"));
            copyResolutionMetadata(payload, region, "MODEL".equals(region.path("source").asText()) ? "MODEL" : "PHYSICAL");
            return payload;
        }
        var headerRange = details.path("headerRange").asText("");
        var dataRange = details.path("dataRange").asText("");
        if (headerRange.isBlank() || dataRange.isBlank()) return null;
        var relationId = RecognitionIdentity.relationId(sheetId, headerRange, dataRange, type);
        var fieldId = RecognitionIdentity.fieldId(relationId);
        var payload = objectMapper.createObjectNode()
                .put("kind", type)
                .put("tableKind", type)
                .put("relationId", relationId)
                .put("fieldId", fieldId.toString())
                 .put("blockId", region.path("blockId").asText(""))
                 .put("regionId", region.path("blockId").asText(""))
                 .put("candidateRef", region.path("candidateId").asText(region.path("blockId").asText("")))
                .put("blockType", type)
                .put("blockName", region.path("businessName").asText(""))
                .put("fieldName", region.path("businessName").asText(""))
                .put("groupName", region.path("groupName").asText(""))
                .put("valueType", "array")
                .put("role", "REPEAT_REGION")
                 .put("required", false)
                 .put("editability", "EDITABLE")
                 .put("valueSource", "USER_INPUT")
                  .put("resolutionGroupId", region.path("resolutionGroupId").asText(""))
                  .put("structureStatus", region.path("structureStatus").asText("PROVISIONAL"))
                  .put("canonicalStatus", region.path("canonicalStatus").asText("PROVISIONAL"))
                  .put("recognitionOrigin", structureOrigin)
                .put("repeatAxis", details.path("repeatAxis").asText(
                        "COLUMN_TABLE".equals(type) ? "COLUMN" : "ROW"))
                .put("recordHeight", details.path("recordHeight").asInt(1))
                 .put("recordWidth", details.path("recordWidth").asInt(1))
                 .put("recordStride", details.path("recordStride").asInt(1));
        payload.put("semanticMode", details.path("semanticMode").asText(
                "COLUMN_TABLE".equals(type) ? "COLUMN_RECORDS" : "ROW_RECORDS"));
        for (var key : List.of("structureAlternativeSets", "resolution")) {
            if (region.has(key)) payload.set(key, region.path(key).deepCopy());
        }
        if (resolved) {
            payload.put("reviewRequired", false).put("publishable", true);
        } else {
            payload.put("candidateOnly", true).put("reviewRequired", true)
                    .put("physicalStructureOnly", physicalOnly)
                    .put("pendingReason", "MODEL_RECOGNITION_REQUIRED");
        }
        var bindingId = RecognitionIdentity.bindingId(fieldId, "TABLE_REGION", sheetId + "|" + range);
        payload.put("bindingId", bindingId.toString());
        var locator = objectMapper.createObjectNode()
                .put("sheetId", sheetId)
                .put("address", range)
                .put("range", range)
                .put("headerRange", headerRange)
                .put("dataRange", dataRange)
                // The parent node represents the complete component. Keep
                // dataRange separately for extraction, but let review/UI
                // locate and display the header/identity row as well.
                .put("logicalInputRange", range)
                .put("recordRange", range)
                .put("locatorType", "TABLE_REGION");
        payload.set("locator", locator);
        payload.set("columns", objectMapper.createArrayNode());
        if (details.path("terminationRule").isObject()) {
            payload.set("terminationRule", details.path("terminationRule").deepCopy());
        }
        copyResolutionMetadata(payload, region, "MODEL".equals(region.path("source").asText()) ? "MODEL" : "PHYSICAL");
        return payload;
    }

    private void copyResolutionMetadata(ObjectNode payload, JsonNode region, String alternativeRole) {
        for (var key : List.of("resolutionGroupId", "resolutionAlternativeId", "resolutionStatus",
                "resolutionReason")) {
            var value = region.path(key).asText("");
            if (!value.isBlank()) payload.put(key, value);
        }
        if (!region.path("resolutionGroupId").asText("").isBlank()) {
            payload.put("alternativeRole", alternativeRole);
        }
    }

    private RecognitionModelClient.RecognitionBatch physicalStructureBatch(JsonNode structure) {
        var accumulator = new ModelStageAccumulator();
        var physicalRegionFacts = coverageValidator.physicalRegions(structure);
        addPhysicalStructureSuggestions(accumulator,
                physicalCanonicalRegions(structure, null, physicalRegionFacts).regions(), structure);
        return new RecognitionModelClient.RecognitionBatch(
                List.copyOf(accumulator.suggestions), List.of(), "physical-structure", "", "", "", ""
        );
    }

    private RecognitionModelClient.RecognitionBatch batchByOrigin(
            RecognitionModelClient.RecognitionBatch batch, String origin
    ) {
        var physical = "PHYSICAL".equals(origin);
        var suggestions = batch.suggestions().stream()
                .filter(item -> {
                    var recognitionOrigin = item.payload().path("recognitionOrigin").asText("");
                    var physicalSuggestion = "PHYSICAL_STRUCTURE".equals(recognitionOrigin)
                            || recognitionOrigin.startsWith("DETERMINATE_PHYSICAL_");
                    return physical == physicalSuggestion;
                })
                .toList();
        return new RecognitionModelClient.RecognitionBatch(
                suggestions,
                physical ? List.of() : batch.qualityIssues(),
                batch.provider(), batch.model(), batch.promptVersion(), batch.requestHash(), batch.responseHash(),
                batch.callTrace(), batch.callTraces()
        );
    }

    private RecognitionModelClient.RecognitionBatch removeRuleDuplicates(
            RecognitionModelClient.RecognitionBatch rules,
            RecognitionModelClient.RecognitionBatch recognized
    ) {
        var recognizedTableRegions = recognized.suggestions().stream()
                .filter(this::isTableSuggestion)
                .map(RecognitionModelClient.ModelSuggestion::payload)
                .filter(payload -> Set.of("ROW_TABLE", "COLUMN_TABLE")
                        .contains(payload.path("kind").asText(payload.path("tableKind").asText(""))))
                .toList();
        var recognizedFields = recognized.suggestions().stream()
                .filter(item -> Set.of("SCALAR_FIELD", "TABLE_CHILD_FIELD")
                        .contains(item.suggestionType()))
                .filter(item -> !item.payload().path("suppressed").asBoolean(false)
                        && !Set.of("SUPERSEDED", "REJECTED").contains(
                        item.payload().path("structureStatus").asText("")))
                .toList();
        var recognizedDocxRefs = recognizedFields.stream()
                .filter(item -> item.payload().path("locatorType").asText("").startsWith("DOCX_"))
                .map(item -> item.payload().path("candidateRef").asText(""))
                .filter(value -> !value.isBlank())
                .collect(java.util.stream.Collectors.toSet());
        var retained = rules.suggestions().stream().filter(rule -> {
            if (!Set.of("SCALAR_FIELD", "TABLE_CHILD_FIELD")
                    .contains(rule.suggestionType())) return true;
            if (rule.payload().path("locatorType").asText("").startsWith("DOCX_")
                    && recognizedDocxRefs.contains(rule.payload().path("candidateRef").asText(""))) {
                return false;
            }
            var ruleSheet = rule.payload().path("locator").path("sheetId")
                    .asText(rule.payload().path("sheetId").asText(""));
            var ruleRanges = fieldRanges(rule.payload());
            // A rule-only scalar that falls wholly inside a canonical repeat
            // component competes with that component's field compiler (for
            // example "水煮温度： 水煮时间：" inside a COLUMN_TABLE label
            // band).  Keep it in the audit run, but not in the active review
            // projection.
            if ("SCALAR_FIELD".equals(rule.suggestionType())
                    && recognizedTableRegions.stream().anyMatch(table -> {
                        var tableSheet = table.path("locator").path("sheetId")
                                .asText(table.path("sheetId").asText(""));
                        var tableRange = table.path("locator").path("range")
                                .asText(table.path("range").asText(""));
                        return ruleSheet.equals(tableSheet) && ruleRanges.stream()
                                .anyMatch(ruleRange -> rangeContains(tableRange, ruleRange));
                    })) return false;
            // The rule pass can emit a generic label for a merged form block
            // (for example several "签名/日期" surfaces in a quality form).
            // Once the physical/model pass has compiled the same cell surface
            // into a canonical field, keeping the rule suggestion creates an
            // unpartitioned duplicate in the review tree.  Geometry is the
            // authoritative identity here; do not require the display names
            // to match because the rule label is intentionally generic.
            if ("SCALAR_FIELD".equals(rule.suggestionType())
                    && recognizedFields.stream().anyMatch(field -> {
                        var payload = field.payload();
                        if (isTableSuggestion(field)) return false;
                        var fieldSheet = payload.path("locator").path("sheetId")
                                .asText(payload.path("sheetId").asText(""));
                        return ruleSheet.equals(fieldSheet)
                                && ruleRanges.stream().anyMatch(ruleRange ->
                                fieldRanges(payload).stream()
                                        .anyMatch(fieldRange -> rangesOverlap(ruleRange, fieldRange)));
                    })) return false;
            var ruleName = normalizedFieldName(rule.payload().path("fieldName").asText(""));
            if (ruleName.isBlank() || ruleSheet.isBlank() || ruleRanges.isEmpty()) return true;
            return recognizedFields.stream().noneMatch(field -> {
                var payload = field.payload();
                var fieldName = normalizedFieldName(payload.path("fieldName").asText(""));
                var fieldSheet = payload.path("locator").path("sheetId")
                        .asText(payload.path("sheetId").asText(""));
                if (!ruleName.equals(fieldName) || !ruleSheet.equals(fieldSheet)) return false;
                var recognizedRanges = fieldRanges(payload);
                return ruleRanges.stream().anyMatch(ruleRange -> recognizedRanges.stream()
                        .anyMatch(recognizedRange -> rangesOverlap(ruleRange, recognizedRange)));
            });
        }).toList();
        return new RecognitionModelClient.RecognitionBatch(
                retained, rules.qualityIssues(), rules.provider(), rules.model(), rules.promptVersion(),
                rules.requestHash(), rules.responseHash(), rules.callTrace(), rules.callTraces());
    }

    private boolean rangeContains(String outer, String inner) {
        var outerBounds = parseRange(outer);
        var innerBounds = parseRange(inner);
        return outerBounds != null && innerBounds != null
                && outerBounds[0] <= innerBounds[0] && outerBounds[1] <= innerBounds[1]
                && outerBounds[2] >= innerBounds[2] && outerBounds[3] >= innerBounds[3];
    }

    private List<String> fieldRanges(JsonNode payload) {
        var result = new ArrayList<String>();
        var locator = payload.path("locator");
        for (var value : List.of(
                locator.path("address").asText(""), locator.path("range").asText(""),
                locator.path("labelRange").asText(""), payload.path("labelRange").asText(""),
                payload.path("valueRange").asText(""))) {
            if (!value.isBlank() && !result.contains(value)) result.add(value);
        }
        return List.copyOf(result);
    }

    private String normalizedFieldName(String value) {
        return value == null ? "" : value.replaceAll("[\\s　:：]+", "")
                .toLowerCase(Locale.ROOT);
    }

    private void collectStage(
            ModelStageAccumulator accumulator, UUID recognitionRunId,
            RecognitionModelClient.RecognitionBatch batch, boolean structureStage, List<JsonNode> canonicalRegions,
            JsonNode physicalStructure
    ) {
        accumulator.lastBatch = batch;
        for (var trace : batch.callTraces()) {
            repository.saveRecognitionCall(recognitionRunId, trace);
            accumulator.callCount++;
            if ("SUCCEEDED".equals(trace.status())) accumulator.succeededCalls++;
            if (trace.responseTruncated() || "MODEL_OUTPUT_TRUNCATED".equals(trace.outcomeCode())) {
                accumulator.truncatedCalls++;
            }
            if (trace.callId() != null) MDC.put("recognitionCallId", trace.callId().toString());
        }
        var callId = batch.callTrace() == null ? null : batch.callTrace().callId();
        for (var issue : batch.qualityIssues()) accumulator.qualityIssues.add(withCall(issue, callId));
        for (var suggestion : batch.suggestions()) {
            if (structureStage && !"SEMANTIC_MODEL".equals(suggestion.suggestionType())) continue;
            if (!structureStage && "SEMANTIC_MODEL".equals(suggestion.suggestionType())) continue;
            var canonicalRegion = structureStage ? null : canonicalRegionFor(suggestion, canonicalRegions);
            if (!structureStage && canonicalRegion == null) {
                var payload = suggestion.payload();
                var locator = payload.path("locator");
                var regionId = payload.path("regionId").asText(payload.path("blockId").asText(""));
                var evidence = objectMapper.createObjectNode()
                        .put("suggestionId", payload.path("relationId").asText(payload.path("fieldId").asText("")))
                        .put("suggestionType", suggestion.suggestionType())
                        .put("regionId", regionId)
                        .put("blockId", payload.path("blockId").asText(""))
                        .put("candidateRef", payload.path("candidateRef").asText(""))
                        .put("sheetId", locator.path("sheetId").asText(""))
                        .put("range", locator.path("logicalInputRange").asText(
                                locator.path("address").asText(locator.path("range").asText(""))));
                accumulator.qualityIssues.add(new RecognitionModelClient.QualityIssueSuggestion(
                        "SEMANTIC_REGION_NOT_CANONICAL", "WARNING",
                        locator.path("sheetId").asText(""), locator.path("sheetName").asText(""),
                        locator.path("address").asText(locator.path("range").asText("")),
                        "区域语义未绑定到 Canonical Region",
                        "第二阶段返回的区域标识未对应已确认的 Canonical Region，已保留待复核。",
                        "该区域不会进入正式字段编译。", 0.95, false, null, null,
                        evidence, "DETECTED", regionId, callId));
                continue;
            }
            var payload = suggestion.payload().deepCopy();
            if (payload instanceof com.fasterxml.jackson.databind.node.ObjectNode object) {
                object.put("analysisScope", structureStage ? "STRUCTURE_DISCOVERY" : "REGION_FIELDS");
                if (callId != null) object.put("recognitionCallId", callId.toString());
                if (!structureStage && canonicalRegion != null) {
                    var candidateId = canonicalRegion.path("candidateId").asText(
                            canonicalRegion.path("blockId").asText(canonicalRegion.path("temporaryId").asText("")));
                    var structuralParent = isStructuralRegionSuggestion(suggestion);
                    // Region identity belongs to a structural parent.  Field
                    // suggestions already carry their immutable physical
                    // candidateRef; overwriting it here made every field look
                    // like the region root and defeated the v3 whitelist.
                    if (structuralParent || object.path("candidateRef").asText("").isBlank()) {
                        object.put("candidateRef", candidateId);
                    }
                    if (structuralParent && canonicalRegion.path("resolutionGroupId").isTextual()
                            && !canonicalRegion.path("resolutionGroupId").asText().isBlank()) {
                        object.put("resolutionGroupId", canonicalRegion.path("resolutionGroupId").asText());
                    }
                    if (structuralParent && canonicalRegion.path("structureConflict").asBoolean(false)) {
                        object.put("structureConflict", true)
                                .put("reviewRequired", true)
                                .put("pendingReason", "STRUCTURE_CONFLICT")
                                .put("structureStatus", "CONFLICT");
                    }
                    var confirmed = "CONFIRMED".equals(canonicalRegion.path("canonicalStatus").asText())
                            && "CONFIRMED".equals(canonicalRegion.path("structureStatus").asText("CONFIRMED"));
                    if (confirmed) {
                        bindToCanonicalRegion(object, canonicalRegion);
                    } else {
                        // Provisional semantic targets are visible to review,
                        // but never receive a formal binding until their
                        // structure alternative is confirmed.
                        bindSemanticTargetIdentity(object, canonicalRegion);
                        object.put("candidateOnly", true)
                                .put("reviewRequired", true)
                                .put("publishable", false)
                                .put("physicalStructureOnly", false);
                        if (object.path("pendingReason").asText("").isBlank()) {
                            object.put("pendingReason", canonicalRegion.path("pendingReason")
                                    .asText("MODEL_ONLY_STRUCTURE"));
                        }
                    }
                }
            }
            var normalizedSuggestion = new RecognitionModelClient.ModelSuggestion(
                    suggestion.suggestionType(), payload, suggestion.confidence(), suggestion.evidence()
            );
            accumulator.suggestions.add(normalizedSuggestion);
        }
    }

    private JsonNode canonicalRegionFor(
            RecognitionModelClient.ModelSuggestion suggestion, List<JsonNode> canonicalRegions
    ) {
        var payload = suggestion.payload();
        var ids = List.of(payload.path("regionId").asText(""), payload.path("blockId").asText(""),
                payload.path("candidateRef").asText(""));
        for (var region : canonicalRegions) {
            var regionId = region.path("blockId").asText(region.path("temporaryId").asText(
                    region.path("candidateId").asText("")));
            if (ids.stream().anyMatch(id -> !id.isBlank() && id.equals(regionId))) return region;
        }
        return null;
    }

    private boolean isTableSuggestion(RecognitionModelClient.ModelSuggestion suggestion) {
        var type = suggestion.suggestionType();
        var kind = suggestion.payload().path("kind").asText(suggestion.payload().path("tableKind").asText(""));
        return Set.of("ROW_TABLE", "COLUMN_TABLE").contains(type)
                || Set.of("ROW_TABLE", "COLUMN_TABLE").contains(kind);
    }

    private boolean isStructuralRegionSuggestion(RecognitionModelClient.ModelSuggestion suggestion) {
        var origin = suggestion.payload().path("recognitionOrigin").asText("");
        if (!Set.of("PHYSICAL_STRUCTURE", "MODEL_STRUCTURE_ASSESSMENT").contains(origin)) return false;
        if ("CHILD".equals(suggestion.payload().path("suggestionLevel").asText(""))) return false;
        var type = suggestion.suggestionType();
        var kind = suggestion.payload().path("kind")
                .asText(suggestion.payload().path("tableKind").asText(""));
        return Set.of("ROW_TABLE", "COLUMN_TABLE").contains(type)
                || Set.of("ROW_TABLE", "COLUMN_TABLE").contains(kind);
    }

    private String rowRole(
            JsonNode rowPath, JsonNode structure, String sheetId, int row,
            int startColumn, int endColumn, Set<String> seenRowPaths
    ) {
        var text = rowPath.toString().toLowerCase(java.util.Locale.ROOT);
        if (text.contains("平均") || text.contains("合计") || text.contains("total") || text.contains("average")) {
            return "AGGREGATE";
        }
        var formula = false;
        for (int column = startColumn; column <= endColumn; column++) {
            var cell = cellAt(structure, sheetId, column, row);
            formula |= cell != null && (cell.path("formula").isTextual()
                    || "FORMULA".equals(cell.path("factType").asText()));
        }
        if (formula) return "AGGREGATE";
        if (text.contains("重复") || text.contains("replicate")) return "REPLICATE";
        var signature = rowPath.toString();
        if (signature.replace("\"\"", "").isBlank()) return "UNKNOWN";
        if (!seenRowPaths.add(signature)) return "REPLICATE";
        var siblingPattern = normalizedSiblingPattern(rowPath);
        if (hasOrdinalToken(rowPath) && !seenRowPaths.add("PATTERN|" + siblingPattern)) return "REPLICATE";
        return "TEST_ITEM";
    }

    private String normalizedSiblingPattern(JsonNode rowPath) {
        var normalized = new StringBuilder();
        if (rowPath != null && rowPath.isArray()) {
            for (var value : rowPath) {
                var text = value.asText("").strip().toLowerCase(java.util.Locale.ROOT)
                        .replaceAll("第?[0-9一二三四五六七八九十]+(次|组|号)?$", "")
                        .replaceAll("(?i)(replicate|repeat|sample|测量|重复)[-_ ]*[a-z0-9一二三四五六七八九十]*$", "");
                normalized.append('|').append(text);
            }
        }
        return normalized.toString();
    }

    private boolean hasOrdinalToken(JsonNode rowPath) {
        return rowPath != null && rowPath.toString().toLowerCase(java.util.Locale.ROOT).matches(
                ".*(第?[0-9一二三四五六七八九十]+|replicate|repeat|sample|测量|重复).*"
        );
    }

    private JsonNode cellAt(JsonNode structure, String sheetId, int column, int row) {
        var address = excelAddress(column, row);
        for (var sheet : structure.path("sheets")) {
            if (!sheetId.equals(sheet.path("id").asText(sheet.path("sheetId").asText("")))) continue;
            for (var cell : sheet.path("semanticCells")) {
                if (address.equalsIgnoreCase(cell.path("address").asText(""))) return cell;
                var merged = cellBounds(cell.path("mergedRange").asText(""));
                if (merged != null && merged[0] <= column && merged[1] <= row
                        && merged[2] >= column && merged[3] >= row) return cell;
            }
        }
        return null;
    }

    private String labelText(JsonNode structure, String sheetId, String labelRange, String fallback) {
        var bounds = cellBounds(labelRange);
        if (bounds == null) return fallback;
        var cell = cellAt(structure, sheetId, bounds[0], bounds[1]);
        var value = cell == null ? "" : cell.path("value").asText("").strip();
        if (value.endsWith(":" ) || value.endsWith("：")) {
            value = value.substring(0, value.length() - 1).strip();
        }
        return value.isBlank() ? fallback : value;
    }

    private int[] cellBounds(String range) {
        if (range == null || range.isBlank()) return null;
        var parts = range.toUpperCase(java.util.Locale.ROOT).split(":", 2);
        var start = cellAddress(parts[0]);
        var end = cellAddress(parts.length == 1 ? parts[0] : parts[1]);
        if (start == null || end == null) return null;
        return new int[]{Math.min(start[0], end[0]), Math.min(start[1], end[1]),
                Math.max(start[0], end[0]), Math.max(start[1], end[1])};
    }

    private int[] cellAddress(String value) {
        var matcher = java.util.regex.Pattern.compile("^([A-Z]+)([1-9][0-9]*)$").matcher(value);
        if (!matcher.matches()) return null;
        var column = 0;
        for (var character : matcher.group(1).toCharArray()) column = column * 26 + character - 'A' + 1;
        return new int[]{column, Integer.parseInt(matcher.group(2))};
    }

    private boolean inside(int[] outer, int[] inner) {
        return outer[0] <= inner[0] && outer[1] <= inner[1]
                && outer[2] >= inner[2] && outer[3] >= inner[3];
    }

    private String excelRange(int startColumn, int startRow, int endColumn, int endRow) {
        var start = excelAddress(startColumn, startRow);
        var end = excelAddress(endColumn, endRow);
        return start.equals(end) ? start : start + ":" + end;
    }

    private String excelRange(int[] bounds) {
        return bounds == null ? "" : excelRange(bounds[0], bounds[1], bounds[2], bounds[3]);
    }

    private String excelAddress(int column, int row) {
        var result = new StringBuilder();
        for (var value = Math.max(1, column); value > 0; value = (value - 1) / 26) {
            result.insert(0, (char) ('A' + (value - 1) % 26));
        }
        return result + Integer.toString(Math.max(1, row));
    }

    private List<JsonNode> fieldRegions(JsonNode semanticModel) {
        var blocks = objectMapper.createArrayNode();
        var tables = semanticModel.path("tables");
        for (var block : semanticModel.path("businessBlocks")) {
            var copy = block.deepCopy();
            if (copy instanceof ObjectNode object && tables.isArray()) {
                var blockId = object.path("blockId").asText(object.path("temporaryId").asText(""));
                var blockRange = object.path("range").asText("");
                for (var table : tables) {
                    var tableBlockId = table.path("blockTemporaryId").asText("");
                    var tableRange = table.path("range").asText("");
                    if ((!blockId.isBlank() && blockId.equals(tableBlockId))
                            || (!blockRange.isBlank() && blockRange.equals(tableRange))) {
                        object.set("structure", table.deepCopy());
                        break;
                    }
                }
            }
            blocks.add(copy);
        }
        return fieldRegionsFromBlocks(blocks);
    }

    private List<JsonNode> fieldRegionsFromBlocks(JsonNode blocks) {
        var result = new java.util.ArrayList<JsonNode>();
        var parents = new java.util.HashSet<String>();
        for (var block : blocks) {
            var parent = block.path("parentBlockId").asText(block.path("parentTemporaryId").asText(""));
            if (!parent.isBlank()) parents.add(parent);
        }
        for (var block : blocks) {
            var type = block.path("type").asText("");
            if (isStaticStructureType(type) || "FREE_TEXT".equals(type)) continue;
            var id = block.path("blockId").asText(block.path("temporaryId").asText(""));
            if (parents.contains(id)) continue;
            if (!block.path("sheetId").asText("").isBlank() && !block.path("range").asText("").isBlank()) {
                result.add(block);
            }
        }
        if (result.isEmpty()) {
            for (var block : blocks) {
                var type = block.path("type").asText("");
                if (!isStaticStructureType(type) && !"FREE_TEXT".equals(type)) {
                    result.add(block);
                    break;
                }
            }
        }
        return result;
    }

    private void bindToCanonicalRegion(ObjectNode payload, JsonNode canonicalRegion) {
        var blockId = canonicalRegion.path("blockId").asText(canonicalRegion.path("temporaryId").asText(""));
        payload.put("blockId", blockId)
                .put("regionId", blockId)
                .put("parentBlockId", canonicalRegion.path("parentBlockId").asText(""))
                .put("blockType", canonicalRegion.path("type").asText(""))
                .put("blockName", canonicalRegion.path("businessName").asText(""));
        if ("AUTO_RESOLVED".equals(canonicalRegion.path("resolutionStatus").asText(""))) {
            payload.put("resolutionStatus", "AUTO_RESOLVED")
                    .put("resolutionReason", canonicalRegion.path("resolutionReason").asText(""));
            if (canonicalRegion.path("resolution").isObject()) {
                payload.set("structureResolution", canonicalRegion.path("resolution").deepCopy());
            }
        }
    }

    private void bindSemanticTargetIdentity(ObjectNode payload, JsonNode target) {
        var blockId = target.path("blockId").asText(target.path("regionId").asText(
                target.path("temporaryId").asText(target.path("candidateId").asText(""))));
        payload.put("blockId", blockId)
                .put("regionId", blockId)
                .put("candidateRef", target.path("candidateRef").asText(
                        target.path("candidateId").asText(blockId)))
                .put("parentBlockId", target.path("parentBlockId").asText(""));
    }

    private void collectFailure(
            ModelStageAccumulator accumulator, UUID recognitionRunId, UUID importJobId,
            String regionId, String phase, RecognitionModelClient.RecognitionCallException exception,
            String message
    ) {
        accumulator.failedCalls++;
        if (exception.traces().isEmpty()) accumulator.callCount++;
        for (var trace : exception.traces()) {
            repository.saveRecognitionCall(recognitionRunId, trace);
            accumulator.callCount++;
            if (trace.responseTruncated() || "MODEL_OUTPUT_TRUNCATED".equals(trace.outcomeCode())) {
                accumulator.truncatedCalls++;
            }
        }
    }

    private void collectFailure(
            ModelStageAccumulator accumulator, UUID recognitionRunId, UUID importJobId,
            String regionId, String phase, Exception exception, String message
    ) {
        accumulator.failedCalls++;
        accumulator.callCount++;
        var now = java.time.Instant.now();
        repository.saveRecognitionCall(recognitionRunId, new RecognitionModelClient.CallTrace(
                UUID.randomUUID(), regionId, 1, "openai-compatible", "global-semantic-model",
                "template-global-semantic-v3", "FAILED", null, now, now, 0, 0, 0, 0,
                objectMapper.createObjectNode(), objectMapper.createObjectNode(), "", null,
                exception.getClass().getSimpleName(), message, "", "MODEL_CALL_FAILED", false,
                phase, null
        ));
    }

    private String regionId(JsonNode block) {
        return block.path("blockId").asText(block.path("temporaryId").asText("unknown-region"));
    }

    private boolean isStaticStructureType(String type) {
        return Set.of("STATIC_REFERENCE", "DOCUMENT_HEADER", "INSTRUCTION_LIST", "NOTE_BLOCK",
                "LOOKUP_TABLE").contains(type);
    }

    private static final class ModelStageAccumulator {
        private final java.util.ArrayList<RecognitionModelClient.ModelSuggestion> suggestions = new java.util.ArrayList<>();
        private final java.util.ArrayList<RecognitionModelClient.QualityIssueSuggestion> qualityIssues = new java.util.ArrayList<>();
        private final Map<String, String> regionStates = new LinkedHashMap<>();
        private RecognitionModelClient.RecognitionBatch lastBatch;
        private int callCount;
        private int succeededCalls;
        private int failedCalls;
        private int truncatedCalls;
    }

    private record ResolvedStructureRegions(List<JsonNode> regions, List<JsonNode> canonicalSemanticTargets) {
    }

    private record StagedModelResult(
            RecognitionModelClient.RecognitionBatch batch,
            int callCount,
            int succeededCalls,
            int failedCalls,
            int truncatedCalls,
            ObjectNode coverageReport,
            String recognitionStatus
    ) {
    }

    private QualityResolution resolveQualityIssues(
            WorkbookQualityAnalyzer.Analysis ruleAnalysis,
            List<RecognitionModelClient.QualityIssueSuggestion> modelIssues,
            boolean allowPhysicalAutoFix
    ) {
        var snapshot = ruleAnalysis.snapshot().deepCopy();
        var result = new java.util.LinkedHashMap<String, RecognitionModelClient.QualityIssueSuggestion>();
        for (var issue : ruleAnalysis.issues()) {
            var matchingModel = modelIssues.stream()
                    .filter(model -> qualityKey(model).equals(qualityKey(issue)))
                    .filter(model -> model.confidence() >= 0.92).findFirst().orElse(null);
            var autoApply = allowPhysicalAutoFix && matchingModel != null && issue.autoFixable()
                    && issue.confidence() >= 0.92 && qualityAnalyzer.apply(snapshot, issue.suggestedPatch());
            var resolved = new RecognitionModelClient.QualityIssueSuggestion(
                    issue.issueType(), issue.severity(), issue.sheetId(), issue.sheetName(), issue.address(),
                    issue.title(), issue.description(), issue.businessImpact(),
                    Math.max(issue.confidence(), matchingModel == null ? 0 : matchingModel.confidence()),
                    issue.autoFixable(), issue.suggestedPatch(), issue.inversePatch(), issue.evidence(),
                    autoApply ? "AUTO_APPLIED" : issue.status(), issue.regionId(),
                    matchingModel == null ? issue.recognitionCallId() : matchingModel.recognitionCallId()
            );
            result.put(qualityKey(resolved), resolved);
        }
        for (var issue : modelIssues) result.putIfAbsent(qualityKey(issue), issue);
        return new QualityResolution(snapshot, List.copyOf(result.values()),
                result.values().stream().anyMatch(issue -> "AUTO_APPLIED".equals(issue.status())));
    }

    private String qualityKey(RecognitionModelClient.QualityIssueSuggestion issue) {
        return issue.sheetId() + "|" + rootBlock(issue) + "|" + customerIssueCategory(issue.issueType());
    }

    List<RecognitionModelClient.QualityIssueSuggestion> aggregateQualityIssues(
            List<RecognitionModelClient.QualityIssueSuggestion> issues
    ) {
        var grouped = new java.util.LinkedHashMap<String, java.util.List<RecognitionModelClient.QualityIssueSuggestion>>();
        for (var issue : issues) grouped.computeIfAbsent(qualityKey(issue), ignored -> new java.util.ArrayList<>())
                .add(issue);
        var result = new java.util.ArrayList<RecognitionModelClient.QualityIssueSuggestion>();
        for (var entry : grouped.entrySet()) {
            var group = entry.getValue();
            var first = group.getFirst();
            var severity = group.stream().map(RecognitionModelClient.QualityIssueSuggestion::severity)
                    .max(java.util.Comparator.comparingInt(this::severityRank)).orElse(first.severity());
            var title = group.size() == 1 ? first.title() : first.title() + "（" + group.size() + "处）";
            var description = group.size() == 1 ? first.description()
                    : "同一业务区域有 " + group.size() + " 处同类情况，已合并为一项建议核对。";
            var evidence = objectMapper.createArrayNode();
            group.stream().limit(20).forEach(issue -> {
                var item = objectMapper.createObjectNode()
                        .put("address", issue.address()).put("title", issue.title());
                copyQualityEvidence(item, issue.evidence(), "nodeId", "sourcePath", "rowCount", "columnCount");
                evidence.add(item);
            });
            if (group.stream().anyMatch(issue -> issue.evidence() != null
                    && issue.evidence().findValue("internalRecovery") != null)) {
                evidence.add(objectMapper.createObjectNode().put("internalRecovery", true));
            }
            // Preserve the concrete machine-readable issue code even when
            // several customer-facing issues are grouped in one card.  The
            // previous fallback to the broad category (OTHER in some cases)
            // hid actionable structure errors such as
            // STRUCTURE_DIRECTION_UNCLEAR.
            var detailedType = first.issueType();
            var issueTypes = group.stream()
                    .map(RecognitionModelClient.QualityIssueSuggestion::issueType)
                    .distinct().toList();
            if (issueTypes.size() > 1) {
                evidence.add(objectMapper.createObjectNode().set("issueTypes", objectMapper.valueToTree(issueTypes)));
            }
            result.add(new RecognitionModelClient.QualityIssueSuggestion(
                    detailedType, severity, first.sheetId(), first.sheetName(),
                    first.address(), title, description, first.businessImpact(),
                    group.stream().mapToDouble(RecognitionModelClient.QualityIssueSuggestion::confidence)
                            .max().orElse(first.confidence()),
                    group.size() == 1 && first.autoFixable(), first.suggestedPatch(), first.inversePatch(),
                    evidence, first.status(), rootBlock(first), first.recognitionCallId()
            ));
        }
        return List.copyOf(result);
    }

    private int severityRank(String severity) {
        return "BLOCKER".equals(severity) ? 3 : "WARNING".equals(severity) ? 2 : 1;
    }

    private String rootBlock(RecognitionModelClient.QualityIssueSuggestion issue) {
        return issue.regionId() == null || issue.regionId().isBlank() ? "sheet-root" : issue.regionId();
    }

    private String customerIssueCategory(String issueType) {
        return TemplateQualityIssueCategory.fromIssueType(issueType);
    }

    private void copyQualityEvidence(ObjectNode target, JsonNode evidence, String... keys) {
        if (evidence == null || evidence.isNull() || evidence.isMissingNode()) return;
        var source = evidence.isArray() && !evidence.isEmpty() ? evidence.get(0) : evidence;
        if (!source.isObject()) return;
        for (var key : keys) {
            if (source.has(key)) target.set(key, source.path(key).deepCopy());
        }
    }

    private java.util.Set<String> mappedLocations(UUID importJobId, UUID organizationId) {
        var versionId = repository.findGeneratedVersionId(importJobId).orElse(null);
        if (versionId == null) return java.util.Set.of();
        var workspace = templateRepository.findWorkspace(organizationId, versionId).orElse(null);
        if (workspace == null) return java.util.Set.of();
        var result = new java.util.HashSet<String>();
        for (var binding : workspace.mapping()) {
            var locator = binding.path("locator");
            var sheetId = locator.path("sheetId").asText(locator.path("sheetName").asText(""));
            for (var key : List.of("labelAddress", "labelRange", "address", "range", "logicalInputRange")) {
                addRangeLocations(result, sheetId, locator.path(key).asText(""));
            }
        }
        return java.util.Set.copyOf(result);
    }

    private void addRangeLocations(java.util.Set<String> target, String sheetId, String address) {
        var match = java.util.regex.Pattern.compile(
                "^([A-Z]{1,4})([1-9][0-9]*)(?::([A-Z]{1,4})([1-9][0-9]*))?$"
        ).matcher(address.toUpperCase(java.util.Locale.ROOT));
        if (!match.matches()) return;
        var startColumn = columnIndex(match.group(1));
        var startRow = Integer.parseInt(match.group(2));
        var endColumn = match.group(3) == null ? startColumn : columnIndex(match.group(3));
        var endRow = match.group(4) == null ? startRow : Integer.parseInt(match.group(4));
        for (var row = Math.min(startRow, endRow); row <= Math.max(startRow, endRow); row++) {
            for (var column = Math.min(startColumn, endColumn); column <= Math.max(startColumn, endColumn); column++) {
                target.add(sheetId + "|" + columnName(column) + row);
            }
        }
    }

    private int columnIndex(String letters) {
        var result = 0;
        for (var letter : letters.toCharArray()) result = result * 26 + letter - 'A' + 1;
        return result;
    }

    private String columnName(int column) {
        var value = column;
        var result = new StringBuilder();
        while (value > 0) {
            value--;
            result.insert(0, (char) ('A' + value % 26));
            value /= 26;
        }
        return result.toString();
    }

    private OfficeStructureParser.ParseResult reparsePatched(
            JsonNode snapshot, OfficeStructureParser.ParseResult original
    ) {
        try {
            var reparsed = snapshotStructureParser.parse(
                    new ByteArrayInputStream(objectMapper.writeValueAsBytes(snapshot))
            );
            if (reparsed.structureSummary() instanceof com.fasterxml.jackson.databind.node.ObjectNode summary) {
                for (var key : List.of("dataValidations", "namedRanges")) {
                    if (original.structureSummary().has(key)) {
                        summary.set(key, original.structureSummary().path(key).deepCopy());
                    }
                }
            }
            return new OfficeStructureParser.ParseResult(
                    reparsed.structureSummary(), snapshot, original.issues()
            );
        } catch (Exception exception) {
            throw new IllegalStateException("自动规范后无法重新解析工作簿", exception);
        }
    }

    private record QualityResolution(
            JsonNode snapshot,
            List<RecognitionModelClient.QualityIssueSuggestion> issues,
            boolean changed
    ) {
    }

    private record DocxStageResult(
            RecognitionModelClient.RecognitionBatch batch,
            List<RecognitionModelClient.QualityIssueSuggestion> qualityIssues,
            int callCount,
            int succeededCalls,
            int failedCalls,
            int truncatedCalls,
            ObjectNode coverage
    ) {
    }

    private List<JsonNode> modelRegions(
            JsonNode structure, TemplateFormat format, String scope, String requestedSheetId, String requestedAddress
    ) {
        if (format != TemplateFormat.XLSX) {
            return List.of(objectMapper.createObjectNode().put("regionId", "document"));
        }
        return List.of(objectMapper.createObjectNode()
                .put("regionId", "workbook-global")
                .put("scope", scope)
                .put("requestedSheetId", requestedSheetId == null ? "" : requestedSheetId)
                .put("requestedAddress", requestedAddress == null ? "" : requestedAddress));
    }

    private boolean rangesOverlap(String first, String second) {
        var a = parseRange(first);
        var b = parseRange(second);
        return a != null && b != null && a[0] <= b[2] && a[2] >= b[0]
                && a[1] <= b[3] && a[3] >= b[1];
    }

    private boolean validFragmentScope(
            JsonNode fragment, String scope, String requestedSheetId, String requestedAddress
    ) {
        for (var operation : fragment.path("operations")) {
            if (!"SET_CELL".equals(operation.path("op").asText())) return false;
            if ("REGION".equals(scope) && (!requestedSheetId.equals(operation.path("sheetId").asText())
                    || !rangesOverlap(requestedAddress, operation.path("address").asText()))) return false;
        }
        return true;
    }

    private int[] parseRange(String address) {
        if (address == null) return null;
        var match = java.util.regex.Pattern.compile(
                "^([A-Z]{1,4})([1-9][0-9]*)(?::([A-Z]{1,4})([1-9][0-9]*))?$"
        ).matcher(address.toUpperCase(java.util.Locale.ROOT));
        if (!match.matches()) return null;
        var firstColumn = columnIndex(match.group(1));
        var firstRow = Integer.parseInt(match.group(2));
        var lastColumn = match.group(3) == null ? firstColumn : columnIndex(match.group(3));
        var lastRow = match.group(4) == null ? firstRow : Integer.parseInt(match.group(4));
        return new int[]{Math.min(firstRow, lastRow), Math.min(firstColumn, lastColumn),
                Math.max(firstRow, lastRow), Math.max(firstColumn, lastColumn)};
    }

    private JsonNode globalContext(
            JsonNode structure, String scope, String requestedSheetId, String requestedAddress
    ) {
        return semanticViewBuilder.build(structure, scope, requestedSheetId, requestedAddress);
    }

    private int semanticCellCount(JsonNode structure) {
        var count = 0;
        for (var sheet : structure.path("sheets")) count += sheet.path("semanticCells").size();
        return count;
    }

}
