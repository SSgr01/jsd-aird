package com.jsd.aird.kb.application.port;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import com.fasterxml.jackson.databind.JsonNode;

public interface KnowledgeUploadTaskRepository {

    UploadTaskRow create(UUID id, UUID organizationId, UUID actorId, String fileName, long size, JsonNode uploadContext);

    List<UploadTaskRow> list(UUID organizationId, int limit);

    UploadTaskPage page(UUID organizationId, UploadTaskFilter filter, int page, int size);

    Optional<UploadTaskRow> find(UUID organizationId, UUID id);

    List<UploadTaskState> states(UUID organizationId, List<UUID> ids);

    void heartbeat(UUID organizationId, UUID actorId, List<UUID> ids);

    int expireInterrupted(int limit);

    Optional<UploadTaskRow> lockForSubmission(UUID organizationId, UUID actorId, UUID id, UUID fileId);

    Optional<UploadTaskRow> update(UUID organizationId, UUID actorId, UUID id, String status, int progress,
                                   UUID sourceFileId, JsonNode uploadContext, UUID documentId,
                                   UUID documentVersionId, String message);

    boolean delete(UUID organizationId, UUID actorId, UUID id);

    enum UploadTaskFilter { ALL, PROCESSING, COMPLETED, FAILED }

    record UploadTaskCounts(long all, long processing, long completed, long failed) {
        public long total(UploadTaskFilter filter) {
            return switch (filter) {
                case ALL -> all;
                case PROCESSING -> processing;
                case COMPLETED -> completed;
                case FAILED -> failed;
            };
        }
    }

    record UploadTaskPage(List<UploadTaskRow> items, UploadTaskCounts counts) { }

    record UploadTaskState(UUID id, String status, int progress, UUID sourceFileId, UUID documentId,
                           UUID documentVersionId, String message, Instant updatedAt) { }

    record UploadTaskRow(UUID id, UUID actorId, String fileName, long size, String status, int progress,
                         UUID sourceFileId, JsonNode uploadContext, UUID documentId,
                         UUID documentVersionId, String message,
                         Instant createdAt, Instant updatedAt) { }
}
