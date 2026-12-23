package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import java.math.BigDecimal;
import java.math.MathContext;
import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class BayesianTaskService {
    record Overview(UUID taskId, UUID currentRunId, String title, String targetName, String unit, String direction,
                    Integer remainingGroups, String stopReason, String stopMessage, Instant endedAt,
                    List<Round> rounds) {}
    record Round(UUID runId, int number, String executionStatus, int groups, int pendingGroups, int comparableGroups,
                 BigDecimal bestValue, BigDecimal mean, String stopReason, String stopMessage, List<SkippedGroup> skippedGroups,
                 java.util.Map<String, Metric> metrics) {}
    record Metric(double best, double mean) {}
    record SkippedGroup(UUID candidateId, String reason, Instant skippedAt) {}
    record Group(UUID candidateId, boolean completed, SkippedGroup skipped) {}
    private record RoundRef(UUID id, int number) {}
    private record Ending(String reason, Instant at) {}

    private final OptimizationRepository runs;
    private final ResearchLoopService loops;
    private final ResearchObservationService observations;
    private final JdbcTemplate jdbc;

    public BayesianTaskService(OptimizationRepository runs, ResearchLoopService loops,
                               ResearchObservationService observations, JdbcTemplate jdbc) {
        this.runs = runs;
        this.loops = loops;
        this.observations = observations;
        this.jdbc = jdbc;
    }

    ObjectNode roundTrace(UUID runId, int offset) {
        var requested = historical(runId, "READ");
        var actor = ActorContext.required();
        var taskId = runs.bayesianTaskId(actor.organizationId(), actor.userId(), runId);
        var rounds = roundRefs(taskId).reversed();
        var latest = rounds.getFirst().id();
        var result = JsonNodeFactory.instance.objectNode().put("taskId", taskId.toString()).put("currentRunId", latest.toString())
                .put("requestedRunId", runId.toString()).put("method", "BAYESIAN")
                .put("title", requested.request().path("taskTitle").asText(requested.request().path("datasetName").asText()))
                .put("path", "/assistant/experiment-optimization?runId=" + latest);
        var items = result.putArray("rounds");
        int start = Math.min(offset, rounds.size());
        int end = Math.min(start + 8, rounds.size());
        for (var round : rounds.subList(start, end)) {
            var run = round.id().equals(runId) ? requested : historical(round.id(), "READ");
            items.add(loops.roundTrace(run, round.number()));
        }
        if (end < rounds.size()) result.put("nextOffset", end);
        return result;
    }

    public Overview overview(UUID runId) {
        var requested = historical(runId, "READ");
        var actor = ActorContext.required();
        var org = actor.organizationId();
        var taskId = runs.bayesianTaskId(org, actor.userId(), runId);
        var refs = roundRefs(taskId);
        var current = refs.getLast();
        var root = taskId.equals(runId) ? requested : historical(taskId, "READ");
        var latest = current.id().equals(runId) ? requested : historical(current.id(), "READ");
        var ending = ending(org, taskId);
        var policy = BayesianRoundBudget.policy(latest.request());
        int allocated = 0;
        var direction = root.request().path("direction").asText("MAXIMIZE");
        var nominal = NominalTarget.from(root.request());
        Comparator<BigDecimal> order = nominal != null ? Comparator.comparing(nominal::distance)
                : "MINIMIZE".equals(direction) ? Comparator.naturalOrder() : Comparator.reverseOrder();
        var rows = new java.util.ArrayList<Round>();
        for (var ref : refs) {
            var run = ref.id().equals(runId) ? requested : ref.id().equals(taskId) ? root
                    : ref.equals(current) ? latest : historical(ref.id(), "READ");
            var groups = groups(org, run.id());
            if ("SUCCEEDED".equals(run.executionStatus())) allocated += groups.size();
            observations.refresh(org, run.id());
            var readings = observations.observations(org, run.id());
            var values = comparableValues(readings, run.request().path("target").asText());
            var metrics = new java.util.LinkedHashMap<String, Metric>();
            for (var goal : run.request().path("objectives")) {
                var code = goal.path("code").asText();
                var points = readings.stream().filter(r -> "COMPARABLE".equals(r.path("comparisonStatus").asText()))
                        .map(r -> r.path("metrics").path("objectiveValues").path(code))
                        .filter(JsonNode::isNumber).map(JsonNode::asDouble).toList();
                if (points.isEmpty()) continue;
                Comparator<Double> sort = switch (goal.path("direction").asText()) {
                    case "MINIMIZE" -> Comparator.naturalOrder();
                    case "MATCH" -> Comparator.comparingDouble(v -> Math.abs(v - goal.path("targetValue").asDouble()));
                    default -> Comparator.reverseOrder();
                };
                metrics.put(code, new Metric(points.stream().min(sort).orElseThrow(),
                        points.stream().mapToDouble(Double::doubleValue).average().orElseThrow()));
            }
            var best = values.stream().min(order).orElse(null);
            var mean = values.isEmpty() ? null : values.stream().reduce(BigDecimal.ZERO, BigDecimal::add)
                    .divide(BigDecimal.valueOf(values.size()), MathContext.DECIMAL128);
            var skipped = groups.stream().map(Group::skipped).filter(java.util.Objects::nonNull).toList();
            int pending = (int) groups.stream().filter(group -> !group.completed() && group.skipped() == null).count();
            rows.add(new Round(run.id(), ref.number(), run.executionStatus(), groups.size(), pending,
                    values.size(), best, mean, null, null, skipped, metrics));
        }
        var stop = ending == null ? automaticStop(org, latest) : "MANUAL_END";
        var message = ending != null ? ending.reason() : stop == null ? null : BayesianRoundBudget.stopMessage(stop);
        var last = rows.removeLast();
        rows.add(new Round(last.runId(), last.number(), last.executionStatus(), last.groups(), last.pendingGroups(),
                last.comparableGroups(), last.bestValue(), last.mean(), stop, message, last.skippedGroups(), last.metrics()));
        var target = root.request().path("target").asText();
        String unit = "";
        for (var column : root.request().path("columns"))
            if (target.equals(column.path("code").asText())) unit = column.path("unit").asText();
        var targetName = root.request().path("targetName").asText(target);
        var dataset = root.request().path("datasetName").asText("");
        var title = root.request().path("taskTitle").asText("");
        if (title.isBlank()) title = dataset.isBlank() ? targetName : dataset + " · " + targetName;
        return new Overview(taskId, current.id(), title, targetName,
                unit, direction, policy.totalGroups() == null ? null : Math.max(0, policy.totalGroups() - allocated),
                stop, message, ending == null ? null : ending.at(), List.copyOf(rows));
    }

    @Transactional
    public void skip(UUID runId, UUID candidateId, String rawReason) {
        var reason = reason(rawReason);
        var run = historical(runId, "UPDATE");
        var actor = ActorContext.required();
        var org = actor.organizationId();
        var task = runs.bayesianTaskId(org, actor.userId(), runId);
        runs.lockBayesianTask(org, task);
        requireCurrent(task, runId);
        if (runs.bayesianTaskEnded(org, task)) throw conflict("任务已结束");
        if (!"SUCCEEDED".equals(run.executionStatus())) throw conflict("请等待本轮方案生成完成");
        var group = groups(org, runId).stream().filter(item -> item.candidateId().equals(candidateId)).findFirst()
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND));
        if (group.skipped() != null && reason.equals(group.skipped().reason())) return;
        if (group.skipped() != null) throw conflict("该组已跳过");
        // Serialize with completion of any already linked experiment.
        var statuses = jdbc.queryForList("""
                SELECT e.status FROM rnd.experiment e
                JOIN ai.research_experiment_link_v2 l ON l.organization_id=e.organization_id AND l.experiment_id=e.id
                WHERE l.organization_id=? AND l.research_run_id=? AND l.research_candidate_id=? AND NOT e.deleted
                FOR SHARE OF e
                """, String.class, org, runId, candidateId);
        if (statuses.contains("COMPLETED")) throw conflict("已完成的实验组不能跳过");
        jdbc.update("""
                INSERT INTO ai.bayesian_group_skip (organization_id,research_run_id,candidate_id,skipped_by,reason)
                VALUES (?,?,?,?,?)
                """, org, runId, candidateId, actor.userId(), reason);
    }

    @Transactional
    public void end(UUID runId, String rawReason) {
        var reason = reason(rawReason);
        var run = historical(runId, "UPDATE");
        var actor = ActorContext.required();
        var org = actor.organizationId();
        var task = runs.bayesianTaskId(org, actor.userId(), runId);
        runs.lockBayesianTask(org, task);
        requireCurrent(task, runId);
        var previous = ending(org, task);
        if (previous != null && reason.equals(previous.reason())) return;
        if (previous != null) throw conflict("任务已结束");
        if (List.of("QUEUED", "RUNNING").contains(run.executionStatus())) throw conflict("请等待当前轮计算完成");
        jdbc.update("""
                INSERT INTO ai.bayesian_task_ending (organization_id,task_id,ended_by,reason)
                VALUES (?,?,?,?)
                """, org, task, actor.userId(), reason);
    }

    static List<BigDecimal> comparableValues(List<JsonNode> readings, String target) {
        var values = new LinkedHashMap<String, BigDecimal>();
        for (var reading : readings) {
            var value = reading.path("value");
            if ("COMPARABLE".equals(reading.path("comparisonStatus").asText())
                    && target.equals(reading.path("fieldCode").asText()) && value.isNumber()) {
                values.put(reading.path("candidateId").asText(), value.decimalValue());
            }
        }
        return List.copyOf(values.values());
    }

    private List<Group> groups(UUID org, UUID run) {
        return jdbc.query("""
                SELECT c.id,skipped.reason,skipped.skipped_at,EXISTS (
                    SELECT 1 FROM ai.research_experiment_link_v2 l
                    JOIN rnd.experiment e ON e.organization_id=l.organization_id AND e.id=l.experiment_id
                    WHERE l.organization_id=c.organization_id AND l.research_run_id=c.research_run_id
                      AND l.research_candidate_id=c.id AND NOT e.deleted AND e.status='COMPLETED'
                ) AS completed
                FROM ai.research_candidate_v2 c
                LEFT JOIN ai.bayesian_group_skip skipped ON skipped.organization_id=c.organization_id
                    AND skipped.research_run_id=c.research_run_id AND skipped.candidate_id=c.id
                WHERE c.organization_id=? AND c.research_run_id=?
                ORDER BY c.candidate_no
                """, (row, index) -> {
            var id = row.getObject("id", UUID.class);
            var time = row.getTimestamp("skipped_at");
            return new Group(id, row.getBoolean("completed"), time == null ? null
                    : new SkippedGroup(id, row.getString("reason"), time.toInstant()));
        }, org, run);
    }

    private String automaticStop(UUID org, OptimizationRepository.RunRow run) {
        if (!"SUCCEEDED".equals(run.executionStatus())) return null;
        var training = BayesianRoundBudget.trainingData(run.request(), observations.trainingManifest(org, run.id()),
                row -> observations.currentSource(org, row));
        return BayesianRoundBudget.status(run, training.readings()).stopReason();
    }

    private OptimizationRepository.RunRow historical(UUID id, String action) {
        var run = loops.requireRun(id, action);
        if (!"HISTORICAL_GP_BO".equals(run.request().path("mode").asText()) || OptimizationService.isHistoricalSurrogate(run.request()))
            throw new ApiException(ApiErrorCode.NOT_FOUND);
        return run;
    }

    private List<RoundRef> roundRefs(UUID task) {
        var actor = ActorContext.required();
        var refs = jdbc.query("""
                SELECT run_id, round_number FROM ai.bayesian_task_round
                WHERE organization_id=? AND created_by=? AND task_id=? ORDER BY round_number
                """, (row, index) -> new RoundRef(row.getObject("run_id", UUID.class), row.getInt("round_number")),
                actor.organizationId(), actor.userId(), task);
        if (refs.isEmpty()) throw new ApiException(ApiErrorCode.NOT_FOUND);
        return refs;
    }

    private void requireCurrent(UUID task, UUID run) {
        if (!roundRefs(task).getLast().id().equals(run)) throw conflict("请在当前轮操作");
    }

    private Ending ending(UUID org, UUID task) {
        return jdbc.query("""
                SELECT reason, ended_at FROM ai.bayesian_task_ending WHERE organization_id=? AND task_id=?
                """, (row, index) -> new Ending(row.getString("reason"), row.getTimestamp("ended_at").toInstant()),
                org, task).stream().findFirst().orElse(null);
    }

    private static String reason(String value) {
        if (value == null || value.isBlank() || value.strip().length() > 500)
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "请填写原因，最多 500 字");
        return value.strip();
    }

    private static ApiException conflict(String message) {
        return new ApiException(ApiErrorCode.RESOURCE_CONFLICT, message);
    }
}
