package com.jsd.aird.rnd.application.port;

import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.rnd.api.AgentExperimentFacade.Reference;
import com.jsd.aird.rnd.domain.ExperimentModels.*;
import com.jsd.aird.rnd.domain.ExperimentStatus;
import java.time.LocalDate;
import java.time.Instant;
import java.util.*;

public interface ExperimentRepository extends com.jsd.aird.tpl.api.ExperimentTemplateSource {
    @Override default Optional<com.jsd.aird.tpl.api.ExperimentTemplateSource.Snapshot> templateSource(UUID organizationId, UUID experimentId) {
        return detail(organizationId, experimentId).map(d -> new com.jsd.aird.tpl.api.ExperimentTemplateSource.Snapshot(
            new com.jsd.aird.tpl.api.ExperimentTemplateSource.SourceSummary(d.summary().id(), d.summary().experimentNo(), d.summary().title(), d.summary().status() == ExperimentStatus.VOIDED),
            d.editModel(), d.templateSnapshot(), d.templateVersionId(), d.sourceFileId()));
    }

    record Search(String keyword, String status, String sourceType, UUID projectId, UUID stageId, UUID taskId,
                  UUID categoryId, String ownerName, LocalDate dateFrom, LocalDate dateTo, String format, int page, int size,
                  DataScopeFilter scope, boolean uncategorized) {
        public Search(String keyword, String status, String sourceType, UUID projectId, UUID stageId, UUID taskId,
                      UUID categoryId, String ownerName, LocalDate dateFrom, LocalDate dateTo, String format, int page, int size) {
            this(keyword, status, sourceType, projectId, stageId, taskId, categoryId, ownerName, dateFrom, dateTo,
                    format, page, size, DataScopeFilter.all(), false);
        }
        public Search(String keyword, String status, String sourceType, UUID projectId, UUID stageId, UUID taskId,
                      UUID categoryId, String ownerName, LocalDate dateFrom, LocalDate dateTo, int page, int size) {
            this(keyword, status, sourceType, projectId, stageId, taskId, categoryId, ownerName, dateFrom, dateTo, null, page, size);
        }
        public Search withScope(DataScopeFilter value) {
            return new Search(keyword, status, sourceType, projectId, stageId, taskId, categoryId, ownerName,
                    dateFrom, dateTo, format, page, size, value, uncategorized);
        }
        public Search withUncategorized(boolean value) {
            return new Search(keyword, status, sourceType, projectId, stageId, taskId, categoryId, ownerName,
                    dateFrom, dateTo, format, page, size, scope, value);
        }
    }
    default com.jsd.aird.rnd.domain.ExperimentModels.Summary createPrepared(Create command, String templateJson, String modelJson) {
        return create(command);
    }
    record Create(UUID id, UUID organizationId, String experimentNo, String title, UUID categoryId, String categoryName,
                  String sourceType, ExperimentStatus status, UUID projectId, UUID stageId, UUID taskId,
                  UUID ownerId, String ownerName, LocalDate experimentDate, UUID versionId, UUID templateVersionId,
                  String templateHash, JsonNode templateSnapshot, JsonNode editModel, UUID actorId,
                  String actorName) {}
    record Draft(String experimentNo, String title, UUID categoryId, String categoryName, UUID projectId, UUID stageId, UUID taskId,
                 String ownerName, LocalDate experimentDate, UUID templateVersionId, String templateHash,
                 JsonNode templateSnapshot, JsonNode editModel) {}
    record CompletedFactsSearch(Set<UUID> experimentIds, UUID projectId, UUID categoryId,
                                int page, int size, DataScopeFilter scope) {
        public CompletedFactsSearch {
            experimentIds = experimentIds == null ? Set.of() : Set.copyOf(experimentIds);
            scope = scope == null ? DataScopeFilter.all() : scope;
        }
    }
    record CompletedFactsRow(UUID experimentId, UUID experimentVersionId, String experimentNo, String title,
                             String sourceType, UUID projectId, UUID stageId, UUID taskId, UUID categoryId,
                             String categoryName, LocalDate experimentDate, JsonNode editModel) {}
    record DataScopeFilter(String type, UUID actorId, Set<UUID> targetIds) {
        public DataScopeFilter {
            type = type == null || type.isBlank() ? "ALL" : type.toUpperCase(Locale.ROOT);
            targetIds = targetIds == null ? Set.of() : Set.copyOf(targetIds);
        }
        public static DataScopeFilter all() { return new DataScopeFilter("ALL", null, Set.of()); }
    }
    record SourceReference(UUID id, UUID recognitionJobId, UUID confirmedSubmissionId,
                           Integer submissionRevision, UUID currentSubmissionId,
                           Integer currentSubmissionRevision, String sourceOwner,
                           String recognitionMode,
                           UUID sourceFileId, String sourceFileName, String sourceFileSha256,
                           String experimentBoundaryId, String sampleBoundaryId,
                           String logicalSampleKey, List<String> sourceGroupKeys, JsonNode sourceCoordinates,
                           JsonNode recognitionSnapshot, String contentHash,
                           boolean sourceUpdated, Instant createdAt) {}
    List<Summary> search(UUID organizationId, Search search);
    List<Reference> searchReferencesByNumber(UUID organizationId, String prefix, int limit, DataScopeFilter scope);
    List<UUID> readableIds(UUID organizationId, Collection<UUID> ids, DataScopeFilter scope);
    default Optional<JsonNode> initialReviewedImport(UUID organizationId, UUID experimentId) { return Optional.empty(); }
    long count(UUID organizationId, Search search);
    java.util.List<String> searchOwnerNames(UUID organizationId, String keyword, DataScopeFilter scope);
    Optional<Detail> detail(UUID organizationId, UUID id);
    record Registration(Summary summary, UUID currentVersionId) {}
    Optional<Registration> registration(UUID organizationId, UUID id);
    /** Loads an active experiment while serializing against a concurrent delete/edit. */
    Optional<Detail> detailForUpdate(UUID organizationId, UUID id);
    List<SourceReference> sourceReferences(UUID organizationId, UUID experimentId);
    List<CompletedFactsRow> completedFacts(UUID organizationId, CompletedFactsSearch search);
    long countCompletedFacts(UUID organizationId, CompletedFactsSearch search);
    Summary create(Create create);
    Summary copy(UUID organizationId, UUID sourceId, UUID actorId, String actorName);
    Detail saveDraft(UUID organizationId, UUID id, long revision, Draft draft, UUID actorId, String actorName);
    Detail saveReviewDraft(UUID organizationId, UUID id, long revision, Draft draft, UUID actorId, String actorName);
    void delete(UUID organizationId, UUID id, long revision, UUID actorId, String actorName);
    Detail publish(UUID organizationId, UUID id, long revision, UUID actorId, String actorName);
    Detail transition(UUID organizationId, UUID id, long revision, ExperimentStatus target, String comment,
                      UUID actorId, String actorName);
    List<Version> versions(UUID organizationId, UUID id);
    /** Explicit, owner-scoped version read, including the current editable draft. */
    Optional<Version> version(UUID organizationId, UUID id, UUID versionId);
    boolean versionExists(UUID organizationId, UUID id, UUID versionId);
    Optional<Version> agentVersion(UUID organizationId, UUID id, UUID versionId);
    Detail createRevision(UUID organizationId, UUID id, long revision, String reason, UUID actorId, String actorName);
    Detail rollback(UUID organizationId, UUID id, long revision, int targetVersion, String reason, UUID actorId, String actorName);
    JsonNode compare(UUID organizationId, UUID id, int from, int to);
    List<Audit> audits(UUID organizationId, UUID id);
    List<Category> categories(UUID organizationId, boolean includeInactive);
    Category createCategory(UUID organizationId, String code, String name, String description, UUID actorId);
    Category updateCategory(UUID organizationId, UUID id, long revision, String name, String description, UUID actorId);
    Category setCategoryActive(UUID organizationId, UUID id, long revision, boolean active);
    /** 删除分类前先把该分类下的实验迁移到目标分类（null 表示移出分类），返回删除的分类行数。 */
    int deleteCategory(UUID organizationId, UUID id,long expectedVersion, UUID replacementCategoryId);
}
