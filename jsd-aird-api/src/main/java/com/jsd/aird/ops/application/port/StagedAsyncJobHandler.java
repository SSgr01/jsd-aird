package com.jsd.aird.ops.application.port;

import com.fasterxml.jackson.databind.JsonNode;

public interface StagedAsyncJobHandler extends AsyncJobHandler {
    String nextJobType(String jobType);

    JsonNode handleStage(String jobType, JsonNode payload, ExecutionContext context);
}
