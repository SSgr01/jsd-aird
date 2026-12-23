package com.jsd.aird.ai.rnd.modeling;

import com.fasterxml.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.util.Locale;
import java.util.regex.Pattern;

final class DiagnosisAcceptance {
    private static final Pattern THRESHOLD = Pattern.compile(
            "(?:独立测试(?:集)?(?:的)?\\s*)?(MAE|RMSE|R[²2]|准确率|accuracy|macroF1|logLoss)\\s*"
            + "(不超过|不高于|不低于|至少|<=|>=|≤|≥|<|>)\\s*"
            + "([+-]?\\d+(?:\\.\\d+)?)\\s*([^\\s，。；,;]*)[。.]?", Pattern.CASE_INSENSITIVE);

    record Check(String status, String detail) {}

    private DiagnosisAcceptance() {}

    static Check evaluate(JsonNode run, String criteria) {
        if (criteria.isBlank()) return new Check("NOT_REQUESTED", "未填写验收要求，仅解释统计表现。");
        var match = THRESHOLD.matcher(criteria);
        if (!match.matches()) return insufficient("当前仅自动核对单项指标阈值。此要求需人工核验。");
        String label = match.group(1);
        String key = switch (label.toLowerCase(Locale.ROOT)) {
            case "r²", "r2" -> "r2";
            case "准确率", "accuracy" -> "accuracy";
            case "macrof1" -> "macroF1";
            case "logloss" -> "logLoss";
            default -> label.toLowerCase(Locale.ROOT);
        };
        var test = run.path("result").path("metrics").path("independentTest");
        var observed = test.path("metrics").path(key);
        if (test.path("scoredCount").asInt() <= 0 || !observed.isNumber() || !Double.isFinite(observed.asDouble()))
            return insufficient("独立测试缺少可用的 " + label + " 指标。");
        var unit = match.group(4);
        var threshold = new BigDecimal(match.group(3));
        var value = observed.decimalValue();
        if (key.equals("mae") || key.equals("rmse")) {
            var recordedUnit = run.path("yColumn").path("unit").asText();
            if (recordedUnit.isBlank() || !normalizedUnit(recordedUnit).equals(normalizedUnit(unit)))
                return insufficient("验收要求的单位与建模目标登记单位不匹配，或未登记单位。");
        } else if (unit.equals("%") && (key.equals("accuracy") || key.equals("macroF1"))) {
            value = value.movePointRight(2);
        } else if (!unit.isBlank()) {
            return insufficient("验收要求的单位与该指标的统计口径不匹配。");
        }
        int comparison = value.compareTo(threshold);
        boolean passed = switch (match.group(2)) {
            case "不超过", "不高于", "<=", "≤" -> comparison <= 0;
            case "不低于", "至少", ">=", "≥" -> comparison >= 0;
            case "<" -> comparison < 0;
            default -> comparison > 0;
        };
        var measured = value.stripTrailingZeros().toPlainString() + (unit.isBlank() ? "" : " " + unit);
        return new Check(passed ? "MET" : "NOT_MET", "本次独立测试的 " + label + " 为 " + measured
                + (passed ? "，满足所填要求。" : "，未达到所填要求。"));
    }

    private static Check insufficient(String detail) {
        return new Check("INSUFFICIENT", detail);
    }

    private static String normalizedUnit(String unit) {
        return unit.strip().replace('·', '.');
    }
}
