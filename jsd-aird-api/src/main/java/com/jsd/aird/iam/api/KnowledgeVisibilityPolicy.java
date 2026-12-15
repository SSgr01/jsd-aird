package com.jsd.aird.iam.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.shared.security.Actor;
import java.util.List;
import java.util.UUID;

public interface KnowledgeVisibilityPolicy {
    JsonNode normalizeSourceInfo(Actor actor, JsonNode sourceInfo);
    void requireVisible(Actor actor, UUID documentId);
    Options options(Actor actor);

    record Department(UUID id, String name, UUID parentId) { }
    record Project(UUID id, String name, String projectCode) { }
    record Options(UUID defaultDepartmentId, List<Department> departments, List<Project> projects) { }
}
