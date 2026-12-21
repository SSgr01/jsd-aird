package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;

import com.jsd.aird.iam.api.RecordDataScope;
import com.jsd.aird.kb.application.port.KnowledgeRepository.DocumentRow;
import com.jsd.aird.platform.web.IsolatedPostgres;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

@EnabledIfEnvironmentVariable(named = "JSD_AIRD_CONSISTENCY_PG_TEST", matches = "true")
class JdbcKnowledgeDocumentPaginationPostgresTest {
    @Test
    void pagesBeforeEnrichmentAndKeepsSearchAndScopeBeforePagination() {
        try (var db = new IsolatedPostgres(Map.of(
                "kb.document", "document", "kb.document_version", "version", "kb.document_bibliography", "bibliography",
                "kb.document_category", "category", "kb.publication", "publication",
                "kb.document_ai_grant", "ai_grant", "kb.document_review_revision", "review_revision",
                "ops.async_job", "async_job"))) {
            db.table("document", """
                    id uuid PRIMARY KEY, organization_id uuid, title text, status text DEFAULT 'READY', scan_status text,
                    current_version_no int DEFAULT 1, parse_error text, created_at timestamptz DEFAULT now(),
                    updated_at timestamptz, library_scope text DEFAULT 'INTERNAL', category_id uuid,
                    lifecycle_status text DEFAULT 'ACTIVE', current_publication_id uuid, created_by uuid
                    """);
            db.table("version", """
                    id uuid PRIMARY KEY, document_id uuid, version_no int DEFAULT 1, original_name text, content_type text,
                    size_bytes bigint, sha256 text, review_status text DEFAULT 'PUBLISHED', review_revision int DEFAULT 1,
                    UNIQUE (document_id, version_no)
                    """);
            db.table("bibliography", "organization_id uuid, version_id uuid PRIMARY KEY, search_text text");
            db.table("category", "id uuid PRIMARY KEY, name text");
            db.table("publication", "id uuid PRIMARY KEY, status text, publication_no int");
            db.table("ai_grant", "document_id uuid PRIMARY KEY, status text");
            db.table("review_revision", "organization_id uuid, document_version_id uuid, status text, revision_no int");
            db.table("async_job", "organization_id uuid, job_type text, status text, payload_jsonb jsonb");
            db.jdbc.execute("CREATE INDEX ON kb.document (organization_id, updated_at DESC)");
            db.jdbc.execute("CREATE INDEX ON kb.document_review_revision (organization_id, document_version_id, revision_no DESC)");

            var org = UUID.randomUUID();
            var otherOrg = UUID.randomUUID();
            var actor = UUID.randomUUID();
            var category = UUID.randomUUID();
            db.jdbc.update("INSERT INTO kb.document_category VALUES (?, 'Research')", category);
            db.jdbc.update("""
                    INSERT INTO kb.document (id, organization_id, title, updated_at, category_id, current_publication_id)
                    SELECT md5('doc-' || n)::uuid, ?, 'Document ' || n,
                        timestamptz '2026-01-01 00:00+00' + (n-1)/5 * interval '1 second',
                        ?, md5('publication-' || n)::uuid
                    FROM generate_series(1,25000) n
                    """, org, category);
            db.jdbc.update("""
                    INSERT INTO kb.document (id, organization_id, title, updated_at, category_id)
                    VALUES (gen_random_uuid(), ?, 'Foreign record', now(), ?)
                    """, otherOrg, category);
            db.jdbc.execute("""
                    INSERT INTO kb.document_version (id, document_id, original_name)
                    SELECT id, id, title || '.pdf' FROM kb.document
                    """);
            db.jdbc.execute("""
                    INSERT INTO kb.publication
                    SELECT current_publication_id, 'CURRENT', 1 FROM kb.document WHERE current_publication_id IS NOT NULL
                    """);
            db.jdbc.execute("INSERT INTO kb.document_ai_grant SELECT id, 'APPROVED' FROM kb.document");
            db.jdbc.execute("""
                    INSERT INTO kb.document_review_revision
                    SELECT organization_id, id, 'PUBLISHED', 1 FROM kb.document
                    UNION ALL SELECT organization_id, id, 'DRAFT', 2 FROM kb.document
                    """);
            db.jdbc.update("""
                    INSERT INTO kb.document_review_revision
                    SELECT ?, id, 'FAILED', 3 FROM kb.document WHERE title = 'Document 1'
                    """, otherOrg);
            db.jdbc.update("""
                    INSERT INTO kb.document_bibliography
                    SELECT organization_id, id, CASE WHEN title = 'Document 1' THEN 'unique citation'
                                                     ELSE 'Metadata ' || title END
                    FROM kb.document
                    """);
            db.jdbc.execute("ANALYZE kb.document, kb.document_version, kb.document_review_revision, kb.document_bibliography");
            var repo = new JdbcKnowledgeRepository(db.jdbc);

            long started = System.nanoTime();
            var last = repo.listDocuments(org, null, "READY", "INTERNAL", category, "ACTIVE", "PUBLISHED", 1250, 20);
            assertThat(repo.countDocuments(org, null, "READY", "INTERNAL", category, "ACTIVE", "PUBLISHED")).isEqualTo(25000);
            long lastMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
            System.out.println("Knowledge documents=25000 last page and count ms=" + lastMs);

            var expected = db.jdbc.queryForList("""
                    SELECT id FROM kb.document WHERE organization_id = ?
                    ORDER BY updated_at DESC, id LIMIT 20 OFFSET 24980
                    """, UUID.class, org);
            assertThat(last).extracting(DocumentRow::id).containsExactlyElementsOf(expected);
            assertThat(last).allSatisfy(row -> {
                assertThat(row.aiStatus()).isEqualTo("APPROVED");
                assertThat(row.reviewRevisionStatus()).isEqualTo("DRAFT");
                assertThat(row.currentPublicationNo()).isEqualTo(1);
                assertThat(row.categoryName()).isEqualTo("Research");
            });
            var target = last.stream().filter(row -> row.title().equals("Document 1")).findFirst().orElseThrow();
            assertThat(repo.findDocument(org, target.id())).contains(target);
            assertThat(repo.findDocument(otherOrg, target.id())).isEmpty();

            var allowed = Set.of(target.id(), last.stream().filter(row -> !row.id().equals(target.id())).findFirst().orElseThrow().id());
            var scope = new RecordDataScope("SELECTED", actor, Set.of(target.id()));
            var limited = repo.listDocuments(org, "unique citation", "READY", "INTERNAL", category, "ACTIVE", "PUBLISHED", allowed, 1, 1, scope);
            assertThat(limited).isEqualTo(List.of(target));
            assertThat(repo.countDocuments(org, "unique citation", "READY", "INTERNAL", category, "ACTIVE", "PUBLISHED", allowed, scope)).isEqualTo(1);
            assertThat(repo.listDocuments(org, null, null, null, null, null, null, allowed, 2, 1, scope)).isEmpty();

            db.jdbc.update("""
                    INSERT INTO ops.async_job
                    SELECT CASE WHEN title = 'Document 6' THEN ? ELSE organization_id END,
                           CASE WHEN title = 'Document 2' THEN 'KB_TRANSLATE_FILE' ELSE 'KB_TRANSLATE_PDF_PAGE' END,
                           CASE WHEN title = 'Document 3' THEN 'FAILED'
                                WHEN title = 'Document 4' THEN 'RUNNING' ELSE 'SUCCEEDED' END,
                           jsonb_build_object('document', id, 'version', CASE WHEN title = 'Document 5' THEN gen_random_uuid() ELSE id END)
                    FROM kb.document
                    WHERE organization_id = ? AND title IN ('Document 1', 'Document 2', 'Document 3',
                                                            'Document 4', 'Document 5', 'Document 6')
                    """, otherOrg, org);
            // Multiple successful pages in the same document must still count as one document.
            db.jdbc.execute("INSERT INTO ops.async_job SELECT * FROM ops.async_job WHERE status = 'SUCCEEDED' AND job_type = 'KB_TRANSLATE_PDF_PAGE'");
            var allScope = RecordDataScope.all();
            assertThat(repo.countDocuments(org, null, "READY", "INTERNAL", category, "ACTIVE", "PUBLISHED", true, null, allScope)).isEqualTo(2);
            assertThat(repo.countDocuments(org, null, "READY", "INTERNAL", category, "ACTIVE", "PUBLISHED", false, null, allScope)).isEqualTo(24998);
            var firstTranslated = repo.listDocuments(org, null, null, null, null, null, null, true, null, 1, 1, allScope);
            var secondTranslated = repo.listDocuments(org, null, null, null, null, null, null, true, null, 2, 1, allScope);
            assertThat(List.of(firstTranslated.getFirst().title(), secondTranslated.getFirst().title()))
                    .containsExactlyInAnyOrder("Document 1", "Document 2");
            assertThat(repo.listDocuments(org, null, null, null, null, null, null, true, null, 3, 1, allScope)).isEmpty();
            assertThat(repo.countDocuments(org, "unique citation", null, null, null, null, null, true, allowed, scope)).isEqualTo(1);
            assertThat(repo.countDocuments(org, "unique citation", null, null, null, null, null, false, allowed, scope)).isZero();
        }
    }
}
