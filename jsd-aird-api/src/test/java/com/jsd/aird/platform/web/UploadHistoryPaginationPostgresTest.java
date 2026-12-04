package com.jsd.aird.platform.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.iam.api.RecordDataScope;
import com.jsd.aird.spc.infrastructure.JdbcSpectrumRepository;
import com.jsd.aird.tpl.infrastructure.JdbcTemplateImportRepository;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

import static org.assertj.core.api.Assertions.assertThat;

@EnabledIfEnvironmentVariable(named = "JSD_AIRD_CONSISTENCY_PG_TEST", matches = "true")
class UploadHistoryPaginationPostgresTest {
    @Test
    void searchesOldTemplateFilesByDisplayedOriginalNameWithinScope() {
        try (var db = new IsolatedPostgres(Map.of(
                "tpl.template_import_job", "imports", "ops.async_job", "jobs", "ops.file_object", "files",
                "tpl.template_version", "versions", "tpl.template_category", "categories",
                "tpl.recognition_run", "runs", "tpl.recognition_suggestion", "suggestions",
                "tpl.template_quality_issue", "issues", "spc.chart_upload_attempt", "attempts"))) {
            db.table("imports", """
                    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, created_by uuid,
                    async_job_id uuid, source_file_id uuid, original_source_file_id uuid, format text DEFAULT 'XLSX',
                    structure_summary_jsonb jsonb, generated_template_version_id uuid, category_id uuid,
                    source_sha256 text, duplicate_override boolean, duplicate_source_job_id uuid,
                    operation_source text DEFAULT 'TEMPLATE_UPLOAD_PAGE', hidden_at timestamptz,
                    created_at timestamptz DEFAULT now()
                    """);
            db.table("jobs", """
                    id uuid PRIMARY KEY, status text, progress int, current_stage text,
                    result_jsonb jsonb, last_error text, started_at timestamptz, updated_at timestamptz
                    """);
            db.table("files", "id uuid PRIMARY KEY, original_name text");
            db.table("versions", "id uuid PRIMARY KEY, workspace_hash text");
            db.table("categories", "id uuid PRIMARY KEY, name text");
            db.table("runs", "id uuid PRIMARY KEY, import_job_id uuid, status text, run_reason text, created_at timestamptz");
            db.table("suggestions", """
                    id uuid PRIMARY KEY, import_job_id uuid, recognition_run_id uuid,
                    decision text, suggestion_type text, payload_jsonb jsonb
                    """);
            db.table("issues", "import_job_id uuid, recognition_run_id uuid, status text");
            createSpectrumTable(db);
            var org = UUID.randomUUID();
            var actor = UUID.randomUUID();
            var parsed = UUID.randomUUID();
            var running = UUID.randomUUID();
            var normalized = UUID.randomUUID();
            var original = UUID.randomUUID();
            var snapshot = UUID.randomUUID();
            db.jdbc.update("INSERT INTO ops.async_job (id, status) VALUES (?, 'SUCCEEDED'), (?, 'RUNNING')", parsed, running);
            db.jdbc.update("INSERT INTO ops.file_object VALUES (?, 'normalized.xlsx'), (?, 'Archive 100%.XLS'), (?, 'xlsx-univer-snapshot.json')",
                    normalized, original, snapshot);
            db.jdbc.update("""
                    INSERT INTO tpl.template_import_job (organization_id, created_by, async_job_id, source_file_id)
                    SELECT ?, ?, ?, ? FROM generate_series(1, 824)
                    """, org, actor, parsed, normalized);
            db.jdbc.update("""
                    INSERT INTO tpl.template_import_job
                    (organization_id, created_by, async_job_id, source_file_id, original_source_file_id,
                     created_at, hidden_at, operation_source)
                    VALUES (?, ?, ?, ?, ?, now() - interval '1 day', NULL, 'TEMPLATE_UPLOAD_PAGE'),
                           (?, ?, ?, ?, NULL, now(), NULL, 'TEMPLATE_UPLOAD_PAGE'),
                           (?, ?, ?, ?, ?, now(), now(), 'TEMPLATE_UPLOAD_PAGE'),
                           (?, ?, ?, ?, ?, now(), NULL, 'EXPERIMENT_UPLOAD'),
                           (?, ?, ?, ?, ?, now(), NULL, 'TEMPLATE_UPLOAD_PAGE'),
                           (?, ?, ?, ?, ?, now(), NULL, 'TEMPLATE_UPLOAD_PAGE')
                    """, org, actor, running, normalized, original, org, actor, parsed, snapshot,
                    org, actor, running, normalized, original, org, actor, running, normalized, original,
                    org, UUID.randomUUID(), running, normalized, original,
                    UUID.randomUUID(), actor, running, normalized, original);

            var repository = new JdbcTemplateImportRepository(db.jdbc, new ObjectMapper());
            var scope = new RecordDataScope("SELF", actor, Set.of());
            var first = repository.page(org, scope, "ALL", "", 1, 8);
            var last = repository.page(org, scope, "ALL", "", 104, 8);
            assertThat(first.total()).isEqualTo(825);
            assertThat(first.items()).hasSize(8);
            assertThat(last.items()).singleElement().satisfies(job ->
                    assertThat(job.sourceFileName()).isEqualTo("Archive 100%.XLS"));
            assertThat(repository.page(org, scope, "PROCESSING", "archive 100%", 1, 8).items())
                    .containsExactlyElementsOf(last.items());
            assertThat(repository.page(org, scope, "PARSED", "archive", 1, 8).total()).isZero();
        }
    }

    @Test
    void pagesAndSearchesSpectrumAttemptsWithRequestIdScope() {
        try (var db = new IsolatedPostgres(Map.of("spc.chart_upload_attempt", "attempts"))) {
            createSpectrumTable(db);
            var org = UUID.randomUUID();
            var actor = UUID.randomUUID();
            var other = UUID.randomUUID();
            var selected = UUID.randomUUID();
            db.jdbc.update("""
                    INSERT INTO spc.chart_upload_attempt (organization_id, created_by, original_name, status)
                    SELECT ?, ?, 'Chart ' || n, 'SUCCEEDED' FROM generate_series(1, 824) n
                    """, org, actor);
            db.jdbc.update("""
                    INSERT INTO spc.chart_upload_attempt
                    (request_id, organization_id, created_by, original_name, status, created_at, hidden_at)
                    VALUES (?, ?, ?, 'Archive 100%.PDF', 'FAILED', now() - interval '1 day', NULL),
                           (gen_random_uuid(), ?, ?, 'Archive 100%.PDF', 'FAILED', now(), now()),
                           (gen_random_uuid(), ?, ?, 'Archive 100%.PDF', 'FAILED', now(), NULL)
                    """, selected, org, other, org, actor, UUID.randomUUID(), actor);

            var repository = new JdbcSpectrumRepository(db.jdbc);
            var first = repository.pageUploadAttempts(org, RecordDataScope.all(), "ALL", "", 1, 8);
            var last = repository.pageUploadAttempts(org, RecordDataScope.all(), "ALL", "", 104, 8);
            assertThat(first.total()).isEqualTo(825);
            assertThat(first.items()).hasSize(8);
            assertThat(last.items()).singleElement().satisfies(row -> assertThat(row.requestId()).isEqualTo(selected));
            var scoped = new RecordDataScope("SELECTED", actor, Set.of(selected));
            assertThat(repository.pageUploadAttempts(org, scoped, "FAILED", "archive 100%", 1, 8).items())
                    .containsExactlyElementsOf(last.items());
            assertThat(repository.pageUploadAttempts(org, new RecordDataScope("SELF", actor, Set.of()),
                    "FAILED", "archive", 1, 8).total()).isZero();
        }
    }

    private void createSpectrumTable(IsolatedPostgres db) {
        db.table("attempts", """
                id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid DEFAULT gen_random_uuid(),
                organization_id uuid, created_by uuid, category_id uuid, chart_id uuid,
                original_name text, file_object_id uuid, size_bytes bigint, status text, error_code text,
                error_message text, upload_context_jsonb jsonb, parent_request_id uuid,
                created_at timestamptz DEFAULT now(), hidden_at timestamptz
                """);
    }
}
