package com.jsd.aird.rnd.application;
import com.jsd.aird.shared.office.ExperimentImagePdfConverter;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.iam.api.RecordDataScope;
import com.jsd.aird.ops.application.port.FileStorageFacade;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.kb.api.DocumentParser;
import com.jsd.aird.kb.api.OcrMode;
import com.jsd.aird.kb.api.MediaExtractionProvider;
import com.jsd.aird.kb.api.OrderedDocumentProjector;
import com.jsd.aird.rnd.application.port.ExperimentImportRepository;
import com.jsd.aird.rnd.domain.ExperimentModels.Summary;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import com.jsd.aird.tpl.api.OfficeStructureParser;
import com.jsd.aird.ops.application.port.TemplateOfficeNormalizationFacade;
import com.jsd.aird.tpl.api.TemplateOfficeFacade;
import com.jsd.aird.tpl.api.TemplateFormat;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.transaction.annotation.Transactional;
import java.time.LocalDate;
import java.nio.charset.StandardCharsets;
import java.io.ByteArrayInputStream;
import java.util.Base64;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Service
public class ExperimentImportService implements com.jsd.aird.rnd.api.ExperimentSourceParser {
    @org.springframework.beans.factory.annotation.Autowired
    private com.jsd.aird.shared.office.WorkbookImageStore workbookImages;
    private org.springframework.transaction.support.TransactionTemplate commitTransaction;
    @org.springframework.beans.factory.annotation.Autowired
    void configureTransactions(org.springframework.transaction.PlatformTransactionManager manager){commitTransaction=new org.springframework.transaction.support.TransactionTemplate(manager);}
    private com.jsd.aird.iam.api.AuthorizationService authorization;
    @org.springframework.beans.factory.annotation.Autowired
    public void setAuthorization(com.jsd.aird.iam.api.AuthorizationService authorization) { this.authorization = authorization; }
    private final ExperimentImportRepository imports;
    private final ExperimentService experiments;
    private final FileStorageFacade files;
    private final List<OfficeStructureParser> parsers;
    private final List<MediaExtractionProvider> mediaProviders;
    private final DocumentParser mineruParser;
    private final ObjectMapper objectMapper;
    private final OpsAsyncFacade asyncJobs;
    private final TemplateOfficeNormalizationFacade fileNormalizer;
    private final TemplateOfficeFacade officeFacade;
    private final OrderedDocumentProjector documentProjector;
    private final ExperimentImageTableJoiner imageTableJoiner = new ExperimentImageTableJoiner();
    private final ExperimentOcrCellText ocrCellText = new ExperimentOcrCellText();

    public ExperimentImportService(ExperimentImportRepository imports, ExperimentService experiments,
                                   FileStorageFacade files, List<OfficeStructureParser> parsers,
                                   List<MediaExtractionProvider> mediaProviders,
                                   @Qualifier("mineruDocumentParser") DocumentParser mineruParser,
                                   ObjectMapper objectMapper, OpsAsyncFacade asyncJobs,
                                   TemplateOfficeNormalizationFacade fileNormalizer,
                                   TemplateOfficeFacade officeFacade) {
        this.imports = imports;
        this.experiments = experiments;
        this.files = files;
        this.parsers = List.copyOf(parsers);
        this.mediaProviders = List.copyOf(mediaProviders);
        this.mineruParser = mineruParser;
        this.objectMapper = objectMapper;
        this.asyncJobs = asyncJobs;
        this.fileNormalizer = fileNormalizer;
        this.officeFacade = officeFacade;
        this.documentProjector = new OrderedDocumentProjector();
    }

    @Transactional
    public Accepted importFile(Command command) {
        var actor = ActorContext.required();
        var normalized = normalize(command);
        if (normalized.processingMode() != null && !normalized.contentOnly())
            throw new ApiException(ApiErrorCode.BAD_REQUEST,"不支持的导入方式");
        if (!normalized.contentOnly() && !normalized.duplicateOverride()) {
            var existing = imports.findCompletedBySourceHash(actor.organizationId(), normalized.sha256());
            if (existing.isPresent()) return new Accepted(existing.get().id(), "COMPLETED");
        }
        if (normalized.contentOnly()) {
            if (normalized.title() == null || normalized.title().isBlank())
                throw new ApiException(ApiErrorCode.BAD_REQUEST, "实验名称不能为空");
            normalized = new Command(normalized.fileId(), normalized.fileName(), normalized.sha256(), normalized.format(),
                    normalized.categoryId(), normalized.categoryName(), normalized.projectId(), normalized.stageId(),
                    normalized.taskId(), normalized.experimentDate() == null ? LocalDate.now() : normalized.experimentDate(),
                    normalized.visibility(), normalized.duplicateOverride(), normalized.processingMode(), normalized.title(),
                    normalized.ownerName() == null || normalized.ownerName().isBlank()
                            ? actor.username() : normalized.ownerName().strip());
            var sourceHash = imports.lockSource(actor.organizationId(), normalized.fileId());
            var existing = imports.findContentImport(actor.organizationId(), normalized.fileId());
            if (existing.isPresent()) return new Accepted(existing.get().id(), existing.get().status());
            if (!normalized.sha256().equals(sourceHash))
                throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "实验文件指纹与服务器保存的原件不匹配");
            imports.lockUploadContent(actor.organizationId(), sourceHash);
            if (!normalized.duplicateOverride() && imports.hasUploadContent(actor.organizationId(), sourceHash))
                throw new ApiException(ApiErrorCode.DUPLICATE_EXPERIMENT_SOURCE);
        }
        var jobId = UUID.randomUUID();
        imports.create(jobId, actor.organizationId(), normalized.fileId(), normalized.fileName(),
                normalized.sha256(), normalized.format().name(), normalized.categoryName(), normalized.projectId(),
                normalized.stageId(), normalized.taskId(), normalized.visibility(), actor.userId());
        imports.saveOptions(actor.organizationId(), jobId, objectMapper.valueToTree(normalized));
        enqueue(jobId, normalized, actor, "experiment-import:" + jobId);
        return new Accepted(jobId, "PARSING");
    }

    public Accepted retry(UUID id) {
        var actor = ActorContext.required();
        var job = imports.find(actor.organizationId(), id)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "上传记录不存在"));
        var savedOptions = imports.options(actor.organizationId(), id);
        if ("CONTENT_ONLY".equals(savedOptions.path("processingMode").asText()) && !Set.of("FAILED","CANCELLED").contains(job.status()))
            throw new ApiException(ApiErrorCode.BAD_REQUEST,"仅失败或已取消的无模板导入任务可以重试");
        if ("PARSING".equals(job.status())) {
            // A retry of an in-flight import must first stop the old worker.
            // These updates intentionally run outside one surrounding
            // transaction so the worker observes CANCELLED before the row is
            // reset to PARSING for the new attempt.
            if (imports.cancel(actor.organizationId(), id) != 1) {
                throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "解析任务状态已变化，请刷新后重试");
            }
            asyncJobs.cancelByIdempotencyKeyPrefix(actor.organizationId(), "experiment-import:" + id);
            asyncJobs.cancelByIdempotencyKeyPrefix(actor.organizationId(), "experiment-import-retry:" + id + ":");
        }
        if (!Set.of("PARSING", "FAILED", "CANCELLED", "COMPLETED").contains(job.status())) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "当前上传记录不可重试");
        }
        if (imports.markRetrying(actor.organizationId(), id) != 1) {
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "上传记录状态已变化，请刷新后重试");
        }
        final TemplateFormat format = parseFormat(job.sourceFormat());
        var options = savedOptions;
        if ("CONTENT_ONLY".equals(options.path("processingMode").asText())) {
            var original = objectMapper.convertValue(options, Command.class);
            enqueue(job.id(), original, actor, "experiment-import-retry:" + job.id() + ":" + UUID.randomUUID());
            return new Accepted(job.id(), "PARSING");
        }
        var command = normalize(new Command(job.sourceFileId(), job.sourceFileName(), job.sourceSha256(), format,
                null, job.categoryName(), job.projectId(), job.stageId(), job.taskId(), LocalDate.now(), job.visibility()));
        enqueue(job.id(), command, actor, "experiment-import-retry:" + job.id() + ":" + UUID.randomUUID());
        return new Accepted(job.id(), "PARSING");
    }

    /** Parse a staged source using the shared Office/OCR pipeline. */
    public OfficeStructureParser.ParseResult parseSourceFile(
            UUID organizationId, UUID fileId, String fileName, String sha256, TemplateFormat format) {
        if (organizationId == null || fileId == null || format == null) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "文件解析参数不完整");
        }
        try (var stored = files.open(organizationId, fileId)) {
            var bytes = com.jsd.aird.shared.resource.BoundedStreams.readBytes(stored.stream(),200L*1024*1024);
            var command = new Command(fileId, fileName, sha256, format,
                    null, null, null, null, null, LocalDate.now(), "ALL");
            var parser = parserFor(format);
            var parseBytes = normalizedOfficeBytes(fileName, stored.contentType(), format, bytes, false);
            return parser == null
                    ? parseSource(command, parseBytes, ActorContext.required())
                    : parser.parse(new ByteArrayInputStream(parseBytes));
        } catch (ApiException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new ApiException(ApiErrorCode.FILE_NOT_READY, "上传文件不可读取");
        }
    }

    /** Runs in the worker process. The request thread only creates/enqueues the job. */
    @Transactional(propagation=org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public Summary processQueued(UUID jobId, Command command, Actor actor) {
        return processQueuedInternal(jobId, command, actor, null);
    }

    /** Worker entry point that also carries the generic async job key for progress updates. */
    @Transactional(propagation=org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public Summary processQueued(UUID jobId, Command command, Actor actor, String asyncIdempotencyKey) {
        return processQueuedInternal(jobId, command, actor, asyncIdempotencyKey);
    }

    public void convertQueuedXls(UUID jobId, Command command, Actor actor, String asyncIdempotencyKey) {
        if (!imports.isParsing(actor.organizationId(), jobId)) return;
        updateProgress(actor.organizationId(), asyncIdempotencyKey, 20, "CONVERTING_WORKBOOK");
        try (var source = files.open(actor.organizationId(), command.fileId())) {
            fileNormalizer.readNormalizedXls(actor.organizationId(), command.fileName(), source.stream(),
                    source.sha256(), converted -> null);
        } catch (ApiException error) {
            throw error;
        } catch (Exception error) {
            throw new ApiException(ApiErrorCode.FILE_NOT_READY, "XLS 原件读取失败");
        }
    }

    private Summary processQueuedInternal(UUID jobId, Command command, Actor actor, String asyncIdempotencyKey) {
        updateProgress(actor.organizationId(), asyncIdempotencyKey, 5, "PREPARING");
        try {
            updateProgress(actor.organizationId(), asyncIdempotencyKey, 15, "LOADING_FILE");
            try (var stored = files.open(actor.organizationId(), command.fileId());
                 var workbookProgress = com.jsd.aird.shared.office.ExperimentWorkbookProgress.reportTo(
                         stage -> updateProgress(actor.organizationId(), asyncIdempotencyKey, stage.percent(), stage.name()))) {
                var parser = parserFor(command.format());
                byte[] parseBytes = null;
                OfficeStructureParser.ParseResult parsed;
                if (parser != null && command.contentOnly() && command.format() == TemplateFormat.XLS) {
                    parsed = fileNormalizer.readNormalizedXls(actor.organizationId(), command.fileName(), stored.stream(),
                            stored.sha256(), converted -> parser.parseExperimentWorkbook(converted, actor.organizationId(), command.fileId()));
                } else if (parser != null && command.contentOnly() && command.format() == TemplateFormat.XLSX) {
                    parsed = parser.parseExperimentWorkbook(stored.stream(), actor.organizationId(), command.fileId());
                } else {
                    updateProgress(actor.organizationId(), asyncIdempotencyKey, 25, "READING_STRUCTURE");
                    var bytes = com.jsd.aird.shared.resource.BoundedStreams.readBytes(stored.stream(), 200L * 1024 * 1024);
                    parseBytes = normalizedOfficeBytes(command.fileName(), stored.contentType(), command.format(), bytes,
                            command.contentOnly());
                    parsed = parser == null ? parseSource(command, parseBytes, actor)
                            : parser.parse(new ByteArrayInputStream(parseBytes));
                }
                if (parsed == null || parsed.initialEditorSnapshot() == null
                        || !parsed.initialEditorSnapshot().isObject()) {
                    throw new ApiException(ApiErrorCode.VALIDATION_ERROR,
                            "实验文件解析未生成有效的实验工作区");
                }
                // Deleting a parsing row is a cancellation request. Check
                // again after the potentially expensive OCR/Office parse before
                // creating the experiment aggregate.
                if (!imports.isParsing(actor.organizationId(), jobId)) return null;
                updateProgress(actor.organizationId(), asyncIdempotencyKey, 70, "PARSING_COMPLETED");
                var excelUpload = command.format() == TemplateFormat.XLSX || command.format() == TemplateFormat.XLS;
                var editorSnapshot = parsed.initialEditorSnapshot();
                TemplateOfficeFacade.RecognitionBatch recognitionBatch = null;
                com.fasterxml.jackson.databind.JsonNode recognitionResult = null;
                if (excelUpload && !command.contentOnly()) {
                    var recognitionFileId = command.fileId();
                    if (command.format() == TemplateFormat.XLS) {
                        var normalized = files.stageDerived(actor.organizationId(), actor.userId(),
                                command.fileName().replaceFirst("(?i)\\.xls$", ".xlsx"),
                                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                                "EXPERIMENT_SOURCE", new ByteArrayInputStream(parseBytes));
                        recognitionFileId = normalized.fileId();
                    }
                    var recognized = officeFacade.recognizeExperimentWorkbook(
                            actor.organizationId(), actor.userId(), recognitionFileId, command.fileId());
                    recognitionBatch = recognized.batch();
                    var pipelineResult = recognized.result();
                    recognitionResult = objectMapper.createObjectNode()
                            .put("modelStatus", pipelineResult.path("modelStatus").asText(""))
                            .put("recognitionStatus", pipelineResult.path("recognitionStatus").asText(""))
                            .put("suggestionCount", pipelineResult.path("suggestionCount").asInt(0))
                            .put("qualityIssueCount", pipelineResult.path("qualityIssueCount").asInt(0));
                    if (recognized.snapshot() != null && recognized.snapshot().isObject()) {
                        editorSnapshot = recognized.snapshot();
                    }
                }
                // An image import first OCR-projects the photo into an editable
                // workbook; running the shared field recognition over that staged
                // snapshot gives the draft the same 识别确认 review as an Excel
                // upload. A recognition failure keeps the OCR draft usable.
                var ocrWorkbook = command.format() == TemplateFormat.IMAGE
                        && parsed.structureSummary() != null
                        && "XLSX".equals(parsed.structureSummary().path("outputFormat").asText(""));
                if (!command.contentOnly() && ocrWorkbook && editorSnapshot != null && editorSnapshot.isObject()) {
                    try {
                        var snapshotName = command.fileName().replaceFirst("(?i)\\.[^.]+$", "") + ".snapshot.json";
                        var stagedSnapshot = files.stageDerived(actor.organizationId(), actor.userId(),
                                snapshotName, "application/json", "EXPERIMENT_SOURCE",
                                new ByteArrayInputStream(objectMapper.writeValueAsBytes(editorSnapshot)));
                        var recognized = officeFacade.recognizeExperimentWorkbookSnapshot(
                                actor.organizationId(), actor.userId(), stagedSnapshot.fileId(), command.fileId());
                        recognitionBatch = recognized.batch();
                        var pipelineResult = recognized.result();
                        recognitionResult = objectMapper.createObjectNode()
                                .put("modelStatus", pipelineResult.path("modelStatus").asText(""))
                                .put("recognitionStatus", pipelineResult.path("recognitionStatus").asText(""))
                                .put("suggestionCount", pipelineResult.path("suggestionCount").asInt(0))
                                .put("qualityIssueCount", pipelineResult.path("qualityIssueCount").asInt(0));
                        if (recognized.snapshot() != null && recognized.snapshot().isObject()) {
                            editorSnapshot = recognized.snapshot();
                        }
                    } catch (RuntimeException exception) {
                        recognitionResult = objectMapper.createObjectNode()
                                .put("modelStatus", "FAILED")
                                .put("recognitionStatus", "FAILED")
                                .put("suggestionCount", 0)
                                .put("qualityIssueCount", 0);
                    }
                }
                var editModel = objectMapper.createObjectNode();
                editModel.put("title", command.contentOnly() ? command.title() : command.fileName());
                if (command.contentOnly()) editModel.put("importProcessingMode", "CONTENT_ONLY");
                editModel.put("purpose", "");
                editModel.put("plan", "");
                // Images are OCR-ed through the shared template/knowledge media
                // provider and materialized as an Excel workbook for review.
                editModel.put("documentFormat", isWorkbookFormat(command.format()) ? "excel" : "word");
                editModel.set("documentSnapshot", editorSnapshot);
                if (Set.of(TemplateFormat.DOCX, TemplateFormat.XLS, TemplateFormat.XLSX)
                        .contains(command.format())) {
                    var workbook = isWorkbookFormat(command.format());
                    var embeddedOcr = new ExperimentEmbeddedImageOcr(objectMapper, mineruParser, workbookImages);
                    var imageOcr = embeddedOcr.read(parsed.initialEditorSnapshot(), actor, command.fileId(), workbook);
                    if (editorSnapshot instanceof ObjectNode snapshot) {
                        embeddedOcr.writeToDraft(snapshot, imageOcr, workbook);
                    }
                    if (!imageOcr.isEmpty()) editModel.set("embeddedImageOcr", imageOcr);
                }
                var recognizedFields = objectMapper.createArrayNode();
                var recognizedRegions = objectMapper.createArrayNode();
                if (recognitionBatch != null) {
                    var fieldsByKey = new java.util.HashMap<String, com.fasterxml.jackson.databind.node.ObjectNode>();
                    var regionsByKey = new java.util.HashMap<String, com.fasterxml.jackson.databind.node.ObjectNode>();
                    for (var suggestion : recognitionBatch.suggestions()) {
                        var payload = suggestion.payload();
                        if (payload == null) continue;
                        if (!List.of("SCALAR_FIELD", "REPEAT_FIELD", "TABLE_CHILD_FIELD")
                                .contains(suggestion.suggestionType())) {
                            var kind = payload.path("kind").asText("");
                            if (!List.of("FORM_REGION", "ROW_TABLE", "COLUMN_TABLE").contains(kind)) continue;
                            var regionKey = payload.path("regionId").asText(payload.path("relationId").asText(""));
                            if (regionKey.isBlank()) regionKey = payload.path("locator").path("sheetId").asText("")
                                    + "|" + payload.path("locator").path("range").asText(payload.path("range").asText(""))
                                    + "|" + kind;
                            var existingRegion = regionsByKey.get(regionKey);
                            if (existingRegion != null) {
                                if ("ACCEPTED".equals(suggestion.decision())
                                        && "CONFIRMED".equals(payload.path("canonicalStatus").asText(""))
                                        && "CONFIRMED".equals(payload.path("structureStatus").asText(""))) {
                                    existingRegion.put("confirmed", true);
                                }
                                continue;
                            }
                            var region = objectMapper.createObjectNode()
                                    .put("id", payload.path("regionId").asText(payload.path("relationId").asText(UUID.randomUUID().toString())))
                                    .put("bindingId", payload.path("bindingId").asText(""))
                                    .put("dataPath", payload.path("dataPath").asText(""))
                                    .put("name", payload.path("fieldName").asText(payload.path("groupName").asText("识别区域")))
                                    .put("kind", kind)
                                    .put("locatorType", payload.path("locatorType").asText("TABLE_REGION"))
                                    .put("confirmed", "ACCEPTED".equals(suggestion.decision())
                                            && "CONFIRMED".equals(payload.path("canonicalStatus").asText(""))
                                            && "CONFIRMED".equals(payload.path("structureStatus").asText("")));
                            var regionLocator = payload.path("locator").isObject()
                                    ? payload.path("locator").deepCopy()
                                    : objectMapper.createObjectNode()
                                            .put("sheetId", payload.path("sheetId").asText(""))
                                            .put("range", payload.path("range").asText(""));
                            region.set("locator", regionLocator);
                            regionsByKey.put(regionKey, region);
                            recognizedRegions.add(region);
                            continue;
                        }
                        if (payload.path("fieldName").asText("").isBlank()) continue;
                        var fieldKey = payload.path("fieldId").asText("");
                        if (fieldKey.isBlank()) fieldKey = payload.path("locator").path("sheetId").asText("")
                                + "|" + payload.path("locator").path("address").asText("")
                                + "|" + payload.path("fieldName").asText("");
                        var existingField = fieldsByKey.get(fieldKey);
                        if (existingField != null) {
                            if ("ACCEPTED".equals(suggestion.decision())
                                    && !payload.path("semanticConflict").asBoolean(false)) {
                                existingField.put("confirmed", true);
                            }
                            continue;
                        }
                        var field = objectMapper.createObjectNode()
                                .put("id", payload.path("fieldId").asText(UUID.randomUUID().toString()))
                                .put("bindingId", payload.path("bindingId").asText(""))
                                .put("parentBindingId", payload.path("parentBindingId").asText(""))
                                .put("name", payload.path("fieldName").asText())
                                .put("groupName", payload.path("groupName").asText("基本信息"))
                                .put("regionId", payload.path("regionId").asText(""))
                                .put("fieldCode", payload.path("fieldCode").asText(""))
                                .put("dataPath", payload.path("dataPath").asText(""))
                                .put("mappingKind", payload.path("mappingKind").asText("SCALAR"))
                                .put("repeatAxis", payload.path("repeatAxis").asText("UNKNOWN"))
                                .put("locatorType", payload.path("locatorType").asText("CELL_RANGE"))
                                .put("standardMatchStatus", payload.path("standardMatchStatus").asText("UNMATCHED"))
                                .put("confirmed", "ACCEPTED".equals(suggestion.decision())
                                        && !payload.path("semanticConflict").asBoolean(false))
                                .put("confidence", suggestion.confidence());
                        field.put("valueType", payload.path("valueType").asText("string"))
                                .put("unit", payload.path("unit").asText(""))
                                .put("required", payload.path("required").asBoolean(false))
                                .put("description", payload.path("description").asText(""));
                        field.set("locator", payload.path("locator").deepCopy());
                        fieldsByKey.put(fieldKey, field);
                        recognizedFields.add(field);
                    }
                }
                if (recognitionBatch != null || recognitionResult != null) {
                    editModel.set("recognizedFields", recognizedFields);
                    editModel.set("recognizedRegions", recognizedRegions);
                    if (recognitionResult != null) editModel.set("recognitionSummary", recognitionResult.deepCopy());
                }
                editModel.put("sourceFileId", command.fileId().toString());
                editModel.put("sourceFileName", command.fileName());
                editModel.put("sourceFileSha256", command.sha256());
                if (command.format() == TemplateFormat.IMAGE && parsed.structureSummary() != null) {
                    editModel.set("ocrResult", parsed.structureSummary());
                }
                editModel.set("dynamicValues", objectMapper.createObjectNode());
                editModel.set("formulaItems", objectMapper.createArrayNode());
                editModel.set("processSteps", objectMapper.createArrayNode());
                editModel.set("testResults", objectMapper.createArrayNode());
                editModel.set("events", objectMapper.createArrayNode());
                var conclusion = objectMapper.createObjectNode();
                conclusion.put("resultStatus", "");
                conclusion.put("mainConclusion", "");
                conclusion.put("failureCategory", "");
                editModel.set("conclusion", conclusion);
                if (!imports.isParsing(actor.organizationId(), jobId)) return null;
                updateProgress(actor.organizationId(), asyncIdempotencyKey, 85, "BUILDING_EXPERIMENT");
                var importedDraft = new ExperimentService.CreateCommand(
                        null, command.contentOnly() ? command.title() : command.fileName(), command.categoryId(), command.categoryName(),
                        command.format() == TemplateFormat.XLSX || command.format() == TemplateFormat.XLS || command.format() == TemplateFormat.CSV
                                ? "EXCEL_IMPORT" : "OCR_IMPORT",
                        command.projectId(), command.stageId(), command.taskId(), command.contentOnly() ? command.ownerName() : actor.username(),
                        command.experimentDate(), command.fileId(), null, command.sha256(),
                        editorSnapshot, editModel);
                // A retry keeps the import job's existing experiment_id. Reuse
                // that draft in place so the experiment list does not grow by
                // one row for every retry attempt.
                var sourceCoordinates = objectMapper.createObjectNode()
                        .put("kind", "WHOLE_FILE")
                        .put("sourceFileId", command.fileId().toString())
                        .put("sourceFileName", command.fileName());
                var recognitionSnapshot = objectMapper.createObjectNode()
                        .put("sourceOwner", "EXPERIMENT")
                        .put("recognitionMode", recognitionBatch != null
                                ? (excelUpload ? "TEMPLATE_PIPELINE" : "OCR_TEMPLATE_PIPELINE")
                                : excelUpload ? "TEMPLATE_PIPELINE" : "FREEFORM")
                        .put("parserVersion", parsed.structureSummary() == null ? "experiment-import-v1"
                                : parsed.structureSummary().path("parserVersion").asText("experiment-import-v1"));
                recognitionSnapshot.set("documentSnapshot", editorSnapshot.deepCopy());
                if (recognitionBatch != null || recognitionResult != null) {
                    recognitionSnapshot.set("recognizedFields", recognizedFields.deepCopy());
                    recognitionSnapshot.set("recognizedRegions", recognizedRegions.deepCopy());
                    if (recognitionResult != null) recognitionSnapshot.set("recognitionSummary", recognitionResult.deepCopy());
                }
                // Progress uses REQUIRES_NEW; write it before the commit transaction locks
                // the async job lease row, otherwise the worker waits on its own lock.
                updateProgress(actor.organizationId(), asyncIdempotencyKey, 95, "PERSISTING_RESULT");
                final var preparedSnapshot=editorSnapshot;
                java.util.function.Supplier<Summary> commit=()->{
                    asyncJobs.requireExecution(com.jsd.aird.ops.application.port.AsyncExecutionScope.current(),false);
                    if(!imports.isParsing(actor.organizationId(),jobId))return null;
                var existingJob = imports.find(actor.organizationId(), jobId).orElse(null);
                var existingId=existingJob==null?null:existingJob.experimentId();
                if(authorization!=null)authorization.require(new com.jsd.aird.iam.api.PermissionCheck(actor.organizationId(),actor.userId(),existingId==null?"experiment.create":"experiment.update","EXPERIMENT",existingId,"WRITE"));
                var summary = existingJob == null || existingJob.experimentId() == null
                        ? experiments.create(importedDraft)
                        : experiments.replaceImportedDraft(existingJob.experimentId(), importedDraft);
                // The RND import job owns source provenance for this experiment.
                // Excel recognition uses the template pipeline for candidates,
                // while the experiment remains the editable aggregate.
                imports.linkSourceReference(actor.organizationId(), jobId, summary.id(),
                        experiments.detail(summary.id()).currentVersionId(),
                        "experiment-1", "sample-1", "EXPERIMENT:" + jobId + ":sample-1",
                        List.of("file:" + command.sha256()), sourceCoordinates, recognitionSnapshot,
                        command.sha256(), actor.userId());
                imports.complete(jobId, summary.id(), preparedSnapshot);
                return summary;
                };
                return commitTransaction==null?commit.get():commitTransaction.execute(status->commit.get());
            }
        } catch (Exception exception) {
            if (exception instanceof ApiException apiException) throw apiException;
            if (exception instanceof RuntimeException runtimeException) throw runtimeException;
            throw new IllegalStateException("实验文件解析失败: " + exception.getMessage(), exception);
        }
    }

    @Transactional
    public void failQueued(UUID jobId, String errorMessage) {
        asyncJobs.requireExecution(com.jsd.aird.ops.application.port.AsyncExecutionScope.current(),true);
        imports.fail(jobId, errorMessage);
    }

    private void updateProgress(UUID organizationId, String asyncIdempotencyKey, int progress, String stage) {
        asyncJobs.updateProgress(organizationId, asyncIdempotencyKey, progress, stage);
    }

    private void enqueue(UUID jobId, Command command, Actor actor, String idempotencyKey) {
        var payload = objectMapper.createObjectNode();
        payload.put("jobId", jobId.toString());
        payload.put("organizationId", actor.organizationId().toString());
        payload.put("actorId", actor.userId().toString());
        payload.put("actorName", actor.username());
        payload.put("actorRole", actor.role() == null ? "ADMIN" : actor.role());
        payload.put("asyncIdempotencyKey", idempotencyKey);
        putUuid(payload, "fileId", command.fileId());
        payload.put("command", objectMapper.valueToTree(command));
        payload.put("fileName", command.fileName());
        payload.put("sha256", command.sha256());
        payload.put("format", command.format().name());
        putUuid(payload, "categoryId", command.categoryId());
        payload.put("categoryName", command.categoryName() == null ? "" : command.categoryName());
        putUuid(payload, "projectId", command.projectId());
        putUuid(payload, "stageId", command.stageId());
        putUuid(payload, "taskId", command.taskId());
        payload.put("experimentDate", (command.experimentDate() == null ? LocalDate.now() : command.experimentDate()).toString());
        payload.put("visibility", command.visibility());
        var jobType = command.contentOnly() && command.format() == TemplateFormat.XLS
                ? ExperimentImportJobHandler.CONVERT_XLS : ExperimentImportJobHandler.PARSE;
        asyncJobs.enqueue(actor.organizationId(), jobType, payload, idempotencyKey, 50);
    }

    private Command normalize(Command command) {
        if (command == null || command.fileId() == null || command.fileName() == null || command.fileName().isBlank()
                || command.sha256() == null || command.sha256().isBlank() || command.format() == null) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "实验文件信息不完整");
        }
        var visibility = command.visibility() == null || command.visibility().isBlank() ? "ALL" : command.visibility();
        if (!java.util.Set.of("ALL", "QUALITY", "PROJECT").contains(visibility)) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "权限类型不合法");
        }
        return new Command(command.fileId(), command.fileName().strip(), command.sha256().strip(), command.format(),
                command.categoryId(), command.categoryName(), command.projectId(), command.stageId(), command.taskId(),
                command.experimentDate(), visibility, command.duplicateOverride(), command.processingMode(), command.title(), command.ownerName());
    }

    private TemplateFormat parseFormat(String value) {
        try {
            return TemplateFormat.valueOf(value);
        } catch (IllegalArgumentException | NullPointerException exception) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "不支持的实验文件格式");
        }
    }

    private byte[] normalizedOfficeBytes(String fileName, String contentType, TemplateFormat format, byte[] bytes,
                                         boolean contentOnly) {
        if (format == TemplateFormat.XLS) {
            return fileNormalizer.normalizeOfficeFile(fileName, "application/vnd.ms-excel", bytes).content();
        }
        if (format != TemplateFormat.DOCX || fileName == null
                || !fileName.toLowerCase(java.util.Locale.ROOT).endsWith(".doc")) return bytes;
        var mime = contentType == null || contentType.isBlank() ? "application/msword" : contentType;
        return (contentOnly ? fileNormalizer.normalizeOfficeFileForPreview(fileName, mime, bytes)
                : fileNormalizer.normalizeOfficeFile(fileName, mime, bytes)).content();
    }

    private void putUuid(ObjectNode target, String field, UUID value) {
        if (value != null) target.put(field, value.toString());
    }

    public List<ExperimentImportRepository.Job> list() {
        var actor = ActorContext.required();
        var result = imports.list(actor.organizationId(), uploadViewScope(actor)).stream()
                .map(job -> enrichProgress(actor.organizationId(), job))
                .toList();
        if (experimentAccess == null) return result;
        var visible = experimentAccess.readableIds(result.stream().map(ExperimentImportRepository.Job::experimentId)
                .filter(java.util.Objects::nonNull).toList());
        return result.stream().map(job -> job.experimentId() == null || visible.contains(job.experimentId())
                ? job : job.withoutExperimentLink()).toList();
    }

    public UUID findJobIdForExperiment(UUID experimentId) {
        var actor = ActorContext.required();
        var scope = uploadViewScope(actor);
        if (experimentAccess != null && experimentAccess.readableIds(List.of(experimentId)).contains(experimentId)) {
            var jobId = imports.findLatestIdByExperiment(actor.organizationId(), experimentId, scope);
            if (jobId.isPresent()) return jobId.get();
        }
        throw new ApiException(ApiErrorCode.NOT_FOUND, "当前实验没有可重新识别的上传任务");
    }

    private RecordDataScope uploadViewScope(Actor actor) {
        if (authorization == null) return RecordDataScope.all();
        var resolved = authorization.resolveScope(new PermissionCheck(
                actor.organizationId(), actor.userId(), "eln.upload.view", "EXPERIMENT_IMPORT", null, "READ"));
        if (!resolved.allowed()) throw new ApiException(ApiErrorCode.PERMISSION_DENIED, "当前用户没有实验上传查看权限");
        return new RecordDataScope(resolved.scopeType(), actor.userId(), resolved.targetIds());
    }

    private com.jsd.aird.rnd.api.ExperimentAccessFacade experimentAccess;
    @org.springframework.beans.factory.annotation.Autowired
    public void setExperimentAccess(com.jsd.aird.rnd.api.ExperimentAccessFacade access) { this.experimentAccess = access; }

    public ExperimentImportRepository.Job get(UUID id) {
        var actor = ActorContext.required();
        var job = imports.find(actor.organizationId(), id)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "上传记录不存在"));
        var result = enrichProgress(actor.organizationId(), job);
        var experimentId = result.experimentId();
        if (experimentAccess == null || experimentId == null) return result;
        return experimentAccess.readableIds(List.of(experimentId)).contains(experimentId) ? result : result.withoutExperimentLink();
    }

    private ExperimentImportRepository.Job enrichProgress(UUID organizationId, ExperimentImportRepository.Job job) {
        if ("COMPLETED".equals(job.status())) {
            return withProgress(job, 100, "COMPLETED");
        }
        var asyncJob = latestAsyncJob(organizationId, job.id());
        // Older workers could mark the generic async row FAILED without
        // reaching ExperimentImportJobHandler, leaving the import row in
        // PARSING forever. Project that terminal worker state into the read
        // model so the UI can show a failure and offer retry immediately.
        if ("PARSING".equals(job.status())
                && asyncJob.map(item -> "FAILED".equals(item.status())).orElse(false)) {
            var error = asyncJob.map(OpsAsyncFacade.AsyncJobView::lastError)
                    .filter(item -> item != null && !item.isBlank())
                    .orElse("后台解析任务失败");
            return withStatus(job, "FAILED", error, 0, "FAILED");
        }
        var progress = asyncJob.map(OpsAsyncFacade.AsyncJobView::progress).orElse(0);
        var stage = asyncJob.map(OpsAsyncFacade.AsyncJobView::currentStage).orElse(null);
        return withProgress(job, progress, stage);
    }

    private Optional<OpsAsyncFacade.AsyncJobView> latestAsyncJob(UUID organizationId, UUID importId) {
        var retry = asyncJobs.findLatestJob(
                organizationId, "experiment-import-retry:" + importId + ":");
        return retry.isPresent()
                ? retry
                : asyncJobs.findJob(organizationId, "experiment-import:" + importId);
    }

    private ExperimentImportRepository.Job withProgress(
            ExperimentImportRepository.Job job, int progress, String currentStage
    ) {
        return withStatus(job, job.status(), job.errorMessage(), progress, currentStage);
    }

    private ExperimentImportRepository.Job withStatus(
            ExperimentImportRepository.Job job, String status, String errorMessage,
            int progress, String currentStage
    ) {
        return new ExperimentImportRepository.Job(
                job.id(), job.sourceFileId(), job.sourceFileName(), job.sourceSha256(), job.sourceFormat(),
                status, job.experimentId(), errorMessage, job.categoryName(), job.projectId(),
                job.projectName(), job.stageId(), job.stageName(), job.taskId(), job.taskName(), job.visibility(),
                job.createdAt(), progress, currentStage, job.missingImageSheets());
    }

    @Transactional
    public void delete(UUID id) {
        var actor = ActorContext.required();
        // Mark the upload row first so a concurrent retry cannot enqueue a new
        // task after we cancel the queue. Then cancel the initial parse and all
        // retry tasks for this upload before removing the record.
        var parsing = imports.cancel(actor.organizationId(), id) == 1;
        asyncJobs.cancelByIdempotencyKeyPrefix(actor.organizationId(), "experiment-import:" + id);
        asyncJobs.cancelByIdempotencyKeyPrefix(actor.organizationId(), "experiment-import-retry:" + id + ":");
        if (parsing) return;
        if (imports.delete(actor.organizationId(), id) == 0) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "上传记录不存在或状态已变化，请刷新后重试");
        }
    }

    public record Command(UUID fileId, String fileName, String sha256, TemplateFormat format,
                          UUID categoryId, String categoryName, UUID projectId, UUID stageId,
                          UUID taskId, LocalDate experimentDate, String visibility,
                          boolean duplicateOverride, String processingMode, String title, String ownerName) {
        public boolean contentOnly() { return "CONTENT_ONLY".equals(processingMode); }
        public Command(UUID fileId, String fileName, String sha256, TemplateFormat format,
                       UUID categoryId, String categoryName, UUID projectId, UUID stageId,
                       UUID taskId, LocalDate experimentDate, String visibility, boolean duplicateOverride) {
            this(fileId,fileName,sha256,format,categoryId,categoryName,projectId,stageId,taskId,
                    experimentDate,visibility,duplicateOverride,null,null,null);
        }
        public Command(UUID fileId, String fileName, String sha256, TemplateFormat format,
                       UUID categoryId, String categoryName, UUID projectId, UUID stageId,
                       UUID taskId, LocalDate experimentDate, String visibility) {
            this(fileId, fileName, sha256, format, categoryId, categoryName, projectId, stageId,
                    taskId, experimentDate, visibility, false);
        }
    }

    public record Accepted(UUID jobId, String status) {}

    /**
     * Non-OOXML sources still need a traceable draft even when no Office parser is configured.
     * The original file remains the source attachment; the generated snapshot is deliberately
     * conservative so reviewers can correct OCR/legacy content in the workspace.
     */
    private OfficeStructureParser.ParseResult genericParse(TemplateFormat format, String fileName, byte[] bytes) {
        var summary = objectMapper.createObjectNode()
                .put("format", format.name())
                .put("parserVersion", "experiment-source-generic-v1")
                .put("sourceFileName", fileName)
                .put("reviewRequired", format == TemplateFormat.PDF || format == TemplateFormat.IMAGE);
        var snapshot = objectMapper.createObjectNode().put("id", UUID.randomUUID().toString());
        if (isWorkbookFormat(format) && format != TemplateFormat.IMAGE) {
            snapshot.put("snapshotFormatVersion", 3).put("name", fileName);
            snapshot.putArray("sheetOrder").add("sheet-1");
            var sheet = objectMapper.createObjectNode().put("id", "sheet-1").put("name", "Sheet1")
                    .put("rowCount", 200).put("columnCount", 26);
            var cellData = objectMapper.createObjectNode();
            if (format == TemplateFormat.CSV) {
                var rows = ExperimentCsvContent.read(bytes);
                if (rows.size() > 1_048_576 || rows.stream().anyMatch(row -> row.size() > 16_384))
                    throw new ApiException(ApiErrorCode.VALIDATION_ERROR,"CSV 超出表格可容纳范围，请拆分文件后上传");
                sheet.put("rowCount", Math.max(200,rows.size()));
                sheet.put("columnCount",Math.max(26,rows.stream().mapToInt(List::size).max().orElse(0)));
                for (int rowIndex = 0; rowIndex < rows.size(); rowIndex++) {
                    var cells = objectMapper.createObjectNode();
                    var columns = rows.get(rowIndex);
                    for (int columnIndex = 0; columnIndex < columns.size(); columnIndex++) {
                        cells.set(String.valueOf(columnIndex), objectMapper.createObjectNode().put("v", columns.get(columnIndex)));
                    }
                    if (!cells.isEmpty()) cellData.set(String.valueOf(rowIndex), cells);
                }
            }
            sheet.set("cellData", cellData);
            snapshot.set("sheets", objectMapper.createObjectNode().set("sheet-1", sheet));
        } else if (format == TemplateFormat.IMAGE) {
            var imageSummary = objectMapper.createObjectNode()
                    .put("format", "OCR_IMPORT")
                    .put("outputFormat", "XLSX")
                    .put("sourceFormat", "IMAGE")
                    .put("parserVersion", "experiment-image-ocr-fallback-v1")
                    .put("sourceFileName", fileName)
                    .put("reviewRequired", true)
                    .put("ocrStatus", "REVIEW_REQUIRED")
                    .put("message", "未取得 OCR 正文，已创建可编辑的 Excel 草稿");
            return new OfficeStructureParser.ParseResult(imageSummary,
                    ocrWorkbookSnapshot(fileName, contentType(format, fileName), bytes,
                            List.of(new DocumentParser.TextBlock(
                                    null, "warning", "未取得 OCR 正文，请预览原文件或手工录入。"))), List.of());
        } else {
            snapshot.put("snapshotFormatVersion", 5).put("editorMode", "UNIVER_DOCS").put("title", fileName);
            var body = objectMapper.createObjectNode().put("dataStream", "\\r\\n");
            body.putArray("textRuns");
            body.putArray("paragraphs").addObject().put("startIndex", 0);
            body.putArray("customRanges");
            snapshot.set("body", body);
            snapshot.set("documentStyle", objectMapper.createObjectNode()
                    .set("pageSize", objectMapper.createObjectNode().put("width", 595).put("height", 842)));
            if (format == TemplateFormat.PDF || format == TemplateFormat.IMAGE) {
                summary.put("ocrStatus", "REVIEW_REQUIRED");
                summary.put("sourcePreviewBase64", Base64.getEncoder().encodeToString(bytes));
            }
        }
        return new OfficeStructureParser.ParseResult(summary, snapshot, List.of());
    }

    OfficeStructureParser.ParseResult parseSource(Command command, byte[] bytes, Actor actor) {
        var result = parseSourceContent(command, bytes, actor);
        if (command.format() == TemplateFormat.IMAGE && result.initialEditorSnapshot() instanceof ObjectNode snapshot) {
            addOriginalImage(snapshot, command.fileId(), bytes);
        }
        return result;
    }

    private OfficeStructureParser.ParseResult parseSourceContent(Command command, byte[] bytes, Actor actor) {
        if (command.contentOnly() && command.format() == TemplateFormat.PDF) {
            return parseContentOnlyPdf(command, bytes, actor);
        }
        if (command.format() != TemplateFormat.PDF && command.format() != TemplateFormat.IMAGE) {
            return genericParse(command.format(), command.fileName(), bytes);
        }
        java.io.IOException unreadableImage = null;
        if (command.format() == TemplateFormat.IMAGE && mineruParser.isConfigured()) {
            try {
                var pdf = ExperimentImagePdfConverter.convert(bytes);
                var pdfName = command.fileName().replaceFirst("(?i)\\.[^.]+$", "") + ".pdf";
                var extracted = mineruParser.parse(new ByteArrayInputStream(pdf), pdfName,
                        new DocumentParser.ParseContext(actor.organizationId(), actor.userId(),
                                command.fileId(), "application/pdf", pdf.length, OcrMode.ON, false));
                if (!extracted.blocks().isEmpty() && (!command.contentOnly() || hasExtractedText(extracted))) {
                    return ocrWorkbookResult(command.fileName(), contentType(command.format(), command.fileName()),
                            bytes, extracted);
                }
            } catch (java.io.IOException exception) {
                unreadableImage = exception;
            } catch (RuntimeException ignored) {
                // Keep the existing image OCR provider available when MinerU cannot process this image.
            }
        }
        var provider = mediaProviders.stream()
                .filter(item -> item.isConfigured() && item.supports(command.fileName(), contentType(command.format(), command.fileName())))
                .findFirst()
                .orElse(null);
        if (provider != null) {
            try {
                var extracted = provider.extract(new ByteArrayInputStream(bytes), command.fileName(),
                        new MediaExtractionProvider.ExtractionContext(command.fileId(), contentType(command.format(), command.fileName()), bytes.length, null));
                if (!command.contentOnly() || hasExtractedText(extracted)) {
                    return command.format() == TemplateFormat.IMAGE
                            ? ocrWorkbookResult(command.fileName(), contentType(command.format(), command.fileName()), bytes, extracted)
                            : ocrSnapshot(command.fileName(), extracted);
                }
            } catch (RuntimeException ignored) {
                // The original stays attached when OCR cannot populate the draft.
            }
        } else if (command.contentOnly() && unreadableImage != null) {
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "无法读取实验图片");
        }
        return genericParse(command.format(), command.fileName(), bytes);
    }

    private OfficeStructureParser.ParseResult parseContentOnlyPdf(Command command, byte[] bytes, Actor actor) {
        var extracted = new DocumentParser.ParsedDocument(List.of(), "mineru-pdf-unavailable");
        if (mineruParser.isConfigured()) {
            try {
                extracted = mineruParser.parse(new ByteArrayInputStream(bytes), command.fileName(),
                        new DocumentParser.ParseContext(actor.organizationId(), actor.userId(), command.fileId(),
                                "application/pdf", bytes.length, OcrMode.ON, false));
            } catch (RuntimeException exception) {
                com.jsd.aird.shared.resource.OperationBudget.check();
                // The original remains attached when MinerU cannot populate the draft.
            }
        }
        var result = ocrSnapshot(command.fileName(), extracted);
        var wordParser = parserFor(TemplateFormat.DOCX);
        if (wordParser == null) return result;
        var document = ExperimentPdfOcrDocument.withPictures(extracted.blocks(), files, actor.organizationId());
        if (document == null) return result;
        var parsed = wordParser.parse(new ByteArrayInputStream(document));
        ((ObjectNode) parsed.initialEditorSnapshot()).put("title", command.fileName());
        return new OfficeStructureParser.ParseResult(result.structureSummary(), parsed.initialEditorSnapshot(), List.of());
    }

    private boolean hasExtractedText(DocumentParser.ParsedDocument document) {
        return document.blocks().stream().anyMatch(block -> block.content() != null && !block.content().isBlank());
    }

    /**
     * The XLSX parser also supports legacy XLS after converting HSSF to XSSF.
     * Reuse it for XLS so both Excel formats get the same workbook snapshot
     * and physical structure instead of the minimal generic fallback.
     */
    private OfficeStructureParser parserFor(TemplateFormat format) {
        return parsers.stream()
                .filter(item -> item.format() == format
                        || (format == TemplateFormat.XLS && item.format() == TemplateFormat.XLSX))
                .findFirst()
                .orElse(null);
    }

    private boolean isWorkbookFormat(TemplateFormat format) {
        return format == TemplateFormat.XLSX || format == TemplateFormat.XLS
                || format == TemplateFormat.CSV || format == TemplateFormat.IMAGE;
    }

    OfficeStructureParser.ParseResult ocrSnapshot(String fileName, DocumentParser.ParsedDocument extracted) {
        var summary = objectMapper.createObjectNode()
                .put("format", "OCR_IMPORT")
                .put("parserVersion", extracted.parserVersion() == null ? "ocr" : extracted.parserVersion())
                .put("sourceFileName", fileName)
                .put("reviewRequired", true)
                .put("ocrStatus", "REVIEW_REQUIRED")
                .put("recognizedBlockCount", extracted.blocks().size());
        var blocks = summary.putArray("textBlocks");
        extracted.blocks().forEach(block -> {
            var node = blocks.addObject()
                    .put("pageNo", block.pageNo() == null ? 0 : block.pageNo())
                    .put("section", block.section() == null ? "" : block.section())
                    .put("content", block.content() == null ? "" : block.content());
            if (block.confidence() != null) node.put("confidence", block.confidence());
        });
        var text = extracted.blocks().stream().map(DocumentParser.TextBlock::content)
                .filter(java.util.Objects::nonNull).filter(item -> !item.isBlank())
                .map(item -> item.replace("\r\n", "\n").replace('\r', '\n').replace('\n', '\r'))
                .reduce((left, right) -> left + "\r" + right).orElse("");
        var snapshot = objectMapper.createObjectNode().put("id", UUID.randomUUID().toString())
                .put("snapshotFormatVersion", 5).put("editorMode", "UNIVER_DOCS").put("title", fileName);
        var body = objectMapper.createObjectNode().put("dataStream", text + "\r\n");
        body.putArray("textRuns");
        var paragraphs = body.putArray("paragraphs");
        var stream = body.path("dataStream").asText();
        for (int index=0; index<stream.length(); index++)
            if (stream.charAt(index)=='\r') paragraphs.addObject().put("startIndex",index);
        body.putArray("sectionBreaks").addObject().put("startIndex",stream.length()-1);
        body.putArray("customRanges");
        snapshot.set("body", body);
        snapshot.set("documentStyle", objectMapper.createObjectNode().set("pageSize", objectMapper.createObjectNode().put("width", 595).put("height", 842)));
        return new OfficeStructureParser.ParseResult(summary, snapshot, List.of());
    }

    /**
     * Materializes the shared template-center OCR blocks into a workbook so an
     * image upload opens in the same Excel editor as a normal experiment.
     * Table rows retain their cell boundaries when the OCR provider supplies
     * the converter's table-cell attributes; ordinary text is kept on a
     * separate 识别文本 sheet. The original source remains available through
     * the experiment's source-file download instead of being duplicated here.
     */
    private OfficeStructureParser.ParseResult ocrWorkbookResult(
            String fileName, String sourceContentType, byte[] sourceBytes,
            DocumentParser.ParsedDocument extracted) {
        var projection = projectImageBlocks(extracted.blocks());
        var summary = objectMapper.createObjectNode()
                .put("format", "OCR_IMPORT")
                .put("outputFormat", "XLSX")
                .put("sourceFormat", "IMAGE")
                .put("parserVersion", extracted.parserVersion() == null ? "ocr" : extracted.parserVersion())
                .put("sourceFileName", fileName)
                .put("reviewRequired", true)
                .put("ocrStatus", "REVIEW_REQUIRED")
                .put("recognizedBlockCount", extracted.blocks().size())
                .put("structureScore", projection.structureScore());
        summary.set("structureIssues", objectMapper.valueToTree(projection.issues()));
        var blocks = summary.putArray("textBlocks");
        extracted.blocks().forEach(block -> {
            var node = blocks.addObject()
                    .put("pageNo", block.pageNo() == null ? 0 : block.pageNo())
                    .put("section", block.section() == null ? "" : block.section())
                    .put("content", block.content() == null ? "" : block.content());
            if (block.confidence() != null) node.put("confidence", block.confidence());
            if (block.attributes() != null && !block.attributes().isEmpty()) {
                node.set("attributes", objectMapper.valueToTree(block.attributes()));
            }
        });
        return new OfficeStructureParser.ParseResult(summary,
                ocrWorkbookSnapshot(fileName, projection), List.of());
    }

    ObjectNode ocrWorkbookSnapshot(String fileName, List<DocumentParser.TextBlock> blocks) {
        return ocrWorkbookSnapshot(fileName, projectImageBlocks(blocks));
    }

    /**
     * Creates the workbook used by image OCR imports. The OCR text/table
     * sheets are editable. The original image is retained by file storage and
     * downloaded from the experiment workspace when the user needs it.
     */
    ObjectNode ocrWorkbookSnapshot(String fileName, String sourceContentType, byte[] sourceBytes,
                                   List<DocumentParser.TextBlock> blocks) {
        return ocrWorkbookSnapshot(fileName, projectImageBlocks(blocks));
    }

    private OrderedDocumentProjector.Projection projectImageBlocks(List<DocumentParser.TextBlock> blocks) {
        return imageTableJoiner.join(blocks, documentProjector.project(blocks));
    }

    private void addOriginalImage(ObjectNode snapshot, UUID fileId, byte[] bytes) {
        if (fileId == null || !(snapshot.path("sheets").path("sheet-ocr-result") instanceof ObjectNode sheet)) return;
        try (var stream = javax.imageio.ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
            if (stream == null) return;
            var readers = javax.imageio.ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) return;
            var reader = readers.next();
            int width;
            int height;
            try {
                reader.setInput(stream);
                width = reader.getWidth(0);
                height = reader.getHeight(0);
            } finally {
                reader.dispose();
            }
            if (width <= 0 || height <= 0) return;
            double scale = Math.min(1d, Math.min(380d / width, 360d / height));
            double imageWidth = Math.max(1d, width * scale);
            double imageHeight = Math.max(1d, height * scale);
            int columnWidth = sheet.path("defaultColumnWidth").asInt();
            int rowHeight = sheet.path("defaultRowHeight").asInt();
            int column = Math.max(sheet.path("detectedColumnCount").asInt(), sheet.path("columnData").size()) + 1;
            double left = 0;
            for (int index = 0; index < column; index++) {
                left += sheet.path("columnData").path(Integer.toString(index)).path("w").asInt(columnWidth);
            }
            int endColumn = column + (int) (imageWidth / columnWidth);
            sheet.put("columnCount", Math.max(sheet.path("columnCount").asInt(), endColumn + 1));
            var drawings = objectMapper.createObjectNode();
            var sheetId = sheet.path("id").asText();
            var drawingId = "ocr-original-image";
            var group = drawings.putObject(sheetId);
            group.putArray("order").add(drawingId);
            var drawing = group.putObject("data").putObject(drawingId)
                    .put("drawingId", drawingId).put("unitId", snapshot.path("id").asText()).put("subUnitId", sheetId)
                    .put("drawingType", 0).put("imageSourceType", "URL").put("anchorType", "0")
                    .put("source", "/api/v1/files/" + fileId + "/preview");
            drawing.putObject("transform").put("left", left).put("top", 0)
                    .put("width", imageWidth).put("height", imageHeight);
            var anchor = drawing.putObject("sheetTransform");
            anchor.putObject("from").put("row", 0).put("column", column).put("rowOffset", 0).put("columnOffset", 0);
            double remaining = imageHeight;
            int row = 0;
            int heightOfRow = rowHeight;
            while (remaining >= (heightOfRow = Math.max(1,
                    sheet.path("rowData").path(Integer.toString(row)).path("h").asInt(rowHeight)))) {
                remaining -= heightOfRow;
                row++;
            }
            anchor.putObject("to").put("row", row).put("column", endColumn)
                    .put("rowOffset", remaining).put("columnOffset", imageWidth % columnWidth);
            snapshot.putArray("resources").addObject().put("name", "SHEET_DRAWING_PLUGIN").put("data", drawings.toString());
        } catch (java.io.IOException ignored) {
            // OCR cells remain available when the image dimensions cannot be read.
        }
    }

    private ObjectNode ocrWorkbookSnapshot(String fileName, OrderedDocumentProjector.Projection projection) {
        var snapshot = objectMapper.createObjectNode()
                .put("id", UUID.randomUUID().toString())
                .put("snapshotFormatVersion", 3)
                .put("name", fileName + " · OCR结果")
                .put("appVersion", "univer-1.2.0");
        var styles = objectMapper.createObjectNode();
        var sheetId = "sheet-ocr-result";
        snapshot.putArray("sheetOrder").add(sheetId);
        snapshot.putObject("sheets").set(sheetId, workbookOrderedSheet(sheetId, projection, styles));
        snapshot.set("styles", styles);
        return snapshot;
    }

    private ObjectNode workbookOrderedSheet(String id, OrderedDocumentProjector.Projection projection,
                                             ObjectNode styles) {
        ensureOcrStyles(styles);
        var cellData = objectMapper.createObjectNode();
        var mergeData = objectMapper.createArrayNode();
        var rowData = objectMapper.createObjectNode();
        var columnWidths = new ArrayList<Integer>();
        var currentRow = 0;
        var maximumColumns = projection.sections().stream()
                .filter(OrderedDocumentProjector.Table.class::isInstance)
                .map(OrderedDocumentProjector.Table.class::cast)
                .mapToInt(OrderedDocumentProjector.Table::columnCount).max().orElse(8);
        for (var section : projection.sections()) {
            if (section instanceof OrderedDocumentProjector.Paragraph paragraph) {
                var text = ocrCellText.display(paragraph.text());
                var cell = objectMapper.createObjectNode().put("v", text)
                        .put("s", paragraph.type() != null && paragraph.type().startsWith("heading")
                                ? "ocr-header" : "ocr-text");
                cellData.withObject("/" + currentRow).set("0", cell);
                if (maximumColumns > 1) mergeData.addObject().put("startRow", currentRow).put("endRow", currentRow)
                        .put("startColumn", 0).put("endColumn", maximumColumns - 1);
                var lines = Math.max(1, (text.length() + 79) / 80);
                rowData.set(String.valueOf(currentRow), objectMapper.createObjectNode().put("h", Math.min(120, 28 * lines)));
                currentRow++;
                continue;
            }
            var table = (OrderedDocumentProjector.Table) section;
            var tableStart = currentRow;
            // Materialize the complete logical rectangle first. Empty and merge-covered cells
            // need styles too; otherwise Univer renders broken borders around sparse OCR rows.
            for (var logicalRow = 0; logicalRow < table.rowCount(); logicalRow++) {
                var targetRow = cellData.withObject("/" + (tableStart + logicalRow));
                for (var logicalColumn = 0; logicalColumn < table.columnCount(); logicalColumn++) {
                    targetRow.set(String.valueOf(logicalColumn), objectMapper.createObjectNode()
                            .put("v", "").put("s", "ocr-table"));
                }
            }
            for (var placement : table.cells()) {
                var row = tableStart + placement.row();
                var displayText = ocrCellText.display(placement.text());
                cellData.withObject("/" + row).set(String.valueOf(placement.column()), objectMapper.createObjectNode()
                        .put("v", displayText).put("s", placement.header() ? "ocr-header" : "ocr-table"));
                if (placement.rowSpan() > 1 || placement.columnSpan() > 1) {
                    mergeData.addObject().put("startRow", row).put("endRow", row + placement.rowSpan() - 1)
                            .put("startColumn", placement.column())
                            .put("endColumn", placement.column() + placement.columnSpan() - 1);
                }
                while (columnWidths.size() < placement.column() + placement.columnSpan()) columnWidths.add(34);
                var pixelWidth = geometryNumber(placement.geometry(), "pixelRight")
                        - geometryNumber(placement.geometry(), "pixelLeft");
                var width = pixelWidth > 0 ? Math.min(220, Math.max(34,
                        (int) Math.round(pixelWidth * .72 / placement.columnSpan())))
                        : Math.min(180, Math.max(76, 20 + displayText.length() * 13 / placement.columnSpan()));
                for (var offset = 0; offset < placement.columnSpan(); offset++) {
                    columnWidths.set(placement.column() + offset,
                            Math.max(columnWidths.get(placement.column() + offset), width));
                }
                var pixelHeight = geometryNumber(placement.geometry(), "pixelBottom")
                        - geometryNumber(placement.geometry(), "pixelTop");
                if (pixelHeight > 0) {
                    var targetHeight = Math.min(120, Math.max(22, (int) Math.round(pixelHeight * .72)));
                    var existingHeight = rowData.path(String.valueOf(row)).path("h").asInt(0);
                    if (targetHeight > existingHeight) rowData.set(String.valueOf(row),
                            objectMapper.createObjectNode().put("h", targetHeight));
                }
            }
            for (var abnormal : table.abnormalRows()) {
                rowData.withObject("/" + (tableStart + abnormal)).put("ocrReviewRequired", 1);
            }
            currentRow += table.rowCount();
        }
        var sheet = objectMapper.createObjectNode().put("id", id).put("name", "识别结果")
                .put("rowCount", Math.max(200, currentRow + 20))
                .put("columnCount", Math.max(12, maximumColumns + 3))
                .put("defaultRowHeight", 30).put("defaultColumnWidth", 76)
                .put("showGridlines", 0).put("detectedColumnCount", maximumColumns)
                .put("ocrStructureScore", projection.structureScore());
        sheet.set("cellData", cellData);
        sheet.set("mergeData", mergeData);
        sheet.set("rowData", rowData);
        var columnData = objectMapper.createObjectNode();
        for (var column = 0; column < columnWidths.size(); column++) {
            columnData.set(String.valueOf(column), objectMapper.createObjectNode().put("w", columnWidths.get(column)));
        }
        sheet.set("columnData", columnData);
        sheet.set("freeze", objectMapper.createObjectNode().put("startRow", -1).put("startColumn", -1).put("xSplit", 0).put("ySplit", 0));
        sheet.set("rowHeader", objectMapper.createObjectNode().put("width", 46));
        sheet.set("columnHeader", objectMapper.createObjectNode().put("height", 20));
        return sheet;
    }

    private double geometryNumber(Map<String, Object> geometry, String key) {
        if (geometry == null) return 0d;
        var value = geometry.get(key);
        if (value instanceof Number number) return number.doubleValue();
        try { return Double.parseDouble(String.valueOf(value)); }
        catch (RuntimeException ignored) { return 0d; }
    }



    private boolean freeColumnRange(List<Integer> occupiedUntilRow, int start, int span, int row) {
        for (var column = start; column < start + span; column++) {
            if (column < occupiedUntilRow.size() && occupiedUntilRow.get(column) >= row) return false;
        }
        return true;
    }


    private void ensureOcrStyles(ObjectNode styles) {
        if (styles.has("ocr-table")) return;
        var border = objectMapper.createObjectNode();
        for (var side : List.of("t", "r", "b", "l")) {
            ObjectNode sideBorder = objectMapper.createObjectNode();
            sideBorder.put("s", 1);
            ObjectNode color = objectMapper.createObjectNode();
            color.put("rgb", "#7F8FA6");
            sideBorder.set("cl", color);
            border.set(side, sideBorder);
        }
        styles.set("ocr-table", objectMapper.createObjectNode()
                .put("ff", "Microsoft YaHei").put("fs", 11).put("ht", 2).put("vt", 2).put("tb", 3)
                .set("bd", border.deepCopy()));
        var headerStyle = objectMapper.createObjectNode()
                .put("ff", "Microsoft YaHei").put("fs", 11).put("bl", 1)
                .put("ht", 2).put("vt", 2).put("tb", 3);
        headerStyle.set("bg", objectMapper.createObjectNode().put("rgb", "#EAF2FF"));
        headerStyle.set("bd", border.deepCopy());
        styles.set("ocr-header", headerStyle);
        styles.set("ocr-text", objectMapper.createObjectNode()
                .put("ff", "Microsoft YaHei").put("fs", 11).put("vt", 2).put("tb", 3));
    }


    private List<OcrTableCell> tableCellModels(Map<String, Object> attributes) {
        if (attributes == null || !(attributes.get("cells") instanceof List<?> source)) return List.of();
        var result = new ArrayList<OcrTableCell>();
        for (var value : source) {
            if (value instanceof Map<?, ?> cell) {
                result.add(new OcrTableCell(
                        cell.get("text") == null ? "" : String.valueOf(cell.get("text")),
                        positiveInt(cell.get("rowSpan")), positiveInt(cell.get("columnSpan")),
                        Boolean.parseBoolean(String.valueOf(cell.containsKey("header") ? cell.get("header") : false))));
            } else {
                result.add(new OcrTableCell(value == null ? "" : String.valueOf(value), 1, 1, false));
            }
        }
        return List.copyOf(result);
    }

    private int positiveInt(Object value) {
        if (value instanceof Number number) return Math.max(1, number.intValue());
        try {
            return Math.max(1, Integer.parseInt(String.valueOf(value)));
        } catch (RuntimeException ignored) {
            return 1;
        }
    }

    private record OcrTableCell(String text, int rowSpan, int columnSpan, boolean header) { }
    private record OcrCellPlacement(int row, int column, OcrTableCell cell) { }

    private String contentType(TemplateFormat format, String fileName) {
        if (format == TemplateFormat.PDF) return "application/pdf";
        if (format != TemplateFormat.IMAGE) return "application/octet-stream";
        var name = fileName == null ? "" : fileName.toLowerCase(Locale.ROOT);
        if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
        if (name.endsWith(".gif")) return "image/gif";
        if (name.endsWith(".webp")) return "image/webp";
        if (name.endsWith(".bmp")) return "image/bmp";
        if (name.endsWith(".tif") || name.endsWith(".tiff")) return "image/tiff";
        return "image/png";
    }
}
