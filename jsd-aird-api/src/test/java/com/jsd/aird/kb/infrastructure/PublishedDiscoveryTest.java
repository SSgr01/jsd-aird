package com.jsd.aird.kb.infrastructure;

import com.jsd.aird.platform.web.IsolatedPostgres;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import static org.assertj.core.api.Assertions.*;

@EnabledIfEnvironmentVariable(named="JSD_AIRD_DATASOURCE_URL",matches="jdbc:postgresql://(localhost|127\\.0\\.0\\.1)(:\\d+)?/.*")
class PublishedDiscoveryTest {
    @Test void publishedTagsAreSeparateFromBibliographyAndRespectVersionGrantAndScope() throws Exception {
        try (var db=new IsolatedPostgres(Map.of("kb.document","document","kb.document_version","version",
                "kb.publication","publication","ops.file_object","file_object","kb.document_chunk","chunk",
                "kb.document_ai_grant","ai_grant","kb.document_bibliography","bibliography","kb.metadata_search_text","metadata_search_text"))) {
            db.table("document","id uuid PRIMARY KEY,organization_id uuid,current_version_no int,current_publication_id uuid,lifecycle_status text,title text,category_id uuid");
            db.table("version","id uuid PRIMARY KEY,document_id uuid,version_no int,original_name text,file_object_id uuid");
            db.table("publication","id uuid PRIMARY KEY,document_version_id uuid,review_revision_id uuid,status text,metadata_snapshot_jsonb jsonb");
            db.table("file_object","id uuid PRIMARY KEY,organization_id uuid,status text");
            db.table("chunk","id uuid PRIMARY KEY,document_id uuid,document_version_id uuid,review_revision_id uuid,chunk_role text,page_no int,section text,content text,chunk_no int");
            db.table("ai_grant","organization_id uuid,document_id uuid,status text");
            db.table("bibliography","organization_id uuid,version_id uuid,accepted_jsonb jsonb");
            try(var connection=db.source.getConnection()){KnowledgeMigrationTestSupport.executeSection(connection,"metadata-search");}
            UUID org=UUID.randomUUID(),doc=UUID.randomUUID(),version=UUID.randomUUID(),pub=UUID.randomUUID(),review=UUID.randomUUID(),file=UUID.randomUUID(),category=UUID.randomUUID();
            db.jdbc.update("INSERT INTO kb.document VALUES (?,?,2,?,'ACTIVE','Unpublished draft title',?)",doc,org,pub,category);
            db.jdbc.update("INSERT INTO ops.file_object VALUES (?,?,'ACTIVE')",file,org);
            db.jdbc.update("INSERT INTO kb.document_version VALUES (?,?,2,'source.pdf',?)",version,doc,file);
            db.jdbc.update("INSERT INTO kb.publication VALUES (?,?,?,'CURRENT',?::jsonb)",pub,version,review,"{\"title\":\"Published paper\",\"tags\":[\"自愈材料\"]}");
            db.jdbc.update("INSERT INTO kb.publication VALUES (?,?,?,'SUPERSEDED',?::jsonb)",UUID.randomUUID(),UUID.randomUUID(),UUID.randomUUID(),"{\"tags\":[\"旧版本标签\"]}");
            db.jdbc.update("INSERT INTO kb.document_ai_grant VALUES (?,?,'APPROVED')",org,doc);
            db.jdbc.update("INSERT INTO kb.document_bibliography VALUES (?,?,?::jsonb)",org,version,"{\"title\":\"Accepted paper\",\"authors\":[{\"name\":\"Actual Author\"}],\"doi\":\"10.1234/real.2026\"}");
            for(int i=0;i<30;i++) db.jdbc.update("INSERT INTO kb.document_chunk VALUES (?,?,?,?,'CHILD',1,'Methods','Authorized evidence',?)",UUID.randomUUID(),doc,version,review,i);
            var repo=new JdbcKnowledgeRepository(db.jdbc);
            assertThat(repo.searchPublishedTags(org,List.of("请查自愈材料相关资料"),true,List.of(category),Set.of(doc),20)).hasSize(1);
            assertThat(repo.searchPublishedTags(org,List.of("Actual Author"),true,List.of(),null,20)).isEmpty();
            assertThat(repo.searchPublishedTags(org,List.of("旧版本标签"),true,List.of(),null,20)).isEmpty();
            assertThat(repo.searchPublishedMetadata(org,List.of("10.1234/real.2026"),true,List.of(),null,20)).hasSize(1);
            assertThat(repo.searchPublishedMetadata(org,List.of("Actual Author"),true,List.of(),null,20)).hasSize(1);
            db.jdbc.update("UPDATE kb.document_bibliography SET accepted_jsonb=accepted_jsonb || ?::jsonb", "{\"organization\":\"ACME Institute\",\"document_number\":\"IC3020-XZ\",\"document_kind\":\"Unverified Kind\",\"abstract\":\"Not an identifier\",\"extra_fields\":[{\"label\":\"储存温度\",\"value\":\"4°C\"},{\"label\":\"项目代号\",\"value\":\"Project AX-77\"}]}");
            assertThat(repo.searchPublishedMetadata(org,List.of("ic3020-xz"),true,List.of(),null,20)).hasSize(1);
            assertThat(repo.searchPublishedMetadata(org,List.of("AX-77"),true,List.of(),null,20)).hasSize(1);
            assertThat(repo.searchPublishedMetadata(org,List.of("ACME Institute"),true,List.of(),null,20)).hasSize(1);
            assertThat(repo.searchPublishedMetadata(org,List.of("Unverified Kind"),true,List.of(),null,20)).isEmpty();
            assertThat(repo.searchPublishedMetadata(org,List.of("Not an identifier"),true,List.of(),null,20)).isEmpty();
            assertThat(repo.searchPublishedMetadata(org,List.of("AX-77"),true,List.of(),Set.of(UUID.randomUUID()),20)).isEmpty();
            assertThat(repo.searchPublishedMetadata(UUID.randomUUID(),List.of("AX-77"),false,List.of(),null,20)).isEmpty();
            assertThat(repo.searchPublishedMetadata(org,List.of("Unpublished draft title"),true,List.of(),null,20)).isEmpty();
            assertThat(repo.researchTitleMatches(org, List.of("Unpublished draft title"))).isEmpty();
            assertThat(repo.searchPublishedTags(org,List.of("自愈材料"),true,List.of(),Set.of(),20)).isEmpty();
            assertThat(repo.searchPublishedTags(UUID.randomUUID(),List.of("自愈材料"),true,List.of(),null,20)).isEmpty();
            var title = "Waterborne polyurethane films II catalyst selection Authors";
            db.jdbc.update("UPDATE kb.document SET title = ? WHERE id = ?", title, doc);
            db.jdbc.update("UPDATE kb.publication SET metadata_snapshot_jsonb = jsonb_build_object('title', ?::text) WHERE id = ?", title, pub);
            var cases = List.of(
                new TitleProbe("full-title", "Waterborne polyurethane films II catalyst selection Authors", 1),
                new TitleProbe("title-without-authors", "Waterborne polyurethane films II catalyst selection", 1),
                new TitleProbe("title-case-variant", "WATERBORNE POLYURETHANE FILMS II CATALYST SELECTION", 1),
                new TitleProbe("body-keyword", "catalyst selection", 0),
                new TitleProbe("unrelated-question", "What is the oxygen inhibition mechanism?", 0),
                new TitleProbe("nonexistent-identifier", "ZX-NO-DOCUMENT-754931", 0));
            for (var probe : cases) {
                long start = System.nanoTime();
                var matches = repo.researchTitleMatches(org, List.of(probe.query()));
                double elapsedMs = (System.nanoTime() - start) / 1_000_000.0;
                assertThat(matches).as(probe.name()).hasSize(probe.expected());
                var seeds = repo.searchPublishedTitles(org, List.of(probe.query()), Set.of(doc), 24);
                assertThat(seeds).as(probe.name()).hasSize(probe.expected());
                assertThat(seeds).allSatisfy(seed -> {
                    assertThat(seed.documentId()).isEqualTo(doc);
                    assertThat(seed.content()).isEqualTo("Authorized evidence");
                });
                System.out.printf("title_probe %s candidates=%d seeds=%d lookup_ms=%.2f%n",
                    probe.name(), matches.size(), seeds.size(), elapsedMs);
            }
            var comparison = repo.researchTitleMatches(org, List.of(
                "Waterborne polyurethane films II catalyst selection",
                "Waterborne polyurethane films III isocyanate kinetics"));
            System.out.printf("title_probe comparison-one-title-missing candidates=%d%n", comparison.size());
            var prefix = repo.researchTitleMatches(org, List.of("Waterborne polyurethane"));
            System.out.printf("title_probe ordinary-topic-prefix candidates=%d%n", prefix.size());
            db.jdbc.update("UPDATE kb.document_ai_grant SET status='REVOKED'");
            assertThat(repo.searchPublishedTags(org,List.of("自愈材料"),true,List.of(),null,20)).isEmpty();
            assertThat(repo.searchPublishedMetadata(org,List.of("Actual Author"),true,List.of(),null,20)).isEmpty();
            assertThat(repo.researchTitleMatches(org, List.of("Waterborne polyurethane films II catalyst selection"))).isEmpty();
        }
    }

    private record TitleProbe(String name, String query, int expected) { }
}
