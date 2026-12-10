package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.ai.application.AgentSourceAuthorization;
import com.jsd.aird.ai.application.ResearchActivityService;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.platform.web.IsolatedPostgres;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.atLeastOnce;

@EnabledIfEnvironmentVariable(named = "JSD_AIRD_CONSISTENCY_PG_TEST", matches = "true")
class OptimizationResearchBasisPostgresTest {
    @Test void bindsAuthorizedSourcesOnceAndProtectsTaskOwnership() {
        var json = new ObjectMapper();
        var org = UUID.randomUUID();
        var owner = UUID.randomUUID();
        try (var db = new IsolatedPostgres(Map.of("ai.orthogonal_optimization_task", "task",
                "ai.research_activity_context", "activity"))) {
            db.table("task", "id uuid PRIMARY KEY, organization_id uuid, created_by uuid, title text, method text, "
                    + "status text DEFAULT 'DRAFT', definition jsonb, matrix jsonb DEFAULT '[]', observations jsonb DEFAULT '[]', "
                    + "experiment_id uuid, archived boolean DEFAULT false, revision bigint DEFAULT 0, updated_at timestamptz DEFAULT now()");
            db.table("activity", "organization_id uuid, resource_kind text, resource_id uuid, project_id uuid, "
                    + "source_refs_jsonb jsonb, research_basis_jsonb jsonb, created_by uuid, created_at timestamptz DEFAULT now(), "
                    + "PRIMARY KEY (organization_id, resource_kind, resource_id)");
            var sourceAccess = mock(AgentSourceAuthorization.class);
            var activities = new ResearchActivityService(db.jdbc, null, sourceAccess, json, null);
            var tasks = new OptimizationTaskService(db.jdbc, json, mock(AuthorizationService.class), null, activities);
            var metadata = json.createObjectNode();
            var source = metadata.putArray("source_refs").addObject().put("title", "涂层固化资料");
            var basis = metadata.putArray("research_basis").addObject()
                    .put("conclusion", "固化温度影响表面硬度").put("applicability", "配方和厚度一致")
                    .put("project_differences", "原料批次不同");
            basis.set("source_ref", source);
            for (var key : List.of("variables", "conditions", "metrics", "pending_measurements")) basis.putArray(key);

            for (var method : List.of("ORTHOGONAL", "TAGUCHI")) {
                var taskId = UUID.randomUUID();
                db.jdbc.update("INSERT INTO " + db.table("task")
                                + " (id, organization_id, created_by, title, method, definition) VALUES (?,?,?,?,?,?::jsonb)",
                        taskId, org, owner, "固化条件", method,
                        "{\"arrayType\":\"L4\",\"factors\":[],\"target\":{\"name\":\"硬度\",\"unit\":\"\",\"direction\":\"MAXIMIZE\"}}");
                ActorContext.set(new Actor(org, owner, "owner"));
                assertThat(tasks.researchBasis(taskId).isEmpty()).isTrue();
                var saved = db.tx.execute(state -> tasks.bindResearchBasis(taskId, metadata));
                assertThat(saved.path("sourceRefs")).isEqualTo(metadata.path("source_refs"));
                assertThat(saved.path("researchBasis")).isEqualTo(metadata.path("research_basis"));
                var repeated = db.tx.execute(state -> tasks.bindResearchBasis(taskId, metadata));
                assertThat(repeated).isEqualTo(saved);
                var changed = metadata.deepCopy();
                changed.withArray("research_basis").removeAll().add(basis.deepCopy().put("conclusion", "改变结论"));
                assertThatThrownBy(() -> db.tx.execute(state -> tasks.bindResearchBasis(taskId, changed)))
                        .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.errorCode()).isEqualTo(ApiErrorCode.IDEMPOTENCY_CONFLICT));
                ActorContext.set(new Actor(org, UUID.randomUUID(), "other"));
                assertThatThrownBy(() -> tasks.researchBasis(taskId)).isInstanceOfSatisfying(ApiException.class,
                        error -> assertThat(error.errorCode()).isEqualTo(ApiErrorCode.NOT_FOUND));
            }
            verify(sourceAccess, atLeastOnce()).authorize(metadata.path("source_refs"));
        } finally {
            ActorContext.clear();
        }
    }
}
