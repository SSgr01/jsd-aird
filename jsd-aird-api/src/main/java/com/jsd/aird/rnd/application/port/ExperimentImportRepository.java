package com.jsd.aird.rnd.application.port;

import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.iam.api.RecordDataScope;
import java.util.UUID;
import java.time.Instant;
import java.util.List;
import com.jsd.aird.shared.api.AllowedActions;
import java.util.Optional;

public interface ExperimentImportRepository {
    void create(UUID id, UUID organizationId, UUID fileId, String fileName, String sha256,
                String format, String categoryName, UUID projectId, UUID stageId, UUID taskId,
                String visibility, UUID actorId);
    String lockSource(UUID organizationId, UUID fileId);
    void lockUploadContent(UUID organizationId, String sha256);
    boolean hasUploadContent(UUID organizationId, String sha256);
    Optional<Job> findContentImport(UUID organizationId, UUID fileId);
    void saveOptions(UUID organizationId, UUID id, JsonNode options);
    JsonNode options(UUID organizationId, UUID id);
    void complete(UUID id, UUID experimentId, JsonNode parseResult);
    void fail(UUID id, String errorMessage);
    Optional<Job> find(UUID organizationId, UUID id);
    Optional<UUID> findLatestIdByExperiment(UUID organizationId, UUID experimentId, RecordDataScope scope);
    Optional<Job> findCompletedBySourceHash(UUID organizationId, String sourceSha256);
    int markRetrying(UUID organizationId, UUID id);
    /** Marks an in-flight parse as cancelled so a worker cannot publish its result. */
    int cancel(UUID organizationId, UUID id);
    boolean isParsing(UUID organizationId, UUID id);
    int delete(UUID organizationId, UUID id);
    List<Job> list(UUID organizationId);
    default List<Job> list(UUID organizationId, com.jsd.aird.iam.api.RecordDataScope scope) {
        return list(organizationId);
    }
    /** Free uploads keep their owner in RND and still need an immutable source reference. */
    void linkSourceReference(UUID organizationId, UUID importJobId, UUID experimentId,
                             UUID experimentVersionId, String experimentBoundaryId,
                             String sampleBoundaryId, String logicalSampleKey,
                             List<String> sourceGroupKeys, JsonNode sourceCoordinates,
                             JsonNode recognitionSnapshot, String contentHash, UUID actorId);

    record Job(UUID id, UUID sourceFileId, String sourceFileName, String sourceSha256, String sourceFormat,
               String status, UUID experimentId, String errorMessage, String categoryName,
               UUID projectId, String projectName, UUID stageId, String stageName, UUID taskId,
               String taskName, String visibility, Instant createdAt, int progress, String currentStage,
               List<String> missingImageSheets) {
        public Job(UUID id, UUID sourceFileId, String sourceFileName, String sourceSha256, String sourceFormat,
                   String status, UUID experimentId, String errorMessage, String categoryName, UUID projectId,
                   String projectName, UUID stageId, String stageName, UUID taskId, String taskName,
                   String visibility, Instant createdAt, int progress, String currentStage) {
            this(id, sourceFileId, sourceFileName, sourceSha256, sourceFormat, status, experimentId, errorMessage,
                    categoryName, projectId, projectName, stageId, stageName, taskId, taskName, visibility,
                    createdAt, progress, currentStage, List.of());
        }

        public Job withoutExperimentLink() {
            return new Job(id, sourceFileId, sourceFileName, sourceSha256, sourceFormat, status, null, errorMessage,
                    categoryName, projectId, projectName, stageId, stageName, taskId, taskName, visibility,
                    createdAt, progress, currentStage, missingImageSheets);
        }
        public List<String> getAllowedActions() {
            return AllowedActions.experimentImport(status, experimentId != null);
        }
    }
}
