package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;

import java.math.BigDecimal;
import java.math.MathContext;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.function.Predicate;

final class BayesianRoundBudget {
    record Policy(int groupsPerRound, Integer totalGroups, Integer maxRounds, Integer patience, Double minimumImprovementPercent) {
        int batch(int remaining) { return Math.min(groupsPerRound, remaining); }
    }

    record Status(int round, int allocatedGroups, Integer remainingGroups, int nextCandidateCount,
                  int consecutiveLowImprovement, Double improvementPercent, String stopReason, int newReadings,
                  TargetStatus targetStatus) {}
    record TargetStatus(BigDecimal targetValue, BigDecimal tolerance, BigDecimal lower, BigDecimal upper,
                        TargetReading closestReading, boolean reached) {}
    record TargetReading(BigDecimal value, String experimentId, String experimentVersionId, String sampleKey) {}
    record TrainingData(List<JsonNode> rows, List<JsonNode> readings) {}

    private BayesianRoundBudget() {}

    static Policy policy(JsonNode request) {
        var node = request.path("roundPolicy");
        if (!node.isMissingNode() && !node.isObject()) throw invalid("实验预算格式无效");
        var count = integer(node.isObject() ? node : request, node.isObject() ? "groupsPerRound" : "candidateCount", 96, "每轮实验组数");
        var total = integer(node, "totalGroups", 800, "总实验预算");
        var rounds = integer(node, "maxRounds", 100, "最大轮数");
        var patience = integer(node, "patience", 100, "连续改善不足轮数");
        var percent = node.path("minimumImprovementPercent");
        if (patience != null && (!percent.isNumber() || !Double.isFinite(percent.asDouble())
                || percent.asDouble() <= 0 || percent.asDouble() > 100)) {
            throw invalid("最小改善比例应大于 0 且不超过 100%");
        }
        if (patience == null && node.hasNonNull("minimumImprovementPercent")) throw invalid("请设置连续改善不足轮数");
        return new Policy(count == null ? 4 : count, total, rounds, patience, patience == null ? null : percent.asDouble());
    }

    static Status status(OptimizationRepository.RunRow run, List<JsonNode> manifest) {
        var request = run.request();
        var policy = policy(request);
        var state = request.path("roundState");
        int round = state.path("number").asInt(1);
        int allocated = state.path("allocatedBefore").asInt() + run.result().path("actualCandidateCount").asInt();
        Integer remaining = policy.totalGroups() == null ? null : Math.max(0, policy.totalGroups() - allocated);
        var prior = new HashSet<String>();
        request.path("observationManifest").forEach(reading -> prior.add(identity(reading)));
        var fresh = manifest.stream().filter(reading -> !prior.contains(identity(reading))).toList();
        var nominal = NominalTarget.from(request);
        var targetStatus = targetStatus(nominal, manifest);
        int streak = state.path("consecutiveLowImprovement").asInt();
        Double improvement = null;
        if (policy.patience() != null && !fresh.isEmpty()) {
            boolean minimize = "MINIMIZE".equals(request.path("direction").asText());
            var target = request.path("target").asText();
            var previousBest = best(request.path("rows"), target, minimize, nominal);
            var nextBest = best(fresh, "value", minimize, nominal);
            if (previousBest != null && nextBest != null) {
                var before = previousBest;
                var after = nextBest;
                var gain = (minimize || nominal != null ? before.subtract(after) : after.subtract(before)).max(BigDecimal.ZERO);
                if (gain.signum() > 0 && before.signum() == 0) {
                    streak = 0;
                } else {
                    var absoluteBaseline = before.abs();
                    var scaledGain = gain.movePointRight(2);
                    double percent = gain.signum() == 0 ? 0 : scaledGain.divide(absoluteBaseline, MathContext.DECIMAL64).doubleValue();
                    if (Double.isFinite(percent)) improvement = percent;
                    boolean belowThreshold = gain.signum() == 0 || scaledGain.compareTo(
                            absoluteBaseline.multiply(BigDecimal.valueOf(policy.minimumImprovementPercent()))) < 0;
                    streak = belowThreshold ? streak + 1 : 0;
                }
            }
        }
        String reason = null;
        boolean reached = targetStatus != null && targetStatus.reached();
        if (request.has("objectives")) {
            boolean onlyMatches = true;
            for (var goal:request.path("objectives")) if (!"MATCH".equals(goal.path("direction").asText())) onlyMatches=false;
            reached = onlyMatches && manifest.stream().anyMatch(r -> matchesAll(request, r));
            targetStatus = null;
        }
        if (reached) reason = "TARGET_REACHED";
        else if (remaining != null && remaining == 0) reason = "BUDGET_EXHAUSTED";
        else if (policy.maxRounds() != null && round >= policy.maxRounds()) reason = "ROUND_LIMIT";
        else if (policy.patience() != null && streak >= policy.patience()) reason = "LOW_IMPROVEMENT";
        else if ("BLOCKED".equals(run.outcomeStatus()) && fresh.isEmpty()) reason = "NO_CANDIDATES";
        return new Status(round, allocated, remaining, reason == null ? policy.batch(remaining == null ? Integer.MAX_VALUE : remaining) : 0,
                streak, improvement, reason, fresh.size(), targetStatus);
    }

    static String stopMessage(String reason) {
        return switch (reason) {
            case "BUDGET_EXHAUSTED" -> "已用完总实验预算";
            case "ROUND_LIMIT" -> "已达到最大轮数";
            case "LOW_IMPROVEMENT" -> "连续多轮改善低于设定阈值";
            case "NO_CANDIDATES" -> "当前数据和范围无法生成可用方案";
            case "TARGET_REACHED" -> "正式实测已进入目标容差";
            default -> throw new IllegalArgumentException(reason);
        };
    }

    private static boolean matchesAll(JsonNode request,JsonNode reading) {
        for (var goal:request.path("objectives")) {
            var value=reading.path("metrics").path("objectiveValues").path(goal.path("code").asText());
            if (!value.isNumber() || value.decimalValue().subtract(goal.path("targetValue").decimalValue()).abs()
                    .compareTo(goal.path("tolerance").decimalValue())>0) return false;
        }
        return true;
    }

    static String identity(JsonNode reading) {
        return reading.path("experimentId").asText() + ":" + reading.path("experimentVersionId").asText() + ":" + reading.path("sampleKey").asText();
    }

    static TrainingData trainingData(JsonNode request, List<JsonNode> manifest, Predicate<JsonNode> currentSource) {
        var rows = new ArrayList<JsonNode>();
        var readings = new ArrayList<JsonNode>();
        var samples = new HashSet<String>();
        var target = request.path("target").asText();
        var features = request.path("features");
        for (var row : request.path("baseRows")) {
            var values = row.path("values");
            if (complete(values, target, features) && completeGoals(request,values) && currentSource.test(row)
                    && samples.add(row.path("sourceExperimentId").asText() + ":" + row.path("sampleKey").asText())) {
                rows.add(values);
            }
        }
        for (var reading : manifest) {
            if (!target.equals(reading.path("fieldCode").asText()) || !(reading.path("actualInputs") instanceof ObjectNode inputs)) continue;
            var values = inputs.deepCopy();
            values.set(target, reading.path("value"));
            for (var goal:request.path("objectives")) {
                var code=goal.path("code").asText();
                values.set(code,reading.path("metrics").path("objectiveValues").path(code));
            }
            if (complete(values, target, features) && completeGoals(request,values)
                    && samples.add(reading.path("experimentId").asText() + ":" + reading.path("sampleKey").asText())) {
                rows.add(values);
                readings.add(reading);
            }
        }
        return new TrainingData(List.copyOf(rows), List.copyOf(readings));
    }

    static String trainingBlocker(JsonNode request, TrainingData training) {
        if (training.rows().size() < 4) return "当前仅有 " + training.rows().size() + " 条有效训练记录，下一轮至少需要 4 条";
        var target = request.path("target").asText();
        if (training.rows().stream().map(row -> row.path(target).asDouble()).distinct().limit(2).count() < 2) {
            return "有效训练记录的 Y 值相同，请补充不同结果的正式读数";
        }
        return null;
    }

    private static boolean completeGoals(JsonNode request, JsonNode values) {
        for (var goal:request.path("objectives")) if (!values.path(goal.path("code").asText()).isNumber()) return false;
        return true;
    }

    static boolean complete(JsonNode row, String target, JsonNode features) {
        var y = row.path(target);
        if (!y.isNumber() || !Double.isFinite(y.asDouble())) return false;
        for (var feature : features) {
            var x = row.path(feature.path("code").asText());
            if (x.isMissingNode() || x.isNull() || x.isContainerNode() || x.isTextual() && x.asText().isBlank()
                    || "NUMERIC".equals(feature.path("kind").asText()) && (!x.isNumber() || !Double.isFinite(x.asDouble()))) {
                return false;
            }
        }
        return true;
    }

    private static TargetStatus targetStatus(NominalTarget target, List<JsonNode> manifest) {
        if (target == null) return null;
        TargetReading closest = null;
        BigDecimal distance = null;
        for (var reading : manifest) {
            var value = reading.path("value");
            if (!value.isNumber() || !Double.isFinite(value.asDouble())) continue;
            var deviation = target.distance(value.decimalValue());
            if (distance == null || deviation.compareTo(distance) < 0) {
                closest = new TargetReading(value.decimalValue(), reading.path("experimentId").asText(null),
                        reading.path("experimentVersionId").asText(null), reading.path("sampleKey").asText(null));
                distance = deviation;
            }
        }
        return new TargetStatus(target.value(), target.tolerance(), target.lower(), target.upper(),
                closest, distance != null && distance.compareTo(target.tolerance()) <= 0);
    }

    private static BigDecimal best(Iterable<JsonNode> rows, String field, boolean minimize, NominalTarget target) {
        BigDecimal best = null;
        for (var row : rows) {
            var value = row.path(field);
            if (!value.isNumber() || !Double.isFinite(value.asDouble())) continue;
            var number = target == null ? value.decimalValue() : target.distance(value.decimalValue());
            if (best == null || ((minimize || target != null) ? number.compareTo(best) < 0 : number.compareTo(best) > 0)) best = number;
        }
        return best;
    }

    private static Integer integer(JsonNode node, String field, int maximum, String label) {
        if (!node.hasNonNull(field)) return null;
        var value = node.path(field);
        if (!value.isIntegralNumber() || !value.canConvertToInt() || value.asInt() < 1 || value.asInt() > maximum) {
            throw invalid(label + "应为 1 至 " + maximum + " 的整数");
        }
        return value.asInt();
    }

    private static ApiException invalid(String message) {
        return new ApiException(ApiErrorCode.VALIDATION_ERROR, message);
    }
}
