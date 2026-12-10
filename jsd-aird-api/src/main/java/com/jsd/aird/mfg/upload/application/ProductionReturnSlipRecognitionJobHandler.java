package com.jsd.aird.mfg.upload.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.ops.application.port.AsyncJobHandler;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import java.util.UUID;
import org.springframework.stereotype.Component;

@Component
public class ProductionReturnSlipRecognitionJobHandler implements AsyncJobHandler {
    private final ProductionReturnSlipService service;
    private final ObjectMapper json;

    public ProductionReturnSlipRecognitionJobHandler(ProductionReturnSlipService service, ObjectMapper json) {
        this.service = service;
        this.json = json;
    }

    @Override public boolean supports(String jobType) {
        return "PRODUCTION_RETURN_SLIP_OCR".equals(jobType);
    }

    @Override public JsonNode handle(JsonNode payload) {
        var organizationId = UUID.fromString(payload.path("organizationId").asText());
        var actorId = UUID.fromString(payload.path("actorId").asText());
        ActorContext.set(new Actor(organizationId, actorId, "return-slip-ocr"));
        try {
            return json.valueToTree(service.processRecognition(
                    UUID.fromString(payload.path("uploadId").asText()),
                    UUID.fromString(payload.path("fileId").asText()),
                    payload.path("revision").asInt()));
        } finally {
            ActorContext.clear();
        }
    }

    @Override public boolean isRetryable(Exception exception) {
        return !(exception instanceof com.jsd.aird.shared.error.ApiException api
                && api.errorCode() == com.jsd.aird.shared.error.ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT);
    }

    @Override public void handleTerminalFailure(JsonNode payload, Exception exception) {
        var organizationId = UUID.fromString(payload.path("organizationId").asText());
        var actorId = UUID.fromString(payload.path("actorId").asText());
        ActorContext.set(new Actor(organizationId, actorId, "return-slip-ocr"));
        try {
            service.failRecognition(UUID.fromString(payload.path("uploadId").asText()),
                    UUID.fromString(payload.path("fileId").asText()), payload.path("revision").asInt(),
                    exception.getMessage());
        } finally {
            ActorContext.clear();
        }
    }
}
