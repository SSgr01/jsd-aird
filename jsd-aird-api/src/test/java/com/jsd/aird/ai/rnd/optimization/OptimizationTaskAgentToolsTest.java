package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.ai.application.BusinessComputeService;
import com.jsd.aird.shared.error.ApiException;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

import static com.jsd.aird.ai.rnd.optimization.OptimizationTaskService.*;
import static com.jsd.aird.ai.rnd.optimization.OrthogonalDesign.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class OptimizationTaskAgentToolsTest {
    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private final OptimizationTaskService tasks = mock(OptimizationTaskService.class);
    private final BusinessComputeService compute = mock(BusinessComputeService.class);
    private final ResearchLoopService loops = mock(ResearchLoopService.class);
    private final BayesianTaskService bayesian = mock(BayesianTaskService.class);
    private final OptimizationTaskAgentTools tools = new OptimizationTaskAgentTools(tasks, compute, loops, bayesian, json);
    private final UUID id = UUID.randomUUID();

    @Test void roundTraceReadsBayesianTaskWithoutStartingAnotherCalculation() {
        var response = json.createObjectNode();
        response.putArray("rounds").addObject().putObject("rationale").put("note", "限定固含");
        when(bayesian.roundTrace(id, 8)).thenReturn(response);
        var args = json.createObjectNode().put("task_id", id.toString()).put("method", "BAYESIAN")
                .put("section", "ROUND_TRACE").put("offset", 8);
        assertThat(tools.get(args).at("/rounds/0/rationale/note").asText()).isEqualTo("限定固含");
        assertThatThrownBy(() -> tools.get(args.put("method", "TAGUCHI"))).isInstanceOf(ApiException.class);
        verifyNoInteractions(tasks, compute, loops);
    }

    @Test void attachesAndReturnsTheSameResearchBasisForBothDesignMethods() {
        var context = json.createObjectNode();
        context.putArray("researchBasis").addObject().put("conclusion", "温度影响固化程度");
        when(tasks.researchBasis(id)).thenReturn(context);
        var args = json.createObjectNode().put("task_id", id.toString());
        when(tasks.bindResearchBasis(id, args)).thenReturn(context);
        assertThat(tools.bindResearchBasis(args).path("activity")).isEqualTo(context);
        for (var method : List.of(Method.ORTHOGONAL, Method.TAGUCHI)) {
            when(tasks.get(id)).thenReturn(new Task(id, "固化实验", method, Status.DRAFT,
                    null, List.of(), List.of(), null, null, null, false, 0, java.time.Instant.EPOCH));
            var result = tools.get(args.deepCopy().put("method", method.name()).put("section", "EVIDENCE"));
            assertThat(result.path("activity")).isEqualTo(context);
            assertThat(result.path("path").asText()).endsWith("?task=" + id + "&view=evidence");
        }
    }

    @Test void orthogonalSummaryUsesSavedPageStatisticsAndCoverage() {
        var definition = new Definition(ArrayType.L9, List.of(
                new Factor("温度", "°C", List.of("10", "20", "30")),
                new Factor("转速", "rpm", List.of("500", "600", "700"))),
                new Target("收率", "%", Direction.MAXIMIZE));
        var matrix = OrthogonalDesign.matrix(definition);
        var values = List.of("98.50", "98.75", "98.85", "99", "99.02", "99.10", "99.15", "99.31", "99.55");
        var observations = matrix.stream().map(row ->
                new Observation(row.number(), new BigDecimal(values.get(row.number() - 1)), "", "", row.settings())).toList();
        var analysis = OrthogonalDesign.analyze(definition, matrix, observations);
        when(tasks.get(id)).thenReturn(new Task(id, "收率正交实验", Method.ORTHOGONAL, Status.IN_PROGRESS,
                definition, matrix, observations, analysis, null, null, false, 4, java.time.Instant.EPOCH));
        var args = json.createObjectNode().put("task_id", id.toString()).put("method", "ORTHOGONAL");
        assertThat(tools.get(args.put("section", "FIELDS")).at("/fields/target/unit").asText()).isEqualTo("%");
        var result = tools.get(args.put("section", "SUMMARY"));
        assertThat(result.path("path").asText()).endsWith("?task=" + id + "&view=analysis");
        assertThat(result.at("/readiness/mainEffectsReady").asBoolean()).isTrue();
        assertThat(result.at("/summary/comparableGroups").asInt()).isEqualTo(9);
        assertThat(result.at("/summary/measuredPerformance/bestValue").decimalValue()).isEqualByComparingTo("99.55");
        assertThat(result.at("/summary/measuredPerformance/mean").decimalValue().setScale(4, java.math.RoundingMode.HALF_UP))
                .isEqualByComparingTo("99.0256");

        var partial = observations.subList(0, 8);
        when(tasks.get(id)).thenReturn(new Task(id, "收率正交实验", Method.ORTHOGONAL, Status.IN_PROGRESS,
                definition, matrix, partial, OrthogonalDesign.analyze(definition, matrix, partial),
                null, null, false, 3, java.time.Instant.EPOCH));
        var readiness = tools.get(args.put("section", "READINESS")).path("readiness");
        assertThat(readiness.path("state").asText()).isEqualTo("PARTIAL_COVERAGE");
        assertThat(readiness.path("pendingGroups").asInt()).isEqualTo(1);
        assertThat(readiness.path("mainEffectsReady").asBoolean()).isFalse();
    }

    @Test void taguchiUsesSavedDesignAndStatisticsAndPagesExecutionGroups() {
        var definition = new Definition(ArrayType.L9, List.of(
                new Factor("A", "", List.of("10", "20", "30"), Role.CONTROL),
                new Factor("B", "", List.of("1", "2", "3"), Role.NOISE)),
                new Target("Y", "%", Direction.MAXIMIZE), 3);
        var matrix = TaguchiDesign.matrix(definition);
        var measured = matrix.getFirst();
        var observations = List.of(new Observation(1, BigDecimal.TEN, "", "", measured.settings()));
        var analysis = OrthogonalDesign.analyze(definition, matrix, observations);
        var robustness = TaguchiDesign.analyze(definition, matrix, observations);
        when(tasks.get(id)).thenReturn(new Task(id, "田口", Method.TAGUCHI, Status.IN_PROGRESS, definition, matrix,
                observations, analysis, robustness, null, false, 5, java.time.Instant.EPOCH));
        var args = json.createObjectNode().put("task_id", id.toString()).put("method", "TAGUCHI");
        var result = tools.get(args);
        assertThat(result.path("path").asText()).endsWith("?task=" + id);
        assertThat(result.path("robustness")).isEqualTo(json.valueToTree(robustness));
        assertThat(result.path("robustness").path("recommended").isEmpty()).isTrue();
        var groups = tools.get(args.put("section", "GROUPS"));
        assertThat(groups.path("groups").size()).isEqualTo(20);
        assertThat(groups.at("/groups/0/observation/value").asInt()).isEqualTo(10);
        assertThat(groups.path("nextOffset").asInt()).isEqualTo(20);
        assertThat(tools.get(args.put("offset", 20)).path("groups").size()).isEqualTo(7);
        assertThatThrownBy(() -> tools.get(args.put("method", "ORTHOGONAL"))).isInstanceOf(ApiException.class);
    }

    @Test void bayesianUsesAuthorizedComputeAndExperimentLoopWithSameRunIdentity() {
        var result = json.createObjectNode();
        result.putObject("result").put("executionStatus", "SUCCEEDED").putArray("candidates")
                .addObject().putObject("applicability").putArray("nearSearchBoundary").add("temperature");
        result.putArray("candidates");
        when(compute.result("EXPERIMENT_OPTIMIZATION", id)).thenReturn(result);
        var run = json.createObjectNode();
        run.putObject("budget").put("newReadings", 1);
        run.putArray("observations").addObject().put("value", 96.5);
        when(loops.resultContext(id)).thenReturn(run);
        var out = tools.get(json.createObjectNode().put("task_id", id.toString()).put("method", "BAYESIAN"));
        assertThat(out.path("path").asText()).endsWith("?runId=" + id);
        assertThat(out.at("/result/candidates/0/applicability/nearSearchBoundary/0").asText()).isEqualTo("temperature");
        assertThat(out.at("/experimentLoop/budget/newReadings").asInt()).isEqualTo(1);
        assertThat(out.at("/experimentLoop/observations/0/value").asDouble()).isEqualTo(96.5);
        var summary = tools.get(json.createObjectNode().put("task_id", id.toString())
                .put("method", "BAYESIAN").put("section", "SUMMARY"));
        assertThat(summary.at("/readiness/state").asText()).isEqualTo("READY_FOR_NEXT_ROUND");
        run.put("nextRoundId", UUID.randomUUID().toString());
        assertThat(tools.get(json.createObjectNode().put("task_id", id.toString())
                .put("method", "BAYESIAN").put("section", "READINESS")).at("/readiness/state").asText())
                .isEqualTo("NEXT_ROUND_EXISTS");
        verifyNoInteractions(tasks);
    }
}
