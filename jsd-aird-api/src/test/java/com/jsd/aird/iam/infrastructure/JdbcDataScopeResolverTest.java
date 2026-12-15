package com.jsd.aird.iam.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.verify;

import java.util.List;
import java.util.UUID;

import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.iam.application.port.IamStore.Binding;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;

class JdbcDataScopeResolverTest {

    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final JdbcDataScopeResolver resolver = new JdbcDataScopeResolver(jdbc);
    private final UUID organizationId = UUID.randomUUID();
    private final UUID userId = UUID.randomUUID();
    private final UUID resourceId = UUID.randomUUID();

    @Test
    void allScopeAllowsWithoutResourceLookup() {
        var result = resolver.resolve(check("TEMPLATE"), new Binding("template.view", "ALLOW", "ALL", List.of()));

        assertThat(result.allowed()).isTrue();
        assertThat(result.scopeType()).isEqualTo("ALL");
    }

    @Test
    void normalizedOrganizationScopeAllowsWithoutObjectLookup() {
        var result = resolver.resolve(check("PROJECT"), new Binding("project.view", "ALLOW", "ORG", List.of()));

        assertThat(result.allowed()).isTrue();
        assertThat(result.scopeType()).isEqualTo("ALL");
    }

    @Test
    void customerCreatorAndDepartmentRequireMatchingStoredOwnership() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(false);

        assertThat(resolver.resolve(check("CUSTOMER"),
                new Binding("customer.view", "ALLOW", "CREATOR", List.of())).allowed()).isFalse();
        assertThat(resolver.resolve(check("CUSTOMER"),
                new Binding("customer.view", "ALLOW", "DEPARTMENT", List.of())).allowed()).isFalse();

        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        assertThat(resolver.resolve(check("CUSTOMER"),
                new Binding("customer.view", "ALLOW", "CREATOR", List.of())).allowed()).isTrue();
        verify(jdbc, org.mockito.Mockito.atLeastOnce()).queryForObject(
                contains("mdm.business_partner WHERE organization_id = ? AND created_by = ?"),
                eq(Boolean.class), eq(organizationId), eq(userId), eq(resourceId));
        assertThat(resolver.resolve(check("CUSTOMER"),
                new Binding("customer.view", "ALLOW", "DEPARTMENT", List.of())).allowed()).isTrue();
    }

    @Test
    void projectCreatorComparisonUsesUuidColumn() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);

        assertThat(resolver.resolve(check("PROJECT"),
                new Binding("project.view", "ALLOW", "CREATOR", List.of())).allowed()).isTrue();
        verify(jdbc).queryForObject(
                contains("mdm.project WHERE organization_id=? AND id=? AND deleted=false AND created_by=?"),
                eq(Boolean.class), eq(organizationId), eq(resourceId), eq(userId));
    }

    @Test
    void unsupportedScopeDefaultsToDeny() {
        var result = resolver.resolve(check("UNKNOWN_RESOURCE"), new Binding("test.permission", "ALLOW", "CREATOR", List.of()));

        assertThat(result.allowed()).isFalse();
        assertThat(result.reason()).isEqualTo("RESOURCE_SCOPE_UNSUPPORTED");
    }

    @Test
    void selectedScopeDeniesListsAndAllowsOnlySelectedObjects() {
        var binding = new Binding("template.view", "ALLOW", "SELECTED", List.of(resourceId));

        var listScope = resolver.resolve(check("TEMPLATE", null), binding);
        assertThat(listScope.allowed()).isTrue();
        assertThat(listScope.targetIds()).containsExactly(resourceId);
        assertThat(resolver.resolve(check("TEMPLATE"), binding).allowed()).isTrue();
        assertThat(resolver.resolve(check("TEMPLATE", UUID.randomUUID()), binding).allowed()).isFalse();
    }

    @Test
    void qualitySelectedScopeWithNoTargetsStillAllowsCreatorRecords() {
        var recordBinding = new Binding("quality.view.view", "ALLOW", "SELECTED", List.of());
        var uploadBinding = new Binding("quality.upload.view", "ALLOW", "SELECTED", List.of());
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);

        assertThat(resolver.resolve(check("QUALITY", null), recordBinding).allowed()).isTrue();
        assertThat(resolver.resolve(check("QUALITY_UPLOAD", null), uploadBinding).allowed()).isTrue();
        assertThat(resolver.resolve(check("QUALITY"), recordBinding).allowed()).isTrue();
        assertThat(resolver.resolve(check("QUALITY_UPLOAD"), uploadBinding).allowed()).isTrue();
    }

    @Test
    void qualityDepartmentScopeUsesUploadCreatorDepartmentAndKeepsOwnRecordVisible() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        var binding = new Binding("quality.upload.view", "ALLOW", "DEPARTMENT", List.of());

        assertThat(resolver.resolve(check("QUALITY_UPLOAD"), binding).allowed()).isTrue();
        verify(jdbc).queryForObject(contains("creator.department_id IN (WITH RECURSIVE descendants"),
                eq(Boolean.class), eq(userId), eq(resourceId), eq(organizationId), eq(userId));
    }

    @Test
    void experimentDepartmentScopeClosesExistsQuery() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);

        assertThat(resolver.resolve(check("EXPERIMENT"),
                new Binding("eln.view.view", "ALLOW", "DEPARTMENT", List.of())).allowed()).isTrue();

        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).queryForObject(sql.capture(), eq(Boolean.class),
                eq(userId), eq(resourceId), eq(organizationId));
        assertThat(sql.getValue()).contains("FROM rnd.experiment p");
        assertThat(sql.getValue().chars().filter(c -> c == '(').count())
                .isEqualTo(sql.getValue().chars().filter(c -> c == ')').count());
    }

    @Test
    void selectedCustomerScopeAlsoChecksRecordsCreatedByTheUser() {
        var binding = new Binding("customer.list.view", "ALLOW", "SELECTED", List.of(resourceId));
        var createdCustomer = UUID.randomUUID();
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);

        assertThat(resolver.resolve(check("CUSTOMER", createdCustomer), binding).allowed()).isTrue();
        verify(jdbc).queryForObject(contains("created_by = ? OR ?"), eq(Boolean.class),
                eq(createdCustomer), eq(organizationId), eq(userId), eq(false));
    }

    @Test
    void selectedKnowledgeUploadUsesItsActorColumn() {
        var uploadId = UUID.randomUUID();
        var binding = new Binding("knowledge.upload.view", "ALLOW", "SELECTED", List.of(resourceId));
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);

        assertThat(resolver.resolve(check("KNOWLEDGE_UPLOAD", uploadId), binding).allowed()).isTrue();
        verify(jdbc).queryForObject(contains("kb.upload_task WHERE organization_id = ? AND id = ? AND actor_id = ?"),
                eq(Boolean.class), eq(organizationId), eq(uploadId), eq(userId));
    }

    @Test
    void selectedTemplateScopeResolvesWorkspaceVersionToItsTemplate() {
        var versionId = UUID.randomUUID();
        var binding = new Binding("template.view.view", "ALLOW", "SELECTED", List.of(resourceId));
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);

        assertThat(resolver.resolve(check("TEMPLATE", versionId), binding).allowed()).isTrue();
        verify(jdbc).queryForObject(contains("v.template_id = t.id"), eq(Boolean.class),
                eq(organizationId), eq(versionId), eq(versionId), eq(userId), eq(resourceId));
    }

    @Test
    void templateUploadScopesUseImportJobs() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        var creator = new Binding("template.upload.view", "ALLOW", "CREATOR", List.of());
        var department = new Binding("template.upload.view", "ALLOW", "DEPARTMENT", List.of());
        var selected = new Binding("template.upload.view", "ALLOW", "SELECTED", List.of(resourceId));

        assertThat(resolver.resolve(check("TEMPLATE_IMPORT"), creator).allowed()).isTrue();
        assertThat(resolver.resolve(check("TEMPLATE_IMPORT"), department).allowed()).isTrue();
        assertThat(resolver.resolve(check("TEMPLATE_IMPORT"), selected).allowed()).isTrue();
        assertThat(resolver.resolve(check("TEMPLATE_IMPORT", UUID.randomUUID()), selected).allowed()).isTrue();

        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc, org.mockito.Mockito.times(3)).queryForObject(sql.capture(), eq(Boolean.class), any(Object[].class));
        assertThat(sql.getAllValues()).allSatisfy(value -> assertThat(value).contains("tpl.template_import_job"));
    }

    @Test
    void selectedExperimentChecksItsProjectRelation() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        var projectId = UUID.randomUUID();
        var result = resolver.resolve(check("EXPERIMENT"),
                new Binding("eln.view.view", "ALLOW", "SELECTED", List.of(projectId)));

        assertThat(result.allowed()).isTrue();
        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).queryForObject(sql.capture(), eq(Boolean.class), any(Object[].class));
        assertThat(sql.getValue()).contains("rnd.experiment", "project_id IN (?)", "deleted = false");
    }

    @Test
    void experimentDepartmentScopeClosesTheOuterExists() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        var binding = new Binding("eln.view.view", "ALLOW", "DEPARTMENT", List.of());

        assertThat(resolver.resolve(check("EXPERIMENT"), binding).allowed()).isTrue();
        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).queryForObject(sql.capture(), eq(Boolean.class), eq(userId), eq(resourceId), eq(organizationId));
        assertThat(sql.getValue().strip()).startsWith("SELECT EXISTS (SELECT 1 FROM rnd.experiment")
                .endsWith("\n)");
    }

    @Test
    void selectedExperimentWithoutProjectsStillAllowsItsCreator() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        var binding = new Binding("eln.view.update", "ALLOW", "SELECTED", List.of());

        assertThat(resolver.resolve(check("EXPERIMENT", null), binding).allowed()).isTrue();
        assertThat(resolver.resolve(check("EXPERIMENT"), binding).allowed()).isTrue();
        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).queryForObject(sql.capture(), eq(Boolean.class), any(Object[].class));
        assertThat(sql.getValue()).contains("rnd.experiment", "created_by = ?")
                .doesNotContain("project_id IN");
    }

    @Test
    void spectrumUploadScopeUsesRequestId() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        var selected = new Binding("spectrum.upload.delete", "ALLOW", "SELECTED", List.of());
        var creator = new Binding("spectrum.upload.delete", "ALLOW", "CREATOR", List.of());

        assertThat(resolver.resolve(check("SPECTRUM_UPLOAD"), selected).allowed()).isTrue();
        assertThat(resolver.resolve(check("SPECTRUM_UPLOAD"), creator).allowed()).isTrue();
        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc, org.mockito.Mockito.times(2)).queryForObject(sql.capture(), eq(Boolean.class), any(Object[].class));
        assertThat(sql.getAllValues()).allSatisfy(value ->
                assertThat(value).contains("spc.chart_upload_attempt", "request_id = ?"));
    }

    @Test
    void knowledgeUploadCreatorScopeUsesTaskActor() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        var result = resolver.resolve(check("KNOWLEDGE_UPLOAD"),
                new Binding("knowledge.upload.create", "ALLOW", "CREATOR", List.of()));

        assertThat(result.allowed()).isTrue();
        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).queryForObject(sql.capture(), eq(Boolean.class), any(Object[].class));
        assertThat(sql.getValue()).contains("kb.upload_task", "actor_id = ?");
    }

    @Test
    void knowledgeUploadDepartmentScopeChecksDescendantDepartment() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        assertThat(resolver.resolve(check("KNOWLEDGE_UPLOAD"),
                new Binding("knowledge.upload.view", "ALLOW", "DEPARTMENT", List.of())).allowed()).isTrue();
        verify(jdbc).queryForObject(contains("kb.upload_task p"), eq(Boolean.class),
                eq(userId), eq(resourceId), eq(organizationId));
    }

    @Test
    void spectrumUploadDepartmentScopeAcceptsRecordAndRequestIds() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        assertThat(resolver.resolve(check("SPECTRUM_UPLOAD"),
                new Binding("spectrum.upload.view", "ALLOW", "DEPARTMENT", List.of())).allowed()).isTrue();
        verify(jdbc).queryForObject(contains("(p.id = ? OR p.request_id = ?)"), eq(Boolean.class),
                eq(userId), eq(resourceId), eq(resourceId), eq(organizationId));
    }

    @Test
    void selectedProductionOrderWithoutProjectRelationRetainsOnlyCreatorAccess() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        var projectId = UUID.randomUUID();
        var result = resolver.resolve(check("PRODUCTION"),
                new Binding("production.view.view", "ALLOW", "SELECTED", List.of(projectId)));

        assertThat(result.allowed()).isTrue();
        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).queryForObject(sql.capture(), eq(Boolean.class), any(Object[].class));
        assertThat(sql.getValue()).contains("mfg.production_order", "created_by = ?").doesNotContain("project_id");
    }

    @Test
    void selectedProductionUploadChecksProjectRelation() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        var projectId = UUID.randomUUID();
        var result = resolver.resolve(check("PRODUCTION_UPLOAD"),
                new Binding("production.view.view", "ALLOW", "SELECTED", List.of(projectId)));

        assertThat(result.allowed()).isTrue();
        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).queryForObject(sql.capture(), eq(Boolean.class), any(Object[].class));
        assertThat(sql.getValue()).contains("mfg.production_upload", "project_id IN (?)", "status <> 'DELETED'");
    }

    @Test
    void selectedStandardChecksTheMethodId() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        var binding = new Binding("research-test.standard.view", "ALLOW", "SELECTED", List.of(resourceId));
        var check = new PermissionCheck(organizationId, userId, "research-test.standard.view",
                "RESEARCH_TEST", resourceId, "READ");
        assertThat(resolver.resolve(check, binding).allowed()).isTrue();

        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).queryForObject(sql.capture(), eq(Boolean.class), any(Object[].class));
        // The resource ID is checked against the method itself, not its project.
        assertThat(sql.getValue()).contains("record_type = 'STANDARD'").doesNotContain("project_id IN");
    }

    @Test
    void selfScopeUsesDatabaseOwnershipAndDoesNotDefaultToAll() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        var result = resolver.resolve(check("KNOWLEDGE"), new Binding("knowledge.manage", "ALLOW", "SELF", List.of()));

        assertThat(result.allowed()).isTrue();
        assertThat(result.scopeType()).isEqualTo("SELF");
    }

    @Test
    void creatorScopeSupportsProjects() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);

        var result = resolver.resolve(check("PROJECT"),
                new Binding("project.view", "ALLOW", "CREATOR", List.of()));

        assertThat(result.allowed()).isTrue();
        assertThat(result.scopeType()).isEqualTo("SELF");
    }

    @Test
    void departmentScopeChecksTheProjectsStoredDepartment() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(false);
        assertThat(resolver.resolve(check("PROJECT"),
                new Binding("project.view", "ALLOW", "DEPARTMENT", List.of())).allowed()).isFalse();

        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        assertThat(resolver.resolve(check("PROJECT"),
                new Binding("project.view", "ALLOW", "DEPARTMENT", List.of())).allowed()).isTrue();
    }

    @Test
    void selfScopeSupportsResearchTestReportsAndStandards() {
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);

        var report = resolver.resolve(check("RESEARCH_TEST"),
                new Binding("research-test.report.update", "ALLOW", "SELF", List.of()));
        var standard = resolver.resolve(check("RESEARCH_TEST"),
                new Binding("research-test.standard.update", "ALLOW", "SELF", List.of()));

        assertThat(report.allowed()).isTrue();
        assertThat(report.scopeType()).isEqualTo("SELF");
        assertThat(standard.allowed()).isTrue();
        assertThat(standard.scopeType()).isEqualTo("SELF");
    }

    @Test
    void projectAndCategoryEmptyTargetsAreDenied() {
        assertThat(resolver.resolve(check("EXPERIMENT"), new Binding("experiment.manage", "ALLOW", "PROJECT", List.of()))
                .allowed()).isFalse();
        assertThat(resolver.resolve(check("KNOWLEDGE"), new Binding("knowledge.manage", "ALLOW", "CATEGORY", List.of()))
                .allowed()).isFalse();
    }

    private PermissionCheck check(String resourceType) {
        return check(resourceType, resourceId);
    }

    private PermissionCheck check(String resourceType, UUID id) {
        return new PermissionCheck(organizationId, userId, "test.permission", resourceType, id, "READ");
    }
}
