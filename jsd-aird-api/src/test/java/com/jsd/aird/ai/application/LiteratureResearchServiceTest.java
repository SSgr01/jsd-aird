package com.jsd.aird.ai.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.kb.api.ResearchKnowledgeFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class LiteratureResearchServiceTest {
    private final ObjectMapper mapper = new ObjectMapper();
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final LiteratureResearchService research = new LiteratureResearchService(jdbc, mapper,
        mock(ResearchKnowledgeFacade.class), mock(AuthorizationService.class),
        mock(AgentSourceAuthorization.class), mock(AgentArtifactStore.class));
    private final UUID conversationId = UUID.randomUUID();
    private final UUID topicId = UUID.randomUUID();
    private final Actor actor = new Actor(UUID.randomUUID(), UUID.randomUUID(), "test", "USER");
    private final String key = "conversation-topic:" + conversationId;

    @BeforeEach
    void existingTopic() {
        ActorContext.set(actor);
        when(jdbc.queryForObject(startsWith("SELECT id FROM ai.research_record"), eq(UUID.class),
            eq("topic"), eq(actor.organizationId()), eq(actor.userId()), eq(key))).thenReturn(topicId);
        when(jdbc.query(startsWith("SELECT id,revision,payload"), org.mockito.ArgumentMatchers.<RowMapper<?>>any(),
            eq("topic"), eq(topicId), eq(actor.organizationId()), eq(actor.userId())))
            .thenAnswer(call -> List.of(mapper.createObjectNode().put("id", topicId.toString()).put("title", "Original topic")));
    }

    @AfterEach
    void clearActor() {
        ActorContext.clear();
    }

    @Test
    void ensureReusesExistingTopicWhenFollowUpTextChanges() {
        var topic = research.ensureConversationTopic(conversationId,
            mapper.createObjectNode().put("title", "Renamed report").put("goal", "Save again"));

        assertThat(topic.path("id").asText()).isEqualTo(topicId.toString());
        assertThat(topic.path("title").asText()).isEqualTo("Original topic");
        verify(jdbc, never()).queryForObject(startsWith("SELECT request_payload"), eq(Boolean.class), any(Object[].class));
    }

    @Test
    void createRejectsChangedPayloadForExistingKey() {
        when(jdbc.queryForObject(startsWith("SELECT request_payload"), eq(Boolean.class),
            anyString(), eq("topic"), eq(topicId), eq(actor.organizationId()), eq(actor.userId()))).thenReturn(false);

        assertThatThrownBy(() -> research.create("topic", mapper.createObjectNode().put("title", "Changed"), key))
            .isInstanceOfSatisfying(ApiException.class,
                error -> assertThat(error.errorCode()).isEqualTo(ApiErrorCode.IDEMPOTENCY_CONFLICT));
    }
}
