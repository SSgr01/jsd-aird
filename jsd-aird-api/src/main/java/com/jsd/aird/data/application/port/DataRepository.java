package com.jsd.aird.data.application.port;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.jsd.aird.core.api.ProjectResourceFacade.RelatedProjectView;
import com.jsd.aird.shared.api.PageResponse;
import com.jsd.aird.iam.api.RecordDataScope;

public interface DataRepository {

    void insertJob(NewJob job);

    void enqueueParse(UUID asyncJobId, UUID organizationId, UUID importJobId);
    default void enqueueParse(UUID asyncJobId, UUID organizationId, UUID importJobId, UUID actorId) {
        enqueueParse(asyncJobId, organizationId, importJobId);
    }

    Optional<Job> findJob(UUID organizationId, UUID importJobId);

    PageResponse<Job> listJobs(UUID organizationId, UUID templateVersionId,
                               String status, String keyword, String sourceOwner, int page, int size);
    default PageResponse<Job> listJobs(UUID organizationId, UUID templateVersionId,
                                       String status, String keyword, String sourceOwner, int page, int size,
                                       RecordDataScope scope) {
        return listJobs(organizationId, templateVersionId, status, keyword, sourceOwner, page, size);
    }

    PageResponse<SourceFile> listSourceFiles(UUID organizationId, UUID categoryId, String status,
                                             String keyword, int page, int size);

    default PageResponse<SourceFile> listSourceFiles(UUID organizationId, UUID categoryId, boolean uncategorized,
                                                     String status, String keyword, Set<UUID> allowedImportJobIds,
                                                     int page, int size) {
        if (uncategorized) return new PageResponse<>(List.of(), Math.max(1, page), Math.max(1, size), 0, 0);
        return listSourceFiles(organizationId, categoryId, status, keyword, allowedImportJobIds, page, size);
    }

    default PageResponse<SourceFile> listSourceFiles(UUID organizationId, UUID categoryId, boolean uncategorized,
                                                     String status, String keyword, Set<UUID> allowedImportJobIds,
                                                     int page, int size, RecordDataScope dataScope) {
        return listSourceFiles(organizationId, categoryId, uncategorized, status, keyword,
                allowedImportJobIds, page, size);
    }

    default PageResponse<SourceFile> listSourceFiles(UUID organizationId, UUID categoryId, String status,
                                                     String keyword, Set<UUID> allowedImportJobIds,
                                                     int page, int size) {
        if (allowedImportJobIds != null && allowedImportJobIds.isEmpty()) {
            return new PageResponse<>(List.of(), Math.max(1, page), Math.max(1, size), 0, 0);
        }
        var result = listSourceFiles(organizationId, categoryId, status, keyword, page, size);
        if (allowedImportJobIds == null) return result;
        var items = result.items().stream().filter(item -> allowedImportJobIds.contains(item.importJobId())).toList();
        return new PageResponse<>(items, result.page(), result.size(), items.size(), items.isEmpty() ? 0 : 1);
    }

    int assignSourceCategory(UUID organizationId, UUID importJobId, UUID categoryId);

    Optional<String> findSourceOwner(UUID organizationId, UUID importJobId);

    Optional<Job> findJobForUpdate(UUID organizationId, UUID importJobId);

    default Optional<WorkbookDraft> findWorkbookDraft(UUID organizationId, UUID importJobId) { return Optional.empty(); }
    default void saveWorkbookDraft(UUID organizationId, UUID importJobId, JsonNode snapshot, JsonNode instance, JsonNode operations, UUID actorId) { throw new UnsupportedOperationException("Workbook draft storage is unavailable"); }
    record WorkbookDraft(JsonNode snapshot, JsonNode instance, JsonNode operations) {}
    /** Only an audited commit newer than the saved workbook is eligible. */
    default Optional<JsonNode> importConfirmation(UUID organizationId, UUID importJobId) { return Optional.empty(); }

    int hideExperimentJob(UUID organizationId, UUID importJobId);
    int hideDataCenterJob(UUID organizationId, UUID importJobId);
    void saveAttemptHistory(UUID organizationId, UUID importJobId, String reason, UUID actorId);

    Optional<Job> findCompletedDuplicate(UUID organizationId, String sha256, UUID templateVersionId);

    void lockExperimentUpload(UUID organizationId, String sha256, UUID templateVersionId);
    boolean hasExperimentUpload(UUID organizationId, String sha256, UUID templateVersionId);

    void saveParsed(UUID importJobId, String parserVersion, List<Sheet> sheets, List<Mapping> mappings,
                    List<Row> rows, UUID asyncJobId);

    void clearParsed(UUID organizationId, UUID importJobId);

    Optional<JsonNode> findMappingProfile(UUID organizationId, UUID templateVersionId, String sourceFingerprint);

    void saveMappingProfile(UUID organizationId, UUID templateVersionId, String sourceFingerprint,
                            JsonNode mappings, UUID actorId);

    /** Progress measures source parsing only and remains 100 after parsed data has been saved. */
    void updateJobStatus(UUID organizationId, UUID importJobId, String status, int progress, String stage, String error);

    void updateCompatibility(UUID organizationId, UUID importJobId, String compatibilityStatus);

    void saveCompatibilityReport(UUID organizationId, UUID importJobId, String compatibilityStatus, JsonNode report);

    JsonNode findCompatibilityReport(UUID organizationId, UUID importJobId);

    void saveComponentOverride(UUID organizationId, UUID importJobId, ComponentOverride override);

    List<ComponentOverride> listComponentOverrides(UUID organizationId, UUID importJobId);

    void updateSheet(SheetUpdate update);

    void replaceMappings(UUID organizationId, UUID importJobId, List<Mapping> mappings);

    List<Sheet> listSheets(UUID organizationId, UUID importJobId);

    default List<Sheet> listSheetSummaries(UUID organizationId, UUID importJobId) {
        return listSheets(organizationId, importJobId).stream().map(s -> new Sheet(s.id(), s.sheetId(),
                s.sheetName(), s.sheetOrder(), s.selected(), s.headerRows(), s.dataStartRow(), s.dataEndRow(),
                com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode(), s.confirmationStatus())).toList();
    }

    List<Mapping> listMappings(UUID organizationId, UUID importJobId);

    List<Row> listRows(UUID organizationId, UUID importJobId);

    /** A prepared workbook already contains the original values; only staged overrides need replay. */
    default boolean hasRowOverrides(UUID organizationId, UUID importJobId) {
        return listRows(organizationId,importJobId).stream().anyMatch(row -> row.excluded()
                || row.correctedValues().findValues("correctedValue").size() > 0);
    }

    default List<Row> listRowsForSheet(UUID organizationId, UUID importJobId, String sheetId) {
        return listRows(organizationId,importJobId).stream().filter(row -> sheetId == null || sheetId.equals(row.sheetId())).toList();
    }
    default List<Mapping> listMappingsForSheet(UUID organizationId, UUID importJobId, String sheetId) {
        return listMappings(organizationId,importJobId).stream().filter(mapping -> sheetId == null || sheetId.equals(mapping.sheetId())).toList();
    }


    default void forEachRow(UUID organizationId,UUID importJobId,java.util.function.Consumer<Row> consumer) {
        listRows(organizationId,importJobId).forEach(consumer);
    }

    void replaceValidation(UUID organizationId, UUID importJobId, List<Row> rows, List<Issue> issues, String status);

    List<Issue> listIssues(UUID organizationId, UUID importJobId);

    void resolveIssue(UUID organizationId, UUID issueId, UUID actorId, String status, String reason);

    void correctValue(UUID organizationId, UUID importJobId, UUID recordId, String bindingId,
                      String valuePath, JsonNode correctedValue, UUID actorId, String reason);

    void excludeRow(UUID organizationId, UUID importJobId, UUID recordId, boolean excluded,
                    UUID actorId, String reason);

    CommitResult commit(UUID organizationId, UUID importJobId, UUID actorId, List<CommittedRow> rows);

    record NewJob(UUID id, UUID organizationId, UUID sourceFileId, String sourceSha256, String sourceFileName,
                  String sourceFormat, UUID templateVersionId, UUID categoryId,
                  boolean duplicateOverride, UUID actorId, Integer importContractVersion, String contractHash,
                  String importPurpose, UUID targetExperimentCategoryId, String sourceOwner) {
        public NewJob(UUID id, UUID organizationId, UUID sourceFileId, String sourceSha256, String sourceFileName,
                      String sourceFormat, UUID templateVersionId, UUID categoryId,
                      boolean duplicateOverride, UUID actorId, Integer importContractVersion, String contractHash) {
            this(id, organizationId, sourceFileId, sourceSha256, sourceFileName, sourceFormat, templateVersionId,
                    categoryId, duplicateOverride, actorId, importContractVersion, contractHash,
                    "DATA_ONLY", null, "DATA_CENTER");
        }
        public NewJob(UUID id, UUID organizationId, UUID sourceFileId, String sourceSha256, String sourceFileName,
                      String sourceFormat, UUID templateVersionId, UUID categoryId,
                      boolean duplicateOverride, UUID actorId) {
            this(id, organizationId, sourceFileId, sourceSha256, sourceFileName, sourceFormat, templateVersionId,
                    categoryId, duplicateOverride, actorId, null, null, "DATA_ONLY", null, "DATA_CENTER");
        }
        public NewJob(UUID id, UUID organizationId, UUID sourceFileId, String sourceSha256, String sourceFileName,
                      String sourceFormat, UUID templateVersionId, boolean duplicateOverride,
                      UUID actorId) {
            this(id, organizationId, sourceFileId, sourceSha256, sourceFileName, sourceFormat, templateVersionId,
                    null, duplicateOverride, actorId, null, null, "DATA_ONLY", null, "DATA_CENTER");
        }
    }

    record Job(UUID id, UUID sourceFileId, String sourceSha256, String sourceFileName, String sourceFormat,
               UUID templateVersionId, UUID categoryId, String status, int progress,
               String currentStage, String parserVersion, String errorMessage, Instant createdAt, Instant updatedAt,
               Integer importContractVersion, String contractHash, String compatibilityStatus,
               String importPurpose, UUID targetExperimentCategoryId, List<String> missingImageSheets) {
        public String getRevision() { return com.jsd.aird.shared.json.RevisionToken.of(id, updatedAt, categoryId, status); }
        public Job(UUID id, UUID sourceFileId, String sourceSha256, String sourceFileName, String sourceFormat,
                   UUID templateVersionId, UUID categoryId, String status, int progress,
                   String currentStage, String parserVersion, String errorMessage, Instant createdAt, Instant updatedAt,
                   Integer importContractVersion, String contractHash, String compatibilityStatus,
                   String importPurpose, UUID targetExperimentCategoryId) {
            this(id, sourceFileId, sourceSha256, sourceFileName, sourceFormat, templateVersionId, categoryId,
                    status, progress, currentStage, parserVersion, errorMessage, createdAt, updatedAt,
                    importContractVersion, contractHash, compatibilityStatus, importPurpose, targetExperimentCategoryId, List.of());
        }
        public Job(UUID id, UUID sourceFileId, String sourceSha256, String sourceFileName, String sourceFormat,
                   UUID templateVersionId, UUID categoryId, String status, int progress,
                   String currentStage, String parserVersion, String errorMessage, Instant createdAt, Instant updatedAt,
                   Integer importContractVersion, String contractHash, String compatibilityStatus) {
            this(id, sourceFileId, sourceSha256, sourceFileName, sourceFormat, templateVersionId, categoryId,
                    status, progress, currentStage, parserVersion, errorMessage, createdAt, updatedAt,
                    importContractVersion, contractHash, compatibilityStatus, "DATA_ONLY", null);
        }
        public Job(UUID id, UUID sourceFileId, String sourceSha256, String sourceFileName, String sourceFormat,
                   UUID templateVersionId, UUID categoryId, String status, int progress,
                   String currentStage, String parserVersion, String errorMessage, Instant createdAt, Instant updatedAt) {
            this(id, sourceFileId, sourceSha256, sourceFileName, sourceFormat, templateVersionId,
                     categoryId, status, progress, currentStage, parserVersion, errorMessage, createdAt, updatedAt,
                     null, null, "LEGACY", "DATA_ONLY", null);
        }
        public Job(UUID id, UUID sourceFileId, String sourceSha256, String sourceFileName, String sourceFormat,
                   UUID templateVersionId, String status, int progress, String currentStage,
                   String parserVersion, String errorMessage, Instant createdAt, Instant updatedAt) {
            this(id, sourceFileId, sourceSha256, sourceFileName, sourceFormat, templateVersionId,
                     null, status, progress, currentStage, parserVersion, errorMessage, createdAt, updatedAt,
                     null, null, "LEGACY", "DATA_ONLY", null);
        }
    }

    record Sheet(UUID id, String sheetId, String sheetName, int sheetOrder, boolean selected,
                 List<Integer> headerRows, Integer dataStartRow, Integer dataEndRow, JsonNode structure,
                 String confirmationStatus) {}

    record SheetUpdate(UUID importJobId, String sheetId, boolean selected, List<Integer> headerRows,
                       Integer dataStartRow, Integer dataEndRow, String confirmationStatus) {}

    record Mapping(UUID id, String sheetId, String sourceColumn, String sourceHeader, String fieldCode,
                   String fieldName, String action, String valueType, String sourceUnit, String standardUnit,
                   JsonNode detail, String status) {}

    record Row(UUID id, String sheetId, int rowNumber, JsonNode rawValues, JsonNode normalizedValues,
               JsonNode correctedValues, String status, JsonNode sourceMetadata,
               boolean excluded, String exclusionReason) {
        public Row(UUID id, String sheetId, int rowNumber, JsonNode rawValues, JsonNode normalizedValues,
                   JsonNode correctedValues, String status) {
            this(id, sheetId, rowNumber, rawValues, normalizedValues, correctedValues, status,
                    JsonNodeFactory.instance.objectNode(), false, null);
        }
        public Row(UUID id, String sheetId, int rowNumber, JsonNode rawValues, JsonNode normalizedValues,
                   JsonNode correctedValues, String status, JsonNode sourceMetadata) {
            this(id, sheetId, rowNumber, rawValues, normalizedValues, correctedValues, status,
                    sourceMetadata, false, null);
        }
    }

    record Issue(UUID id, String sheetId, String fieldCode, String severity, String issueType,
                 Integer rowNumber, String column, String address, String message, JsonNode detail, String status) {}

    record ComponentOverride(String componentId, String sheetId, String sourceRange,
                             String reason, UUID actorId, Instant updatedAt) {}

    record CommittedRow(String sheetId, String sheetName, int rowNumber, JsonNode raw, JsonNode normalized, JsonNode corrected,
                        String recordKey, List<Anchor> anchors) {}

    record CommitResult(List<CommittedRecord> records, int rowCount) {}

    record CommittedRecord(UUID recordId, String recordKey, String dataHash) {}

    record Anchor(String fieldCode, String bindingId, String valuePath, String labelPath,
                  String valueSource, String valueStatus, String sheetId, String sheetName,
                  int rowNumber, int columnNumber, String columnName, String address, JsonNode rawValue) {}

    record SourceAnchor(UUID id, UUID recordId, String fieldCode, String bindingId,
                        String valuePath, String labelPath, String valueSource, String valueStatus,
                        UUID fileId, String sheetId, String sheetName, Integer rowNumber,
                        Integer columnNumber, String columnName, String address, JsonNode rawValue) {}

    record SourceFile(UUID importJobId, UUID fileObjectId, String originalName, String sourceFormat,
                      UUID templateVersionId, UUID categoryId, String categoryName, String status,
                      int progress, Instant createdAt, Instant updatedAt,
                      List<RelatedProjectView> relatedProjects, String recognitionMode,
                      String formalStatus, UUID experimentId, UUID experimentVersionId) {
        public String getRevision() { return com.jsd.aird.shared.json.RevisionToken.of(importJobId, updatedAt, categoryId, status); }
        public SourceFile(UUID importJobId, UUID fileObjectId, String originalName, String sourceFormat,
                          UUID templateVersionId, UUID categoryId, String categoryName, String status,
                          int progress, Instant createdAt, Instant updatedAt,
                          List<RelatedProjectView> relatedProjects) {
            this(importJobId, fileObjectId, originalName, sourceFormat, templateVersionId, categoryId,
                    categoryName, status, progress, createdAt, updatedAt, relatedProjects,
                    "TEMPLATE_GUIDED", "NOT_CONFIRMED", null, null);
        }
        public SourceFile(UUID importJobId, UUID fileObjectId, String originalName, String sourceFormat,
                          UUID templateVersionId, UUID categoryId, String categoryName, String status,
                          int progress, Instant createdAt, Instant updatedAt) {
            this(importJobId, fileObjectId, originalName, sourceFormat, templateVersionId, categoryId,
                    categoryName, status, progress, createdAt, updatedAt, List.of(),
                    "TEMPLATE_GUIDED", "NOT_CONFIRMED", null, null);
        }
    }
}
