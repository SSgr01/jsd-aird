package com.jsd.aird.iam.infrastructure;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

class KnowledgeVisibilityPolicyValidationTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final JdbcKnowledgeVisibilityPolicy policy = new JdbcKnowledgeVisibilityPolicy(jdbc);
    private final Actor actor = new Actor(UUID.randomUUID(), UUID.randomUUID(), "qa-reader");
    private final UUID target = UUID.randomUUID();

    static Stream<String> malformedScopes() {
        return Stream.of("[]", "\"text\"", "42", "{\"accessScope\":null}",
                "{\"accessScope\":[]}", "{\"accessScope\":\"ALL\"}",
                "{\"accessScope\":{}}", "{\"accessScope\":{\"mode\":\"UNKNOWN\"}}",
                "{\"accessScope\":{\"mode\":\"DEPARTMENT\",\"departmentIds\":[]}}",
                "{\"accessScope\":{\"mode\":\"DEPARTMENT\",\"departmentIds\":\"bad\"}}",
                "{\"accessScope\":{\"mode\":\"PROJECT\",\"projectIds\":[]}}",
                "{\"accessScope\":{\"mode\":\"PROJECT\",\"projectIds\":null}}",
                "{\"accessScope\":{\"mode\":\"PROJECT\",\"projectIds\":[null]}}",
                "{\"accessScope\":{\"mode\":\"PROJECT\",\"projectIds\":[123]}}",
                "{\"accessScope\":{\"mode\":\"PROJECT\",\"projectIds\":[\"' OR true --\"]}}");
    }

    @ParameterizedTest @MethodSource("malformedScopes")
    void rejectsMalformedAndForgedInputWithoutExecutingTargetQueries(String json) throws Exception {
        assertThatThrownBy(() -> policy.normalizeSourceInfo(actor, mapper.readTree(json))).isInstanceOf(ApiException.class);
        verify(jdbc, never()).update(anyString(), any(Object[].class));
        verify(jdbc, never()).queryForObject(contains("SELECT count(*)"), eq(Long.class), any(Object[].class));
    }

    @Test void allAudienceStripsIrrelevantTargetsAndDoesNotMutateTheCaller() throws Exception {
        var source = mapper.readTree("{\"description\":\"来源\",\"accessScope\":{\"mode\":\"ALL\",\"projectIds\":[\"ignored\"],\"includeSubdepartments\":true}}");
        var normalized = policy.normalizeSourceInfo(actor, source);
        assertThat(normalized.path("description").asText()).isEqualTo("来源");
        assertThat(normalized.path("accessScope").size()).isEqualTo(1);
        assertThat(source.path("accessScope").has("projectIds")).isTrue();
        verifyNoInteractions(jdbc);
    }

    @Test void deduplicatesTargetIdsAndValidatesBooleanValues() throws Exception {
        when(jdbc.queryForObject(contains("SELECT count(*)"), eq(Long.class), any(Object[].class))).thenReturn(1L);
        var json = "{\"accessScope\":{\"mode\":\"DEPARTMENT\",\"departmentIds\":[\"" + target + "\",\"" + target + "\"],\"includeSubdepartments\":true}}";
        var source = policy.normalizeSourceInfo(actor, mapper.readTree(json));
        assertThat(source.at("/accessScope/departmentIds")).hasSize(1);
        assertThat(source.at("/accessScope/includeSubdepartments").asBoolean()).isTrue();
        assertThatThrownBy(() -> policy.normalizeSourceInfo(actor, mapper.readTree(json.replace(":true", ":\"true\""))))
                .isInstanceOf(ApiException.class).hasMessageContaining("下级部门");
    }

    @Test void acceptsOneHundredTargetsAndRejectsOneHundredAndOne() {
        var source = mapper.createObjectNode();
        var scope = source.putObject("accessScope").put("mode", "PROJECT");
        var ids = scope.putArray("projectIds");
        for (int i = 0; i < 100; i++) ids.add(UUID.randomUUID().toString());
        when(jdbc.queryForObject(contains("SELECT count(*)"), eq(Long.class), any(Object[].class))).thenReturn(100L);
        assertThat(policy.normalizeSourceInfo(actor, source).at("/accessScope/projectIds")).hasSize(100);
        ids.add(UUID.randomUUID().toString());
        assertThatThrownBy(() -> policy.normalizeSourceInfo(actor, source)).isInstanceOf(ApiException.class).hasMessageContaining("100");
    }

    @Test void missingDepartmentDoesNotSilentlyWidenNewDocuments() {
        assertThatThrownBy(() -> policy.normalizeSourceInfo(actor, null)).isInstanceOf(ApiException.class).hasMessageContaining("未设置部门");
    }

    @Test @SuppressWarnings("unchecked")
    void legacyDepartmentUploadResolvesTheActualAccountDepartment() throws Exception {
        doReturn(List.of(target)).when(jdbc).query(contains("SELECT department_id"), any(RowMapper.class), eq(actor.organizationId()), eq(actor.userId()));
        when(jdbc.queryForObject(contains("SELECT count(*)"), eq(Long.class), any(Object[].class))).thenReturn(1L);
        var result = policy.normalizeSourceInfo(actor, mapper.readTree("{\"visibility\":\"研发部可见\"}"));
        assertThat(result.at("/accessScope/departmentIds/0").asText()).isEqualTo(target.toString());
        assertThat(result.at("/accessScope/includeSubdepartments").asBoolean()).isFalse();
    }
}
