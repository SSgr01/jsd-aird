package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.MissingNode;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;

import java.util.HashSet;
import java.util.List;
import java.util.Objects;

final class RoundExperience {
    record Reference(String experimentId, String experimentVersionId, String sampleKey) {
        static Reference of(JsonNode row) {
            return new Reference(row.path("experimentId").asText(), row.path("experimentVersionId").asText(), row.path("sampleKey").asText());
        }
    }

    record Context(String note, List<Reference> references) {
        Context {
            note = Objects.toString(note, "").strip();
            references = references == null ? List.of() : references;
            if (note.length() > 1500 || references.size() > 6 || new HashSet<>(references).size() != references.size())
                throw invalid("实验经验限 1500 字，最多引用 6 条不同的正式实测");
        }
    }

    record Suggestion(String kind, String text, String code, String unit, Double minimum, Double maximum, Integer groups) {}

    record Confirmation(Context context, List<Suggestion> adopted) {}

    private RoundExperience() {}

    static List<JsonNode> readings(Context context, List<JsonNode> observations) {
        return context.references().stream().map(reference -> observations.stream()
                .filter(row -> "COMPARABLE".equals(row.path("comparisonStatus").asText()) && Reference.of(row).equals(reference))
                .findFirst().orElseThrow(() -> invalid("引用的实测已变更或不可用，请重新选择"))).toList();
    }

    static void validate(Suggestion suggestion, JsonNode request, int maxGroups) {
        if (suggestion == null || suggestion.kind() == null || suggestion.text() == null
                || suggestion.text().isBlank() || suggestion.text().length() > 400)
            throw invalid("实验经验建议无效");
        switch (suggestion.kind()) {
            case "HYPOTHESIS" -> { }
            case "GROUPS" -> {
                if (suggestion.groups() == null || suggestion.groups() < 1 || suggestion.groups() > maxGroups)
                    throw invalid("本轮组数必须在剩余预算和当前轮次上限内");
            }
            case "BOUND" -> {
                var feature = find(request.path("features"), suggestion.code());
                var column = find(request.path("columns"), suggestion.code());
                var min = suggestion.minimum();
                var max = suggestion.maximum();
                if (!"NUMERIC".equals(feature.path("kind").asText())
                        || !feature.path("minimum").isNumber() || !feature.path("maximum").isNumber()
                        || !column.path("unit").asText().equals(Objects.toString(suggestion.unit(), ""))
                        || min == null || max == null || !Double.isFinite(min) || !Double.isFinite(max)
                        || min > max || min < feature.path("minimum").asDouble() || max > feature.path("maximum").asDouble())
                    throw invalid("因素范围或单位与本轮配置不兼容");
            }
            default -> throw invalid("当前流程不支持应用此条件");
        }
    }

    static JsonNode find(JsonNode fields, String code) {
        for (var field : fields) if (field.path("code").asText().equals(code)) return field;
        return MissingNode.getInstance();
    }

    static JsonNode snapshot(ObjectMapper json, Confirmation confirmation, List<JsonNode> observations) {
        if (confirmation == null) return json.missingNode();
        var context = confirmation.context();
        var adopted = confirmation.adopted();
        if (context == null || (context.note().isBlank() && context.references().isEmpty())
                || adopted == null || adopted.size() > 12)
            throw invalid("请填写实验经验或选择正式实测，并确认需要采用的建议");
        var snapshot = json.createObjectNode().put("note", context.note());
        snapshot.set("adopted", json.valueToTree(adopted));
        var references = snapshot.putArray("references");
        for (var row : readings(context, observations)) {
            var reference = references.addObject();
            for (var field : List.of("experimentId", "experimentVersionId", "sampleKey", "value")) reference.set(field, row.path(field));
        }
        return snapshot;
    }

    static ApiException invalid(String message) {
        return new ApiException(ApiErrorCode.VALIDATION_ERROR, message);
    }
}
