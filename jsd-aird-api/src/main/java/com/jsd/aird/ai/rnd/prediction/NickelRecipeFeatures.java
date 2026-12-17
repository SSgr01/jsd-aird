package com.jsd.aird.ai.rnd.prediction;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.DoubleNode;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** The feature definitions used to prepare the five-speed nickel slurry training data. */
final class NickelRecipeFeatures {
    private static final Set<String> TARGETS = Set.of("0.5rpm粘度", "5rpm粘度", "10rpm粘度", "50rpm粘度", "100rpm粘度");
    private static final JsonNode RECIPE = readRecipe();
    static final List<String> RAW = names(RECIPE.path("raw"));
    static final List<String> DERIVED = names(RECIPE.path("outputs"));

    private NickelRecipeFeatures() {}

    static Map<String, String> columns(PredictionRepository.TargetBinding binding) {
        if (!TARGETS.contains(binding.targetName()) || !"modeling-workbench.v1".equals(binding.contractVersion())
                || !"镍浆配方与五转速粘度.csv".equals(binding.definition().path("modelSource").path("datasetName").asText()))
            return Map.of();
        var fields = binding.frozenInputScheme().path("fields");
        if (fields.size() != RAW.size() + DERIVED.size()) return Map.of();
        var columns = new LinkedHashMap<String, String>();
        for (var field : fields) {
            if (!"NUMBER".equals(field.path("valueType").asText())) return Map.of();
            var name = field.path("name").asText();
            var code = field.path("code").asText();
            if (code.isBlank() || columns.put(name, code) != null) return Map.of();
        }
        return columns.keySet().containsAll(RAW) && columns.keySet().containsAll(DERIVED) ? columns : Map.of();
    }

    static Map<String, JsonNode> expand(Map<String, String> columns, Map<String, JsonNode> inputs) {
        var values = new LinkedHashMap<String, Double>();
        for (var name : RAW) {
            var value = inputs.get(columns.get(name));
            if (value == null || !value.isNumber() || value.asDouble() < 0 || !Double.isFinite(value.asDouble()))
                throw new IllegalArgumentException("原料用量须为非负数");
            values.put(name, value.asDouble());
        }
        var result = new LinkedHashMap<>(inputs);
        for (var name : DERIVED) {
            double value = evaluate(RECIPE.path("definitions").path(name), values);
            if (!Double.isFinite(value)) throw new IllegalArgumentException("配方特征计算失败，请检查投料总量");
            result.put(columns.get(name), DoubleNode.valueOf(value));
        }
        return result;
    }

    private static double evaluate(JsonNode node, Map<String, Double> values) {
        if (node.isNumber()) return node.asDouble();
        if (node.isTextual()) {
            var name = node.asText();
            var cached = values.get(name);
            if (cached != null) return cached;
            double value = evaluate(RECIPE.path("definitions").path(name), values);
            values.put(name, value);
            return value;
        }
        double a = evaluate(node.get(1), values);
        return switch (node.get(0).asText()) {
            case "sum" -> {
                double sum = a;
                for (int i = 2; i < node.size(); i++) sum += evaluate(node.get(i), values);
                yield sum;
            }
            case "ln" -> Math.log(a);
            case "multiply" -> a * evaluate(node.get(2), values);
            case "subtract" -> a - evaluate(node.get(2), values);
            case "max" -> Math.max(a, evaluate(node.get(2), values));
            case "clip" -> Math.min(evaluate(node.get(3), values), Math.max(a, evaluate(node.get(2), values)));
            case "ratio" -> divide(a, evaluate(node.get(2), values), evaluate(node.get(2), values));
            case "positive_ratio" -> divide(a, evaluate(node.get(2), values), evaluate(node.get(3), values));
            default -> throw new IllegalStateException("Unknown recipe operation");
        };
    }

    private static double divide(double numerator, double denominator, double condition) {
        return condition > 0 ? numerator / Math.max(denominator, 1e-12) : 0;
    }

    private static List<String> names(JsonNode node) {
        var names = new ArrayList<String>();
        node.forEach(value -> names.add(value.asText()));
        return List.copyOf(names);
    }

    private static JsonNode readRecipe() {
        try (var stream = NickelRecipeFeatures.class.getResourceAsStream("/modeling/nickel-slurry-v1.json")) {
            return new ObjectMapper().readTree(stream);
        } catch (IOException exception) {
            throw new IllegalStateException("Unable to read nickel slurry feature definitions", exception);
        }
    }
}
