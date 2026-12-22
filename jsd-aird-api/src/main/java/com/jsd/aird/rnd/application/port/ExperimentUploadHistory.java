package com.jsd.aird.rnd.application.port;

import com.jsd.aird.iam.api.RecordDataScope;
import com.jsd.aird.shared.api.PageResponse;
import java.time.Instant;
import java.util.UUID;

public interface ExperimentUploadHistory {
    PageResponse<Row> list(UUID organization, UUID actor, RecordDataScope freeScope, RecordDataScope templateScope,
                           boolean canViewConversions, String status, String keyword, int page, int size);

    record Row(String kind, UUID id, String sourceFileName, Instant createdAt, String status, String errorMessage,
               int progress, String currentStage, String sourceFormat, UUID experimentId, String revision,
               UUID batchId, UUID importJobId, String linkedStatus, String linkedError, UUID createdBy) {
        public Row withoutExperimentLink() {
            return new Row(kind, id, sourceFileName, createdAt, status, errorMessage, progress, currentStage,
                    sourceFormat, null, revision, batchId, importJobId, linkedStatus, linkedError, createdBy);
        }
    }
}
