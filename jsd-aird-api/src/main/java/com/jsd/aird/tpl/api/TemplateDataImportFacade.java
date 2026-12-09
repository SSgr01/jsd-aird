package com.jsd.aird.tpl.api;

import java.util.List;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;

/** Public template contract used by the data-center module. */
public interface TemplateDataImportFacade {

    List<DataTemplateOption> listPublished(UUID organizationId);

    DataTemplateDefinition getPublished(UUID organizationId, UUID templateVersionId);

    /**
     * Resolves the current published experiment template by stable template code.
     * The returned snapshot is an immutable source copy; callers must clone it
     * before writing an experiment instance.
     */
    PublishedExperimentTemplate getPublishedExperimentTemplate(UUID organizationId, String templateCode);

    /**
     * Resolves the immutable experiment-template version already bound to an
     * import job. Unlike the code-based lookup this must never float to a newer
     * published revision.
     */
    default PublishedExperimentTemplate getExperimentTemplateVersion(UUID organizationId, UUID templateVersionId) {
        var definition = getVersion(organizationId, templateVersionId);
        return getPublishedExperimentTemplate(organizationId, definition.templateCode());
    }

    /** Reads the immutable version bound to an existing import, even when it is no longer the current published version. */
    default DataTemplateDefinition getVersion(UUID organizationId, UUID templateVersionId) {
        return getPublished(organizationId, templateVersionId);
    }

    /**
     * Returns the published template bindings used by data-center extraction.
     * The default keeps existing module implementations source compatible.
     */
    default List<ImportBinding> getPublishedBindings(UUID organizationId, UUID templateVersionId) {
        return List.of();
    }

    default List<ImportBinding> getBindings(UUID organizationId, UUID templateVersionId) {
        return getPublishedBindings(organizationId, templateVersionId);
    }

    ParsedTabularFile parse(UUID organizationId, UUID templateVersionId, UUID fileId);

    default ParsedTabularFile parseSourceTable(java.io.InputStream input, String fileName) {
        throw new UnsupportedOperationException("Source table parsing is unavailable");
    }

    default void prepareExperimentXls(UUID organizationId, UUID fileId) {
        throw new UnsupportedOperationException("Experiment XLS conversion is unavailable");
    }

    /** Resolve added rows/columns against this file without changing the published template. */
    default ImportExecution prepareImport(UUID organizationId, UUID templateVersionId, UUID fileId) {
        return new ImportExecution(getVersion(organizationId,templateVersionId),getBindings(organizationId,templateVersionId),parse(organizationId,templateVersionId,fileId));
    }
    record ImportExecution(DataTemplateDefinition definition,List<ImportBinding> bindings,ParsedTabularFile parsed,JsonNode issues,JsonNode preparedSnapshot) {
        public ImportExecution(DataTemplateDefinition definition,List<ImportBinding> bindings,ParsedTabularFile parsed) {
            this(definition,bindings,parsed,null,null);
        }
        public ImportExecution(DataTemplateDefinition definition,List<ImportBinding> bindings,ParsedTabularFile parsed,JsonNode issues) {
            this(definition,bindings,parsed,issues,null);
        }
    }

    default ImportExecution prepareWorkbookImport(UUID organizationId, UUID templateVersionId, JsonNode snapshot, JsonNode instance) {
        throw new UnsupportedOperationException("Workbook instance extraction is unavailable");
    }

    /** Resolve review metadata without exporting/reparsing rows already staged by the import worker. */
    default ImportExecution prepareWorkbookReview(UUID organizationId, UUID templateVersionId, JsonNode snapshot, JsonNode instance) {
        return prepareWorkbookImport(organizationId, templateVersionId, snapshot, instance);
    }

    /** Read metadata from a laboratory snapshot just prepared by the caller. */
    default ImportExecution describePreparedWorkbook(UUID organizationId, UUID templateVersionId, JsonNode snapshot, JsonNode instance) {
        return prepareWorkbookReview(organizationId, templateVersionId, snapshot, instance);
    }

    /** Refresh reusable field decisions for display; does not compile or extract staged rows. */
    default void refreshPreparedWorkbookReviews(UUID organizationId, UUID templateVersionId, JsonNode snapshot) { }

    FieldRequest requestField(UUID organizationId, UUID templateVersionId, FieldRequestCommand command);

    /**
     * Renders one normalized import record with a published DATA_CENTER template.
     * The implementation owns snapshot loading and workbook generation; callers
     * only see this stable cross-module contract.
     */
    WorkbookExport exportPublishedWorkbook(UUID organizationId, UUID templateVersionId,
                                           JsonNode data, UUID revisionId);

    record DataTemplateOption(
            UUID templateId,
            UUID versionId,
            String templateCode,
            String name,
            String category,
            int versionNo,
            String format,
            int importContractVersion,
            String templateUsage,
            boolean experimentImportReady,
            String recordMode,
            List<String> identityTypes,
            int identityCount
    ) {
        public DataTemplateOption(UUID templateId, UUID versionId, String templateCode, String name,
                                  String category, int versionNo, String format) {
            this(templateId, versionId, templateCode, name, category, versionNo, format,
                    0, "GENERAL_DATA", false, null, List.of(), 0);
        }
    }

    record DataTemplateDefinition(
            UUID templateId,
            UUID versionId,
            String templateCode,
            String name,
            String category,
            int versionNo,
            String format,
            JsonNode schema,
            JsonNode mappings,
            List<FieldDefinition> fields,
            int importContractVersion,
            int layoutStructureVersion,
            String contractHash,
            JsonNode importContract
    ) {
        public DataTemplateDefinition(
                UUID templateId, UUID versionId, String templateCode, String name, String category,
                int versionNo, String format, JsonNode schema, JsonNode mappings, List<FieldDefinition> fields
        ) {
            this(templateId, versionId, templateCode, name, category, versionNo, format, schema, mappings, fields,
                    0, 0, null, null);
        }
    }

    record WorkbookExport(byte[] content, List<ExportWarning> warnings) {
    }

    record PublishedExperimentTemplate(
            UUID templateId,
            UUID versionId,
            String templateCode,
            String name,
            int versionNo,
            String snapshotHash,
            JsonNode snapshot,
            JsonNode mappings,
            JsonNode importContract
    ) {
    }

    record ExportWarning(String code, String bindingId, String dataPath, String message) {
    }

    record FieldDefinition(
            String fieldCode,
            String displayName,
            String dataType,
            String defaultUnit,
            boolean required,
            boolean identity,
            List<String> aliases,
            String dataPath
    ) {
    }

    record ImportBinding(
            String bindingId,
            String fieldCode,
            String dataPath,
            String mappingKind,
            String parentBindingId,
            String repeatAxis,
            int recordHeight,
            int recordWidth,
            int recordStride,
            JsonNode terminationRule,
            JsonNode locator,
            boolean required,
            boolean identity,
            boolean trainingEligible,
            String valueSource,
            String valueType,
            String unit,
            String labelPath,
            List<String> labelPathSegments,
            String trainingRole,
            boolean ragEligible,
            JsonNode experimentField,
            String targetPath
    ) {
        public ImportBinding(
                String bindingId, String fieldCode, String dataPath, String mappingKind,
                String parentBindingId, String repeatAxis, int recordHeight, int recordWidth,
                int recordStride, JsonNode terminationRule, JsonNode locator, boolean required,
                boolean identity, boolean trainingEligible, String valueSource, String valueType, String unit,
                String labelPath, String trainingRole, boolean ragEligible
        ) {
            this(bindingId, fieldCode, dataPath, mappingKind, parentBindingId, repeatAxis,
                    recordHeight, recordWidth, recordStride, terminationRule, locator, required, identity,
                    trainingEligible, valueSource, valueType, unit, labelPath, List.of(), trainingRole, ragEligible,
                    null, null);
        }

        public ImportBinding(
                String bindingId, String fieldCode, String dataPath, String mappingKind,
                String parentBindingId, String repeatAxis, int recordHeight, int recordWidth,
                int recordStride, JsonNode terminationRule, JsonNode locator, boolean required,
                boolean identity, boolean trainingEligible, String valueSource, String valueType, String unit,
                String labelPath, String trainingRole, boolean ragEligible,
                JsonNode experimentField, String targetPath
        ) {
            this(bindingId, fieldCode, dataPath, mappingKind, parentBindingId, repeatAxis,
                    recordHeight, recordWidth, recordStride, terminationRule, locator, required, identity,
                    trainingEligible, valueSource, valueType, unit, labelPath, List.of(), trainingRole,
                    ragEligible, experimentField, targetPath);
        }

        public ImportBinding(
                String bindingId, String fieldCode, String dataPath, String mappingKind,
                String parentBindingId, String repeatAxis, int recordHeight, int recordWidth,
                int recordStride, JsonNode terminationRule, JsonNode locator, boolean required,
                boolean identity, boolean trainingEligible, String valueSource, String valueType, String unit
        ) {
            this(bindingId, fieldCode, dataPath, mappingKind, parentBindingId, repeatAxis,
                    recordHeight, recordWidth, recordStride, terminationRule, locator, required, identity,
                    trainingEligible, valueSource, valueType, unit, null, List.of(),
                    trainingEligible ? "FEATURE" : "EXCLUDE", true, null, null);
        }

        public ImportBinding {
            labelPathSegments = labelPathSegments == null ? List.of() : List.copyOf(labelPathSegments);
        }
    }

    record FieldRequestCommand(String fieldId, String displayName, String valueType,
                               String uiType, String groupCode, String description) {
    }

    record FieldRequest(UUID id, UUID templateVersionId, String displayName, String valueType, String status) {
    }

    record ParsedTabularFile(
            String format,
            String parserVersion,
            List<ParsedSheet> sheets
    ) {
    }

    record ParsedSheet(
            String sheetId,
            String sheetName,
            int sheetOrder,
            int firstRow,
            int lastRow,
            int firstColumn,
            int lastColumn,
            List<Integer> headerCandidates,
            int suggestedHeaderRow,
            int suggestedDataStartRow,
            List<List<String>> rows,
            JsonNode layoutIr,
            String structureFingerprint
    ) {
        public ParsedSheet(
                String sheetId, String sheetName, int sheetOrder, int firstRow, int lastRow,
                int firstColumn, int lastColumn, List<Integer> headerCandidates,
                int suggestedHeaderRow, int suggestedDataStartRow, List<List<String>> rows
        ) {
            this(sheetId, sheetName, sheetOrder, firstRow, lastRow, firstColumn, lastColumn,
                    headerCandidates, suggestedHeaderRow, suggestedDataStartRow, rows, null, null);
        }
    }
}
