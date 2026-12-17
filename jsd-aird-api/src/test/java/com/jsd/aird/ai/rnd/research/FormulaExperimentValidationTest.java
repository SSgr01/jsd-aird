package com.jsd.aird.ai.rnd.research;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.DecimalNode;
import com.jsd.aird.platform.web.IsolatedPostgres;
import com.jsd.aird.rnd.api.ResearchExperimentFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.io.ClassPathResource;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class FormulaExperimentValidationTest {
    private final ObjectMapper json = new ObjectMapper();
    private final DecimalNode value = DecimalNode.valueOf(new BigDecimal("10.25"));

    @Test
    void comparesOnlyExactReadingsFromMatchingProtocols() throws Exception {
        var target = json.readTree("""
            {"valueType":"CONTINUOUS","unit":"MPa","testMethod":"ISO 527","testStage":"dry",
             "modelSource":{"yColumn":{"testConditions":{"temperature":23}}}}
            """);
        var prediction = json.readTree("""
            {"resultType":"CONTINUOUS","value":10.5}
            """);
        var conditions = json.readTree("""
            {"temperature":23}
            """);
        var matching = new FormulaExperimentValidationService.Reading(
                "reading", "strength", value, "MPa", "ISO 527", "dry", conditions, true);
        assertThat(FormulaExperimentValidationService.comparisonBlocker(target, prediction, matching)).isNull();

        var wrongUnit = new FormulaExperimentValidationService.Reading(
                "reading", "strength", value, "kPa", "ISO 527", "dry", conditions, true);
        assertThat(FormulaExperimentValidationService.comparisonBlocker(target, prediction, wrongUnit)).contains("单位");

        var wrongMethod = new FormulaExperimentValidationService.Reading(
                "reading", "strength", value, "MPa", "", "dry", conditions, true);
        assertThat(FormulaExperimentValidationService.comparisonBlocker(target, prediction, wrongMethod)).contains("方法");

        var missingConditions = new FormulaExperimentValidationService.Reading(
                "reading", "strength", value, "MPa", "ISO 527", "dry", null, true);
        assertThat(FormulaExperimentValidationService.comparisonBlocker(target, prediction, missingConditions)).contains("条件");
    }

    @Test
    void checksTheFrozenToleranceWithoutRoundingTheMeasuredValue() throws Exception {
        var target = json.createObjectNode();
        var goal = json.readTree("""
            {"valueType":"CONTINUOUS","operator":"MATCH","value":{"target":10,"tolerance":0.25}}
            """);
        assertThat(FormulaExperimentValidationService.measuredGoal(goal, target, value)).isTrue();
        var beyond = DecimalNode.valueOf(new BigDecimal("10.25001"));
        assertThat(FormulaExperimentValidationService.measuredGoal(goal, target, beyond)).isFalse();
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "JSD_AIRD_CONSISTENCY_PG_TEST", matches = "true")
    void recordsTheFormalReadingIdempotentlyAndMarksSupersededVersions() throws Exception {
        var org = UUID.randomUUID();
        var user = UUID.randomUUID();
        var experiment = UUID.randomUUID();
        var version = UUID.randomUUID();
        var runId = UUID.randomUUID();
        var candidateId = UUID.randomUUID();
        var modelId = UUID.randomUUID();
        var target = UUID.randomUUID();
        var evidence = json.createObjectNode();
        evidence.putArray("typedGoals").addObject().put("targetId", target.toString())
                .put("valueType", "CONTINUOUS").put("operator", "AT_LEAST").put("value", 9);
        evidence.putObject("displayContext").putArray("selected").addObject()
                .put("targetId", target.toString()).put("unit", "MPa").put("name", "strength")
                .put("valueType", "CONTINUOUS").put("testMethod", "ISO 527");
        var targetResults = json.createObjectNode();
        targetResults.putArray("targets").addObject().put("targetId", target.toString())
                .put("status", "SUCCEEDED").putObject("result").put("value", 10);
        var candidate = new FormulaDesignContracts.Candidate(candidateId, 1, "candidate", null, null,
                targetResults, null, null, null, 1);
        var designs = mock(FormulaDesignService.class);
        var experiments = mock(ResearchExperimentFacade.class);
        when(designs.get(runId)).thenReturn(new FormulaDesignContracts.ResearchRun(runId, "FORMULA_PREDICTION",
                FormulaDesignContracts.ExecutionStatus.SUCCEEDED, FormulaDesignContracts.OutcomeStatus.SUCCEEDED,
                100, "SUCCEEDED", 1, 1, List.of(candidate), null, null, null, Map.of(target, modelId),
                evidence, "request", Instant.now(), false, "FORMAL"));
        var record = json.createObjectNode().put("title", "confirmation").put("versionId", version.toString());
        record.putObject("editModel").putArray("testResults").addObject().put("sampleKey", "sample")
                .put("itemId", "result").put("testItem", "strength").put("unit", "MPa").put("testMethod", "ISO 527")
                .put("valueStatus", "RECORDED").put("parseStatus", "EXACT").put("value", 10.25);
        when(experiments.record(org, experiment, null)).thenReturn(record);
        when(experiments.record(org, experiment, version)).thenReturn(record);
        when(experiments.isCurrentCompletedVersion(org, experiment, version)).thenReturn(true);
        try (var db = new IsolatedPostgres(Map.of("ai.formula_experiment_validation", "validation",
                "ai.research_candidate_v2", "candidate", "rnd.experiment_version", "version",
                "rnd.experiment", "experiment", "ai.reject_immutable_change", "reject_immutable_change",
                "ai.model_version", "model", "ai.modeling_workbench_run", "workbench"))) {
            db.table("candidate", "organization_id uuid, research_run_id uuid, id uuid, primary key(organization_id,research_run_id,id)");
            db.table("version", "organization_id uuid, id uuid, primary key(organization_id,id)");
            db.table("experiment", "organization_id uuid, id uuid, primary key(organization_id,id)");
            db.table("model", "organization_id uuid, id uuid, workbench_run_id uuid");
            db.table("workbench", "organization_id uuid, id uuid, request_jsonb jsonb");
            db.jdbc.execute("""
                CREATE FUNCTION ai.reject_immutable_change() RETURNS trigger LANGUAGE plpgsql
                AS $$ BEGIN RAISE EXCEPTION 'immutable'; END; $$
                """);
            db.jdbc.execute(new ClassPathResource("db/migration/V149__formula_experiment_validation.sql")
                    .getContentAsString(StandardCharsets.UTF_8));
            db.jdbc.update("INSERT INTO ai.research_candidate_v2 VALUES (?,?,?)", org, runId, candidateId);
            db.jdbc.update("INSERT INTO rnd.experiment VALUES (?,?)", org, experiment);
            db.jdbc.update("INSERT INTO rnd.experiment_version VALUES (?,?)", org, version);

            ActorContext.set(new Actor(org, user, "tester"));
            var validations = new FormulaExperimentValidationService(designs, experiments, db.jdbc, json);
            assertThat(validations.source(runId, experiment).samples()).hasSize(1);
            var review = new FormulaExperimentValidationService.Review(experiment, version, "sample",
                    Map.of(target, "result"), true);
            db.tx.executeWithoutResult(status -> validations.record(runId, candidateId, review));
            db.tx.executeWithoutResult(status -> validations.record(runId, candidateId, review));
            var rows = validations.validations(runId);
            assertThat(rows).hasSize(1);
            assertThat(rows.getFirst().results().path(0).path("goalMet").asBoolean()).isTrue();
            assertThat(rows.getFirst().results().path(0).path("residual").decimalValue()).isEqualByComparingTo("0.25");
            when(experiments.isCurrentCompletedVersion(org, experiment, version)).thenReturn(false);
            assertThat(validations.validations(runId).getFirst().current()).isFalse();
            assertThatThrownBy(() -> db.tx.executeWithoutResult(status -> validations.record(runId, candidateId, review)))
                    .isInstanceOfSatisfying(ApiException.class, error -> assertThat(error.errorCode()).isEqualTo(ApiErrorCode.VERSION_CONFLICT));
        } finally {
            ActorContext.clear();
        }
    }
}
