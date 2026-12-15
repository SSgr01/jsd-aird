package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.UUID;

import com.jsd.aird.kb.application.port.KnowledgeRepository;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;

class JdbcKnowledgeRepositoryTest {
    private JdbcTemplate jdbcMock() {
        var jdbc=mock(JdbcTemplate.class);
        var source=mock(javax.sql.DataSource.class);var connection=mock(java.sql.Connection.class);
        try{when(source.getConnection()).thenReturn(connection);when(connection.getAutoCommit()).thenReturn(true);}catch(java.sql.SQLException failure){throw new IllegalStateException(failure);}
        when(jdbc.getDataSource()).thenReturn(source);return jdbc;
    }
    @Test
    void scopedVariantsAreBatchedWithDocumentFilterBeforeRanking() {
        var jdbc=jdbcMock();var repository=new JdbcKnowledgeRepository(jdbc);
        var org=UUID.randomUUID();var document=UUID.randomUUID();var category=UUID.randomUUID();
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(false);
        repository.batchBm25Rank(org,List.of(new KnowledgeRepository.AnalyzedQuery(0,"resin",List.of(
            new KnowledgeRepository.AnalyzedTerm("material-smartcn-v2","resin"))),
            new KnowledgeRepository.AnalyzedQuery(1,"adhesive",List.of(new KnowledgeRepository.AnalyzedTerm("material-smartcn-v2","adhesive")))),
            true,List.of(category),java.util.Set.of(document),48);
        repository.batchVectorRank(org,List.of(new KnowledgeRepository.VectorQuery(0,"resin","[0.1,0.2]","qwen3"),
            new KnowledgeRepository.VectorQuery(1,"adhesive","[0.3,0.4]","qwen3")),true,List.of(category),java.util.Set.of(document),48,2);
        var sql=ArgumentCaptor.forClass(String.class);var args=ArgumentCaptor.forClass(Object[].class);
        verify(jdbc).query(sql.capture(),any(org.springframework.jdbc.core.ResultSetExtractor.class),args.capture());
        verify(jdbc).query(sql.capture(),any(org.springframework.jdbc.core.RowMapper.class),args.capture());
        assertThat(sql.getAllValues()).allSatisfy(value->assertThat(value).contains("d.id IN (", "p.status = 'CURRENT'", "kb.document_ai_grant"));
        assertThat(sql.getAllValues().getFirst().indexOf("d.id IN (")).isLessThan(sql.getAllValues().getFirst().indexOf("eligible_chunks AS MATERIALIZED"));
        assertThat(sql.getAllValues().getLast().indexOf("d.id IN (")).isLessThan(sql.getAllValues().getLast().indexOf("ORDER BY e.embedding"));
        assertThat(args.getAllValues().getFirst()).containsSubsequence(org,category,document,48,48);
        assertThat(args.getAllValues().getLast()).startsWith(org,category,document).endsWith(48).hasSize(7);
        assertThat(sql.getAllValues().getFirst()).contains("posting_probe AS MATERIALIZED", "least(16384, count(*) / 2)",
                "HAVING count(*) > (SELECT max_complete FROM posting_budget)", "t.term = f.term AND t.chunk_id = c.id");
        assertThat(sql.getAllValues().getLast()).contains("e.chunk_id = c.id")
                .doesNotContain("WITH nearest AS MATERIALIZED");
        assertThat((String[]) args.getAllValues().getLast()[5]).containsExactly("qwen3", "qwen3");
        assertThat(sql.getAllValues().getLast().indexOf("e.embedding_model = q.embedding_model"))
                .isLessThan(sql.getAllValues().getLast().indexOf("ORDER BY e.embedding"));
    }

    @Test
    void largeScopedVectorSearchKeepsAuthorizationAndSkipsTheExactFallback() {
        var jdbc = jdbcMock();
        var repository = new JdbcKnowledgeRepository(jdbc);
        var org = UUID.randomUUID();
        var document = UUID.randomUUID();
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        repository.batchVectorRank(org, List.of(new KnowledgeRepository.VectorQuery(0, "resin", "[0.1,0.2]", "qwen3")),
            true, List.of(), java.util.Set.of(document), 48, 2);

        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).queryForObject(sql.capture(), eq(Boolean.class), eq(org), eq(document));
        assertThat(sql.getValue()).contains("OFFSET 1024 LIMIT 1", "d.id IN (", "c.chunk_role = 'CHILD'");
        verify(jdbc).query(sql.capture(), any(org.springframework.jdbc.core.RowMapper.class), any(Object[].class));
        assertThat(sql.getValue()).contains("ORDER BY e.embedding::halfvec(2) <=> q.embedding", "d.id IN (",
            "p.status = 'CURRENT'", "kb.document_ai_grant")
            .doesNotContain("UNION ALL", "FROM enough");
    }

    @Test
    void attachingLegacyProcessingStepsSkipsStepsAlreadyCreatedForParseRun() {
        var jdbc = jdbcMock();
        var repository = new JdbcKnowledgeRepository(jdbc);
        var organizationId = UUID.randomUUID();
        var versionId = UUID.randomUUID();
        var parseRunId = UUID.randomUUID();

        repository.attachProcessingSteps(organizationId, versionId, parseRunId);

        var sql = ArgumentCaptor.forClass(String.class);
        var args = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc).update(sql.capture(), args.capture());
        assertThat(sql.getValue()).contains("NOT EXISTS", "current_run.parse_run_id = ?",
                "current_run.step_key = legacy.step_key", "legacy.parse_run_id IS NULL",
                "SELECT DISTINCT ON (step_key) id", "ORDER BY step_key, updated_at DESC, id DESC", "legacy.id = latest.id");
        assertThat(args.getValue()).containsExactly(organizationId, versionId, parseRunId, parseRunId);
    }

    @Test
    void startingProcessingStepReusesAnExistingUnscopedStep() {
        var jdbc = jdbcMock();
        var repository = new JdbcKnowledgeRepository(jdbc);
        var org = UUID.randomUUID();
        var document = UUID.randomUUID();
        var version = UUID.randomUUID();
        repository.startProcessingStep(org, document, version, null, "SCAN", "scanner", null, "hash");
        var sql = ArgumentCaptor.forClass(String.class);
        var args = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc, times(2)).update(sql.capture(), args.capture());
        assertThat(sql.getAllValues().getFirst()).contains("WHERE NOT EXISTS", "existing.parse_run_id IS NOT DISTINCT FROM ?",
                "existing.review_revision_id IS NOT DISTINCT FROM ?");
        assertThat(java.util.Arrays.copyOfRange(args.getAllValues().getFirst(), 10, 15))
                .containsExactly(org, version, "SCAN", null, null);
    }

    @Test
    void chunkBatchesKeepEveryRowWithinParameterBounds() {
        var jdbc = jdbcMock();
        when(jdbc.queryForObject(anyString(), eq(UUID.class), any())).thenReturn(UUID.randomUUID());
        var chunks = java.util.stream.IntStream.range(0, 260)
                .mapToObj(i -> chunk("parent" + i, null, "PARENT", i, List.of(), List.of(), List.of())).toList();
        new JdbcKnowledgeRepository(jdbc).replaceChunks(UUID.randomUUID(), UUID.randomUUID(),
                UUID.randomUUID(), chunks);
        var sql = ArgumentCaptor.forClass(String.class);
        var args = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc, atLeastOnce()).update(sql.capture(), args.capture());
        var sizes = java.util.stream.IntStream.range(0, sql.getAllValues().size())
                .filter(i -> sql.getAllValues().get(i).contains("INSERT INTO kb.document_chunk"))
                .map(i -> args.getAllValues().get(i).length / 28).boxed().toList();
        assertThat(sizes).containsExactly(128, 128, 4);
    }

    @Test
    void chunkBatchesSplitLargePayloadsWithoutTruncatingText() {
        var jdbc = jdbcMock();
        when(jdbc.queryForObject(anyString(), eq(UUID.class), any())).thenReturn(UUID.randomUUID());
        var largeText = "\u6587".repeat(180_000);
        var chunks = List.of(
                chunk("parent", null, "PARENT", 0, List.of(), List.of(), List.of(), largeText),
                chunk("child", "parent", "CHILD", 1, List.of(), List.of(), List.of(), largeText));
        new JdbcKnowledgeRepository(jdbc).replaceChunks(UUID.randomUUID(), UUID.randomUUID(),
                UUID.randomUUID(), chunks);

        var sql = ArgumentCaptor.forClass(String.class);
        var args = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc, times(3)).update(sql.capture(), args.capture());
        var parent = args.getAllValues().get(1);
        var child = args.getAllValues().get(2);
        assertThat(parent).hasSize(28);
        assertThat(child).hasSize(28);
        assertThat(parent[8]).isEqualTo(largeText);
        assertThat(child[8]).isEqualTo(largeText);
        assertThat(child[10]).isEqualTo(parent[0]);
    }

    @Test
    void largeDocumentsBatchTermsWithoutLosingRowsAtBatchBoundaries() {
        var jdbc = jdbcMock();
        when(jdbc.queryForObject(anyString(), eq(UUID.class), any())).thenReturn(UUID.randomUUID());
        var saved = new java.util.ArrayList<Object[]>();
        var batchSizes = new java.util.ArrayList<Integer>();
        org.mockito.Mockito.doAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            if (sql.startsWith("INSERT INTO kb.chunk_term")) {
                assertThat(sql).contains("unnest(?::uuid[], ?::text[], ?::int[])").doesNotContain("ON CONFLICT");
                UUID[] ids = invocation.getArgument(1);
                String[] names = invocation.getArgument(2);
                Integer[] frequencies = invocation.getArgument(3);
                assertThat(ids).hasSameSizeAs(names).hasSameSizeAs(frequencies);
                batchSizes.add(ids.length);
                for (int i = 0; i < ids.length; i++) {
                    saved.add(new Object[]{ids[i], names[i], frequencies[i]});
                }
            }
            return 1;
        }).when(jdbc).update(anyString(), any(Object[].class));
        var terms = new java.util.ArrayList<>(java.util.stream.IntStream.range(0, 1200)
                .mapToObj(i -> new KnowledgeRepository.TermFrequency("resin" + i, i + 1)).toList());
        terms.add(new KnowledgeRepository.TermFrequency("resin0", 2000));
        var child = chunk("child", null, "CHILD", 0, List.of(), List.of(), terms);
        new JdbcKnowledgeRepository(jdbc).replaceChunks(UUID.randomUUID(), UUID.randomUUID(),
                UUID.randomUUID(), List.of(child));
        assertThat(saved).hasSize(1200);
        assertThat(saved.stream().map(row -> row[1])).doesNotHaveDuplicates();
        assertThat(saved.getFirst()[1]).isEqualTo("resin0");
        assertThat(saved.getFirst()[2]).isEqualTo(2000);
        assertThat(saved.getLast()[2]).isEqualTo(1200);
        assertThat(batchSizes).containsExactly(512, 512, 176);
    }

    @Test
    void writesParentsBeforeChildrenAndIndexesOnlyChildTerms() {
        var jdbc = jdbcMock();
        var repository = new JdbcKnowledgeRepository(jdbc);
        var parseRunId = UUID.randomUUID();
        when(jdbc.queryForObject(anyString(), eq(UUID.class), any())).thenReturn(parseRunId);
        var parent = chunk("parent:section", null, "PARENT", 0, List.of(), List.of(), List.of());
        var reviewIds = List.of(UUID.randomUUID(), UUID.randomUUID());
        var sourceIds = List.of(UUID.randomUUID(), UUID.randomUUID());
        var child = chunk("child:section:0", parent.chunkKey(), "CHILD", 1,
                reviewIds, sourceIds, List.of(new KnowledgeRepository.TermFrequency("乙酸乙酯", 2)));

        repository.replaceChunks(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), List.of(parent, child));

        var sql = ArgumentCaptor.forClass(String.class);
        var args = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc, atLeastOnce()).update(sql.capture(), args.capture());
        var inserts = java.util.stream.IntStream.range(0, sql.getAllValues().size())
                .filter(index -> sql.getAllValues().get(index).contains("INSERT INTO kb.document_chunk"))
                .mapToObj(index -> args.getAllValues().get(index))
                .flatMap(values -> java.util.stream.IntStream.range(0, values.length / 28)
                        .mapToObj(row -> java.util.Arrays.copyOfRange(values, row * 28, (row + 1) * 28))).toList();
        assertThat(inserts).hasSize(2);
        assertThat(inserts.get(0)[20]).isEqualTo("PARENT");
        assertThat(inserts.get(0)[10]).isNull();
        assertThat(inserts.get(1)[20]).isEqualTo("CHILD");
        assertThat(inserts.get(1)[10]).isEqualTo(inserts.get(0)[0]);
        assertThat(inserts.get(1)[22]).isEqualTo(json(reviewIds));
        assertThat(inserts.get(1)[23]).isEqualTo(json(sourceIds));
        var termIndex = java.util.stream.IntStream.range(0, sql.getAllValues().size())
                .filter(index -> sql.getAllValues().get(index).contains("INSERT INTO kb.chunk_term"))
                .findFirst().orElseThrow();
        var termArgs = args.getAllValues().get(termIndex);
        assertThat((UUID[]) termArgs[0]).containsExactly((UUID) inserts.get(1)[0]);
        assertThat((String[]) termArgs[1]).containsExactly("乙酸乙酯");
        assertThat((Integer[]) termArgs[2]).containsExactly(2);
    }

    @Test
    void usesCurrentAnalyzerVersionAndExcludesParentsFromStatisticsAndEmbedding() {
        var jdbc = jdbcMock();
        var repository = new JdbcKnowledgeRepository(jdbc);

        repository.bm25Search(UUID.randomUUID(), List.of(
                new KnowledgeRepository.AnalyzedTerm("material-smartcn-v2", "chemical"),
                new KnowledgeRepository.AnalyzedTerm("material-smartcn-v2", "cacl2")),
                false, List.of(), 10);
        repository.rebuildTermStats(UUID.randomUUID());
        repository.chunksForEmbedding(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID());

        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc, atLeastOnce()).query(sql.capture(), any(org.springframework.jdbc.core.RowMapper.class),
                any(Object[].class));
        var querySql = String.join("\n", sql.getAllValues());
        assertThat(querySql).contains("unnest(?::int[], ?::text[], ?::text[])",
                "q.analyzer_version = c.analyzer_version", "count(DISTINCT chunk_id)",
                "PARTITION BY analyzer_version", "c.chunk_role = 'CHILD'");

        var updateSql = ArgumentCaptor.forClass(String.class);
        verify(jdbc, times(2)).update(updateSql.capture(), any(Object[].class));
        assertThat(String.join("\n", updateSql.getAllValues())).contains("GROUP BY c.analyzer_version",
                "GROUP BY c.analyzer_version, t.term", "c.chunk_role = 'CHILD'");
    }

    @Test
    void readsCorpusIdfForAnalyzedQueryFamilies() {
        var jdbc = jdbcMock();
        var repository = new JdbcKnowledgeRepository(jdbc);

        repository.termDiscrimination(UUID.randomUUID(), List.of(
                new KnowledgeRepository.AnalyzedTerm(0, "material-smartcn-v3", "聚氨酯"),
                new KnowledgeRepository.AnalyzedTerm(1, "material-smartcn-v3", "粘接")),
                List.of(UUID.randomUUID()), java.util.Set.of(UUID.randomUUID()));

        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).query(sql.capture(), any(org.springframework.jdbc.core.RowMapper.class),
                any(Object[].class));
        assertThat(sql.getValue()).contains("kb.chunk_term", "document_frequency", "document_count",
                "GROUP BY m.family_ordinal", "metadata_snapshot_jsonb", "d.id IN");
    }

    @Test
    void selectsTheLatestReviewRevisionStatusForDocumentWorkflow() {
        var jdbc = jdbcMock();
        var repository = new JdbcKnowledgeRepository(jdbc);

        repository.listDocuments(UUID.randomUUID(), null, null, null, null,
                null, null, 1, 20);

        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).query(sql.capture(), any(org.springframework.jdbc.core.RowMapper.class),
                any(Object[].class));
        assertThat(sql.getValue()).contains(
                "latest_rr.status AS review_revision_status",
                "LEFT JOIN LATERAL",
                "ORDER BY rr.revision_no DESC",
                "LIMIT 1");
    }

    @Test
    void batchesAllVariantsAndHydratesRankedChunksWithThreeDatabaseCalls() {
        var jdbc = jdbcMock();
        var repository = new JdbcKnowledgeRepository(jdbc);
        var organizationId = UUID.randomUUID();
        var chunkIds = List.of(UUID.randomUUID(), UUID.randomUUID());

        repository.batchBm25Rank(organizationId, List.of(
                new KnowledgeRepository.AnalyzedQuery(0, "first", List.of(
                        new KnowledgeRepository.AnalyzedTerm("material-smartcn-v2", "first"))),
                new KnowledgeRepository.AnalyzedQuery(1, "second", List.of(
                        new KnowledgeRepository.AnalyzedTerm("material-smartcn-v2", "second")))),
                true, List.of(UUID.randomUUID()), 48);
        repository.batchVectorRank(organizationId, List.of(
                new KnowledgeRepository.VectorQuery(0, "first", "[0.1,0.2]", "qwen3"),
                new KnowledgeRepository.VectorQuery(1, "second", "[0.2,0.1]", "qwen3")),
                true, List.of(UUID.randomUUID()), 48, 2);
        repository.loadSearchRows(organizationId, chunkIds);

        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).query(sql.capture(), any(org.springframework.jdbc.core.ResultSetExtractor.class), any(Object[].class));
        verify(jdbc, times(2)).query(sql.capture(), any(org.springframework.jdbc.core.RowMapper.class),
                any(Object[].class));
        assertThat(sql.getAllValues().get(0)).contains(
                "unnest(?::int[], ?::int[], ?::text[], ?::text[])",
                "family_matches", "matching_terms AS NOT MATERIALIZED", "count(*) OVER (",
                "JOIN kb.bm25_revision_stat", "sum(s.total_token_length) / sum(s.chunk_count)",
                "PARTITION BY query_ordinal, analyzer_version",
                "PARTITION BY query_ordinal", "rank_no <= ?", "c.chunk_role = 'CHILD'")
                .doesNotContain("eligible_chunks");
        assertThat(sql.getAllValues().get(1)).contains(
                "unnest(?::int[], ?::text[], ?::text[])", "CROSS JOIN LATERAL",
                "PARTITION BY query_ordinal", "e.embedding IS NOT NULL",
                "eligible_documents AS NOT MATERIALIZED", "OFFSET 0",
                "count(*) >= ?", "WHERE NOT (SELECT available FROM enough)");
        assertThat(sql.getAllValues().get(2)).contains(
                "c.source_anchors_jsonb", "c.review_node_ids_jsonb", "c.source_node_keys_jsonb",
                "c.id IN (", "?,?)");
    }

    @Test
    void refusesVectorQueriesWithoutModelAndFiltersSingleSearchBeforeLimit() {
        var jdbc = jdbcMock();
        var repository = new JdbcKnowledgeRepository(jdbc);
        var org = UUID.randomUUID();
        assertThat(repository.batchVectorRank(org, List.of(new KnowledgeRepository.VectorQuery(0, "x", "[1,0]")),
                false, List.of(), 1, 2)).isEmpty();
        assertThat(repository.vectorSearch(org, "[1,0]", false, 1)).isEmpty();
        verifyNoInteractions(jdbc);
        repository.vectorSearch(org, "[1,0]", false, List.of(), null, 1, 2, "qwen3");
        var sql = ArgumentCaptor.forClass(String.class);
        var args = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc).query(sql.capture(), any(org.springframework.jdbc.core.RowMapper.class), args.capture());
        assertThat(sql.getValue().indexOf("e.embedding_model = ?")).isLessThan(sql.getValue().indexOf("ORDER BY e.embedding"));
        assertThat(args.getValue()).containsExactly("[1,0]", org, "qwen3", "[1,0]", 1);
    }

    @Test
    void metadataSearchUsesOnlyCurrentPublishedChunksAndRequiresCurrentAiGrant() {
        var jdbc = jdbcMock();
        var repository = new JdbcKnowledgeRepository(jdbc);
        var organizationId = UUID.randomUUID();
        var categoryId = UUID.randomUUID();
        var documentId = UUID.randomUUID();

        repository.searchPublishedMetadata(organizationId, List.of("NASA-Spec-1009.pdf"), true,
                List.of(categoryId), java.util.Set.of(documentId), 25);

        var sql = ArgumentCaptor.forClass(String.class);
        var args = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc).query(sql.capture(), any(org.springframework.jdbc.core.RowMapper.class), args.capture());
        assertThat(sql.getValue()).contains("bibliography_matches AS MATERIALIZED",
                "matched_documents AS MATERIALIZED", "ON f.id=p.file_object_id", "ORDER BY c.chunk_no,c.id LIMIT 1");
        assertThat(sql.getValue().replaceAll("\\s+", "")).contains(
                "d.current_version_no", "d.current_publication_id", "p.status='CURRENT'",
                "c.review_revision_id=p.review_revision_id", "c.chunk_role='CHILD'",
                "d.lifecycle_status='ACTIVE'", "f.status<>'DELETED'",
                "kb.document_ai_grant", "g.organization_id=d.organization_id", "g.status='APPROVED'",
                "normalize(term,NFKC)",
                "metadata_snapshot_jsonb->>'title'", "v.original_name");
        assertThat(args.getValue()).hasSize(7);
        assertThat(args.getValue()).containsSubsequence(organizationId, organizationId, categoryId, documentId,
                organizationId, 25);
    }

    private KnowledgeRepository.ChunkWrite chunk(String key, String parent, String role, int number,
                                                   List<UUID> reviewIds, List<UUID> sourceIds,
                                                   List<KnowledgeRepository.TermFrequency> terms) {
        return chunk(key, parent, role, number, reviewIds, sourceIds, terms, "内容");
    }

    private KnowledgeRepository.ChunkWrite chunk(String key, String parent, String role, int number,
                                                   List<UUID> reviewIds, List<UUID> sourceIds,
                                                   List<KnowledgeRepository.TermFrequency> terms, String content) {
        return new KnowledgeRepository.ChunkWrite(key, parent, role, number, 1, "paragraph", content, null,
                role.equals("CHILD") ? 1 : 0, 1, "material-smartcn-v2", null, terms, List.of("参数"),
                reviewIds, sourceIds, "{\"kind\":\"page\"}", "[{\"kind\":\"page\"}]", "[]",
                null, null, null, List.of(), null, null);
    }

    private String json(List<UUID> values) {
        return "[\"" + String.join("\",\"", values.stream().map(UUID::toString).toList()) + "\"]";
    }
}
