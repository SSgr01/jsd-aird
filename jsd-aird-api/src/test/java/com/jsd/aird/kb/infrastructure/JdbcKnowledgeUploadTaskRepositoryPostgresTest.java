package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.kb.application.port.KnowledgeUploadTaskRepository.UploadTaskCounts;
import com.jsd.aird.kb.application.port.KnowledgeUploadTaskRepository.UploadTaskFilter;
import com.jsd.aird.kb.application.port.KnowledgeUploadTaskRepository.UploadTaskRow;
import com.jsd.aird.kb.application.port.KnowledgeUploadTaskRepository.UploadTaskState;
import com.jsd.aird.platform.web.IsolatedPostgres;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@EnabledIfEnvironmentVariable(named = "JSD_AIRD_CONSISTENCY_PG_TEST", matches = "true")
class JdbcKnowledgeUploadTaskRepositoryPostgresTest {

    @Test
    void pagesAndFiltersAllVisibleHistoryIncludingOlderUntrackedVersions() {
        try (var database = database()) {
            createTables(database);
            var repository = new JdbcKnowledgeUploadTaskRepository(database.jdbc, new ObjectMapper());
            var organizationId = UUID.randomUUID();
            var otherOrganizationId = UUID.randomUUID();
            var actorId = UUID.randomUUID();
            var documentId = UUID.randomUUID();
            var versionId = UUID.randomUUID();
            var hiddenVersionId = UUID.randomUUID();
            var duplicateTaskId = UUID.randomUUID();

            database.jdbc.update("""
                    INSERT INTO kb.upload_task (id, organization_id, actor_id, file_name, status)
                    SELECT gen_random_uuid(), ?, ?, 'tracked-' || n, 'COMPLETED'
                      FROM generate_series(1, 821) n
                    """, organizationId, actorId);
            database.jdbc.update("INSERT INTO kb.document (id, organization_id) VALUES (?, ?)", documentId, organizationId);
            database.jdbc.update("""
                    INSERT INTO kb.document_version (id, document_id, original_name, status, created_at, updated_at)
                    VALUES (?, ?, 'older.pdf', 'PENDING_PROVIDER', now() - interval '1 day', now()),
                           (?, ?, 'hidden.pdf', 'READY', now(), now())
                    """, versionId, documentId, hiddenVersionId, documentId);
            database.jdbc.update("""
                    INSERT INTO kb.upload_task (id, organization_id, actor_id, file_name, status, document_version_id, hidden_at)
                    VALUES (gen_random_uuid(), ?, ?, 'hidden.pdf', 'COMPLETED', ?, now()),
                           (?, ?, ?, 'duplicate.pdf', 'DUPLICATE', NULL, NULL),
                           (gen_random_uuid(), ?, ?, 'foreign.pdf', 'COMPLETED', NULL, NULL)
                    """, organizationId, actorId, hiddenVersionId, duplicateTaskId, organizationId, actorId,
                    otherOrganizationId, actorId);

            var first = repository.page(organizationId, UploadTaskFilter.ALL, 1, 100);
            var last = repository.page(organizationId, UploadTaskFilter.ALL, 9, 100);
            assertThat(first.items()).hasSize(100);
            assertThat(last.items()).extracting(UploadTaskRow::id).hasSize(23)
                    .doesNotContainAnyElementsOf(first.items().stream().map(UploadTaskRow::id).toList())
                    .last().isEqualTo(versionId);
            assertThat(last.counts()).isEqualTo(new UploadTaskCounts(823, 0, 821, 2));
            var failed = repository.page(organizationId, UploadTaskFilter.FAILED, 2, 1);
            assertThat(failed.items()).extracting(UploadTaskRow::id).containsExactly(versionId);
            assertThat(failed.counts()).isEqualTo(last.counts());
            assertThat(repository.states(organizationId, List.of(versionId, duplicateTaskId, hiddenVersionId)))
                    .extracting(UploadTaskState::id).containsExactlyInAnyOrder(versionId, duplicateTaskId);
            assertThat(repository.states(otherOrganizationId, List.of(versionId, duplicateTaskId))).isEmpty();
            var empty = repository.page(organizationId, UploadTaskFilter.PROCESSING, 1, 20);
            assertThat(empty.items()).isEmpty();
            assertThat(empty.counts()).isEqualTo(last.counts());

            assertThat(repository.delete(organizationId, actorId, duplicateTaskId)).isTrue();
            var removedPage = repository.page(organizationId, UploadTaskFilter.FAILED, 2, 1);
            assertThat(removedPage.items()).isEmpty();
            assertThat(removedPage.counts().failed()).isEqualTo(1);
        }
    }

    @Test
    void reportsThePublicationAndReviewOfEachUploadedVersion() {
        try (var database = database()) {
            createTables(database);
            var repository = new JdbcKnowledgeUploadTaskRepository(database.jdbc, new ObjectMapper());
            var org = UUID.randomUUID();
            var actor = UUID.randomUUID();
            var document = UUID.randomUUID();
            var publication = UUID.randomUUID();
            var published = UUID.randomUUID();
            var building = UUID.randomUUID();
            var failed = UUID.randomUUID();
            var pending = UUID.randomUUID();
            var old = UUID.randomUUID();
            var rejected = UUID.randomUUID();
            var tracked = UUID.randomUUID();
            database.jdbc.update("INSERT INTO kb.document (id, organization_id, current_publication_id) VALUES (?, ?, ?)",
                    document, org, publication);
            database.jdbc.update("""
                    INSERT INTO kb.document_version (id, document_id, original_name, status, review_status, created_at, updated_at)
                    VALUES (?, ?, 'published.pdf', 'READY', 'PENDING_REVIEW', now(), now()),
                           (?, ?, 'building.pdf', 'READY', 'PENDING_REVIEW', now(), now()),
                           (?, ?, 'failed.pdf', 'READY', 'PENDING_REVIEW', now(), now()),
                           (?, ?, 'pending.pdf', 'READY', 'PENDING_REVIEW', now(), now()),
                           (?, ?, 'old.pdf', 'READY', 'SUPERSEDED', now(), now()),
                           (?, ?, 'rejected.pdf', 'READY', 'REJECTED', now(), now())
                    """, published, document, building, document, failed, document, pending, document, old, document,
                    rejected, document);
            database.jdbc.update("INSERT INTO kb.publication VALUES (?, ?, ?, ?, 'CURRENT')",
                    publication, org, document, published);
            database.jdbc.update("""
                    INSERT INTO kb.document_review_revision (organization_id, document_version_id, revision_no, status)
                    VALUES (?, ?, 1, 'FAILED'), (?, ?, 2, 'BUILDING'), (?, ?, 1, 'FAILED'),
                           (?, ?, 1, 'DRAFT'), (?, ?, 1, 'FAILED')
                    """, org, building, org, building, org, failed, org, pending, org, rejected);
            database.jdbc.update("""
                    INSERT INTO kb.upload_task (id, organization_id, actor_id, file_name, status, document_id, document_version_id)
                    VALUES (?, ?, ?, 'published.pdf', 'QUEUED', ?, ?)
                    """, tracked, org, actor, document, published);

            var page = repository.page(org, UploadTaskFilter.COMPLETED, 1, 20);
            assertThat(page.counts()).isEqualTo(new UploadTaskCounts(6, 0, 6, 0));
            assertThat(page.items()).extracting(UploadTaskRow::message).containsExactlyInAnyOrder(
                    "已发布", "发布中", "发布失败", "解析完成，等待人工校对", "已被新版本替代", "已驳回");
            assertThat(repository.states(org, List.of(tracked, building)))
                    .extracting(UploadTaskState::message).containsExactlyInAnyOrder("已发布", "发布中");

            database.jdbc.update("""
                    INSERT INTO kb.document_review_revision (organization_id, document_version_id, revision_no, status)
                    VALUES (?, ?, 2, 'BUILDING')
                    """, org, published);
            assertThat(repository.states(org, List.of(tracked))).singleElement()
                    .extracting(UploadTaskState::message).isEqualTo("已发布，修订发布中");
        }
    }

    @Test
    void onlyBackgroundCleanupExpiresUnlinkedTasksAndSkipsSubmittingTransactions() {
        try (var database = database()) {
            createTables(database);
            var repository = new JdbcKnowledgeUploadTaskRepository(database.jdbc, new ObjectMapper());
            var org = UUID.randomUUID();
            var actor = UUID.randomUUID();
            var active = UUID.randomUUID();
            var abandoned = UUID.randomUUID();
            var submitting = UUID.randomUUID();
            var linked = UUID.randomUUID();
            var queued = UUID.randomUUID();
            var file = UUID.randomUUID();
            database.jdbc.update("""
                    INSERT INTO kb.upload_task (id, organization_id, actor_id, file_name, status, source_file_id,
                                                document_version_id, updated_at)
                    VALUES (?, ?, ?, 'active.pdf', 'STAGING', NULL, NULL, now() - interval '31 minutes'),
                           (?, ?, ?, 'abandoned.pdf', 'CHECKING', ?, NULL, now() - interval '31 minutes'),
                           (?, ?, ?, 'pending.pdf', 'SUBMITTING', ?, NULL, now() - interval '31 minutes'),
                           (?, ?, ?, 'linked.pdf', 'SUBMITTING', NULL, ?, now() - interval '31 minutes'),
                           (?, ?, ?, 'queued.pdf', 'QUEUED', NULL, NULL, now() - interval '31 minutes')
                    """, active, org, actor, abandoned, org, UUID.randomUUID(), file,
                    submitting, org, actor, file, linked, org, actor, UUID.randomUUID(), queued, org, actor);

            repository.list(org, 10);
            repository.page(org, UploadTaskFilter.ALL, 1, 10);
            assertThat(repository.states(org, List.of(abandoned)))
                    .extracting(UploadTaskState::status).containsExactly("CHECKING");
            repository.heartbeat(org, actor, List.of(active, abandoned));
            repository.heartbeat(UUID.randomUUID(), actor, List.of(abandoned));
            var cleanup = new TransactionTemplate(database.tx.getTransactionManager());
            cleanup.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
            database.tx.executeWithoutResult(ignored -> {
                assertThat(repository.lockForSubmission(org, actor, submitting, file)).isPresent();
                int expired = cleanup.execute(status -> repository.expireInterrupted(500));
                assertThat(expired).isEqualTo(1);
            });
            assertThat(repository.states(org, List.of(abandoned))).singleElement().satisfies(failed -> {
                assertThat(failed.status()).isEqualTo("FAILED");
                assertThat(failed.sourceFileId()).isEqualTo(file);
            });
            repository.heartbeat(org, actor, List.of(submitting));
            assertThat(repository.expireInterrupted(500)).isZero();
            assertThat(repository.states(org, List.of(active, submitting, linked, queued)))
                    .extracting(UploadTaskState::status).containsExactlyInAnyOrder("STAGING", "SUBMITTING", "SUBMITTING", "QUEUED");
        }
    }

    private static IsolatedPostgres database() {
        return new IsolatedPostgres(Map.of("kb.upload_task", "upload_task", "kb.document", "document",
                "kb.document_version", "version", "kb.publication", "publication",
                "kb.document_review_revision", "review_revision"));
    }

    private static void createTables(IsolatedPostgres database) {
        database.table("upload_task", """
                id uuid PRIMARY KEY, organization_id uuid, actor_id uuid, file_name text, size_bytes bigint DEFAULT 1,
                status text, progress integer DEFAULT 100, document_id uuid, document_version_id uuid, message text,
                source_file_id uuid, upload_context_jsonb jsonb DEFAULT '{}', created_at timestamptz DEFAULT now(),
                updated_at timestamptz NOT NULL DEFAULT now(), hidden_at timestamptz
                """);
        database.table("document", "id uuid PRIMARY KEY, organization_id uuid, parse_error text, current_publication_id uuid");
        database.table("version", """
                id uuid PRIMARY KEY, document_id uuid, original_name text, size_bytes bigint DEFAULT 1,
                status text, review_status text, error_message text, file_object_id uuid, created_at timestamptz, updated_at timestamptz
                """);
        database.table("publication", "id uuid PRIMARY KEY, organization_id uuid, document_id uuid, document_version_id uuid, status text");
        database.table("review_revision", "organization_id uuid, document_version_id uuid, revision_no integer, status text");
    }
}
