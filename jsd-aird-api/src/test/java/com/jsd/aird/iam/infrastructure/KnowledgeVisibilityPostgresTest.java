package com.jsd.aird.iam.infrastructure;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.any;
import org.springframework.test.util.ReflectionTestUtils;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.iam.api.KnowledgeVisibilitySql;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.iam.api.RecordDataScope;
import com.jsd.aird.iam.application.port.IamStore.Binding;
import com.jsd.aird.kb.infrastructure.JdbcKnowledgeRepository;
import com.jsd.aird.platform.web.IsolatedPostgres;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

@EnabledIfEnvironmentVariable(named = "JSD_AIRD_CONSISTENCY_PG_TEST", matches = "true")
class KnowledgeVisibilityPostgresTest {
    private final UUID org = UUID.randomUUID(), foreignOrg = UUID.randomUUID(), user = UUID.randomUUID();
    private final UUID parent = UUID.randomUUID(), child = UUID.randomUUID(), other = UUID.randomUUID();
    private final UUID project = UUID.randomUUID();
    private final Actor actor = new Actor(org, user, "reader");
    private final ObjectMapper mapper = new ObjectMapper();

    @AfterEach void clearActor() { ActorContext.clear(); }

    private IsolatedPostgres database() {
        var db = new IsolatedPostgres(Map.ofEntries(
                Map.entry("iam.department", "department"), Map.entry("iam.app_user", "app_user"),
                Map.entry("iam.project_member", "member"), Map.entry("mdm.project", "project"),
                Map.entry("kb.document", "document"), Map.entry("kb.document_version", "version"),
                Map.entry("kb.document_bibliography", "bibliography"), Map.entry("kb.document_category", "category"),
                Map.entry("kb.publication", "publication"), Map.entry("kb.document_ai_grant", "ai_grant"),
                Map.entry("kb.document_review_revision", "revision"), Map.entry("kb.document_chunk", "chunk"),
                Map.entry("ops.file_object", "file_object"), Map.entry("core.project_reference", "reference"),
                Map.entry("iam.refresh_project_member_identities", "refresh_project_member_identities"),
                Map.entry("iam.sync_project_member_identities", "sync_project_member_identities")));
        db.table("department", "id uuid PRIMARY KEY, organization_id uuid, parent_id uuid, name text, sort_order int DEFAULT 1");
        db.table("app_user", "id uuid PRIMARY KEY, organization_id uuid, department_id uuid, display_name text DEFAULT 'Reader', status text DEFAULT 'ACTIVE'");
        db.table("member", "organization_id uuid, project_id uuid, user_id uuid, member_role text, PRIMARY KEY(organization_id, project_id, user_id)");
        db.table("project", "id uuid PRIMARY KEY, organization_id uuid, deleted boolean DEFAULT false, name text, project_code text, team_members jsonb DEFAULT '[]', owner_user_id uuid");
        db.table("document", """
                id uuid PRIMARY KEY, organization_id uuid, title text, status text DEFAULT 'READY', scan_status text,
                current_version_no int DEFAULT 1, parse_error text, created_at timestamptz DEFAULT now(),
                updated_at timestamptz DEFAULT now(), library_scope text DEFAULT 'INTERNAL', category_id uuid,
                lifecycle_status text DEFAULT 'ACTIVE', current_publication_id uuid, created_by uuid,
                source_info_jsonb jsonb, department_id uuid
                """);
        db.table("version", """
                id uuid PRIMARY KEY, document_id uuid, version_no int DEFAULT 1, original_name text, content_type text,
                size_bytes bigint, sha256 text, file_object_id uuid, review_status text DEFAULT 'PUBLISHED', review_revision int DEFAULT 1
                """);
        db.table("bibliography", "organization_id uuid, version_id uuid, search_text text");
        db.table("category", "id uuid PRIMARY KEY, name text");
        db.table("publication", "id uuid PRIMARY KEY, document_id uuid, document_version_id uuid, review_revision_id uuid, status text, publication_no int, metadata_snapshot_jsonb jsonb");
        db.table("reference", "id uuid PRIMARY KEY, organization_id uuid, resource_type text, resource_id uuid, title text");
        db.table("file_object", "id uuid PRIMARY KEY, organization_id uuid, status text");
        db.table("chunk", "id uuid PRIMARY KEY, document_id uuid, document_version_id uuid, review_revision_id uuid, chunk_role text, content text, search_vector tsvector, page_no int, section text, chunk_no int, created_at timestamptz DEFAULT now()");
        db.table("ai_grant", "document_id uuid PRIMARY KEY, status text, organization_id uuid");
        db.table("revision", "organization_id uuid, document_version_id uuid, status text, revision_no int");
        db.jdbc.update("INSERT INTO iam.department(id,organization_id,parent_id,name) VALUES (?, ?, NULL, '父部门'), (?, ?, ?, '子部门'), (?, ?, NULL, '其他部门')",
                parent, org, child, org, parent, other, org);
        db.jdbc.update("INSERT INTO iam.app_user(id,organization_id,department_id) VALUES (?, ?, ?)", user, org, child);
        db.jdbc.update("INSERT INTO mdm.project(id,organization_id,name,project_code) VALUES (?, ?, '项目', 'P001')", project, org);
        return db;
    }

    private UUID document(IsolatedPostgres db, String mode, String targets) {
        var id = UUID.randomUUID();
        var json = mode == null ? "{\"visibility\":\"研发部可见\"}" : "{\"accessScope\":{\"mode\":\"" + mode + "\"" + targets + "}}";
        db.jdbc.update("INSERT INTO kb.document(id,organization_id,title,created_by,source_info_jsonb) VALUES (?, ?, ?, ?, ?::jsonb)",
                id, org, mode == null ? "legacy" : mode, user, json);
        db.jdbc.update("INSERT INTO kb.document_version(id,document_id,original_name,file_object_id) VALUES (?, ?, 'test.pdf', ?)", id, id, id);
        db.jdbc.update("INSERT INTO ops.file_object VALUES (?, ?, 'ACTIVE')", id, org);
        db.jdbc.update("INSERT INTO kb.publication(id,document_id,document_version_id,review_revision_id,status) VALUES (?, ?, ?, ?, 'CURRENT')", id, id, id, id);
        db.jdbc.update("UPDATE kb.document SET current_publication_id=? WHERE id=?", id, id);
        db.jdbc.update("INSERT INTO kb.document_ai_grant VALUES (?, 'APPROVED', ?)", id, org);
        return id;
    }

    private boolean visible(IsolatedPostgres db, UUID id) {
        return Boolean.TRUE.equals(db.jdbc.queryForObject("SELECT " + KnowledgeVisibilitySql.visible("d", user)
                + " FROM kb.document d WHERE d.organization_id = ? AND d.id = ?", Boolean.class, org, id));
    }

    @Test void departmentsUseIdsAndExplicitDescendantsWithoutCreatorBypass() {
        try (var db = database()) {
            var direct = document(db, "DEPARTMENT", ",\"departmentIds\":[\"" + child + "\"],\"includeSubdepartments\":false");
            var parentOnly = document(db, "DEPARTMENT", ",\"departmentIds\":[\"" + parent + "\"],\"includeSubdepartments\":false");
            var tree = document(db, "DEPARTMENT", ",\"departmentIds\":[\"" + parent + "\"],\"includeSubdepartments\":true");
            assertThat(visible(db, direct)).isTrue();
            assertThat(visible(db, parentOnly)).isFalse();
            assertThat(visible(db, tree)).isTrue();
            db.jdbc.update("UPDATE iam.department SET name='重命名' WHERE id=?", child);
            assertThat(visible(db, direct)).isTrue();
            db.jdbc.update("UPDATE iam.app_user SET department_id=? WHERE id=?", other, user);
            assertThat(visible(db, direct)).isFalse();
            assertThat(visible(db, tree)).isFalse();
        }
    }

    @Test void leavingProjectRevokesEvenAllIamScopeAndHistoricalVersion() {
        try (var db = database()) {
            var id = document(db, "PROJECT", ",\"projectIds\":[\"" + project + "\"]");
            var version = UUID.randomUUID();
            db.jdbc.update("INSERT INTO kb.document_version(id,document_id,version_no) VALUES (?, ?, 2)", version, id);
            var resolver = new JdbcDataScopeResolver(db.jdbc);
            var binding = new Binding("knowledge.view", "ALLOW", "ALL", List.of());
            var check = new PermissionCheck(org, user, "knowledge.view", "KNOWLEDGE", id, "READ");
            assertThat(resolver.resolve(check, binding).allowed()).isFalse();
            db.jdbc.update("INSERT INTO iam.project_member(organization_id,project_id,user_id) VALUES (?, ?, ?)", org, project, user);
            assertThat(resolver.resolve(check, binding).allowed()).isTrue();
            var historical = new PermissionCheck(org, user, "knowledge.view", "KNOWLEDGE", version, "READ");
            assertThat(resolver.resolve(historical, binding).allowed()).isTrue();
            db.jdbc.update("DELETE FROM iam.project_member WHERE user_id=?", user);
            assertThat(resolver.resolve(check, binding).allowed()).isFalse();
            assertThat(resolver.resolve(historical, binding).allowed()).isFalse();
            db.jdbc.update("INSERT INTO iam.project_member(organization_id,project_id,user_id) VALUES (?, ?, ?)", foreignOrg, project, user);
            assertThat(visible(db, id)).isFalse();
        }
    }

    @Test void filteringHappensBeforePageAndCountAndIntersectsIamScope() {
        try (var db = database()) {
            var allowed = document(db, "ALL", "");
            var legacy = document(db, null, "");
            var restricted = document(db, "DEPARTMENT", ",\"departmentIds\":[\"" + other + "\"]");
            document(db, "UNKNOWN", "");
            db.jdbc.update("UPDATE kb.document SET updated_at = now() + interval '1 day' WHERE id = ?", restricted);
            ActorContext.set(actor);
            var repo = new JdbcKnowledgeRepository(db.jdbc);
            var scope = new RecordDataScope("ALL", user, java.util.Set.of());
            var page = repo.listDocuments(org, null, null, null, null, null, null, null, 1, 1, scope);
            assertThat(page).hasSize(1);
            assertThat(page.getFirst().id()).isIn(allowed, legacy);
            assertThat(repo.countDocuments(org, null, null, null, null, null, null, null, scope)).isEqualTo(2);
            var selected = new RecordDataScope("SELECTED", UUID.randomUUID(), java.util.Set.of(restricted));
            assertThat(repo.countDocuments(org, null, null, null, null, null, null, null, selected)).isZero();
            db.jdbc.update("UPDATE kb.document SET source_info_jsonb = '{\"accessScope\":null}' WHERE id = ?", allowed);
            assertThat(visible(db, allowed)).isFalse();
        }
    }

    @Test void projectEditorRosterProjectsToStableAccountsAndRemovalImmediatelyRevokes() throws Exception {
        try (var db = database()) {
            db.jdbc.update("UPDATE mdm.project SET team_members='[\"Reader\"]' WHERE id=?", project);
            var migration = new org.springframework.core.io.ClassPathResource("db/migration/V150__project_member_identity_sync.sql")
                    .getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
            db.jdbc.execute(migration);
            var restricted = document(db, "PROJECT", ",\"projectIds\":[\"" + project + "\"]");
            assertThat(visible(db, restricted)).isTrue();
            db.jdbc.update("UPDATE iam.app_user SET display_name='Renamed' WHERE id=?", user);
            db.jdbc.update("UPDATE mdm.project SET team_members=team_members, name='重命名项目' WHERE id=?", project);
            assertThat(visible(db, restricted)).isTrue();
            db.jdbc.update("UPDATE mdm.project SET team_members='[]' WHERE id=?", project);
            assertThat(visible(db, restricted)).isFalse();
            db.jdbc.update("UPDATE mdm.project SET owner_user_id=? WHERE id=?", user, project);
            assertThat(visible(db, restricted)).isTrue();
            db.jdbc.update("UPDATE mdm.project SET deleted=true WHERE id=?", project);
            assertThat(visible(db, restricted)).isFalse();
        }
    }

    @Test void ambiguousOrUnmatchedProjectNamesNeverGrantAccess() throws Exception {
        try (var db = database()) {
            db.jdbc.update("INSERT INTO iam.app_user(id,organization_id,display_name) VALUES (?, ?, 'Reader')", UUID.randomUUID(), org);
            db.jdbc.update("UPDATE mdm.project SET team_members='[\"Reader\",\"Unknown\"]' WHERE id=?", project);
            db.jdbc.execute(new org.springframework.core.io.ClassPathResource("db/migration/V150__project_member_identity_sync.sql")
                    .getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
            assertThat(db.jdbc.queryForObject("SELECT count(*) FROM iam.project_member", Long.class)).isZero();
        }
    }

    @Test void rankedRetrievalFiltersBeforeLimitIncludingPhraseFallbackAndTitleDiscovery() {
        try (var db = database()) {
            var allowed = document(db, "ALL", "");
            var hidden = document(db, "PROJECT", ",\"projectIds\":[\"" + project + "\"]");
            db.jdbc.update("UPDATE kb.document SET title='Visible Resin Handbook' WHERE id=?", allowed);
            db.jdbc.update("UPDATE kb.document SET title='Hidden Resin Handbook' WHERE id=?", hidden);
            for (var id : List.of(allowed, hidden)) {
                var text = id.equals(hidden) ? "resin resin resin resin resin resin" : "resin filler";
                db.jdbc.update("INSERT INTO kb.document_chunk(id,document_id,document_version_id,review_revision_id,chunk_role,content,search_vector,chunk_no) VALUES (?, ?, ?, ?, 'CHILD', ?, to_tsvector('simple', ?), 1)", id, id, id, id, text, text);
            }
            ActorContext.set(actor);
            var repo = new JdbcKnowledgeRepository(db.jdbc);
            assertThat(repo.fullTextSearch(org, "resin", false, List.of(), 1)).extracting(row -> row.documentId()).containsExactly(allowed);
            assertThat(repo.phraseSearch(org, List.of("resin"), false, List.of(), 1)).extracting(row -> row.documentId()).containsExactly(allowed);
            assertThat(repo.researchDocuments(org, 0, 10)).extracting(row -> row.id()).containsExactly(allowed);
            assertThat(repo.researchTitleMatches(org, List.of("Hidden Resin Handbook"))).isEmpty();
            assertThat(repo.researchTitleMatches(org, List.of("Visible Resin Handbook"))).extracting(row -> row.id()).containsExactly(allowed);
            var authorization = mock(com.jsd.aird.iam.api.AuthorizationService.class);
            when(authorization.resolveScope(any()))
                    .thenReturn(com.jsd.aird.iam.api.DataScopeResolver.ResolvedDataScope.deny("ALL", "PERMISSION_DENIED"));
            ReflectionTestUtils.setField(repo, "authorization", authorization);
            assertThat(repo.fullTextSearch(org, "resin", false, List.of(), 1)).isEmpty();
            when(authorization.resolveScope(any()))
                    .thenReturn(com.jsd.aird.iam.api.DataScopeResolver.ResolvedDataScope.allow("SELF"));
            assertThat(repo.researchTitleMatches(org, List.of("Visible Resin Handbook"))).extracting(row -> row.id()).containsExactly(allowed);
        }
    }

    @Test void projectReferenceCopiesCannotRevealTitlesOrBypassKnowledgeViewPermission() {
        try (var db = database()) {
            var allowed = document(db, "ALL", "");
            var hidden = document(db, "PROJECT", ",\"projectIds\":[\"" + project + "\"]");
            db.jdbc.update("INSERT INTO core.project_reference VALUES (?, ?, 'KNOWLEDGE_DOCUMENT', ?, '可见资料'), (?, ?, 'KNOWLEDGE_DOCUMENT', ?, '机密资料')",
                    UUID.randomUUID(), org, allowed, UUID.randomUUID(), org, hidden);
            var auth = mock(com.jsd.aird.iam.api.AuthorizationService.class);
            when(auth.resolveScope(any())).thenReturn(com.jsd.aird.iam.api.DataScopeResolver.ResolvedDataScope.allow("ALL"));
            var query = "SELECT title FROM core.project_reference r WHERE r.organization_id = ?"
                    + KnowledgeVisibilitySql.referenceCondition("r", actor, auth) + " ORDER BY title LIMIT 1";
            assertThat(db.jdbc.queryForList(query, String.class, org)).containsExactly("可见资料");
            when(auth.resolveScope(any())).thenReturn(com.jsd.aird.iam.api.DataScopeResolver.ResolvedDataScope.deny("ALL", "PERMISSION_DENIED"));
            assertThat(db.jdbc.queryForList("SELECT title FROM core.project_reference r WHERE r.organization_id = ?"
                    + KnowledgeVisibilitySql.referenceCondition("r", actor, auth), String.class, org)).isEmpty();
        }
    }

    @Test void normalizationValidatesTargetsAndDefaultsToActualDepartment() throws Exception {
        try (var db = database()) {
            var policy = new JdbcKnowledgeVisibilityPolicy(db.jdbc);
            var normalized = policy.normalizeSourceInfo(actor, mapper.readTree("{\"description\":\"来源\"}"));
            assertThat(normalized.at("/accessScope/departmentIds/0").asText()).isEqualTo(child.toString());
            assertThat(normalized.at("/accessScope/includeSubdepartments").asBoolean()).isFalse();
            assertThat(normalized.path("description").asText()).isEqualTo("来源");
            assertThat(policy.options(actor).defaultDepartmentId()).isEqualTo(child);
            assertThat(policy.options(actor).projects()).isEmpty();
            db.jdbc.update("INSERT INTO iam.project_member(organization_id,project_id,user_id) VALUES (?, ?, ?)", org, project, user);
            assertThat(policy.options(actor).projects()).hasSize(1);
            assertThatThrownBy(() -> policy.normalizeSourceInfo(actor, mapper.readTree("{\"accessScope\":{\"mode\":\"PROJECT\",\"projectIds\":[]}}")))
                    .isInstanceOf(ApiException.class).hasMessageContaining("必须选择项目");
            var foreign = UUID.randomUUID();
            db.jdbc.update("INSERT INTO iam.department(id,organization_id) VALUES (?, ?)", foreign, foreignOrg);
            assertThatThrownBy(() -> policy.normalizeSourceInfo(actor, mapper.readTree("{\"accessScope\":{\"mode\":\"DEPARTMENT\",\"departmentIds\":[\"" + foreign + "\"]}}")))
                    .isInstanceOf(ApiException.class).hasMessageContaining("不属于本组织");
            db.jdbc.update("UPDATE iam.app_user SET department_id=NULL WHERE id=?", user);
            assertThatThrownBy(() -> policy.normalizeSourceInfo(actor, null)).isInstanceOf(ApiException.class).hasMessageContaining("未设置部门");
        }
    }
}
