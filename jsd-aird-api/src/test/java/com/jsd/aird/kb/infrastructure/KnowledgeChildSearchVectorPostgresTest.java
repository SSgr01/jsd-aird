package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.util.Map;

import com.jsd.aird.platform.web.IsolatedPostgres;
import com.jsd.aird.shared.resource.ResourceFailures;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.io.ClassPathResource;

@EnabledIfEnvironmentVariable(named = "JSD_AIRD_DATASOURCE_URL", matches = "jdbc:postgresql://(localhost|127\\.0\\.0\\.1)(:\\d+)?/.*")
class KnowledgeChildSearchVectorPostgresTest {
    @Test
    void preservesLegacyIndexAndSkipsOnlyNewParentVectors() throws Exception {
        try (var db = new IsolatedPostgres(Map.of("kb.document_chunk", "chunk",
                "kb.set_chunk_search_vector", "set_chunk_search_vector"))) {
            db.table("chunk", """
                    document_id uuid DEFAULT gen_random_uuid(), chunk_no int PRIMARY KEY,
                    chunk_role text NOT NULL, content text NOT NULL,
                    search_vector tsvector GENERATED ALWAYS AS (to_tsvector('simple',content)) STORED
                    """);
            db.jdbc.execute("CREATE INDEX idx_kb_chunk_search ON kb.document_chunk USING gin(search_vector)");
            String insert = "INSERT INTO kb.document_chunk(chunk_no,chunk_role,content) VALUES (?,?,?)";
            db.jdbc.update(insert, 0, "PARENT", "legacy section");
            db.jdbc.update(insert, 1, "CHILD", "legacy evidence");
            String physical = """
                    SELECT pg_relation_filenode('kb.document_chunk'::regclass) AS heap,
                           pg_relation_filenode(indexrelid) AS gin, indisvalid
                    FROM pg_index WHERE indrelid='kb.document_chunk'::regclass AND NOT indisprimary
                    """;
            String legacy = "SELECT chunk_no,search_vector::text FROM kb.document_chunk ORDER BY chunk_no";
            var files = db.jdbc.queryForMap(physical);
            var values = db.jdbc.queryForList(legacy);
            String large = db.jdbc.queryForObject(
                    "SELECT string_agg('v' || md5(i::text),' ') FROM generate_series(1,40000) i", String.class);
            assertThatThrownBy(() -> db.jdbc.update(insert, 2, "PARENT", large))
                    .matches(ResourceFailures::isProgramLimitExceeded);

            var migration = new ClassPathResource("db/migration/V152__knowledge_child_search_vector.sql")
                    .getContentAsString(StandardCharsets.UTF_8);
            db.tx.executeWithoutResult(status -> db.jdbc.execute(migration));
            assertThat(db.jdbc.queryForMap(physical)).isEqualTo(files).containsEntry("indisvalid", true);
            assertThat(db.jdbc.queryForList(legacy)).isEqualTo(values);
            db.jdbc.update(insert, 2, "PARENT", large);
            assertThat(db.jdbc.queryForObject(
                    "SELECT content FROM kb.document_chunk WHERE chunk_no=2 AND search_vector IS NULL", String.class))
                    .isEqualTo(large);
            db.jdbc.update(insert, 3, "CHILD", "legacy resin");
            String hits = """
                    SELECT chunk_no FROM kb.document_chunk WHERE chunk_role='CHILD'
                    AND search_vector @@ plainto_tsquery('simple','legacy') ORDER BY chunk_no
                    """;
            assertThat(db.jdbc.queryForList(hits, Integer.class)).containsExactly(1, 3);
            db.jdbc.update("UPDATE kb.document_chunk SET content='new resin' WHERE chunk_no=3");
            assertThat(db.jdbc.queryForList(hits, Integer.class)).containsExactly(1);
            db.jdbc.update("UPDATE kb.document_chunk SET chunk_role='PARENT' WHERE chunk_no=3");
            assertThat(db.jdbc.queryForObject("SELECT search_vector IS NULL FROM kb.document_chunk WHERE chunk_no=3",
                    Boolean.class)).isTrue();
            assertThatThrownBy(() -> db.jdbc.update("UPDATE kb.document_chunk SET chunk_role='CHILD' WHERE chunk_no=2"))
                    .matches(ResourceFailures::isProgramLimitExceeded)
                    .hasStackTraceContaining("chunkNo=2 role=CHILD contentBytes=1359999");
        }
    }
}
