package com.jsd.aird.iam.infrastructure;

import com.jsd.aird.iam.api.*;
import com.jsd.aird.shared.business.BusinessDataAccess;
import com.jsd.aird.shared.security.Actor;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class FileBusinessPermissionResolverTest {
    @Test void returnSlipFileQueriesBindEveryPlaceholder() {
        var jdbc = mock(JdbcTemplate.class);
        var auth = mock(AuthorizationService.class);
        var policy = mock(BusinessDataAccess.class);
        var org = UUID.randomUUID();
        var file = UUID.randomUUID();
        var actor = new Actor(org, UUID.randomUUID(), "reader");
        doReturn(List.of(actor.userId())).when(jdbc).query(contains("ops.file_object"), any(RowMapper.class), eq(org), eq(file));
        when(jdbc.queryForList(anyString(), any(Object[].class))).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            Object[] args = Arrays.copyOfRange(invocation.getArguments(), 1, invocation.getArguments().length);
            assertThat(args).hasSize((int) sql.chars().filter(ch -> ch == '?').count());
            return List.of();
        });
        when(jdbc.query(contains("source_owner"), any(RowMapper.class), any(Object[].class))).thenAnswer(invocation -> {
            String sql = invocation.getArgument(0);
            Object[] args = Arrays.copyOfRange(invocation.getArguments(), 2, invocation.getArguments().length);
            assertThat(args).hasSize((int) sql.chars().filter(ch -> ch == '?').count());
            return List.of();
        });

        assertThat(new FileBusinessPermissionResolver(jdbc, auth, List.of(policy)).mayRead(actor, file)).isFalse();
    }

    @Test void departmentKnowledgeDocumentDownloadChecksDocumentScope() {
        var jdbc = mock(JdbcTemplate.class);
        var auth = mock(AuthorizationService.class);
        UUID org = UUID.randomUUID(), document = UUID.randomUUID(), file = UUID.randomUUID(), user = UUID.randomUUID();
        var actor = new Actor(org, user, "reader");
        doReturn(List.of(user)).when(jdbc).query(contains("ops.file_object"), any(RowMapper.class), eq(org), eq(file));
        when(jdbc.query(contains("source_owner"), any(RowMapper.class), any(Object[].class))).thenAnswer(invocation -> {
            var rs = mock(java.sql.ResultSet.class);
            when(rs.getString(1)).thenReturn("knowledge.view.view");
            when(rs.getObject(2, UUID.class)).thenReturn(document);
            RowMapper<?> mapper = invocation.getArgument(1);
            return List.of(mapper.mapRow(rs, 0));
        });
        when(auth.check(any(PermissionCheck.class))).thenReturn(new PermissionDecision(true, "knowledge.download", "ALLOW", "DEPARTMENT", "TEST"));
        when(auth.resolveScope(any(PermissionCheck.class))).thenReturn(DataScopeResolver.ResolvedDataScope.allow("DEPARTMENT"));

        assertThat(new FileBusinessPermissionResolver(jdbc, auth).mayRead(actor, file)).isTrue();
        verify(auth).check(argThat(check -> "KNOWLEDGE".equals(check.resourceType())
                && document.equals(check.resourceId())));
    }

    @Test void originalFileRequiresBothRecordReadAndDownloadWithoutLegacyFallback() {
        var jdbc=mock(JdbcTemplate.class);var auth=mock(AuthorizationService.class);var policy=mock(BusinessDataAccess.class);
        UUID org=UUID.randomUUID(),id=UUID.randomUUID(),file=UUID.randomUUID(),user=UUID.randomUUID();
        var actor=new Actor(org,user,"xumeng");
        doReturn(List.of(user)).when(jdbc).query(contains("ops.file_object"),any(RowMapper.class),eq(org),eq(file));
        when(jdbc.queryForList(anyString(),any(Object[].class))).thenReturn(List.of(Map.of("type","QUALITY_RECORD","id",id)));
        doReturn(List.of()).when(jdbc).query(contains("source_owner"),any(RowMapper.class),any(Object[].class));
        when(policy.resourceTypes()).thenReturn(Set.of("QUALITY_RECORD"));
        when(policy.allowed(eq(actor),eq("QUALITY_RECORD"),eq(id),eq("READ"),any())).thenReturn(true);
        when(policy.allowed(eq(actor),eq("QUALITY_RECORD"),eq(id),eq("DOWNLOAD"),any())).thenReturn(false);
        var resolver=new FileBusinessPermissionResolver(jdbc,auth,List.of(policy));
        assertThat(resolver.mayRead(actor,file)).isFalse();
        verifyNoInteractions(auth);
        when(policy.allowed(eq(actor),eq("QUALITY_RECORD"),eq(id),eq("DOWNLOAD"),any())).thenReturn(true);
        assertThat(resolver.mayRead(actor,file)).isTrue();
    }
    @Test void uploadAssociationCannotBypassKnowledgeAudienceOrMissingViewPermission() {
        var jdbc = mock(JdbcTemplate.class);
        var auth = mock(AuthorizationService.class);
        var org = UUID.randomUUID(); var file = UUID.randomUUID(); var document = UUID.randomUUID();
        var actor = new Actor(org, UUID.randomUUID(), "reader");
        doReturn(List.of(actor.userId())).when(jdbc).query(contains("ops.file_object"), any(RowMapper.class), eq(org), eq(file));
        doReturn(List.of(document)).when(jdbc).query(contains("SELECT DISTINCT d.id FROM kb.document"), any(RowMapper.class), eq(org), eq(file));
        when(auth.check(new PermissionCheck(org, actor.userId(), "knowledge.view", "KNOWLEDGE", document, "READ")))
                .thenReturn(PermissionDecision.denied("knowledge.view"));
        assertThat(new FileBusinessPermissionResolver(jdbc, auth).mayRead(actor, file)).isFalse();
        verify(auth, never()).resolveScope(any());
    }

}
