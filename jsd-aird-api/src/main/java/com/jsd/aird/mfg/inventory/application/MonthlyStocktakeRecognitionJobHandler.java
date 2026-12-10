package com.jsd.aird.mfg.inventory.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.ops.application.port.AsyncJobHandler;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import org.springframework.stereotype.Component;

import java.util.UUID;

@Component
public class MonthlyStocktakeRecognitionJobHandler implements AsyncJobHandler {
    private final MonthlyStocktakeService service;
    private final ObjectMapper json;

    public MonthlyStocktakeRecognitionJobHandler(MonthlyStocktakeService service, ObjectMapper json) {
        this.service = service;
        this.json = json;
    }

    @Override public boolean supports(String jobType) { return "INVENTORY_STOCKTAKE_OCR".equals(jobType); }

    @Override public JsonNode handle(JsonNode payload) {
        var stocktakeId = UUID.fromString(payload.path("stocktakeId").asText());
        var fileId = UUID.fromString(payload.path("fileId").asText());
        ActorContext.set(new Actor(UUID.fromString(payload.path("organizationId").asText()),
                UUID.fromString(payload.path("actorId").asText()), "stocktake-ocr"));
        try { return json.valueToTree(service.processRecognition(stocktakeId, fileId)); }
        finally { ActorContext.clear(); }
    }

    @Override public void handleTerminalFailure(JsonNode payload, Exception exception) {
        ActorContext.set(new Actor(UUID.fromString(payload.path("organizationId").asText()),
                UUID.fromString(payload.path("actorId").asText()), "stocktake-ocr"));
        try { service.failRecognition(UUID.fromString(payload.path("stocktakeId").asText()),
                UUID.fromString(payload.path("fileId").asText())); }
        finally { ActorContext.clear(); }
    }
}
