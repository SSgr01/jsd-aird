package com.jsd.aird.ai.application.port;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public interface FileCatalogRepository {
    List<Match> search(Scope scope);

    record Scope(UUID organizationId, UUID userId, String role, String query, List<String> modules, String fileType, UUID projectId,
                 List<UUID> knowledgeCategories, List<UUID> dataCategories, int candidateLimit) { }

    record Match(UUID fileId, String module, String kind, UUID resourceId, UUID versionId, String title,
                 String originalName, String contentType, long size, String businessNo, UUID projectId,
                 Instant updatedAt, UUID hitId, String snippet, Integer page, String sheet, String cell) { }
}
