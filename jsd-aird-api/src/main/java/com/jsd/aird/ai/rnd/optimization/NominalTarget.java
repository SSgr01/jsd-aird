package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import java.math.BigDecimal;

record NominalTarget(BigDecimal value, BigDecimal tolerance) {
    NominalTarget {
        if (!finite(value)) throw invalid("请填写有效的目标值");
        if (!finite(tolerance) || tolerance.signum() <= 0)
            throw invalid("容差须为大于 0 的数值");
        if (!finite(value.subtract(tolerance)) || !finite(value.add(tolerance)))
            throw invalid("目标值与容差组成的区间超出数值范围");
    }

    static NominalTarget from(JsonNode request) {
        if (!"MATCH".equals(request.path("direction").asText())) return null;
        return new NominalTarget(number(request.path("targetValue")), number(request.path("tolerance")));
    }

    BigDecimal lower() { return value.subtract(tolerance); }
    BigDecimal upper() { return value.add(tolerance); }
    BigDecimal distance(BigDecimal reading) { return reading.subtract(value).abs(); }
    boolean contains(BigDecimal reading) { return distance(reading).compareTo(tolerance) <= 0; }

    private static BigDecimal number(JsonNode node) {
        return node.isNumber() && Double.isFinite(node.asDouble()) ? node.decimalValue() : null;
    }

    private static boolean finite(BigDecimal number) {
        return number != null && Double.isFinite(number.doubleValue());
    }

    private static ApiException invalid(String reason) {
        return new ApiException(ApiErrorCode.VALIDATION_ERROR, reason);
    }
}
