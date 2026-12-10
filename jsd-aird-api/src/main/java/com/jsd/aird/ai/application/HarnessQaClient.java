package com.jsd.aird.ai.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Collection;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import reactor.core.publisher.Flux;
import reactor.core.scheduler.Schedulers;

/** Adapts the public HTTP stream to native dsh tasks without a separate model path. */
@Component
public class HarnessQaClient {
    public record Chunk(String text, int inputTokens, int outputTokens, boolean reset, JsonNode citations, String assistantRoute) {
        public Chunk(String text, int inputTokens, int outputTokens, boolean reset) { this(text, inputTokens, outputTokens, reset, null, null); }
        public Chunk(String text, int inputTokens, int outputTokens) { this(text, inputTokens, outputTokens, false); }
    }

    private final AgentDelegation delegation;
    private final ObjectMapper mapper;
    private final String controlUrl;
    private final boolean enabled;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    public HarnessQaClient(AgentDelegation delegation, ObjectMapper mapper,
            @Value("${app.ai.harness.control-url:http://127.0.0.1:8093}") String controlUrl,
            @Value("${app.ai.harness.qa-enabled:${app.ai.harness.enabled:false}}") boolean enabled) {
        this.delegation = delegation; this.mapper = mapper;
        this.controlUrl = controlUrl.replaceAll("/$", ""); this.enabled = enabled;
    }

    public boolean enabled() { return enabled; }

    public Flux<Chunk> stream(Actor actor, UUID conversationId, UUID userMessageId, String question,
            Collection<UUID> knowledgeCategories, Collection<UUID> dataCategories, boolean webSearch) {
        var body = mapper.createObjectNode().put("canonical_conversation_id", conversationId.toString())
            .put("canonical_user_message_id", userMessageId.toString()).put("question", question);
        var scope = body.putObject("retrieval_scope").put("web_search_enabled", webSearch);
        scope.set("knowledge_category_ids", mapper.valueToTree(knowledgeCategories));
        scope.set("data_category_ids", mapper.valueToTree(dataCategories));
        return streamTask(actor, userMessageId, body);
    }

    public Flux<Chunk> streamAssistant(Actor actor, String question) {
        var messageId = UUID.randomUUID();
        var body = mapper.createObjectNode().put("canonical_conversation_id", UUID.randomUUID().toString())
                .put("canonical_user_message_id", messageId.toString())
                .put("profile", "assistant").put("question", question);
        return streamTask(actor, messageId, body);
    }

    private Flux<Chunk> streamTask(Actor actor, UUID userMessageId, ObjectNode body) {
        if (!enabled) return Flux.error(unavailable());
        // Issue while the request's identity is available; every downstream tool/gate rechecks it.
        var ticket = delegation.issue(actor);
        return Flux.<Chunk>create(sink -> {
            var run = new AtomicReference<UUID>();
            var inputStream = new AtomicReference<InputStream>();
            var cancellationSent = new AtomicBoolean();
            Runnable cancel = () -> {
                var id = run.get();
                if (id != null && cancellationSent.compareAndSet(false, true)) {
                    Schedulers.boundedElastic().schedule(() -> {
                        try { exchange("POST", "/runs/" + id + "/cancel", null, ticket, null); }
                        catch (Exception error) {
                            org.slf4j.LoggerFactory.getLogger(HarnessQaClient.class)
                                .warn("Could not stop native task {} after HTTP cancellation", id);
                        }
                    });
                }
                var input = inputStream.getAndSet(null);
                if (input != null) try { input.close(); } catch (java.io.IOException ignored) { }
            };
            sink.onCancel(cancel::run);
            // Keep admission alive long enough to learn its run ID even if the
            // subscriber cancels while /tasks is still returning.
            Schedulers.boundedElastic().schedule(() -> {
            try {
                var created = exchange("POST", "/tasks", body, ticket, "task:" + userMessageId);
                var id = UUID.fromString(created.path("id").asText());
                run.set(id);
                // Admission may finish after the HTTP client disconnected.
                if (sink.isCancelled()) { cancel.run(); return; }
                long cursor = 0;
                for (int attempt = 0; attempt < 3 && !sink.isCancelled(); attempt++) {
                    try {
                        var request = HttpRequest.newBuilder(URI.create(controlUrl + "/internal/v1/harness/runs/" + id + "/events"))
                            .timeout(Duration.ofMinutes(20)).header("X-Jsd-Agent-Ticket", ticket)
                            .header("Last-Event-ID", Long.toString(cursor)).GET().build();
                        var response = http.send(request, HttpResponse.BodyHandlers.ofInputStream());
                        try (var input = response.body()) {
                            inputStream.set(input);
                            if (sink.isCancelled()) { cancel.run(); return; }
                            if (response.statusCode() != 200) throw unavailable();
                            try (var reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
                                String line;
                                var data = new StringBuilder();
                                while (!sink.isCancelled() && (line = reader.readLine()) != null) {
                                    if (line.startsWith("data:")) data.append(line.substring(5).stripLeading());
                                    else if (line.isEmpty() && !data.isEmpty()) {
                                        var event = mapper.readTree(data.toString()); data.setLength(0);
                                        long seq = event.path("seq").asLong();
                                        if (seq <= cursor) continue;
                                        var payload = event.path("payload");
                                        switch (event.path("type").asText()) {
                                            case "message.started" -> sink.next(new Chunk("", 0, 0, true));
                                            case "message.delta" -> {
                                                var text = payload.path("delta").asText();
                                                sink.next(new Chunk(text, 0, 0));
                                            }
                                            case "message.completed" -> sink.next(new Chunk("",
                                                payload.path("usage").path("input").asInt(), payload.path("usage").path("output").asInt()));
                                            case "run.succeeded" -> {
                                                var text = payload.path("text").asText();
                                                sink.next(new Chunk(text, 0, 0, true, payload.path("citations"), payload.path("assistantRoute").asText(null)));
                                                sink.complete(); return;
                                            }
                                            case "run.failed", "run.cancelled" -> throw unavailable(payload);
                                            default -> { }
                                        }
                                        cursor = seq;
                                    }
                                }
                            }
                        } finally {
                            inputStream.set(null);
                        }
                    } catch (java.io.IOException error) {
                        if (attempt == 2) throw error;
                    }
                    if (sink.isCancelled()) return;
                    var snapshot = exchange("GET", "/runs/" + id, null, ticket, null);
                    if ("SUCCEEDED".equals(snapshot.path("status").asText())) {
                        var text = snapshot.path("result").asText();
                        sink.next(new Chunk(text, 0, 0, true, snapshot.path("citations"), snapshot.path("assistantRoute").asText(null)));
                        sink.complete(); return;
                    }
                    if (java.util.Set.of("FAILED", "CANCELLED").contains(snapshot.path("status").asText())) throw unavailable(snapshot);
                }
                if (!sink.isCancelled()) throw unavailable();
            } catch (Exception error) {
                if (error instanceof InterruptedException) Thread.currentThread().interrupt();
                if (!sink.isCancelled()) sink.error(error);
            }
            });
        });
    }

    private JsonNode exchange(String method, String path, ObjectNode body, String ticket, String key) throws Exception {
        var request = HttpRequest.newBuilder(URI.create(controlUrl + "/internal/v1/harness" + path))
            .timeout(Duration.ofSeconds(150)).header("X-Jsd-Agent-Ticket", ticket).header("Content-Type", "application/json");
        if (key != null) request.header("Idempotency-Key", key);
        var response = http.send(request.method(method, body == null ? HttpRequest.BodyPublishers.noBody()
            : HttpRequest.BodyPublishers.ofString(body.toString())).build(), HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() >= 400) throw unavailable();
        return mapper.readTree(response.body());
    }

    private ApiException unavailable() {
        return new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "问答执行服务暂不可用，请稍后重试");
    }

    private ApiException unavailable(JsonNode failure) {
        var code = failure.path("error").asText(failure.path("code").asText());
        if ("MODEL_QUOTA_UNAVAILABLE".equals(code))
            return new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "模型服务额度暂不可用，请联系管理员检查账户。");
        return unavailable();
    }
}
