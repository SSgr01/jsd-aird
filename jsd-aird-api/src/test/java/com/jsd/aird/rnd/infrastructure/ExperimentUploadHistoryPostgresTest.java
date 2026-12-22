package com.jsd.aird.rnd.infrastructure;

import com.jsd.aird.iam.api.RecordDataScope;
import com.jsd.aird.platform.web.IsolatedPostgres;
import com.jsd.aird.rnd.application.port.ExperimentUploadHistory.Row;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

import static org.assertj.core.api.Assertions.assertThat;

@EnabledIfEnvironmentVariable(named = "JSD_AIRD_DATASOURCE_URL", matches = "jdbc:postgresql://(localhost|127\\.0\\.0\\.1)(:\\d+)?/.*")
class ExperimentUploadHistoryPostgresTest {
    @Test
    void pagesAndFiltersAllThreeImportTypesAcross824Records() {
        try (var db = new IsolatedPostgres(Map.of("rnd.experiment_import_job", "free",
                "data.import_job", "template", "data.experiment_conversion", "conversion", "ops.async_job", "worker"))) {
            db.table("free", """
                    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, created_by uuid,
                    source_file_name text, created_at timestamptz, source_format text,
                    experiment_id uuid, error_message text, status text
                    """);
            db.table("template", """
                    id uuid PRIMARY KEY, organization_id uuid, created_by uuid, source_file_name text,
                    created_at timestamptz DEFAULT now(), status text, error_message text, progress int DEFAULT 100,
                    current_stage text, updated_at timestamptz DEFAULT now(), category_id uuid,
                    source_owner text DEFAULT 'EXPERIMENT', import_purpose text DEFAULT 'EXPERIMENT_DRAFT', hidden_at timestamptz
                    """);
            db.table("conversion", """
                    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, owner_id uuid, source_name text,
                    status text, error_message text, created_at timestamptz DEFAULT now(), batch_id uuid, import_job_id uuid
                    """);
            db.table("worker", """
                    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, idempotency_key text,
                    status text, last_error text, progress int, current_stage text, created_at timestamptz DEFAULT now()
                    """);
            var organization = UUID.randomUUID();
            var actor = UUID.randomUUID();
            db.jdbc.update("""
                    INSERT INTO rnd.experiment_import_job (organization_id,created_by,source_file_name,created_at,source_format,status)
                    SELECT ?, ?, 'Workbook ' || i || '.xls', now() - make_interval(secs => i), 'XLS', 'COMPLETED'
                    FROM generate_series(1,820) i
                    """, organization, actor);
            var stalled = db.jdbc.queryForObject("""
                    UPDATE rnd.experiment_import_job SET status='PARSING' WHERE source_file_name='Workbook 200.xls' RETURNING id
                    """, UUID.class);
            db.jdbc.update("""
                    INSERT INTO ops.async_job (organization_id,idempotency_key,status,last_error,progress,current_stage)
                    VALUES (?,?, 'RUNNING',NULL,35,'READING_STRUCTURE'), (?,?, 'FAILED','Parse failed',35,'READING_STRUCTURE')
                    """, organization, "experiment-import:" + stalled, organization, "experiment-import-retry:" + stalled + ":1");
            var linked = UUID.randomUUID();
            db.jdbc.update("""
                    INSERT INTO data.import_job (id,organization_id,created_by,source_file_name,status)
                    VALUES (?,?,?,'Converted.xlsx','COMPLETED'), (?,?,?,'Template.xlsx','WAITING_CONFIRM'),
                           (?,?,?,'Pending.xlsx','QUEUED'), (?,?,?,'Other organization.xlsx','COMPLETED')
                    """, linked, organization, actor, UUID.randomUUID(), organization, actor,
                    UUID.randomUUID(), organization, actor, UUID.randomUUID(), UUID.randomUUID(), actor);
            db.jdbc.update("""
                    INSERT INTO data.experiment_conversion (organization_id,owner_id,source_name,status,import_job_id)
                    VALUES (?,?, 'Original.xlsx','WAITING_REVIEW',?), (?,?, 'Start failed.xlsx','START_FAILED', NULL),
                           (?,?, 'Other owner.xlsx','QUEUED', NULL)
                    """, organization, actor, linked, organization, actor, organization, UUID.randomUUID());

            var history = new JdbcExperimentUploadHistory(db.jdbc);
            var scope = new RecordDataScope("SELF", actor, Set.of());
            long started = System.nanoTime();
            var first = history.list(organization, actor, scope, scope, true, "ALL", "", 1, 8);
            var second = history.list(organization, actor, scope, scope, true, "ALL", "", 2, 8);
            var last = history.list(organization, actor, scope, scope, true, "ALL", "", 103, 8);
            System.out.printf("Upload history with 824 rows, three page reads in %.1f ms%n",
                    (System.nanoTime() - started) / 1_000_000.0);
            assertThat(first.total()).isEqualTo(824);
            assertThat(first.totalPages()).isEqualTo(103);
            assertThat(first.items()).hasSize(8).extracting(Row::sourceFileName)
                    .contains("Original.xlsx", "Template.xlsx", "Pending.xlsx", "Start failed.xlsx")
                    .doesNotContain("Converted.xlsx", "Other owner.xlsx", "Other organization.xlsx");
            assertThat(first.items()).filteredOn(row -> row.kind().equals("CONVERSION") && row.importJobId() != null)
                    .singleElement().extracting(Row::linkedStatus).isEqualTo("COMPLETED");
            assertThat(first.items()).allSatisfy(row -> assertThat(row.createdBy()).isEqualTo(actor));
            assertThat(second.items()).hasSize(8).doesNotContainAnyElementsOf(first.items());
            assertThat(last.items()).hasSize(8).last().extracting(Row::sourceFileName).isEqualTo("Workbook 820.xls");
            assertThat(history.list(organization, actor, scope, scope, true, "FAILED", "workbook 200", 1, 8).items())
                    .singleElement().satisfies(row -> {
                        assertThat(row.status()).isEqualTo("FAILED");
                        assertThat(row.errorMessage()).isEqualTo("Parse failed");
                    });
            assertThat(history.list(organization, actor, scope, scope, true, "WAITING_MAPPING", "", 1, 8).items())
                    .singleElement().extracting(Row::sourceFileName).isEqualTo("Template.xlsx");
            assertThat(history.list(organization, actor, null, scope, false, "ALL", "", 1, 8).total()).isEqualTo(3);
        }
    }
}
