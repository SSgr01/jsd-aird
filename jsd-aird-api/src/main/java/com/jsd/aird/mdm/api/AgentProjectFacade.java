package com.jsd.aird.mdm.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.mdm.domain.model.ProjectStatus;
import com.jsd.aird.shared.business.BusinessViews;
import java.util.Arrays;
import java.util.Optional;

/** Host-owned, read-only AI projection. No persistence models cross the tool transport. */
public interface AgentProjectFacade {
    static Optional<String> projectStatusCode(String value) {
        return Arrays.stream(ProjectStatus.values()).map(ProjectStatus::name)
                .filter(code -> code.equalsIgnoreCase(value)
                        || ("PAUSED".equals(code) ? "已暂停" : BusinessViews.displayValue(code)).equals(value))
                .findFirst();
    }

    boolean available();
    ObjectNode read(String action, ObjectNode arguments);
    void authorizeSource(JsonNode source);
    void validateSource(JsonNode source, String excerpt);
}
