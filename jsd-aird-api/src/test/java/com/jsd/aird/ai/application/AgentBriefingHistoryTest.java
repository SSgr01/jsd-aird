package com.jsd.aird.ai.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.rnd.api.AgentExperimentFacade;
import com.jsd.aird.shared.error.*;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class AgentBriefingHistoryTest {
    private final ObjectMapper json = new ObjectMapper();
    @SuppressWarnings("unchecked")
    @Test void oldPeriodsRecheckCurrentAccessAndVersionButDoNotRevalidateMutableBody() {
        ObjectProvider<BusinessDataService> provider = mock(ObjectProvider.class);
        var service = new AgentSourceAuthorization(null, null, null, null, null);
        service.businessServices(provider, null);
        var experiments = mock(AgentExperimentFacade.class);
        service.experiments(experiments);
        var experiment = UUID.randomUUID();
        var version = UUID.randomUUID();
        var source = json.createObjectNode().put("kind", "BUSINESS_RECORD").put("resource_type", "EXPERIMENT")
            .put("resource_id", experiment.toString()).put("version_id", version.toString()).put("content_sha256", "old");
        service.authorizeBriefingHistory(json.createArrayNode().add(source).add(source.deepCopy()));
        verify(experiments).authorizeHistoricalVersion(experiment, version);
        verifyNoInteractions(provider);
        doThrow(new ApiException(ApiErrorCode.DATA_SCOPE_DENIED))
            .when(experiments).authorizeHistoricalVersion(experiment, version);
        assertThatThrownBy(() -> service.authorizeBriefingHistory(json.createArrayNode().add(source)))
            .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.errorCode()).isEqualTo(ApiErrorCode.DATA_SCOPE_DENIED));
    }
}
