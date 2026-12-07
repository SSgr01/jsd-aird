package com.jsd.aird.rnd.application;

import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.iam.api.RecordDataScope;
import com.jsd.aird.rnd.api.ExperimentAccessFacade;
import com.jsd.aird.rnd.application.port.ExperimentUploadHistory;
import com.jsd.aird.rnd.application.port.ExperimentUploadHistory.Row;
import com.jsd.aird.shared.api.PageResponse;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import java.util.Objects;
import org.springframework.stereotype.Service;

@Service
public class ExperimentUploadHistoryService {
    private final ExperimentUploadHistory history;
    private final AuthorizationService authorization;
    private final ExperimentAccessFacade experiments;

    public ExperimentUploadHistoryService(ExperimentUploadHistory history, AuthorizationService authorization,
                                          ExperimentAccessFacade experiments) {
        this.history = history;
        this.authorization = authorization;
        this.experiments = experiments;
    }

    public PageResponse<Row> list(String status, String keyword, int page, int size) {
        var actor = ActorContext.required();
        var freeScope = scope(actor, "EXPERIMENT_IMPORT");
        var templateScope = scope(actor, "DATA");
        boolean canViewConversions = authorization.check(permission(actor, "EXPERIMENT")).allowed();
        if (freeScope == null && templateScope == null && !canViewConversions) {
            throw new ApiException(ApiErrorCode.PERMISSION_DENIED, "当前用户没有实验上传查看权限");
        }
        var result = history.list(actor.organizationId(), actor.userId(), freeScope, templateScope,
                canViewConversions, status, keyword, Math.max(1, page), Math.min(100, Math.max(1, size)));
        var ids = result.items().stream().map(Row::experimentId).filter(Objects::nonNull).toList();
        if (ids.isEmpty()) return result;
        var readable = experiments.readableIds(ids);
        return new PageResponse<>(result.items().stream()
                .map(row -> row.experimentId() == null || readable.contains(row.experimentId())
                        ? row : row.withoutExperimentLink()).toList(),
                result.page(), result.size(), result.total(), result.totalPages());
    }

    private RecordDataScope scope(Actor actor, String resourceType) {
        var resolved = authorization.resolveScope(permission(actor, resourceType));
        return resolved.allowed() ? new RecordDataScope(resolved.scopeType(), actor.userId(), resolved.targetIds()) : null;
    }

    private static PermissionCheck permission(Actor actor, String resourceType) {
        return new PermissionCheck(actor.organizationId(), actor.userId(), "eln.upload.view", resourceType, null, "READ");
    }
}
