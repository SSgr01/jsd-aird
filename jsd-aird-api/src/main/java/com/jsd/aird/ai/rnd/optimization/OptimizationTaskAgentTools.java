package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.ai.application.BusinessComputeService;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import java.math.BigDecimal;
import java.math.MathContext;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class OptimizationTaskAgentTools {
    private static final String PATH = "/assistant/experiment-optimization";
    private static final int GROUPS_PER_PAGE = 20;
    private enum Section { RESULTS, GROUPS, HISTORY, FIELDS, READINESS, SUMMARY, ROUNDS, EVIDENCE, ROUND_TRACE }

    private final OptimizationTaskService tasks;
    private final BusinessComputeService compute;
    private final ResearchLoopService loops;
    private final BayesianTaskService bayesianTasks;
    private final ObjectMapper json;

    public OptimizationTaskAgentTools(OptimizationTaskService tasks, BusinessComputeService compute,
                                      ResearchLoopService loops, BayesianTaskService bayesianTasks, ObjectMapper json) {
        this.tasks = tasks;
        this.compute = compute;
        this.loops = loops;
        this.bayesianTasks = bayesianTasks;
        this.json = json;
    }

    public ObjectNode list(ObjectNode args) {
        var result = tasks.list(args.path("keyword").asText(""),
                option(args, "method", OptimizationTaskService.Method.class, null),
                option(args, "status", OptimizationTaskService.Status.class, null),
                args.path("archived").asBoolean(false), offset(args));
        var response = json.createObjectNode().put("path", PATH);
        var items = response.putArray("items");
        for (var row : result.items()) {
            ObjectNode entry = json.valueToTree(row);
            entry.put("path", path(row.currentRunId() == null ? row.id() : row.currentRunId(), row.method()));
            items.add(entry);
        }
        if (result.nextOffset() != null) response.put("nextOffset", result.nextOffset());
        return response;
    }

    private static UUID taskId(ObjectNode args) {
        try {
            return UUID.fromString(args.path("task_id").asText());
        } catch (IllegalArgumentException error) {
            throw invalid("请使用任务列表返回的任务编号");
        }
    }

    public ObjectNode bindResearchBasis(ObjectNode args) {
        var id = taskId(args);
        var context = tasks.bindResearchBasis(id, args);
        var response = json.createObjectNode().put("id", id.toString()).put("path", PATH + "?task=" + id + "&view=evidence");
        response.set("activity", context);
        return response;
    }

    public ObjectNode get(ObjectNode args) {
        var id = taskId(args);
        var method = option(args, "method", OptimizationTaskService.Method.class, null);
        if (method == null) throw invalid("请选择任务的优化方法");
        boolean surrogate = method == OptimizationTaskService.Method.HISTORICAL_SURROGATE;
        boolean computedMethod = surrogate || method == OptimizationTaskService.Method.BAYESIAN;
        var section = option(args, "section", Section.class, Section.RESULTS);
        if (section == Section.ROUND_TRACE) {
            if (method != OptimizationTaskService.Method.BAYESIAN) throw invalid("轮次追溯适用于贝叶斯优化任务");
            return bayesianTasks.roundTrace(id, offset(args));
        }
        var response = json.createObjectNode().put("id", id.toString()).put("method", method.name())
                .put("path", path(id, method) + (!computedMethod
                        && section == Section.SUMMARY ? "&view=analysis" : ""));
        if (computedMethod) {
            if (section == Section.GROUPS || section == Section.HISTORY)
                throw invalid("请在 RESULTS 中查看候选组和实验进展");
            var computed = compute.result("EXPERIMENT_OPTIMIZATION", id);
            var result = computed.path("result");
            if (surrogate != OptimizationService.isHistoricalSurrogate(result.path("data_lineage")))
                throw invalid("优化方法与任务不匹配，请使用任务列表返回的方法");
            response.set("status", result.path("executionStatus"));
            if (section == Section.EVIDENCE) {
                response.set("activity", result.path("activity"));
                return response;
            }
            if (section == Section.ROUNDS) {
                if (surrogate) throw invalid("历史数据代理推荐按一次生成方案，请查看 RESULTS");
                var overview = bayesianTasks.overview(id);
                response.set("taskOverview", json.valueToTree(overview));
                return response.put("path", path(overview.currentRunId(), method));
            }
            if (section == Section.FIELDS) {
                var fields = response.putObject("fields");
                var lineage = result.path("data_lineage");
                for (var field : List.of("datasetId", "datasetIds", "datasetName", "target", "targetName",
                        "targetField", "features", "direction", "targetValue", "tolerance", "roundPolicy", "algorithm")) {
                    if (lineage.has(field)) fields.set(field, lineage.path(field));
                }
                return response;
            }
            boolean finished = "SUCCEEDED".equals(result.path("executionStatus").asText());
            var loop = finished ? loops.resultContext(id) : json.getNodeFactory().missingNode();
            if (section == Section.READINESS || section == Section.SUMMARY)
                response.set("readiness", surrogate ? surrogateReadiness(result) : bayesianReadiness(result, loop));
            if (section == Section.SUMMARY) {
                var summary = bayesianSummary(result, loop);
                if (surrogate) summary.set("modelDiagnostics", result.path("searchEvidence"));
                response.set("summary", summary);
            }
            if (section == Section.RESULTS) {
                response.set("result", result);
                response.set("candidates", computed.path("candidates"));
                if (finished) {
                    var progress = response.putObject("experimentLoop");
                    for (var field : List.of("roundNumber", "budget", "frozenData", "experiments", "observations",
                            "includedReadings", "nextIncludedReadings", "eligibleReadings", "parentRunId",
                            "nextRoundId", "nextRoundStatus", "continuationBlocker", "nextAction", "taskEnded")) {
                        if (loop.has(field)) progress.set(field, loop.get(field));
                    }
                }
            }
            return response;
        }

        var task = tasks.get(id);
        if (task.method() != method) throw invalid("请选择该任务实际使用的优化方法");
        response.put("title", task.title()).put("status", task.status().name()).put("revision", task.revision())
                .put("archived", task.archived()).put("runCount", task.matrix().size());
        if (task.experimentId() != null) response.put("experimentPath", "/experiments/" + task.experimentId());
        switch (section) {
            case EVIDENCE -> {
                response.put("path", path(id, method) + "&view=evidence");
                response.set("activity", tasks.researchBasis(id));
            }
            case ROUNDS -> throw invalid("轮次总览适用于贝叶斯任务");
            case RESULTS -> {
                response.set("definition", json.valueToTree(task.definition()));
                response.set("analysis", json.valueToTree(task.analysis()));
                if (task.robustness() != null) response.set("robustness", json.valueToTree(task.robustness()));
            }
            case FIELDS -> response.set("fields", json.valueToTree(task.definition()));
            case READINESS -> response.set("readiness", designReadiness(task));
            case SUMMARY -> {
                response.set("readiness", designReadiness(task));
                response.set("summary", designSummary(task));
            }
            case GROUPS -> {
                var start = Math.min(offset(args), task.matrix().size());
                var end = Math.min(start + GROUPS_PER_PAGE, task.matrix().size());
                var readings = new HashMap<Integer, OrthogonalDesign.Observation>();
                task.observations().forEach(row -> readings.put(row.number(), row));
                var groups = response.putArray("groups");
                for (var row : task.matrix().subList(start, end)) {
                    var group = groups.addObject();
                    group.set("planned", json.valueToTree(row));
                    if (readings.containsKey(row.number())) group.set("observation", json.valueToTree(readings.get(row.number())));
                }
                if (end < task.matrix().size()) response.put("nextOffset", end);
            }
            case HISTORY -> {
                var history = tasks.history(id, offset(args));
                response.set("history", json.valueToTree(history.items()));
                if (history.nextOffset() != null) response.put("nextOffset", history.nextOffset());
            }
        }
        return response;
    }

    private ObjectNode designReadiness(OptimizationTaskService.Task task) {
        var readiness = json.createObjectNode();
        boolean taguchi = task.method() == OptimizationTaskService.Method.TAGUCHI;
        int planned = task.matrix().size();
        if (planned == 0) {
            try {
                var definition = OrthogonalDesign.normalize(task.definition(), true);
                readiness.put("previewGroups", (taguchi ? TaguchiDesign.matrix(definition)
                        : OrthogonalDesign.matrix(definition)).size());
                readiness.put("state", task.archived() ? "ARCHIVED" : "READY_TO_GENERATE");
            } catch (ApiException error) {
                if (error.errorCode() != ApiErrorCode.VALIDATION_ERROR) throw error;
                readiness.put("state", task.archived() ? "ARCHIVED" : "NEEDS_CONFIGURATION");
                readiness.put("reason", error.getMessage());
            }
            return readiness;
        }
        int measured = task.multiObjective() == null ? task.analysis().measured() : task.multiObjective().experiments().size();
        int comparable = task.analysis().comparable();
        var complete = taguchi ? task.robustness().combinations().stream().filter(TaguchiDesign.Combination::complete).count() : 0;
        readiness.put("plannedGroups", planned).put("measuredGroups", measured)
                .put("comparableGroups", comparable).put("pendingGroups", planned - measured)
                .put("incomparableGroups", measured - comparable);
        readiness.put("state", comparable == planned ? "COMPLETE_COVERAGE" : measured == 0 ? "AWAITING_READINGS" : "PARTIAL_COVERAGE");
        if (taguchi) {
            readiness.put("coveredControlCombinations", complete)
                    .put("plannedControlCombinations", task.robustness().combinations().size());
        } else readiness.put("mainEffectsReady", comparable == planned);
        return readiness;
    }

    private ObjectNode designSummary(OptimizationTaskService.Task task) {
        var analysis = task.analysis();
        var summary = json.createObjectNode().put("plannedGroups", task.matrix().size())
                .put("measuredGroups", analysis.measured()).put("comparableGroups", analysis.comparable());
        summary.set("target", json.valueToTree(task.definition().target()));
        var measured = summary.putObject("measuredPerformance");
        if (analysis.bestRow() != null) measured.put("bestGroup", analysis.bestRow());
        if (analysis.bestValue() != null) measured.put("bestValue", analysis.bestValue());
        if (analysis.mean() != null) measured.put("mean", analysis.mean());
        summary.set("priorityFactors", json.valueToTree(analysis.priorityFactors()));
        if (task.robustness() != null) summary.set("robustness", json.valueToTree(task.robustness()));
        return summary;
    }

    private ObjectNode bayesianReadiness(JsonNode result, JsonNode loop) {
        var status = json.createObjectNode();
        if (loop.path("taskEnded").asBoolean())
            return status.put("state", "STOPPED").put("reasonCode", "MANUAL_END").put("reason", "任务已手动结束");
        var execution = result.path("executionStatus").asText();
        if (!"SUCCEEDED".equals(execution)) return status.put("state", execution);
        var budget = loop.path("budget");
        if (loop.hasNonNull("nextRoundId"))
            return status.put("state", "NEXT_ROUND_EXISTS").set("nextRoundId", loop.path("nextRoundId"));
        if (budget.hasNonNull("stopReason")) {
            var reason = budget.path("stopReason").asText();
            status.put("state", "STOPPED").put("reasonCode", reason)
                    .put("reason", BayesianRoundBudget.stopMessage(reason));
            if (budget.has("targetStatus")) status.set("targetStatus", budget.path("targetStatus"));
            return status;
        }
        if (loop.hasNonNull("continuationBlocker"))
            return status.put("state", "BLOCKED").set("reason", loop.path("continuationBlocker"));
        if (!budget.isObject()) return status.put("state", "BLOCKED").put("reason", "该轮缺少可用的样品来源快照");
        if (budget.path("newReadings").asInt() == 0)
            return status.put("state", "AWAITING_READINGS").put("reason", "请先完成至少一个新增关联样品");
        return status.put("state", "READY_FOR_NEXT_ROUND").set("nextCandidateCount", budget.path("nextCandidateCount"));
    }

    private ObjectNode surrogateReadiness(JsonNode result) {
        var state = result.path("executionStatus").asText();
        if ("SUCCEEDED".equals(state)) state = result.path("actualCandidateCount").asInt() > 0 ? "GENERATED" : "BLOCKED";
        return json.createObjectNode().put("state", state);
    }

    private ObjectNode bayesianSummary(JsonNode result, JsonNode loop) {
        var summary = json.createObjectNode().put("candidateGroups", result.path("actualCandidateCount").asInt());
        if (loop.has("budget")) summary.set("budget", loop.path("budget"));
        if (loop.has("comparableCount")) {
            summary.set("comparableReadings", loop.path("comparableCount"));
            var errors = new LinkedHashMap<String, BigDecimal>();
            for (var row : loop.path("observations")) {
                if (!"COMPARABLE".equals(row.path("comparisonStatus").asText())) continue;
                var metrics = row.path("metrics");
                var residual = metrics.path("residual");
                if (metrics.path("inputChanges").isEmpty() && residual.isNumber()) {
                    var experiment = row.path("experimentId").asText();
                    var sample = row.path("sampleKey").asText();
                    var key = experiment.isBlank() || sample.isBlank() ? row.path("candidateId").asText() : experiment + ":" + sample;
                    errors.put(key, residual.decimalValue().abs());
                }
            }
            if (!errors.isEmpty()) {
                var total = errors.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add);
                summary.putObject("predictionError").put("readingCount", errors.size())
                        .put("meanAbsoluteError", total.divide(BigDecimal.valueOf(errors.size()), MathContext.DECIMAL128));
            }
        }
        int nearBoundary = 0;
        int outsideObservedRange = 0;
        for (var candidate : result.path("candidates")) {
            var applicability = candidate.path("applicability");
            if (!applicability.path("nearSearchBoundary").isEmpty()) nearBoundary++;
            if (!applicability.path("outsideObservedRange").isEmpty()) outsideObservedRange++;
        }
        summary.put("nearBoundaryGroups", nearBoundary).put("outsideObservedRangeGroups", outsideObservedRange);
        var fields = result.path("data_lineage");
        if (fields.has("targetField")) summary.set("target", fields.path("targetField"));
        if (fields.has("direction")) summary.set("direction", fields.path("direction"));
        summary.put("includedReadings", loop.path("includedReadings").size())
                .put("nextIncludedReadings", loop.path("nextIncludedReadings").size());
        return summary;
    }

    private static String path(UUID id, OptimizationTaskService.Method method) {
        return PATH + (method == OptimizationTaskService.Method.BAYESIAN || method == OptimizationTaskService.Method.HISTORICAL_SURROGATE
                ? "?runId=" : "?task=") + id;
    }

    private static int offset(ObjectNode args) {
        var value = args.path("offset");
        if (value.isMissingNode()) return 0;
        if (!value.isIntegralNumber() || !value.canConvertToInt() || value.asInt() < 0) throw invalid("分页位置无效");
        return value.asInt();
    }

    private static <T extends Enum<T>> T option(ObjectNode args, String field, Class<T> type, T fallback) {
        if (!args.hasNonNull(field)) return fallback;
        try {
            return Enum.valueOf(type, args.path(field).asText());
        } catch (IllegalArgumentException error) {
            throw invalid("无法识别参数 " + field);
        }
    }

    private static ApiException invalid(String message) {
        return new ApiException(ApiErrorCode.VALIDATION_ERROR, message);
    }
}
