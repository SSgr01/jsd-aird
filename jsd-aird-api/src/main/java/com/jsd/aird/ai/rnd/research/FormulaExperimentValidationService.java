package com.jsd.aird.ai.rnd.research;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.rnd.api.ResearchExperimentFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

@Service
public class FormulaExperimentValidationService {
    private final FormulaDesignService designs;
    private final ResearchExperimentFacade experiments;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public FormulaExperimentValidationService(FormulaDesignService designs, ResearchExperimentFacade experiments,
                                              JdbcTemplate jdbc, ObjectMapper json) {
        this.designs = designs;
        this.experiments = experiments;
        this.jdbc = jdbc;
        this.json = json;
    }

    public record Review(UUID experimentId, UUID versionId, String sampleKey, Map<UUID, String> targetItems,
                         boolean inputsVerified) {}
    public record Reading(String itemId, String name, JsonNode value, String unit, String method, String stage,
                          JsonNode conditions, boolean exact) {}
    public record Sample(String key, String label, List<Reading> readings) {}
    public record Source(UUID experimentId, UUID versionId, String title, List<Sample> samples) {}
    public record Validation(UUID candidateId, UUID experimentId, UUID versionId, String sampleKey, String sampleLabel, String title,
                             boolean current, JsonNode results) {}
    private record Stored(UUID candidateId, UUID experimentId, UUID versionId, String sampleKey, JsonNode results) {}

    public Source source(UUID runId, UUID experimentId) {
        requireRun(runId);
        var org = ActorContext.required().organizationId();
        var record = experiments.record(org, experimentId, null);
        var versionId = UUID.fromString(record.path("versionId").asText());
        if (!experiments.isCurrentCompletedVersion(org, experimentId, versionId))
            throw invalid("请选择当前版本已正式完成的实验");
        return new Source(experimentId, versionId, record.path("title").asText(), samples(record));
    }

    public List<Validation> validations(UUID runId) {
        requireRun(runId);
        var org = ActorContext.required().organizationId();
        return jdbc.query("""
                SELECT research_candidate_id, experiment_id, experiment_version_id, sample_key,
                       measured_results_jsonb
                FROM ai.formula_experiment_validation
                WHERE organization_id=? AND research_run_id=? ORDER BY reviewed_at, experiment_version_id, sample_key
                """, (rs, row) -> new Stored(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                rs.getObject(3, UUID.class), rs.getString(4), parse(rs.getString(5))), org, runId).stream().map(item -> {
            try {
                boolean current = experiments.isCurrentCompletedVersion(org, item.experimentId(), item.versionId());
                var record = experiments.record(org, item.experimentId(), item.versionId());
                var sample = find(record.path("editModel").path("sampleGroups"), "sampleKey", item.sampleKey());
                return new Validation(item.candidateId(), item.experimentId(), item.versionId(), item.sampleKey(),
                        sample.path("sourceIdentity").asText(),
                        record.path("title").asText(), current, item.results());
            } catch (ApiException error) {
                if (List.of(ApiErrorCode.NOT_FOUND, ApiErrorCode.DATA_SCOPE_DENIED, ApiErrorCode.PERMISSION_DENIED).contains(error.errorCode()))
                    return null;
                throw error;
            }
        }).filter(Objects::nonNull).toList();
    }

    @Transactional
    public void record(UUID runId, UUID candidateId, Review review) {
        var run = requireRun(runId);
        var candidate = run.candidates().stream().filter(item -> item.id().equals(candidateId)).findFirst()
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND));
        if (review == null || review.experimentId() == null || review.versionId() == null
                || review.sampleKey() == null || review.sampleKey().isBlank() || review.sampleKey().length() > 240
                || review.targetItems() == null || review.targetItems().isEmpty() || !review.inputsVerified())
            throw invalid("请选择已完成的实验样品和实测指标，并确认核对配方、工艺及测定条件");
        var actor = ActorContext.required();
        var org = actor.organizationId();
        JsonNode mappings = json.valueToTree(review.targetItems());
        // Serialize reviews of the same sample, including competing links to a different candidate.
        jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?, 149))",
                org + ":" + runId + ":" + review.versionId() + ":" + review.sampleKey());
        if (!experiments.isCurrentCompletedVersion(org, review.experimentId(), review.versionId()))
            throw new ApiException(ApiErrorCode.VERSION_CONFLICT, "实验版本已变化，请重新读取并核对当前正式版本");
        var previous = jdbc.query("""
                SELECT research_candidate_id, mappings_jsonb FROM ai.formula_experiment_validation
                WHERE organization_id=? AND research_run_id=? AND experiment_version_id=? AND sample_key=?
                """, (rs, row) -> Map.entry(rs.getObject(1, UUID.class), parse(rs.getString(2))),
                org, runId, review.versionId(), review.sampleKey()).stream().findFirst();
        if (previous.isPresent()) {
            if (previous.get().getKey().equals(candidateId) && previous.get().getValue().equals(mappings)) return;
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "这个样品版本已用于本轮配方验证");
        }
        var record = experiments.record(org, review.experimentId(), review.versionId());
        var sample = samples(record).stream().filter(item -> item.key().equals(review.sampleKey())).findFirst()
                .orElseThrow(() -> invalid("样品不属于所选实验版本"));
        var results = json.createArrayNode();
        var used = new HashSet<String>();
        for (var entry : review.targetItems().entrySet()) {
            var targetId = entry.getKey().toString();
            var target = find(run.frozenEvidence().path("displayContext").path("selected"), "targetId", targetId);
            var goal = find(run.frozenEvidence().path("typedGoals"), "targetId", targetId);
            var targetResult = find(candidate.targetResults().path("targets"), "targetId", targetId);
            if (target.isMissingNode() || goal.isMissingNode() || !"SUCCEEDED".equals(targetResult.path("status").asText())
                    || !run.modelBindings().containsKey(entry.getKey()) || !used.add(entry.getValue()))
                throw invalid("请选择该方案的预测指标，每条实测结果只能匹配一个指标");
            var reading = sample.readings().stream().filter(item -> item.itemId().equals(entry.getValue())).findFirst()
                    .orElseThrow(() -> invalid("请选择该样品实际记录的指标"));
            var prediction = targetResult.has("result") ? targetResult.path("result") : targetResult.path("prediction");
            var modelId = run.modelBindings().get(entry.getKey());
            var result = results.addObject().put("targetId", targetId).put("targetName", target.path("name").asText())
                    .put("modelVersionId", modelId.toString()).put("predictionUnit", target.path("unit").asText())
                    .put("itemId", reading.itemId()).put("itemName", reading.name()).put("unit", reading.unit())
                    .put("method", reading.method()).put("stage", reading.stage());
            result.set("conditions", reading.conditions());
            result.set("actual", reading.value());
            var predicted = prediction.has("value") ? prediction.path("value") : prediction.path("label");
            result.set("predicted", predicted.isMissingNode() ? json.nullNode() : predicted);
            var blocker = comparisonBlocker(target, prediction, reading);
            if (blocker == null && appearsInModelSource(org, modelId, review.experimentId()))
                blocker = "实验已出现在该模型的来源样本中，不能作为独立验证";
            result.put("comparisonStatus", blocker == null ? "COMPARABLE" : "EXCLUDED");
            if (blocker != null) result.put("reason", blocker);
            else {
                if (predicted.isNumber() && reading.value().isNumber())
                    result.put("residual", reading.value().decimalValue().subtract(predicted.decimalValue()));
                var met = measuredGoal(goal, target, reading.value());
                if (met != null) result.put("goalMet", met);
            }
        }
        jdbc.update("""
            INSERT INTO ai.formula_experiment_validation(organization_id,research_run_id,research_candidate_id,experiment_id,
                experiment_version_id,sample_key,measured_results_jsonb,mappings_jsonb,reviewed_by)
            VALUES(?,?,?,?,?,?,?::jsonb,?::jsonb,?)
            """, org, runId, candidateId, review.experimentId(), review.versionId(), review.sampleKey(),
                results.toString(), mappings.toString(), actor.userId());
    }

    private boolean appearsInModelSource(UUID org, UUID modelId, UUID experimentId) {
        var source = experimentId.toString();
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (
                SELECT 1
                FROM ai.model_version model JOIN ai.modeling_workbench_run workbench
                  ON workbench.organization_id=model.organization_id AND workbench.id=model.workbench_run_id
                CROSS JOIN LATERAL jsonb_array_elements(workbench.request_jsonb->'rows') AS sample(data)
                WHERE model.organization_id=? AND model.id=?
                  AND (sample.data->>'sourceExperimentId'=? OR sample.data->>'synthesisExperimentId'=?)
            )
            """, Boolean.class, org, modelId, source, source));
    }

    private FormulaDesignContracts.ResearchRun requireRun(UUID id) {
        var run = designs.get(id);
        if (!"FORMULA_PREDICTION".equals(run.runType())) throw new ApiException(ApiErrorCode.NOT_FOUND);
        if (run.simulation() || run.executionStatus() != FormulaDesignContracts.ExecutionStatus.SUCCEEDED)
            throw invalid("只有已完成的正式配方预测可关联验证");
        return run;
    }

    private List<Sample> samples(JsonNode record) {
        var model = record.path("editModel");
        var labels = new LinkedHashMap<String, String>();
        for (var group : model.path("sampleGroups")) {
            labels.put(group.path("sampleKey").asText(), group.path("sourceIdentity").asText());
        }
        var readings = new LinkedHashMap<String, Map<String, Reading>>();
        for (var result : model.path("testResults")) {
            var sample = result.path("sampleKey").asText();
            var id = result.path("itemId").asText();
            if (sample.isBlank() || id.isBlank() || !result.hasNonNull("value")
                    || !"RECORDED".equals(result.path("valueStatus").asText())) continue;
            var exact = !result.path("reviewRequired").asBoolean()
                    && !List.of("CONFLICT", "LIMIT", "RANGE", "EMPTY").contains(result.path("parseStatus").asText())
                    && !result.hasNonNull("comparator") && !result.hasNonNull("unitStatus")
                    && (!result.path("value").isNumber() || "EXACT".equals(result.path("parseStatus").asText()));
            var reading = new Reading(id, result.path("testItem").asText(result.path("fieldCode").asText()),
                    result.path("value"), result.path("unit").asText(), result.path("testMethod").asText(),
                    result.path("testStage").asText(), result.get("testCondition"), exact);
            var sampleReadings = readings.computeIfAbsent(sample, key -> new LinkedHashMap<>());
            // Duplicate identities cannot be selected unambiguously.
            if (sampleReadings.containsKey(id)) sampleReadings.put(id, null);
            else sampleReadings.put(id, reading);
        }
        return readings.entrySet().stream().map(item -> new Sample(item.getKey(),
                labels.getOrDefault(item.getKey(), "样品"), item.getValue().values().stream().filter(Objects::nonNull).toList()))
                .filter(sample -> !sample.readings().isEmpty()).toList();
    }

    static String comparisonBlocker(JsonNode target, JsonNode prediction, Reading reading) {
        if (!reading.exact()) return "实测结果不是可直接比较的精确值";
        if (!target.path("unit").asText().strip().equals(reading.unit().strip()))
            return "实测单位与模型单位不一致";
        if (reading.method().isBlank()) return "实验记录缺少测定方法";
        var expectedMethod = target.path("testMethod").asText().strip();
        if (!expectedMethod.isEmpty() && !expectedMethod.equals(reading.method().strip()))
            return "测定方法与模型定义不一致";
        var sourceY = target.path("modelSource").path("yColumn");
        var sourceMethods = sourceY.path("testMethods");
        if (expectedMethod.isEmpty() && sourceMethods.isArray() && !sourceMethods.isEmpty()
                && find(sourceMethods, null, reading.method().strip()).isMissingNode())
            return "测定方法与模型定义不一致";
        var expectedStage = target.path("testStage").asText().strip();
        if (!expectedStage.isEmpty() && !expectedStage.equals(reading.stage().strip()))
            return "测定阶段与模型定义不一致";
        var expectedConditions = sourceY.path("testConditions");
        if (!expectedConditions.isMissingNode() && !expectedConditions.isNull()
                && (!expectedConditions.isContainerNode() || !expectedConditions.isEmpty())
                && !expectedConditions.equals(reading.conditions()))
            return "测定条件与模型定义不一致";
        if ("CONTINUOUS".equals(target.path("valueType").asText())) {
            if (!reading.value().isNumber() || !prediction.path("value").isNumber())
                return "连续指标缺少数值预测或实测";
        } else if (!reading.value().isValueNode() || find(target.path("classes"), null, reading.value().asText()).isMissingNode()) {
            return "实测类别或等级不在模型定义中";
        }
        return null;
    }

    static Boolean measuredGoal(JsonNode goal, JsonNode target, JsonNode actual) {
        var op = goal.path("operator").asText();
        var limit = goal.path("value");
        if (actual.isNumber() && "CONTINUOUS".equals(goal.path("valueType").asText())) {
            var value = actual.decimalValue();
            return switch (op) {
                case "AT_LEAST" -> value.compareTo(limit.decimalValue()) >= 0;
                case "AT_MOST" -> value.compareTo(limit.decimalValue()) <= 0;
                case "RANGE" -> value.compareTo(limit.path(0).decimalValue()) >= 0
                        && value.compareTo(limit.path(1).decimalValue()) <= 0;
                case "MATCH" -> value.subtract(limit.path("target").decimalValue()).abs()
                        .compareTo(limit.path("tolerance").decimalValue()) <= 0;
                default -> null;
            };
        }
        var label = limit.path("label").asText();
        if (label.isBlank()) return null;
        if ("MATCH".equals(op)) return label.equals(actual.asText());
        if (!"ORDINAL".equals(goal.path("valueType").asText())) return null;
        int observed = -1, expected = -1;
        var classes = target.path("classes");
        for (int index = 0; index < classes.size(); index++) {
            if (classes.get(index).asText().equals(actual.asText())) observed = index;
            if (classes.get(index).asText().equals(label)) expected = index;
        }
        if (observed < 0 || expected < 0) return null;
        return switch (op) {
            case "AT_LEAST" -> observed >= expected;
            case "AT_MOST" -> observed <= expected;
            default -> null;
        };
    }

    private static JsonNode find(JsonNode items, String field, String value) {
        for (var item : items) {
            if (value.equals((field == null ? item : item.path(field)).asText())) return item;
        }
        return com.fasterxml.jackson.databind.node.MissingNode.getInstance();
    }

    private ApiException invalid(String message) {
        return new ApiException(ApiErrorCode.VALIDATION_ERROR, message);
    }

    private JsonNode parse(String value) throws java.sql.SQLException {
        try {
            return json.readTree(value);
        } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
            throw new java.sql.SQLException("配方验证记录无法读取", error);
        }
    }
}
