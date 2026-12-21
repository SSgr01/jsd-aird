package com.jsd.aird.data.application;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.data.application.port.DataRepository;
import com.jsd.aird.ops.application.port.FileObjectRepository;
import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.excel.WorkbookInstanceParser;
import com.jsd.aird.shared.security.ActorContext;
import com.jsd.aird.tpl.api.TemplateDataImportFacade;
import com.jsd.aird.tpl.api.TemplateWorkbookValues;
import org.springframework.stereotype.Service;

/** Builds the immutable source workbook plus the current correction overlay for data workbenches. */
@Service
public class DataWorkbookService {

    private static final org.slf4j.Logger log=org.slf4j.LoggerFactory.getLogger(DataWorkbookService.class);

    private final DataRepository repository;
    private final FileObjectRepository files;
    private final ObjectStorage storage;
    private final WorkbookInstanceParser workbookParser;
    private final TemplateDataImportFacade templates;
    private final ObjectMapper objectMapper;
    private PreparedImportWorkbooks preparedWorkbooks;
    @org.springframework.beans.factory.annotation.Autowired
    public void setPreparedWorkbooks(PreparedImportWorkbooks preparedWorkbooks) { this.preparedWorkbooks=preparedWorkbooks; }
    private DataReviewGuard reviewGuard;
    @org.springframework.beans.factory.annotation.Autowired
    public void setReviewGuard(DataReviewGuard reviewGuard) { this.reviewGuard = reviewGuard; }

    public DataWorkbookService(DataRepository repository, FileObjectRepository files, ObjectStorage storage,
                               WorkbookInstanceParser workbookParser, TemplateDataImportFacade templates,
                               ObjectMapper objectMapper) {
        this.repository = repository;
        this.files = files;
        this.storage = storage;
        this.workbookParser = workbookParser;
        this.templates = templates;
        this.objectMapper = objectMapper;
    }

    public WorkbookContext importJob(UUID importJobId) {
        try (var timing = new com.jsd.aird.shared.observability.OperationTiming("import-workbook-read-" + com.jsd.aird.shared.resource.OperationBudget.kind())) {
        var actor = ActorContext.required();
        var job = repository.findJob(actor.organizationId(), importJobId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "导入任务不存在"));
        timing.checkpoint("job");
        if(Set.of("CREATED","QUEUED","PARSING","VALIDATING","COMMITTING").contains(job.status()))
            throw new ApiException(ApiErrorCode.FILE_NOT_READY,"工作簿正在准备");
        var sheets = "XLSX".equalsIgnoreCase(job.sourceFormat()) ? repository.listSheetSummaries(actor.organizationId(), importJobId) : repository.listSheets(actor.organizationId(), importJobId);
        timing.checkpoint("sheet-summaries");
        var mappings = repository.listMappings(actor.organizationId(), importJobId);
        timing.checkpoint("mappings");
        var rows = repository.listRows(actor.organizationId(), importJobId);
        timing.checkpoint("staged-values");
        var definition = templates.getVersion(actor.organizationId(), job.templateVersionId());
        timing.checkpoint("template-definition");
        var bindings = templates.getBindings(actor.organizationId(), job.templateVersionId());
        timing.checkpoint("template-bindings");
        var file = requireFile(actor.organizationId(), job.sourceFileId());
        timing.checkpoint("source-file");
        var draft=repository.findWorkbookDraft(actor.organizationId(),importJobId).orElse(null);
        timing.checkpoint("metadata");
        var snapshot = draft==null?preparedSource(actor.organizationId(),job,file,sheets,definition):draft.snapshot().deepCopy();
        if(draft!=null)com.jsd.aird.shared.excel.WorkbookStructure.attach(snapshot,draft.instance());
        else if(needsSourceResolution(job, snapshot)) {
            // This is a review read: reuse the source already parsed above. prepareImport
            // reopens, exports and extracts the whole file, duplicating the worker's work.
            var resolved=com.jsd.aird.shared.excel.WorkbookStructure.seed(objectMapper,snapshot,
                    definition.schema(),definition.mappings(),job.sourceFileId().toString());
            if(resolved instanceof ObjectNode importedInstance)
                com.jsd.aird.shared.excel.WorkbookStructure.expandImportedRegions(objectMapper,snapshot,
                        importedInstance,job.sourceFileId().toString());
        }
        var preparedInstance=com.jsd.aird.shared.excel.WorkbookStructure.instance(snapshot);
        timing.checkpoint("prepared-source");
        var effectiveInstance=(draft!=null || com.jsd.aird.shared.lab.LabWorkbook.supported(snapshot)) && preparedInstance.isObject()
                ?preparedInstance:com.jsd.aird.shared.excel.WorkbookStructure.seed(objectMapper,snapshot,definition.schema(),definition.mappings(),importJobId.toString());
        if(effectiveInstance.isObject()) {
            var execution=draft==null && com.jsd.aird.shared.lab.LabWorkbook.supported(snapshot)
                    ?templates.describePreparedWorkbook(actor.organizationId(),job.templateVersionId(),snapshot,effectiveInstance)
                    :templates.prepareWorkbookReview(actor.organizationId(),job.templateVersionId(),snapshot,effectiveInstance);
            definition=execution.definition();bindings=execution.bindings();
            com.jsd.aird.shared.excel.WorkbookStructure.attach(snapshot, definition.schema().path("x-jsd-workbook-instance"));
        }
        var fields = importFields(rows, mappings, sheets, componentByBinding(definition));
        timing.checkpoint("definitions-and-values");
        var fieldDefinitions = fieldDefinitions(definition, bindings, fields);
        applyCorrections(snapshot, fields);
        var result = context(file, job.sourceSha256(), job.sourceFormat(), snapshot, sheets,
                sheets.stream().filter(DataRepository.Sheet::selected).findFirst()
                        .map(DataRepository.Sheet::sheetId).orElse(null),
                (List.of("WAITING_MAPPING", "WAITING_CONFIRM").contains(job.status())
                        || "COMPLETED".equals(job.status()) && "EXPERIMENT_DRAFT".equals(job.importPurpose()))
                        && (reviewGuard == null || !reviewGuard.locked(actor.organizationId(), importJobId)),
                fieldDefinitions, fields, definition);
        timing.checkpoint("presentation");
        return result;
        }
    }

    /** Workspace payload carries the complete workbook/definitions and only the first record's values. */
    public WorkbookContext workspace(UUID id) {
        try(var timing=new com.jsd.aird.shared.observability.OperationTiming("import-prepared-workspace")) {
            var org=ActorContext.required().organizationId();
            var job=repository.findJob(org,id).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"导入任务不存在"));
            if(Set.of("CREATED","QUEUED","PARSING","VALIDATING","COMMITTING").contains(job.status()))
                throw new ApiException(ApiErrorCode.FILE_NOT_READY,"工作簿正在准备");
            if("XLSX".equalsIgnoreCase(job.sourceFormat())) {
                var definition=templates.getVersion(org,job.templateVersionId());
                // Laboratory snapshots carry the full instance geometry and original cell values.
                // Reading staged value wrappers duplicates that data by tens of MB on large imports.
                if(definition.schema().path("x-jsd-lab-template").isObject() && !repository.hasRowOverrides(org,id)) {
                    var sheets=repository.listSheetSummaries(org,id);
                    var file=requireFile(org,job.sourceFileId());
                    var draft=repository.findWorkbookDraft(org,id).orElse(null);
                    timing.checkpoint("metadata");
                    var snapshot=draft==null?preparedSource(org,job,file,sheets,definition):draft.snapshot().deepCopy();
                    if(draft!=null)com.jsd.aird.shared.excel.WorkbookStructure.attach(snapshot,draft.instance());
                    timing.checkpoint("prepared-source");
                    if(com.jsd.aird.shared.lab.LabWorkbook.supported(snapshot)) {
                        var instance=com.jsd.aird.shared.excel.WorkbookStructure.instance(snapshot);
                        if(com.jsd.aird.shared.lab.LabWorkbookSheets.multiple(snapshot)
                                && !instance.path("labMultiSheet").asBoolean()) {
                            // Legacy drafts can contain only the first sheet's definitions.
                            // Cold cached snapshots can have no generic instance at all.
                            if(!instance.isObject()) instance=com.jsd.aird.shared.excel.WorkbookStructure.seed(
                                    objectMapper,snapshot,definition.schema(),definition.mappings(),job.sourceFileId().toString());
                            // Rebuild all physical sheets before exposing confirmation actions.
                            var repaired=templates.prepareWorkbookReview(org,job.templateVersionId(),snapshot,instance);
                            snapshot=repaired.preparedSnapshot();
                            com.jsd.aird.shared.excel.WorkbookStructure.attach(snapshot,
                                    repaired.definition().schema().path("x-jsd-workbook-instance"));
                        }
                        templates.refreshPreparedWorkbookReviews(org,job.templateVersionId(),snapshot);
                        timing.checkpoint("field-decisions");
                        // Only display preparation moves to the worker; commit still checks all staged records.
                        return context(file,job.sourceSha256(),job.sourceFormat(),snapshot,sheets,
                                sheets.stream().filter(DataRepository.Sheet::selected).findFirst().map(DataRepository.Sheet::sheetId).orElse(null),
                                (List.of("WAITING_MAPPING","WAITING_CONFIRM").contains(job.status())
                                    || "COMPLETED".equals(job.status()) && "EXPERIMENT_DRAFT".equals(job.importPurpose()))
                                    && (reviewGuard==null || !reviewGuard.locked(org,id)),List.of(),List.of(),null);
                    }
                }
            }
        }
        var all=importJob(id);
        var record=all.records().isEmpty()?null:all.records().getFirst();
        var fields=record==null?all.fields():all.fields().stream().filter(f->record.recordId().equals(f.recordGroupId())).toList();
        return new WorkbookContext(all.fileName(),all.contentType(),all.sourceFileHash(),all.format(),all.snapshot(),all.sheets(),
                all.selectedSheetId(),all.editable(),all.regions(),all.fieldDefinitions(),all.records(),fields,all.templateInstance());
    }

    public record FieldResults(String revision, String sheetId, String recordId, List<FieldValue> fields) {}
    public FieldResults fieldResults(UUID id, String revision, String sheetId, String recordId) {
        var org=ActorContext.required().organizationId();
        var job=repository.findJob(org,id).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"导入任务不存在"));
        if(!job.getRevision().equals(revision))throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT);
        var definition=templates.getVersion(org,job.templateVersionId());
        var fields=importFields(repository.listRowsForSheet(org,id,sheetId),repository.listMappingsForSheet(org,id,sheetId),
                repository.listSheetSummaries(org,id),componentByBinding(definition)).stream()
                .filter(f->recordId==null || recordId.equals(f.recordGroupId()) || recordId.equals(f.recordId())).toList();
        var after=repository.findJob(org,id).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND));
        if(!after.getRevision().equals(revision))throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT);
        return new FieldResults(revision,sheetId,recordId,fields);
    }

    /** Returns the uploaded workbook instance used by the background T04 assembler. */
    JsonNode sourceSnapshotForExperiment(UUID organizationId, UUID importJobId) {
        var job = repository.findJob(organizationId, importJobId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "导入任务不存在"));
        var file = requireFile(organizationId, job.sourceFileId());
        var draft=repository.findWorkbookDraft(organizationId,importJobId).orElse(null);
        var definition=templates.getVersion(organizationId,job.templateVersionId());
        var snapshot=draft!=null?draft.snapshot().deepCopy():preparedSource(organizationId,job,file,
                repository.listSheetSummaries(organizationId,importJobId),definition);
        if(draft!=null)com.jsd.aird.shared.excel.WorkbookStructure.attach(snapshot,draft.instance());
        if(draft==null&&needsSourceResolution(job, snapshot)) {
            var execution=templates.prepareImport(organizationId,job.templateVersionId(),job.sourceFileId());
            if(execution!=null&&execution.definition()!=null&&execution.definition().schema()!=null) {
                var resolved=execution.definition().schema().path("x-jsd-workbook-instance");
                if(resolved.path("version").asInt()==2)com.jsd.aird.shared.excel.WorkbookStructure.attach(snapshot,resolved);
            }
        }
        if(com.jsd.aird.shared.lab.LabWorkbook.supported(snapshot) && repository.hasRowOverrides(organizationId,importJobId))applyCorrections(snapshot,importFields(repository.listRows(organizationId,importJobId),repository.listMappings(organizationId,importJobId),repository.listSheets(organizationId,importJobId),componentByBinding(definition)));
        if (snapshot == null || !snapshot.isObject() || snapshot.isEmpty()) {
            throw new ApiException(ApiErrorCode.FILE_NOT_READY, "导入文件缺少可编辑工作簿快照");
        }
        ((ObjectNode)snapshot).remove("importConfirmation");
        if ("COMPLETED".equals(job.status())) {
            repository.importConfirmation(organizationId,importJobId).ifPresent(evidence->{
                var proof=(ObjectNode)evidence.deepCopy();
                proof.put("dataHash",new com.jsd.aird.shared.json.JsonCanonicalizer(objectMapper).hash(
                        com.jsd.aird.shared.excel.WorkbookReviewContent.workbook(objectMapper,snapshot)));
                ((ObjectNode)snapshot).set("importConfirmation",proof);
            });
        }
        return snapshot;
    }

    private JsonNode preparedSource(UUID org, DataRepository.Job job, FileObjectRepository.FileObject file,
                                    List<DataRepository.Sheet> sheets, TemplateDataImportFacade.DataTemplateDefinition definition) {
        java.util.function.Supplier<JsonNode> build=()->{
            var snapshot=Set.of("DOC","DOCX","IMAGE").contains(job.sourceFormat())
                    ?templateSnapshotForDocument(org,job):prepareLabSnapshot(org,job,sourceSnapshot(file,job.sourceFormat(),sheets),definition);
            if(needsSourceResolution(job,snapshot)) {
                var resolved=com.jsd.aird.shared.excel.WorkbookStructure.seed(objectMapper,snapshot,definition.schema(),definition.mappings(),job.sourceFileId().toString());
                com.jsd.aird.shared.excel.WorkbookStructure.expandImportedRegions(objectMapper,snapshot,resolved,job.sourceFileId().toString());
            }
            return snapshot;
        };
        // Document sources depend on corrected rows, so only tabular immutable bases are cached.
        return preparedWorkbooks==null || !"XLSX".equalsIgnoreCase(job.sourceFormat())?build.get():preparedWorkbooks.getOrBuild(org,job,build);
    }

    private boolean needsSourceResolution(DataRepository.Job job, JsonNode snapshot) {
        // Lab preparation and embedded workbook instances have already resolved their source coordinates.
        return "XLSX".equalsIgnoreCase(job.sourceFormat())
                && !com.jsd.aird.shared.lab.LabWorkbook.supported(snapshot)
                && com.jsd.aird.shared.excel.WorkbookStructure.instance(snapshot).path("version").asInt() != 2;
    }

    private JsonNode prepareLabSnapshot(UUID organizationId,DataRepository.Job job,JsonNode source,TemplateDataImportFacade.DataTemplateDefinition definition) {
        if(definition==null||definition.schema()==null||!definition.schema().path("x-jsd-lab-template").isObject())return source;
        var baseline=templates.getExperimentTemplateVersion(organizationId,job.templateVersionId()).snapshot();
        return com.jsd.aird.shared.lab.LabWorkbook.prepare(objectMapper,source,baseline,job.sourceFileId().toString());
    }

    private JsonNode templateSnapshotForDocument(UUID organizationId, DataRepository.Job job) {
        var template = templates.getExperimentTemplateVersion(organizationId, job.templateVersionId());
        var bindings = templates.getBindings(organizationId, job.templateVersionId());
        var snapshot = TemplateWorkbookValues.blankCopy(template.snapshot(), bindings);
        for (var row : repository.listRows(organizationId, job.id())) {
            var values = row.correctedValues();
            if (values == null || !values.isObject()) continue;
            for (var binding : bindings) {
                if (binding.fieldCode() == null || binding.fieldCode().isBlank()) continue;
                var value = values.path(binding.fieldCode());
                if (!value.isObject()) continue;
                var text = value.hasNonNull("correctedValue")
                        ? value.path("correctedValue").asText("") : value.path("normalizedValue").asText("");
                if (!text.isBlank()) TemplateWorkbookValues.writeInput(snapshot, binding, text);
            }
        }
        return snapshot;
    }

    private FileObjectRepository.FileObject requireFile(UUID organizationId, UUID fileId) {
        return files.find(organizationId, fileId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.FILE_NOT_READY, "原始数据文件不存在"));
    }

    private JsonNode sourceSnapshot(FileObjectRepository.FileObject file, String sourceFormat,
                                    List<DataRepository.Sheet> sheets) {
        var format = sourceFormat == null ? "" : sourceFormat.toUpperCase(Locale.ROOT);
        if ("XLSX".equals(format)) {
            try (var stored = storage.get(file.objectKey())) {
                return workbookParser.parseSnapshot(stored.stream());
            } catch (ApiException exception) {
                throw exception;
            } catch (Exception exception) {
                log.warn("Source workbook could not be read: fileId={}",file.id(),exception);
                throw new ApiException(ApiErrorCode.FILE_NOT_READY, "原始 Excel 工作簿读取失败");
            }
        }
        if (Set.of("CSV", "DOC", "DOCX", "IMAGE").contains(format)) return csvSnapshot(file.originalName(), sheets);
        return objectMapper.createObjectNode();
    }

    private JsonNode csvSnapshot(String fileName, List<DataRepository.Sheet> sheets) {
        var root = objectMapper.createObjectNode()
                .put("id", UUID.randomUUID().toString())
                .put("name", fileName)
                .put("appVersion", "univer-1.2.0")
                .put("snapshotFormatVersion", 3);
        root.set("styles", objectMapper.createObjectNode());
        var order = root.putArray("sheetOrder");
        var workbookSheets = root.putObject("sheets");
        for (var sheet : sheets) {
            order.add(sheet.sheetId());
            var rows = sheet.structure().path("rows");
            var cellData = objectMapper.createObjectNode();
            int maxColumns = 0;
            for (int rowIndex = 0; rowIndex < rows.size(); rowIndex++) {
                var values = rows.path(rowIndex);
                maxColumns = Math.max(maxColumns, values.size());
                var cells = objectMapper.createObjectNode();
                for (int column = 0; column < values.size(); column++) {
                    var value = values.path(column).asText("");
                    if (!value.isBlank()) cells.set(String.valueOf(column), cellValue(value));
                }
                if (!cells.isEmpty()) cellData.set(String.valueOf(rowIndex), cells);
            }
            var item = objectMapper.createObjectNode()
                    .put("id", sheet.sheetId()).put("name", sheet.sheetName())
                    .put("rowCount", Math.max(200, rows.size() + 20))
                    .put("columnCount", Math.max(50, maxColumns + 10));
            item.set("cellData", cellData);
            item.set("mergeData", objectMapper.createArrayNode());
            item.set("rowData", objectMapper.createObjectNode());
            item.set("columnData", objectMapper.createObjectNode());
            item.set("rowHeader", objectMapper.createObjectNode().put("width", 46));
            item.set("columnHeader", objectMapper.createObjectNode().put("height", 20));
            workbookSheets.set(sheet.sheetId(), item);
        }
        return root;
    }

    List<FieldValue> importFields(List<DataRepository.Row> rows, List<DataRepository.Mapping> mappings,
                                  List<DataRepository.Sheet> sheets) {
        return importFields(rows, mappings, sheets, Map.of());
    }

    private List<FieldValue> importFields(List<DataRepository.Row> rows, List<DataRepository.Mapping> mappings,
                                          List<DataRepository.Sheet> sheets,
                                          Map<String, String> componentByBinding) {
        var sheetNames = new LinkedHashMap<String, String>();
        sheets.forEach(item -> sheetNames.put(item.sheetId(), item.sheetName()));
        var result = new ArrayList<FieldValue>();
        var bySource = new java.util.HashMap<List<String>, DataRepository.Mapping>();
        var byField = new java.util.HashMap<List<String>, DataRepository.Mapping>();
        var byIdentity = new java.util.HashMap<List<String>, DataRepository.Mapping>();
        for(var m:mappings) {
            bySource.putIfAbsent(java.util.Arrays.asList(m.sheetId(),m.sourceColumn()),m);
            byField.putIfAbsent(java.util.Arrays.asList(m.sheetId(),m.fieldCode()),m);
            var detail=m.detail()==null?JsonNodeFactory.instance.missingNode():m.detail();
            byIdentity.putIfAbsent(java.util.Arrays.asList(m.sheetId(),m.fieldCode(),detail.path("bindingId").asText(m.fieldCode()),
                    detail.path("dataPath").asText("/"+m.fieldCode())),m);
        }
        for (var row : rows) {
            var normalized = row.normalizedValues();
            var corrected = row.correctedValues();
            var entries = normalized.fields();
            while (entries.hasNext()) {
                var entry = entries.next();
                var value = entry.getValue();
                // Before the user saves mappings, staged rows intentionally contain plain values keyed by the
                // extractor's stable source-column id (for example b_xxx).  Only validated rows contain the
                // structured value wrapper.  Treating a text node as that wrapper exposed the internal key as
                // the field name and discarded its source address and value in the workbench.
                var wrapped = value != null && value.isObject();
                var sourceMapping = wrapped ? null : bySource.get(java.util.Arrays.asList(row.sheetId(),entry.getKey()));
                var fieldCode = wrapped
                        ? value.path("fieldCode").asText(entry.getKey())
                        : sourceMapping != null && sourceMapping.fieldCode() != null
                        ? sourceMapping.fieldCode() : entry.getKey();
                var provisionalBindingId = wrapped ? value.path("bindingId").asText(fieldCode) : fieldCode;
                var provisionalValuePath = wrapped
                        ? value.path("valuePath").asText(value.path("dataPath").asText("/" + fieldCode))
                        : "/" + fieldCode;
                var mapping = sourceMapping == null
                        ? byIdentity.getOrDefault(java.util.Arrays.asList(row.sheetId(),fieldCode,provisionalBindingId,provisionalValuePath),
                                byField.get(java.util.Arrays.asList(row.sheetId(),fieldCode)))
                        : sourceMapping;
                var sourceColumn = wrapped
                        ? value.path("sourceColumn").asText(mapping == null ? "" : mapping.sourceColumn())
                        : entry.getKey();
                var source = row.sourceMetadata() == null
                        ? JsonNodeFactory.instance.missingNode()
                        : row.sourceMetadata().path("cells").path(sourceColumn);
                var bindingId = firstText(value, "bindingId",
                        source.path("bindingId").asText(""),
                        mapping == null ? "" : mapping.detail().path("bindingId").asText(""), fieldCode);
                var valuePath = firstText(value, "valuePath",
                        source.path("valuePath").asText(""),
                        mapping == null ? "" : mapping.detail().path("dataPath").asText(""),
                        "/" + fieldCode);
                var address = source.path("cellAddress").asText(sourceColumn.isBlank() ? "" : sourceColumn + row.rowNumber());
                var correctedWrapper = corrected.path(entry.getKey());
                // Newly parsed rows mirror raw values into corrected_values_jsonb. That mirror is not an
                // audit correction wrapper and must not replace a staged value with null in the workbench.
                if (!correctedWrapper.isObject() || !correctedWrapper.has("correctedValue")) {
                    correctedWrapper = JsonNodeFactory.instance.missingNode();
                }
                var correctedValue = correctedWrapper.has("correctedValue")
                        ? correctedWrapper.path("correctedValue") : JsonNodeFactory.instance.nullNode();
                var rawValue = wrapped && value.has("rawValue")
                        ? value.path("rawValue") : row.rawValues().path(sourceColumn);
                var normalizedValue = wrapped && value.has("normalizedValue")
                        ? value.path("normalizedValue") : value;
                var effective = correctedValue.isNull() ? normalizedValue : correctedValue;
                var valueSource = firstText(value, "valueSource", source.path("valueSource").asText(""),
                        mapping == null ? "" : mapping.detail().path("valueSource").asText(""), "INPUT");
                var fieldName = mapping == null || mapping.fieldName() == null || mapping.fieldName().isBlank()
                        ? mapping == null || mapping.sourceHeader() == null || mapping.sourceHeader().isBlank()
                        ? fieldCode : mapping.sourceHeader()
                        : mapping.fieldName();
                var labelPath = firstText(value, "labelPath", source.path("labelPath").asText(""),
                        mapping == null ? "" : mapping.detail().path("labelPath").asText(""), "");
                var visibleLabelPath = userLabelPath(labelPath);
                var locator = mapping == null ? JsonNodeFactory.instance.missingNode() : mapping.detail().path("locator");
                var mappingKind = firstText(value, "mappingKind", source.path("mappingKind").asText(""),
                        mapping == null ? "" : mapping.detail().path("mappingKind").asText(""),
                        row.sourceMetadata() == null ? "" : row.sourceMetadata().path("shape").asText(""));
                var parentBindingId = firstText(value, "parentBindingId", source.path("parentBindingId").asText(""),
                        mapping == null ? "" : mapping.detail().path("parentBindingId").asText(""));
                var componentId = firstNonBlank(mapping == null ? "" : mapping.detail().path("componentId").asText(""),
                        value != null && value.isObject() ? value.path("componentId").asText("") : "",
                        source.path("componentId").asText(""),
                        componentByBinding.get(bindingId), componentByBinding.get(parentBindingId),
                        locator.path("componentId").asText(""), parentBindingId);
                if (componentId.isBlank()) componentId = row.sheetId() + ":" + mappingKind;
                var repeatAxis = firstText(value, "repeatAxis", source.path("repeatAxis").asText(""),
                        mapping == null ? "" : mapping.detail().path("repeatAxis").asText(""));
                var recordKey = row.sourceMetadata() == null ? row.id().toString()
                        : row.sourceMetadata().path("recordKey").asText(row.id().toString());
                var dimensions = row.sourceMetadata() == null ? JsonNodeFactory.instance.missingNode()
                        : row.sourceMetadata().path("dimensions");
                var recordGroupId = recordGroupId(row.id().toString(), componentId, dimensions);
                result.add(new FieldValue(row.id().toString(), fieldCode,
                        userFieldName(fieldName, mapping == null ? null : mapping.sourceHeader(), fieldCode),
                        visibleLabelPath,
                        bindingId, valuePath, valueSource, value.path("valueStatus").asText(row.status()),
                        mapping == null ? "TEXT" : mapping.valueType(), mapping == null ? "" : mapping.standardUnit(),
                        mapping != null && mapping.detail().path("required").asBoolean(false),
                        mapping != null && mapping.detail().path("identity").asBoolean(false),
                        !wrapped || value.path("trainingEligible").asBoolean(true),
                        mapping == null || mapping.detail().path("ragEligible").asBoolean(true),
                        row.sheetId(), sheetNames.getOrDefault(row.sheetId(), row.sheetId()), row.rowNumber(), address,
                        source.path("sourceLocation").asText(""),
                        rawValue.deepCopy(), normalizedValue.deepCopy(), correctedValue.deepCopy(), effective.deepCopy(),
                        wrapped && mapping != null && "MAP".equals(mapping.action())
                                && !mapping.detail().path("syntheticDimension").asBoolean(false)
                                && (editableValue(valueSource) || com.jsd.aird.shared.lab.LabRecipeValues.isTotal(fieldCode))
                                && !address.isBlank(),
                        row.excluded(), row.exclusionReason(), componentId, mappingKind, repeatAxis,
                        parentBindingId, fieldGroup(visibleLabelPath, fieldName), recordKey,
                        dimensions.isObject() ? dimensions.deepCopy() : JsonNodeFactory.instance.nullNode(),
                        recordGroupId));
            }
        }
        return List.copyOf(result);
    }

    private DataRepository.Mapping mappingBySource(List<DataRepository.Mapping> mappings, String sheetId,
                                                   String sourceColumn) {
        return mappings.stream()
                .filter(item -> sheetId.equals(item.sheetId()) && sourceColumn.equals(item.sourceColumn()))
                .findFirst().orElse(null);
    }

    private DataRepository.Mapping mapping(List<DataRepository.Mapping> mappings, String sheetId, String fieldCode,
                                           String bindingId, String valuePath) {
        return mappings.stream().filter(item -> sheetId.equals(item.sheetId()))
                .filter(item -> fieldCode.equals(item.fieldCode()))
                .filter(item -> bindingId.equals(item.detail().path("bindingId").asText(item.fieldCode())))
                .filter(item -> valuePath.equals(item.detail().path("dataPath").asText("/" + item.fieldCode())))
                .findFirst().orElseGet(() -> mappings.stream()
                        .filter(item -> sheetId.equals(item.sheetId()) && fieldCode.equals(item.fieldCode()))
                        .findFirst().orElse(null));
    }

    private void applyCorrections(JsonNode snapshot, List<FieldValue> fields) {
        if (!(snapshot instanceof ObjectNode root)) return;
        for (var field : fields) {
            if (field.correctedValue() == null || field.correctedValue().isNull()
                    || field.sheetId() == null || field.address() == null || field.address().isBlank()) continue;
            var coordinate = coordinate(field.address());
            if (coordinate == null) continue;
            var sheet = root.path("sheets").path(field.sheetId());
            if (!(sheet instanceof ObjectNode sheetObject)) continue;
            var rows = sheetObject.withObject("cellData");
            var columns = rows.withObject(String.valueOf(coordinate.row() - 1));
            var existing = columns.path(String.valueOf(coordinate.column() - 1));
            var cell = existing instanceof ObjectNode object ? object : objectMapper.createObjectNode();
            var corrected = field.correctedValue();
            if ("MATERIAL_QTY".equals(cell.at("/custom/lab/role").asText()) || com.jsd.aird.shared.lab.LabRecipeValues.isTotal(field.fieldCode()))
                corrected = com.jsd.aird.shared.lab.LabRecipeValues.correction(objectMapper, corrected.asText());
            cell.setAll(cellValue(corrected));
            cell.remove(java.util.List.of("f", "p"));
            if (cell.at("/custom/lab") instanceof ObjectNode metadata) metadata.remove(java.util.List.of("totalCalculationStatus", "quantityCalculationStatus"));
            columns.set(String.valueOf(coordinate.column() - 1), cell);
        }
    }

    private ObjectNode cellValue(JsonNode value) {
        var cell = objectMapper.createObjectNode();
        if (value == null || value.isNull()) return cell;
        if (value.isNumber()) {
            cell.set("v", value.deepCopy());
            cell.put("t", 2);
        } else if (value.isBoolean()) {
            cell.set("v", value.deepCopy());
            cell.put("t", 3);
        } else cell.put("v", value.asText()).put("t", 1);
        return cell;
    }

    private ObjectNode cellValue(String value) {
        return objectMapper.createObjectNode().put("v", value).put("t", 1);
    }

    private Cell coordinate(String address) {
        var matcher = java.util.regex.Pattern.compile("^([A-Za-z]+)([1-9][0-9]*)$").matcher(address.trim());
        if (!matcher.matches()) return null;
        int column = 0;
        for (char value : matcher.group(1).toUpperCase(Locale.ROOT).toCharArray()) {
            column = column * 26 + value - 'A' + 1;
        }
        return new Cell(Integer.parseInt(matcher.group(2)), column);
    }

    private boolean editableValue(String source) {
        return source == null || !List.of("FORMULA", "DERIVED", "STATIC")
                .contains(source.toUpperCase(Locale.ROOT));
    }

    private String firstText(JsonNode value, String key, String... fallbacks) {
        if (value != null && value.isObject()) {
            var direct = value.path(key).asText("").trim();
            if (!direct.isBlank()) return direct;
        }
        for (var fallback : fallbacks) {
            if (fallback != null && !fallback.isBlank()) return fallback.trim();
        }
        return "";
    }

    private String userLabelPath(String value) {
        if (value == null || value.isBlank()) return "";
        var normalized = value.trim();
        // Contract codes are useful for execution and tracing, but not as a customer-facing field title.
        if (internalCode(normalized)) return "";
        return normalized;
    }

    private String userFieldName(String fieldName, String sourceHeader, String fieldCode) {
        for (var candidate : List.of(fieldName == null ? "" : fieldName,
                sourceHeader == null ? "" : sourceHeader)) {
            var value = candidate.trim();
            if (!value.isBlank() && !internalCode(value)) return value;
        }
        return "未命名字段";
    }

    private boolean internalCode(String value) {
        if (value == null || value.isBlank()) return false;
        var normalized = value.trim();
        return normalized.matches("(?i)b_[a-f0-9]+")
                || normalized.matches("(?i)^(?:AUTO|TABLE|DATA|MATERIAL|PRODUCTION|WORKFLOW|FIELD)\\..+$")
                || normalized.matches("[0-9a-fA-F]{8}-[0-9a-fA-F-]{27,}");
    }

    private String fieldGroup(String labelPath, String fieldName) {
        if (labelPath == null || labelPath.isBlank()) return "";
        var parts = java.util.Arrays.stream(labelPath.split("\\s*(?:>|/|›)\\s*"))
                .filter(value -> !value.isBlank()).toList();
        if (parts.size() > 1) return String.join(" / ", parts.subList(0, parts.size() - 1));
        return !labelPath.equals(fieldName) ? labelPath : "";
    }

    private Map<String, String> componentByBinding(TemplateDataImportFacade.DataTemplateDefinition definition) {
        var result = new LinkedHashMap<String, String>();
        if (definition == null || definition.importContract() == null) return result;
        for (var component : definition.importContract().path("components")) {
            var componentId = component.path("componentId").asText("");
            if (componentId.isBlank()) continue;
            for (var binding : component.path("bindings")) {
                var bindingId = binding.path("bindingId").asText("");
                if (!bindingId.isBlank()) result.put(bindingId, componentId);
            }
        }
        return result;
    }

    /**
     * Compiles the immutable template fields separately from per-record values. Empty columns therefore remain
     * visible in the field structure and two imported rows never become two copies of the template definition.
     */
    List<FieldDefinitionView> fieldDefinitions(
            TemplateDataImportFacade.DataTemplateDefinition definition,
            List<TemplateDataImportFacade.ImportBinding> bindings,
            List<FieldValue> values
    ) {
        var names = new LinkedHashMap<String, String>();
        var dataTypes = new LinkedHashMap<String, String>();
        var units = new LinkedHashMap<String, String>();
        if (definition != null) {
            definition.fields().forEach(item -> {
                names.put(item.fieldCode(), item.displayName());
                dataTypes.put(item.fieldCode(), item.dataType());
                units.put(item.fieldCode(), item.defaultUnit());
            });
        }
        var descriptions = new LinkedHashMap<String, String>();
        if (definition != null && definition.importContract() != null) {
            for (var field : definition.importContract().path("fields")) {
                descriptions.put(field.path("fieldCode").asText(""), field.path("description").asText(""));
                var name = field.path("name").asText("");
                if (!name.isBlank()) names.putIfAbsent(field.path("fieldCode").asText(""), name);
            }
        }
        var components = componentByBinding(definition);
        var sheetNames = new LinkedHashMap<String, String>();
        values.forEach(item -> {
            if (item.sheetId() != null && item.sheetName() != null) sheetNames.put(item.sheetId(), item.sheetName());
        });
        var result = new LinkedHashMap<String, FieldDefinitionView>();
        var valuesByBinding = new LinkedHashMap<String, FieldValue>();
        var valuesByCode = new LinkedHashMap<String, List<FieldValue>>();
        for (var item : values) {
            valuesByBinding.putIfAbsent(item.bindingId(), item);
            valuesByCode.computeIfAbsent(item.fieldCode(), key -> new ArrayList<>()).add(item);
        }
        for (var binding : bindings == null ? List.<TemplateDataImportFacade.ImportBinding>of() : bindings) {
            if (isRegionBinding(binding)) continue;
            var bindingId = firstNonBlank(binding.bindingId(), binding.fieldCode(), binding.dataPath());
            if (bindingId.isBlank() || result.containsKey(bindingId)) continue;
            var locator = binding.locator() == null ? JsonNodeFactory.instance.missingNode() : binding.locator();
            var value = valuesByBinding.get(bindingId);
            var componentId = firstNonBlank(value == null ? "" : value.componentId(), components.get(bindingId),
                    components.get(binding.parentBindingId()), locator.path("componentId").asText(""),
                     binding.parentBindingId());
            if (value == null) {
                var sameCode = binding.fieldCode() == null ? List.<FieldValue>of() : valuesByCode.getOrDefault(binding.fieldCode(), List.of());
                var matchingComponents = sameCode.stream().map(FieldValue::componentId)
                        .filter(item -> item != null && !item.isBlank()).distinct().toList();
                if (matchingComponents.size() == 1 && !sameCode.isEmpty()) value = sameCode.getFirst();
            }
            if (componentId.isBlank() && value != null) componentId = value.componentId();
            var sheetId = firstNonBlank(locator.path("sheetId").asText(""), locator.path("sheet").asText(""),
                    value == null ? "" : value.sheetId());
            var labelPath = userLabelPath(binding.labelPath());
            var displayName = userFieldName(names.get(binding.fieldCode()), labelLeaf(labelPath), binding.fieldCode());
            if ("未命名字段".equals(displayName) && value != null) displayName = value.fieldName();
            var valueType = firstNonBlank(binding.valueType(), dataTypes.get(binding.fieldCode()),
                    value == null ? "" : value.valueType(), "TEXT");
            var unit = firstNonBlank(binding.unit(), units.get(binding.fieldCode()), value == null ? "" : value.unit());
            var sourceRange = firstNonBlank(locator.path("valueRange").asText(""),
                    locator.path("inputRange").asText(""), locator.path("logicalInputRange").asText(""),
                    locator.path("sourceRange").asText(""), locator.path("range").asText(""),
                    locator.path("address").asText(""),
                    value == null ? "" : value.address());
            var groupPath = fieldDefinitionGroup(binding, labelPath, displayName);
            result.put(bindingId, new FieldDefinitionView(componentId, bindingId, binding.parentBindingId(),
                    binding.fieldCode(), displayName, descriptions.getOrDefault(binding.fieldCode(), ""),
                    labelPath, binding.mappingKind(), binding.repeatAxis(), valueType, unit,
                    binding.required(), binding.identity(), groupPath,
                    sheetId, sheetNames.getOrDefault(sheetId, sheetId), sourceRange));
        }
        // Recognition may produce both the business paragraph and a generic
        // "签名/日期" candidate for the exact same merged input range. Prefer
        // the binding that actually produced values; distinct empty fields at
        // different locations remain visible in the template structure.
        var valuedBindings = values.stream().map(FieldValue::bindingId)
                .filter(item -> item != null && !item.isBlank()).collect(java.util.stream.Collectors.toSet());
        var chosenByLocation = new LinkedHashMap<String, FieldDefinitionView>();
        for (var item : result.values()) {
            if (item.sheetId() == null || item.sheetId().isBlank()
                    || item.sourceRange() == null || item.sourceRange().isBlank()) {
                chosenByLocation.put(item.bindingId(), item);
                continue;
            }
            var key = item.sheetId() + "|" + item.sourceRange().replace("$", "").toUpperCase(Locale.ROOT);
            var existing = chosenByLocation.get(key);
            if (existing == null) {
                chosenByLocation.put(key, item);
                continue;
            }
            var existingValued = valuedBindings.contains(existing.bindingId());
            var currentValued = valuedBindings.contains(item.bindingId());
            if (currentValued && !existingValued) chosenByLocation.put(key, item);
            else if (currentValued == existingValued) chosenByLocation.put(item.bindingId(), item);
        }
        return List.copyOf(chosenByLocation.values());
    }

    private String fieldDefinitionGroup(TemplateDataImportFacade.ImportBinding binding,
                                        String labelPath, String displayName) {
        return fieldGroup(labelPath, displayName);
    }

    private boolean isRegionBinding(TemplateDataImportFacade.ImportBinding binding) {
        var kind = binding.mappingKind() == null ? "" : binding.mappingKind().toUpperCase(Locale.ROOT);
        return "REPEAT_REGION".equals(kind) || List.of("ROW_TABLE", "COLUMN_TABLE").contains(kind);
    }

    private String labelLeaf(String labelPath) {
        if (labelPath == null || labelPath.isBlank()) return "";
        var parts = labelPath.split("\\s*(?:>|/|›)\\s*");
        return parts.length == 0 ? labelPath : parts[parts.length - 1];
    }

    private String firstNonBlank(String... values) {
        for (var value : values) if (value != null && !value.isBlank()) return value;
        return "";
    }

    private WorkbookContext context(FileObjectRepository.FileObject file, String hash, String format,
                                    JsonNode snapshot, List<DataRepository.Sheet> sheets,
                                    String selectedSheetId, boolean editable,
                                    List<FieldDefinitionView> fieldDefinitions, List<FieldValue> fields,
                                    TemplateDataImportFacade.DataTemplateDefinition definition) {
        var regions = workbookRegions(definition, sheets, fieldDefinitions, fields);
        var records = workbookRecords(regions, fields);
        return new WorkbookContext(file.originalName(), file.contentType(), hash, format, snapshot,
                sheets.stream().map(item -> new WorkbookSheet(item.sheetId(), item.sheetName(), item.sheetOrder(),
                        item.selected(), item.confirmationStatus())).toList(), selectedSheetId, editable,
                regions, fieldDefinitions, records, fields,com.jsd.aird.shared.excel.WorkbookStructure.instance(snapshot));
    }

    List<WorkbookRegion> workbookRegions(TemplateDataImportFacade.DataTemplateDefinition definition,
                                         List<DataRepository.Sheet> sheets,
                                         List<FieldDefinitionView> fieldDefinitions,
                                         List<FieldValue> fields) {
        var result = new ArrayList<WorkbookRegion>();
        var known = new java.util.LinkedHashSet<String>();
        var sheetNames = new LinkedHashMap<String, String>();
        sheets.forEach(item -> sheetNames.put(item.sheetId(), item.sheetName()));
        var components = definition == null || definition.importContract() == null
                ? JsonNodeFactory.instance.arrayNode() : definition.importContract().path("components");
        var fieldsByComponent = new LinkedHashMap<String, List<FieldValue>>();
        for (var field : fields) fieldsByComponent.computeIfAbsent(field.componentId(), key -> new ArrayList<>()).add(field);
        var definitionsByComponent = new LinkedHashMap<String, List<FieldDefinitionView>>();
        for (var field : fieldDefinitions) definitionsByComponent.computeIfAbsent(field.componentId(), key -> new ArrayList<>()).add(field);
        var templateNames = templateComponentNames(definition);
        for (var component : components) {
            var componentId = component.path("componentId").asText("");
            if (componentId.isBlank()) continue;
            if (known.contains(componentId)) continue;
            known.add(componentId);
            var componentFields = fieldsByComponent.getOrDefault(componentId, List.of());
            var definitions = definitionsByComponent.getOrDefault(componentId, List.of());
            // Region-only contract nodes are execution scaffolding. When no
            // field definition or imported value belongs to the node, showing
            // it creates an empty duplicate region in the customer workbench.
            if (definitions.isEmpty() && componentFields.isEmpty()) continue;
            if (componentFields.isEmpty() && !definitions.isEmpty()
                    && definitions.stream().allMatch(item -> item.sourceRange() == null
                    || item.sourceRange().isBlank())) continue;
            result.add(region(componentId, component, definitions, componentFields, definition, sheetNames, templateNames));
        }
        var definitionComponentIds = fieldDefinitions.stream().map(FieldDefinitionView::componentId).toList();
        java.util.stream.Stream.concat(definitionComponentIds.stream(), fields.stream().map(FieldValue::componentId))
                .filter(value -> value != null && !value.isBlank())
                .filter(value -> !known.contains(value)).distinct().forEach(componentId -> {
                    var componentFields = fieldsByComponent.getOrDefault(componentId, List.of());
                    var definitions = definitionsByComponent.getOrDefault(componentId, List.of());
                    var seed = objectMapper.createObjectNode()
                            .put("componentId", componentId)
                            .put("sheetId", !definitions.isEmpty() ? definitions.getFirst().sheetId()
                                    : componentFields.isEmpty() ? "" : componentFields.getFirst().sheetId())
                            .put("structureType", !definitions.isEmpty() ? definitions.getFirst().mappingKind()
                                    : componentFields.isEmpty() ? "SCALAR" : componentFields.getFirst().mappingKind())
                            .put("repeatAxis", !definitions.isEmpty() ? definitions.getFirst().repeatAxis()
                                    : componentFields.isEmpty() ? "" : componentFields.getFirst().repeatAxis());
                    result.add(region(componentId, seed, definitions, componentFields, definition, sheetNames, templateNames));
                });
        if (result.isEmpty() && !fields.isEmpty()) {
            var first = fields.getFirst();
            var seed = objectMapper.createObjectNode().put("componentId", first.sheetId() + ":data")
                    .put("sheetId", first.sheetId()).put("structureType", "SCALAR");
            result.add(region(seed.path("componentId").asText(), seed, fieldDefinitions,
                    fields, definition, sheetNames, templateNames));
        }
        return List.copyOf(result);
    }

    private WorkbookRegion region(String componentId, JsonNode component,
                                  List<FieldDefinitionView> definitions, List<FieldValue> fields,
                                  TemplateDataImportFacade.DataTemplateDefinition definition,
                                  Map<String, String> sheetNames, Map<String, String> templateNames) {
        var sheetId = firstNonBlank(component.path("sheetId").asText(""),
                definitions.isEmpty() ? "" : definitions.getFirst().sheetId(),
                fields.isEmpty() ? "" : fields.getFirst().sheetId());
        var structureType = firstNonBlank(component.path("structureType").asText(""),
                definitions.isEmpty() ? "" : definitions.getFirst().mappingKind(),
                fields.isEmpty() ? "SCALAR" : fields.getFirst().mappingKind());
        var repeatAxis = firstNonBlank(component.path("repeatAxis").asText(""),
                definitions.isEmpty() ? "" : definitions.getFirst().repeatAxis(),
                fields.isEmpty() ? "" : fields.getFirst().repeatAxis());
        var name = regionName(componentId, component, definitions, definition,
                sheetNames.getOrDefault(sheetId, sheetId), structureType, templateNames);
        var groups = definitions.stream().map(FieldDefinitionView::groupPath)
                .filter(value -> value != null && !value.isBlank())
                .distinct().map(group -> new WorkbookFieldGroup(group, group,
                        (int) definitions.stream().filter(item -> group.equals(item.groupPath()))
                                .map(FieldDefinitionView::bindingId).distinct().count())).toList();
        return new WorkbookRegion(componentId, name, structureType, sheetId,
                sheetNames.getOrDefault(sheetId, sheetId), component.path("range").asText(""), repeatAxis,
                definitions.size(),
                fields.stream().map(FieldValue::recordGroupId)
                        .filter(value -> value != null && !value.isBlank()).distinct().count(),
                groups);
    }

    private String regionName(String componentId, JsonNode component, List<FieldDefinitionView> definitions,
                              TemplateDataImportFacade.DataTemplateDefinition definition,
                              String sheetName, String structureType, Map<String, String> templateNames) {
        // A business region name declared by the published template is more
        // authoritative than a coincidental single child field. Otherwise a
        // one-column region such as "操作步骤" or "配方明细" is renamed after
        // its first field and no longer matches the template-side field tree.
        var contractName = "";
        for (var key : List.of("name", "displayName", "groupName", "label", "title")) {
            var value = userLabelPath(component.path(key).asText(""));
            if (!value.isBlank()) {
                contractName = normalizeBusinessRegionName(value);
                break;
            }
        }
        var templateFieldName = templateNames.getOrDefault(componentId, "");
        templateFieldName = normalizeBusinessRegionName(templateFieldName);
        if (isGenericRegionName(contractName) && !definitions.isEmpty()
                && definitions.stream().allMatch(item -> item.displayName() != null
                && item.displayName().matches(".*(?:签名|签字|日期).*"))) {
            return "处理与签字";
        }
        // Prefer a concrete template-side business name over a generic contract
        // bucket, but never let an internal placeholder such as "重复记录区域"
        // replace the published contract's customer-facing name.
        if (!templateFieldName.isBlank() && !isInternalRegionPlaceholder(templateFieldName)
                && (contractName.isBlank() || isGenericRegionName(contractName))) {
            return templateFieldName;
        }
        if (!contractName.isBlank()) return contractName;
        if (!templateFieldName.isBlank() && !isInternalRegionPlaceholder(templateFieldName)) return templateFieldName;
        if (definitions.size() == 1 && isRepeatedStructure(structureType)
                && conciseRegionFieldName(definitions.getFirst().displayName())) {
            var fieldName = userLabelPath(definitions.getFirst().displayName());
            if (!fieldName.isBlank()) return normalizeBusinessRegionName(fieldName);
        }
        if (definition != null) {
            var names = new LinkedHashMap<String, String>();
            definition.fields().forEach(item -> names.put(item.fieldCode(), item.displayName()));
            for (var binding : component.path("bindings")) {
                if (!binding.path("mappingKind").asText("").toUpperCase(Locale.ROOT).contains("REGION")) continue;
                var value = userFieldName(names.get(binding.path("fieldCode").asText("")),
                        binding.path("labelPath").asText(""), binding.path("fieldCode").asText(""));
                if (!"未命名字段".equals(value)) return normalizeBusinessRegionName(value);
            }
        }
        var fieldGroups = definitions.stream().map(FieldDefinitionView::groupPath)
                .filter(value -> value != null && !value.isBlank()).distinct().toList();
        if (fieldGroups.size() == 1) return normalizeBusinessRegionName(fieldGroups.getFirst());
        if (definition != null && isRepeatedStructure(structureType)) {
            var templateName = cleanTemplateName(definition.name());
            if (!templateName.isBlank()) return templateName;
        }
        return structureTypeLabel(structureType);
    }

    private Map<String, String> templateComponentNames(TemplateDataImportFacade.DataTemplateDefinition definition) {
        var result = new LinkedHashMap<String, String>();
        if (definition == null) return result;
        record NamedField(int order, String name) {}
        var byId = new LinkedHashMap<String, NamedField>();
        var byCode = new LinkedHashMap<String, NamedField>();
        int order = 0;
        var fields = definition.schema() == null ? JsonNodeFactory.instance.arrayNode()
                : definition.schema().path("x-jsd-field-model").path("fields");
        for (var field : fields) {
            var name = userLabelPath(field.path("name").asText(""));
            if (name.isBlank()) continue;
            var named = new NamedField(order++, name);
            var id = field.path("fieldId").asText(field.path("id").asText(""));
            var code = field.path("fieldCode").asText("");
            if (!id.isBlank()) byId.putIfAbsent(id, named);
            if (!code.isBlank()) byCode.putIfAbsent(code, named);
        }
        if (definition.mappings() != null) for (var mapping : definition.mappings()) {
            var binding = mapping.path("bindingId").asText("");
            if (result.containsKey(binding)) continue;
            var id = byId.get(mapping.path("fieldId").asText(""));
            var code = byCode.get(mapping.path("fieldCode").asText(""));
            var selected = id == null ? code : code == null || id.order() < code.order() ? id : code;
            result.put(binding, selected == null ? "" : selected.name());
        }
        return result;
    }

    private boolean isRepeatedStructure(String value) {
        var type = value == null ? "" : value.toUpperCase(Locale.ROOT);
        return type.contains("REPEAT") || type.contains("TABLE") || type.contains("ROW")
                || type.contains("COLUMN");
    }

    private String normalizeBusinessRegionName(String value) {
        var normalized = value == null ? "" : value.trim();
        if ("操作程序".equals(normalized)) return "操作步骤";
        return normalized;
    }

    private boolean isGenericRegionName(String value) {
        return Set.of("基本信息", "基础信息", "测试数据", "按行记录", "按列记录", "表单信息", "其他信息")
                .contains(value);
    }

    private boolean isInternalRegionPlaceholder(String value) {
        return Set.of("重复记录区域", "数据区域", "未分区字段", "模型建议结构").contains(value);
    }

    private boolean conciseRegionFieldName(String value) {
        if (value == null) return false;
        var normalized = value.trim();
        return !normalized.isBlank() && normalized.length() <= 12
                && !normalized.contains("/") && !normalized.contains("／");
    }

    private String cleanTemplateName(String value) {
        if (value == null) return "";
        return value.trim().replaceFirst("(?:模板|表单|工作簿)$", "").trim();
    }

    private String structureTypeLabel(String value) {
        var type = value == null ? "" : value.toUpperCase(Locale.ROOT);
        if (type.contains("COLUMN")) return "按列记录";
        if (type.contains("ROW") || type.contains("REPEAT")) return "按行记录";
        if (type.contains("FORM")) return "表单信息";
        return "其他信息";
    }

    private List<WorkbookRecord> workbookRecords(List<WorkbookRegion> regions, List<FieldValue> fields) {
        var result = new ArrayList<WorkbookRecord>();
        var byComponent = new LinkedHashMap<String, LinkedHashMap<String, List<FieldValue>>>();
        for (var field : fields) {
            if (field.recordGroupId() == null || field.recordGroupId().isBlank()) continue;
            byComponent.computeIfAbsent(field.componentId(), key -> new LinkedHashMap<>())
                    .computeIfAbsent(field.recordGroupId(), key -> new ArrayList<>()).add(field);
        }
        for (var region : regions) {
            var grouped = byComponent.getOrDefault(region.regionId(), new LinkedHashMap<>());
            var recordIds = List.copyOf(grouped.keySet());
            for (int index = 0; index < recordIds.size(); index++) {
                var recordId = recordIds.get(index);
                var recordFields = grouped.get(recordId);
                var identity = recordFields.stream().filter(FieldValue::identity)
                        .map(FieldValue::effectiveValue).filter(value -> value != null && !value.isNull())
                        .map(JsonNode::asText).filter(value -> !value.isBlank()).findFirst().orElse("");
                var first = recordFields.isEmpty() ? null : recordFields.getFirst();
                var label = !identity.isBlank() ? identity : recordLabel(region, first, index + 1);
                result.add(new WorkbookRecord(recordId, region.regionId(), label, index + 1,
                        first == null ? null : first.sheetId(), first == null ? null : first.sheetName(),
                        first == null ? null : first.address(),
                        recordFields.stream().anyMatch(FieldValue::excluded)));
            }
        }
        return List.copyOf(result);
    }

    private String recordGroupId(String recordId, String componentId, JsonNode dimensions) {
        if (dimensions != null && dimensions.isObject()) {
            var row = dimensions.path("row").asText("").trim();
            var column = dimensions.path("column").asText("").trim();
            if (!row.isBlank() || !column.isBlank()) return componentId + ":repeat:" + row + ":" + column;
        }
        return recordId;
    }

    private String recordLabel(WorkbookRegion region, FieldValue field, int sequence) {
        if (structureTypeLabel(region.structureType()).equals("表单信息") && region.recordCount() <= 1) {
            return "表单信息";
        }
        if (field != null && field.dimensions() != null && field.dimensions().isObject()) {
            var row = field.dimensions().path("row").asText("").trim();
            var column = field.dimensions().path("column").asText("").trim();
            if (!row.isBlank() && !column.isBlank()) return row + " / " + column;
            if (!row.isBlank()) return row;
            if (!column.isBlank()) return column;
        }
        if (field != null && "COLUMN".equalsIgnoreCase(region.recordAxis())) {
            var recordKey = field.recordKey() == null ? "" : field.recordKey();
            if (!recordKey.matches(".*:column:[0-9]+$") && !recordKey.isBlank()
                    && !recordKey.startsWith("INSTANCE:") && !recordKey.equals(field.recordId())) return recordKey;
        }
        if (field != null && "COLUMN".equalsIgnoreCase(region.recordAxis()) && field.address() != null) {
            var match = java.util.regex.Pattern.compile("^([A-Za-z]+)").matcher(field.address());
            if (match.find()) return "记录列 " + match.group(1).toUpperCase(Locale.ROOT);
        }
        return "第 " + sequence + " 条记录";
    }

    private record Cell(int row, int column) {}

    public record WorkbookSheet(String sheetId, String sheetName, int sheetOrder,
                                boolean selected, String confirmationStatus) {}

    public record WorkbookFieldGroup(String groupId, String name, long fieldCount) {}

    public record WorkbookRegion(String regionId, String name, String structureType,
                                 String sheetId, String sheetName, String range, String recordAxis,
                                 long fieldCount, long recordCount, List<WorkbookFieldGroup> fieldGroups) {}

    public record WorkbookRecord(String recordId, String regionId, String label, int sequence,
                                 String sheetId, String sheetName, String address, boolean excluded) {}

    public record FieldDefinitionView(String componentId, String bindingId, String parentBindingId,
                                      String fieldCode, String displayName, String description,
                                      String labelPath, String mappingKind, String repeatAxis,
                                      String valueType, String unit, boolean required, boolean identity,
                                      String groupPath, String sheetId, String sheetName, String sourceRange) {}

    public record FieldValue(String recordId, String fieldCode, String fieldName, String labelPath,
                             String bindingId, String valuePath, String valueSource, String valueStatus,
                             String valueType, String unit, boolean required, boolean identity,
                             boolean trainingEligible, boolean ragEligible, String sheetId, String sheetName,
                             Integer rowNumber, String address, String sourceLocation,
                             JsonNode rawValue, JsonNode normalizedValue,
                             JsonNode correctedValue, JsonNode effectiveValue, boolean editable,
                             boolean excluded, String exclusionReason, String componentId, String mappingKind,
                             String repeatAxis, String parentBindingId, String groupPath, String recordKey,
                             JsonNode dimensions, String recordGroupId) {}

    public record WorkbookContext(String fileName, String contentType, String sourceFileHash,
                                  String format, JsonNode snapshot, List<WorkbookSheet> sheets,
                                  String selectedSheetId, boolean editable, List<WorkbookRegion> regions,
                                  List<FieldDefinitionView> fieldDefinitions,
                                  List<WorkbookRecord> records, List<FieldValue> fields,
                                  @com.fasterxml.jackson.annotation.JsonIgnore JsonNode templateInstance) {
        @com.fasterxml.jackson.annotation.JsonProperty("fieldResultsSource")
        public String fieldResultsSource() {
            return fields.isEmpty() && fieldDefinitions.isEmpty() && com.jsd.aird.shared.lab.LabWorkbook.supported(snapshot)
                    ?"SNAPSHOT":"STAGED";
        }
    }
}
