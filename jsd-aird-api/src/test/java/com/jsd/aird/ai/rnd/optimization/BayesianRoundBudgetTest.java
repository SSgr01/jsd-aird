package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.shared.error.ApiException;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class BayesianRoundBudgetTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void stopsAtInclusiveTargetBoundaryOnlyFromFormalReadings() {
        var request = json.createObjectNode().put("direction", "MATCH").put("targetValue", 99.5).put("tolerance", 0.2);
        request.putArray("rows").addObject().put("y", 99.5);
        var task = run(request, 2);
        assertThat(BayesianRoundBudget.status(task, List.of()).targetStatus().reached()).isFalse();
        var outside = BayesianRoundBudget.status(task, List.of(reading(99.71, "outside")));
        assertThat(outside.stopReason()).isNull();
        assertThat(outside.targetStatus().closestReading().sampleKey()).isEqualTo("outside");
        var boundary = BayesianRoundBudget.status(task, List.of(reading(99.3, "boundary")));
        assertThat(boundary.stopReason()).isEqualTo("TARGET_REACHED");
        assertThat(boundary.targetStatus().reached()).isTrue();
        assertThat(boundary.nextCandidateCount()).isZero();
    }

    @Test
    void usesActualAllocationsAndTrimsTheNextBatch() {
        var request = json.createObjectNode();
        request.putObject("roundPolicy").put("groupsPerRound", 5).put("totalGroups", 8);
        request.putObject("roundState").put("number", 2).put("allocatedBefore", 4);

        var status = BayesianRoundBudget.status(run(request, 3), List.of());
        assertThat(status.allocatedGroups()).isEqualTo(7);
        assertThat(status.remainingGroups()).isEqualTo(1);
        assertThat(status.nextCandidateCount()).isEqualTo(1);
        assertThat(BayesianRoundBudget.status(run(request, 4), List.of()).stopReason()).isEqualTo("BUDGET_EXHAUSTED");
    }

    @Test
    void doesNotAddToTheStreakUntilNewFormalReadingsArrive() {
        var request = json.createObjectNode().put("direction", "MINIMIZE").put("target", "y");
        request.putArray("rows").addObject().put("y", -100);
        request.putObject("roundPolicy").put("groupsPerRound", 4).put("patience", 2).put("minimumImprovementPercent", 0.1);
        request.putObject("roundState").put("consecutiveLowImprovement", 1);
        request.putArray("observationManifest").add(reading(-100, "previous"));

        var waiting = BayesianRoundBudget.status(run(request, 4), List.of(reading(-100, "previous")));
        assertThat(waiting.newReadings()).isZero();
        assertThat(waiting.consecutiveLowImprovement()).isEqualTo(1);
        var improved = BayesianRoundBudget.status(run(request, 4), List.of(reading(-100.1, "current")));
        assertThat(improved.improvementPercent()).isEqualTo(0.1);
        assertThat(improved.consecutiveLowImprovement()).isZero();
        var flat = BayesianRoundBudget.status(run(request, 4), List.of(reading(-100, "current")));
        assertThat(flat.stopReason()).isEqualTo("LOW_IMPROVEMENT");
    }

    @Test
    void carriesPartialFormalReadingsAcrossThreeBatchesWithoutRecountingThem() {
        var request = json.createObjectNode().put("direction", "MATCH").put("targetValue", 55).put("tolerance", 0.5);
        request.putObject("roundPolicy").put("groupsPerRound", 3).put("totalGroups", 7).put("maxRounds", 5);
        var readings = List.of(reading(50, "A"), reading(51, "B"), reading(53, "C"));
        var first = BayesianRoundBudget.status(run(request, 3), readings.subList(0, 2));
        assertThat(first.newReadings()).isEqualTo(2);
        assertThat(first.remainingGroups()).isEqualTo(4);
        assertThat(first.nextCandidateCount()).isEqualTo(3);

        var state = request.putObject("roundState").put("number", 2).put("allocatedBefore", first.allocatedGroups());
        request.set("observationManifest", json.valueToTree(readings.subList(0, 2)));
        var secondRun = run(request, first.nextCandidateCount());
        assertThat(BayesianRoundBudget.status(secondRun, readings.subList(0, 2)).newReadings()).isZero();
        var second = BayesianRoundBudget.status(secondRun, readings);
        assertThat(second.newReadings()).isOne();
        assertThat(second.remainingGroups()).isOne();
        assertThat(second.nextCandidateCount()).isOne();

        state.put("number", 3).put("allocatedBefore", second.allocatedGroups());
        request.set("observationManifest", json.valueToTree(readings));
        var last = BayesianRoundBudget.status(run(request, second.nextCandidateCount()), readings);
        assertThat(last.allocatedGroups()).isEqualTo(7);
        assertThat(last.remainingGroups()).isZero();
        assertThat(last.stopReason()).isEqualTo("BUDGET_EXHAUSTED");
        assertThat(last.nextCandidateCount()).isZero();
    }

    @Test
    void honorsRoundLimitAndSupportsLegacyRequests() {
        var request = json.createObjectNode().put("candidateCount", 4);
        assertThat(BayesianRoundBudget.status(run(request, 2), List.of()).nextCandidateCount()).isEqualTo(4);
        request.putObject("roundPolicy").put("groupsPerRound", 2).put("maxRounds", 1);
        assertThat(BayesianRoundBudget.status(run(request, 2), List.of()).stopReason()).isEqualTo("ROUND_LIMIT");
        request.withObject("/roundPolicy").put("groupsPerRound", 97);
        assertThatThrownBy(() -> BayesianRoundBudget.policy(request)).isInstanceOf(ApiException.class);
    }

    private JsonNode reading(double value, String sample) {
        return json.createObjectNode().put("value", value).put("experimentId", "record")
                .put("experimentVersionId", "version").put("sampleKey", sample);
    }

    private OptimizationRepository.RunRow run(JsonNode request, int count) {
        return new OptimizationRepository.RunRow(UUID.randomUUID(), "SUCCEEDED", "SUCCEEDED", 100, "SUCCEEDED",
                "request", "hash", request, json.createObjectNode(), json.createObjectNode().put("actualCandidateCount", count),
                null, null, null, 1, null, null, null, null, null, null, null, Instant.EPOCH);
    }
}
