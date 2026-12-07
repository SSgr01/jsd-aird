package com.jsd.aird.rnd.infrastructure;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.iam.api.PermissionDecision;
import com.jsd.aird.platform.web.IsolatedPostgres;
import com.jsd.aird.rnd.application.ExperimentImportService;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@EnabledIfEnvironmentVariable(named = "JSD_AIRD_DATASOURCE_URL", matches = "jdbc:postgresql://(localhost|127\\.0\\.0\\.1)(:\\d+)?/.*")
class ExperimentImportLookupPostgresTest {
    @Test
    void looksUpOnlyTheLinkedImportWithinBothReadScopes() {
        try (var db = new IsolatedPostgres(Map.of(
                "rnd.experiment_import_job", "imports", "ops.async_job", "worker",
                "ops.experiment_workbook_image", "images",
                "mdm.project_stage", "stages", "mdm.project_task", "tasks", "mdm.project", "projects"))) {
            db.table("imports", """
                    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, created_by uuid,
                    source_file_id uuid, source_file_name text, source_sha256 text, source_format text,
                    status text, experiment_id uuid, error_message text, category_name text,
                    project_id uuid, stage_id uuid, task_id uuid, visibility text,
                    created_at timestamptz DEFAULT now(), parse_result_jsonb jsonb DEFAULT '{}'::jsonb
                    """);
            for (var table : List.of("projects", "stages", "tasks")) db.table(table, "id uuid PRIMARY KEY, name text");
            db.table("images", "organization_id uuid, source_file_id uuid, image_name text");
            db.table("worker", "organization_id uuid, idempotency_key varchar(160), created_at timestamptz");
            var org = UUID.randomUUID();
            var user = UUID.randomUUID();
            var experiment = UUID.randomUUID();
            var otherExperiment = UUID.randomUUID();
            var job = UUID.randomUUID();
            var file = UUID.randomUUID();
            // These unrelated snapshots must never reach the image extraction in a point lookup.
            db.jdbc.update("""
                    INSERT INTO rnd.experiment_import_job (organization_id,created_by,status,parse_result_jsonb)
                    SELECT ?,?, 'COMPLETED', '{"custom":{"missingWorkbookImages":{}}}'::jsonb
                    FROM generate_series(1,824)
                    """, org, user);
            db.jdbc.update("""
                    INSERT INTO rnd.experiment_import_job
                        (id,organization_id,created_by,status,experiment_id,source_file_id,created_at)
                    VALUES (?,?,?,'COMPLETED',?,?,now() - interval '1 day'),
                           (gen_random_uuid(),?,?,'COMPLETED',?,NULL,now()),
                           (gen_random_uuid(),?,?,'CANCELLED',?,NULL,now()),
                           (gen_random_uuid(),?,?,'COMPLETED',?,NULL,now()),
                           (gen_random_uuid(),?,?,'COMPLETED',?,NULL,now())
                    """, job, org, user, experiment, file, org, UUID.randomUUID(), experiment,
                    org, user, experiment, UUID.randomUUID(), user, experiment, org, user, otherExperiment);

            var json = new ObjectMapper();
            var repository = new JdbcExperimentImportRepository(db.jdbc, json);
            var service = new ExperimentImportService(repository, null, null, List.of(), List.of(), null, json, null, null, null);
            service.setAuthorization(check -> new PermissionDecision(true, check.permissionCode(), "ALLOW", "SELF", "TEST"));
            service.setExperimentAccess(ids -> Set.of(experiment));
            ActorContext.set(new Actor(org, user, "tester"));
            try {
                assertThat(service.findJobIdForExperiment(experiment)).isEqualTo(job);
                assertThat(service.get(job).sourceFileId()).isEqualTo(file);
                assertThat(service.get(job).progress()).isEqualTo(100);
                assertThat(repository.find(UUID.randomUUID(), job)).isEmpty();
                assertThatThrownBy(() -> service.findJobIdForExperiment(otherExperiment))
                        .isInstanceOfSatisfying(ApiException.class, error ->
                                assertThat(error.errorCode()).isEqualTo(ApiErrorCode.NOT_FOUND));
            } finally {
                ActorContext.clear();
            }
        }
    }
}
