package com.jsd.aird.ai.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.shared.business.BusinessDataAccess;
import com.jsd.aird.shared.security.Actor;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;

@Component
public class OptimizationBusinessAccess implements BusinessDataAccess {
    private static final String OPTIMIZATION = "AI_EXPERIMENT_OPTIMIZATION";
    private static final String PERMISSION = "ai.experiment.optimize";
    private final AuthorizationService authorization;

    public OptimizationBusinessAccess(AuthorizationService authorization) {
        this.authorization = authorization;
    }

    @Override
    public Set<String> resourceTypes() {
        return Set.of(OPTIMIZATION);
    }

    @Override
    public boolean allowed(Actor actor, String type, UUID id, String operation, JsonNode context) {
        if (!OPTIMIZATION.equals(type)) return false;
        return switch (operation) {
            case "EXECUTE" -> authorization.check(new PermissionCheck(actor.organizationId(),
                    actor.userId(), PERMISSION, OPTIMIZATION, null, "CREATE")).allowed();
            case "READ" -> authorization.check(new PermissionCheck(actor.organizationId(),
                    actor.userId(), PERMISSION, id == null ? OPTIMIZATION : "AI_RESEARCH_RUN", id, "READ")).allowed();
            default -> false;
        };
    }
}
