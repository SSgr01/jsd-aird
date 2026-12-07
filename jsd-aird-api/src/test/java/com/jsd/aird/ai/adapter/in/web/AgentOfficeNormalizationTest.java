package com.jsd.aird.ai.adapter.in.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.ai.application.AgentArtifactService;
import com.jsd.aird.ai.application.AgentDelegation;
import com.jsd.aird.ops.application.port.TemplateOfficeNormalizationFacade;
import com.jsd.aird.shared.security.Actor;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AgentOfficeNormalizationTest {
    @Test
    void returnsXlsWorkingCopyWithFidelityWarning() {
        var mapper = new ObjectMapper();
        var delegation = mock(AgentDelegation.class);
        when(delegation.verify("ticket")).thenReturn(new Actor(UUID.randomUUID(), UUID.randomUUID(), "tester"));
        var controller = new AgentToolsController(delegation, null, null, null, mapper,
                mock(AgentArtifactService.class), null, null, null, true, null, null, null);
        var normalization = mock(TemplateOfficeNormalizationFacade.class);
        ReflectionTestUtils.setField(controller, "officeNormalization", normalization);
        when(normalization.normalizeOfficeFile(eq("source.xls"), eq("application/octet-stream"), any()))
                .thenReturn(new TemplateOfficeNormalizationFacade.NormalizedOfficeFile(
                        "source.xls", "source.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        "XLS", "XLSX", new byte[]{2}, "DEGRADED", "XLS 转换告警：转换后单元格样式丢失"));

        var args = mapper.createObjectNode().put("name", "source.xls").put("base64", "AQ==");
        var result = controller.invoke("ticket", new AgentToolsController.ToolRequest("normalize_conversion_office", args));

        assertThat(result).isEqualTo(Map.of("name", "source.xlsx", "base64", "Ag==", "status", "DEGRADED",
                "message", "XLS 转换告警：转换后单元格样式丢失", "original_format", "XLS", "working_format", "XLSX"));
    }
}
