package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;

import com.jsd.aird.kb.application.port.KnowledgeRepository.AnalyzedQuery;
import com.jsd.aird.kb.application.port.KnowledgeRepository.AnalyzedTerm;
import com.jsd.aird.platform.web.IsolatedPostgres;
import com.jsd.aird.bootstrap.configuration.CapacityConfiguration.BudgetDataSource;
import com.jsd.aird.bootstrap.configuration.CapacityConfiguration.BudgetTransactionManager;
import com.jsd.aird.shared.observability.QueryPhases;
import com.jsd.aird.shared.resource.CapacityProperties;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

@EnabledIfEnvironmentVariable(named = "JSD_AIRD_DATASOURCE_URL", matches = "jdbc:postgresql://(localhost|127\\.0\\.0\\.1)(:\\d+)?/.*")
class ScopedBm25PostgresTest {
    @Test
    void scopedRareAndCommonPostingsHaveTheSameRanksAsExactRecall() {
        try (var db = new IsolatedPostgres(Map.of(
                "kb.document", "document", "kb.publication", "publication", "kb.document_version", "version",
                "ops.file_object", "file_object", "kb.document_ai_grant", "grant", "kb.document_chunk", "chunk",
                "kb.chunk_term", "posting", "kb.bm25_revision_stat", "corpus"))) {
            db.table("document", "id uuid PRIMARY KEY, organization_id uuid, current_publication_id uuid, lifecycle_status text");
            db.table("publication", "id uuid PRIMARY KEY, document_version_id uuid, review_revision_id uuid, status text");
            db.table("version", "id uuid PRIMARY KEY, file_object_id uuid");
            db.table("file_object", "id uuid PRIMARY KEY, organization_id uuid, status text");
            db.table("grant", "document_id uuid PRIMARY KEY, status text");
            db.table("chunk", "id uuid PRIMARY KEY, document_id uuid, document_version_id uuid, review_revision_id uuid,"
                + " analyzer_version text, token_length int, chunk_role text");
            db.table("posting", "chunk_id uuid, term varchar(160), term_frequency int, PRIMARY KEY (chunk_id, term)");
            db.table("corpus", "review_revision_id uuid, document_id uuid, document_version_id uuid,"
                + " analyzer_version text, chunk_count bigint, total_token_length bigint");
            db.jdbc.execute("CREATE INDEX ON kb.chunk_term (term, chunk_id) INCLUDE (term_frequency)");

            var org = UUID.randomUUID();
            var document = UUID.randomUUID();
            var revoked = UUID.randomUUID();
            insertDocument(db, org, document, "APPROVED", 1200);
            insertDocument(db, org, revoked, "REVOKED", 8);
            var queries = List.of(
                new AnalyzedQuery(0, "rare synonym common", List.of(
                    new AnalyzedTerm(0, "current", "rare"),
                    new AnalyzedTerm(0, "current", "synonym"),
                    new AnalyzedTerm(1, "current", "common"))),
                new AnalyzedQuery(1, "common", List.of(new AnalyzedTerm(0, "current", "common"))));

            var repository = new JdbcKnowledgeRepository(db.jdbc);
            var exact = repository.batchBm25Rank(org, queries, true, List.of(), 48);
            var scoped = repository.batchBm25Rank(org, queries, true, List.of(), Set.of(document, revoked), 48);
            assertThat(exact).hasSize(96);
            assertThat(scoped).containsExactlyElementsOf(exact);
            assertThat(repository.batchBm25Rank(org, queries, true, List.of(), Set.of(revoked), 48)).isEmpty();

            var limits = CapacityProperties.defaults();
            var source = new BudgetDataSource(db.source, limits);
            var tx = new org.springframework.transaction.support.TransactionTemplate(new BudgetTransactionManager(source, limits));
            tx.setReadOnly(true);
            var timed = new JdbcKnowledgeRepository(new org.springframework.jdbc.core.JdbcTemplate(source));
            var started = System.nanoTime();
            try (var phases = QueryPhases.open()) {
                var rows = tx.execute(status -> timed.batchBm25Rank(org, queries, true, List.of(), Set.of(document, revoked), 48));
                assertThat(rows).containsExactlyElementsOf(exact);
                var timings = phases.timings("bm25", System.nanoTime() - started);
                assertThat(timings.get("bm25PoolAcquireUs")).isPositive();
                assertThat(timings.get("bm25SqlExecuteUs")).isPositive();
                assertThat(timings.get("bm25ResultReadUs")).isPositive();
            }
            assertThat(QueryPhases.current()).isNull();
        }
    }

    private void insertDocument(IsolatedPostgres db, UUID org, UUID document, String grant, int chunks) {
        var publication = UUID.randomUUID();
        var version = UUID.randomUUID();
        var revision = UUID.randomUUID();
        var file = UUID.randomUUID();
        db.jdbc.update("INSERT INTO kb.document VALUES (?, ?, ?, 'ACTIVE')", document, org, publication);
        db.jdbc.update("INSERT INTO kb.publication VALUES (?, ?, ?, 'CURRENT')", publication, version, revision);
        db.jdbc.update("INSERT INTO kb.document_version VALUES (?, ?)", version, file);
        db.jdbc.update("INSERT INTO ops.file_object VALUES (?, ?, 'ACTIVE')", file, org);
        db.jdbc.update("INSERT INTO kb.document_ai_grant VALUES (?, ?)", document, grant);
        db.jdbc.update("""
            INSERT INTO kb.document_chunk
            SELECT md5(?::text || n::text)::uuid, ?, ?, ?, 'current', 10, 'CHILD'
            FROM generate_series(1, ?::int) AS n
            """, document, document, version, revision, chunks);
        db.jdbc.update("INSERT INTO kb.bm25_revision_stat VALUES (?, ?, ?, 'current', ?, ?)",
            revision, document, version, chunks, chunks * 10);
        db.jdbc.update("""
            INSERT INTO kb.chunk_term
            SELECT id, 'common', 1 FROM kb.document_chunk WHERE document_id = ?
            """, document);
        db.jdbc.update("""
            INSERT INTO kb.chunk_term
            SELECT id, term, 3
            FROM (SELECT id FROM kb.document_chunk WHERE document_id = ? ORDER BY id LIMIT 10) c
            CROSS JOIN (VALUES ('rare'), ('synonym')) AS t(term)
            """, document);
    }
}
