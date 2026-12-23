package com.jsd.aird.iam.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

class CreatorDeleteResolverTest {
    private final JdbcTemplate jdbc = org.mockito.Mockito.mock(JdbcTemplate.class);
    private final CreatorDeleteResolver resolver = new CreatorDeleteResolver(jdbc);
    private final UUID organization = UUID.randomUUID();
    private final UUID user = UUID.randomUUID();
    private final UUID record = UUID.randomUUID();

    @Test
    void permitsOnlyRecordsCreatedByTheActor() {
        var path = "/api/v1/projects/" + record;
        when(jdbc.queryForObject(any(String.class), eq(Boolean.class), eq(organization), eq(record), eq(user)))
                .thenReturn(true, false);
        assertThat(resolver.owns(path, organization, user)).isTrue();
        assertThat(resolver.owns(path, organization, user)).isFalse();
    }

    @Test
    void excludesConfigurationAndNestedPaths() {
        assertThat(resolver.owns("/api/v1/knowledge/categories/" + record, organization, user)).isFalse();
        assertThat(resolver.owns("/api/v1/projects/" + record + "/tasks/" + UUID.randomUUID(), organization, user)).isFalse();
        verifyNoInteractions(jdbc);
    }

    @Test
    void recognizesReportStandardAndKnowledgeUploads() {
        when(jdbc.queryForObject(any(String.class), eq(Boolean.class), eq(organization), eq(record), eq(user)))
                .thenReturn(true);
        assertThat(resolver.owns("/api/v1/comprehensive-reports/uploads/" + record, organization, user)).isTrue();
        assertThat(resolver.owns("/api/v1/test-standards/uploads/" + record, organization, user)).isTrue();
        assertThat(resolver.owns("/api/v1/knowledge/upload-tasks/" + record, organization, user)).isTrue();
        verify(jdbc).queryForObject(
                "SELECT EXISTS (SELECT 1 FROM kb.upload_task WHERE organization_id = ? AND id = ? AND actor_id = ?)",
                Boolean.class, organization, record, user);
    }
}
