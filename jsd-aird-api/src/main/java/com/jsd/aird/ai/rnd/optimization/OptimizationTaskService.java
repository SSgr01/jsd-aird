package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.ai.application.ResearchActivityService;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.rnd.api.AgentExperimentFacade;
import com.jsd.aird.shared.business.BusinessViews;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.jsd.aird.ai.rnd.optimization.OrthogonalDesign.*;

@Service
public class OptimizationTaskService {
    private static final int PAGE_SIZE = 20;
    private static final String ACTIVITY_KIND = "OPTIMIZATION_TASK";
    private static final TypeReference<List<Row>> MATRIX = new TypeReference<>() {};
    private static final TypeReference<List<Observation>> OBSERVATIONS = new TypeReference<>() {};
    private static final TypeReference<List<Change>> CHANGES = new TypeReference<>() {};

    enum Method { ORTHOGONAL, TAGUCHI, BAYESIAN, HISTORICAL_SURROGATE }
    enum Status { DRAFT, GENERATED, IN_PROGRESS, COMPLETED, QUEUED, RUNNING, FAILED, CANCELLED, BLOCKED }
    enum Action { COMPLETE, ARCHIVE, RESTORE }
    enum Event { CREATED, DEFINITION_SAVED, MATRIX_GENERATED, OBSERVATIONS_SAVED, DRAFT_LINKED, COMPLETED, ARCHIVED, RESTORED }

    record Summary(UUID id, String title, Method method, Status status, int runs, Instant updatedAt, boolean archived,
                   UUID currentRunId, Integer currentRound, Integer remainingGroups, Integer pendingGroups) {}
    record Page(List<Summary> items, Integer nextOffset) {}
    record Task(UUID id, String title, Method method, Status status, Definition definition, List<Row> matrix,
                List<Observation> observations, Analysis analysis, TaguchiDesign.Robustness robustness, UUID experimentId, boolean archived,
                long revision, Instant updatedAt, DesignRanking.Result multiObjective) {
        Task(UUID id, String title, Method method, Status status, Definition definition, List<Row> matrix,
             List<Observation> observations, Analysis analysis, TaguchiDesign.Robustness robustness, UUID experimentId,
             boolean archived, long revision, Instant updatedAt) {
            this(id, title, method, status, definition, matrix, observations, analysis, robustness, experimentId,
                    archived, revision, updatedAt, definition == null ? null : DesignRanking.analyze(definition, matrix, observations));
        }
    }
    record Create(UUID id, String title, Method method) {}
    record SaveDefinition(long revision, String title, Definition definition, boolean generate) {}
    record SaveObservations(long revision, List<Observation> observations) {}
    record ChangeState(long revision, Action action) {}
    record CreateDraft(long revision, UUID categoryId, UUID templateVersionId, LocalDate plannedDate) {}
    record Change(String field, Integer group, JsonNode before, JsonNode after) {}
    record HistoryEntry(long revision, Event event, String actorName, Instant occurredAt, List<Change> changes) {}
    record HistoryPage(List<HistoryEntry> items, Integer nextOffset) {}

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final AuthorizationService authorization;
    private final AgentExperimentFacade drafts;
    private final ResearchActivityService activities;
    @org.springframework.beans.factory.annotation.Autowired
    private OptimizationService optimization;
    private TransactionTemplate writes;

    public OptimizationTaskService(JdbcTemplate jdbc, ObjectMapper json, AuthorizationService authorization,
                                   AgentExperimentFacade drafts, ResearchActivityService activities) {
        this.jdbc = jdbc;
        this.json = json;
        this.authorization = authorization;
        this.drafts = drafts;
        this.activities = activities;
    }

    @org.springframework.beans.factory.annotation.Autowired
    void configureTransactions(PlatformTransactionManager manager) {
        writes = new TransactionTemplate(manager);
    }

    Page list(String keyword, Method method, Status status, boolean archived, int offset) {
        var actor = ActorContext.required();
        require(null, "READ");
        if (offset < 0) throw invalid("分页位置无效");
        var query = bounded(keyword, 120, false, "搜索词").toLowerCase(java.util.Locale.ROOT);
        var rows = jdbc.query("""
                WITH latest AS (
                    SELECT DISTINCT ON (task_id) task_id, run_id, round_number
                    FROM ai.bayesian_task_round
                    WHERE organization_id=? AND created_by=?
                    ORDER BY task_id, round_number DESC
                ), tasks AS (
                    SELECT id, title, method, status, jsonb_array_length(matrix) AS runs,
                           updated_at, archived, NULL::uuid AS current_run_id, NULL::integer AS current_round,
                           NULL::integer AS remaining_groups, NULL::integer AS pending_groups
                      FROM ai.orthogonal_optimization_task
                     WHERE organization_id = ? AND created_by = ? AND archived = ?
                    UNION ALL
                    SELECT root.id, coalesce(nullif(root.request_jsonb->>'taskTitle',''),
                               concat_ws(' · ', nullif(root.request_jsonb->>'datasetName',''),
                                   coalesce(nullif(root.request_jsonb->>'targetName',''), '贝叶斯优化'))),
                           CASE WHEN root.request_jsonb->>'algorithm' = 'HISTORICAL_OLS'
                                THEN 'HISTORICAL_SURROGATE' ELSE 'BAYESIAN' END,
                           CASE WHEN ending.ended_at IS NOT NULL THEN 'COMPLETED'
                                WHEN current.execution_status = 'SUCCEEDED' AND current.outcome_status = 'BLOCKED' THEN 'BLOCKED'
                                WHEN current.execution_status = 'SUCCEEDED' THEN 'GENERATED' ELSE current.execution_status END,
                           counts.groups, greatest(current.updated_at, ending.ended_at, counts.last_skip), false,
                           current.id, CASE WHEN root.request_jsonb->>'algorithm' IS DISTINCT FROM 'HISTORICAL_OLS'
                                            THEN latest.round_number END,
                           CASE WHEN current.request_jsonb->'roundPolicy'->>'totalGroups' IS NOT NULL THEN
                               greatest(0, (current.request_jsonb->'roundPolicy'->>'totalGroups')::integer
                                   - coalesce((current.request_jsonb->'roundState'->>'allocatedBefore')::integer, 0)
                                   - CASE WHEN current.execution_status='SUCCEEDED' THEN counts.groups ELSE 0 END) END,
                           counts.pending
                    FROM latest
                    JOIN ai.research_run_v2 root ON root.id=latest.task_id
                    JOIN ai.research_run_v2 current ON current.id=latest.run_id
                    LEFT JOIN ai.bayesian_task_ending ending ON ending.organization_id=root.organization_id AND ending.task_id=root.id
                    CROSS JOIN LATERAL (
                        SELECT count(*)::integer AS groups, max(skipped.skipped_at) AS last_skip,
                               count(*) FILTER (WHERE skipped.candidate_id IS NULL AND NOT EXISTS (
                                   SELECT 1 FROM ai.research_experiment_link_v2 l
                                   JOIN rnd.experiment e ON e.organization_id=l.organization_id AND e.id=l.experiment_id
                                   WHERE l.organization_id=c.organization_id AND l.research_candidate_id=c.id
                                     AND NOT e.deleted AND e.status='COMPLETED'
                               ))::integer AS pending
                        FROM ai.research_candidate_v2 c
                        LEFT JOIN ai.bayesian_group_skip skipped ON skipped.organization_id=c.organization_id
                          AND skipped.research_run_id=c.research_run_id AND skipped.candidate_id=c.id
                        WHERE c.organization_id=current.organization_id AND c.research_run_id=current.id
                    ) counts
                    WHERE NOT ?
                )
                SELECT * FROM tasks
                 WHERE strpos(lower(title), ?) > 0 AND method = coalesce(?, method) AND status = coalesce(?, status)
                 ORDER BY updated_at DESC, id LIMIT ? OFFSET ?
                """, (row, index) -> new Summary(row.getObject("id", UUID.class), row.getString("title"),
                Method.valueOf(row.getString("method")), Status.valueOf(row.getString("status")), row.getInt("runs"),
                row.getTimestamp("updated_at").toInstant(), row.getBoolean("archived"),
                row.getObject("current_run_id", UUID.class), row.getObject("current_round", Integer.class),
                row.getObject("remaining_groups", Integer.class), row.getObject("pending_groups", Integer.class)),
                actor.organizationId(), actor.userId(), actor.organizationId(), actor.userId(), archived, archived, query,
                method == null ? null : method.name(), status == null ? null : status.name(), PAGE_SIZE + 1, offset);
        return new Page(rows.stream().limit(PAGE_SIZE).toList(), rows.size() > PAGE_SIZE ? offset + PAGE_SIZE : null);
    }

    @Transactional
    public Task create(Create request) {
        require(null, "CREATE");
        if (request == null || request.id() == null) throw invalid("缺少任务编号");
        var title = bounded(request.title(), 120, true, "任务名称");
        var actor = ActorContext.required();
        var method = request.method() == null ? Method.ORTHOGONAL : request.method();
        if (method == Method.BAYESIAN || method == Method.HISTORICAL_SURROGATE)
            throw invalid("请先选择历史实测数据和优化字段");
        var target = new Target("", "", Direction.MAXIMIZE);
        var empty = new Factor("", "", List.of("", ""));
        var definition = method == Method.TAGUCHI
                ? new Definition(ArrayType.L4, List.of(new Factor("", "", empty.levels(), Role.CONTROL),
                        new Factor("", "", empty.levels(), Role.NOISE)), target, 1)
                : new Definition(ArrayType.L4, List.of(empty, empty), target);
        int inserted = jdbc.update("""
                INSERT INTO ai.orthogonal_optimization_task(id, organization_id, created_by, title, method, status, definition)
                VALUES (?, ?, ?, ?, ?, 'DRAFT', ?::jsonb) ON CONFLICT (id) DO NOTHING
                """, request.id(), actor.organizationId(), actor.userId(), title, method.name(), encode(definition));
        var task = load(request.id(), false);
        if (inserted == 0 && (!title.equals(task.title()) || method != task.method())) throw new ApiException(ApiErrorCode.IDEMPOTENCY_CONFLICT);
        if (inserted == 1) history(task.id(), 0, Event.CREATED, List.of(change("title", null, null, title)));
        return task;
    }

    public Task get(UUID id) {
        require(id, "READ");
        return load(id, false);
    }

    public List<Row> preview(Definition definition) {
        require(null, "CREATE");
        return designRows(normalize(definition, true));
    }

    private static List<Row> designRows(Definition definition) {
        return definition.repetitions() == null ? matrix(definition) : TaguchiDesign.matrix(definition);
    }

    public HistoryPage history(UUID id, int offset) {
        require(id, "READ");
        load(id, false);
        if (offset < 0) throw invalid("分页位置无效");
        var entries = jdbc.query("""
                SELECT revision, event, actor_name, occurred_at, changes
                FROM ai.orthogonal_optimization_history
                WHERE task_id = ? ORDER BY revision DESC LIMIT ? OFFSET ?
                """, (row, index) -> {
            try {
                return new HistoryEntry(row.getLong("revision"), Event.valueOf(row.getString("event")),
                        row.getString("actor_name"), row.getTimestamp("occurred_at").toInstant(),
                        json.readValue(row.getString("changes"), CHANGES));
            } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
                throw new SQLException("Invalid orthogonal optimization history", error);
            }
        }, id, PAGE_SIZE + 1, offset);
        return new HistoryPage(entries.stream().limit(PAGE_SIZE).toList(),
                entries.size() > PAGE_SIZE ? offset + PAGE_SIZE : null);
    }

    public Task saveDefinition(UUID id, SaveDefinition request) {
        var title = bounded(request.title(), 120, true, "任务名称");
        var definition = normalize(request.definition(), request.generate());
        if (definition.source() == null) {
            return writes.execute(status -> writeDefinition(id, request, title, definition));
        }
        var task = editable(id, request.revision(), false);
        checkDefinitionEditable(task);
        // Project and verify the historical data before taking the task's write lock.
        var pinned = definition.source().equals(task.definition().source()) ? definition : pinDefinitionSource(definition);
        return writes.execute(status -> writeDefinition(id, request, title, pinned));
    }

    private Definition pinDefinitionSource(Definition definition) {
        var source = definition.source();
        if (source.datasetId() == null || source.targetCode() == null || source.factorCodes() == null
                || source.factorCodes().isEmpty() || source.factorCodes().size() > 8)
            throw invalid("请选择来源表、因素列和目标列");
        var dataset = optimization.historyDataset(source.datasetId());
        if (source.sourceVersion() != null && !source.sourceVersion().equals(dataset.path("sourceVersion").asText()))
            throw new ApiException(ApiErrorCode.VERSION_CONFLICT, "来源表已变化，请重新预览并选择");
        var fields = new java.util.HashSet<String>();
        dataset.path("columns").forEach(column -> fields.add(column.path("code").asText()));
        if (!fields.contains(source.targetCode()) || !fields.containsAll(source.factorCodes())
                || source.factorCodes().contains(source.targetCode()))
            throw invalid("表格字段已变化，请重新预览并选择");
        var versions = new java.util.LinkedHashSet<String>();
        dataset.path("rows").forEach(row -> {
            if (row.hasNonNull("sourceExperimentId") && row.hasNonNull("versionId"))
                versions.add(row.path("versionId").asText());
        });
        var sourceVersion = dataset.hasNonNull("sourceVersion")
                ? dataset.path("sourceVersion").asText() : BusinessViews.hash(dataset.toString());
        var pinned = new SourceSelection(source.datasetId(), sourceVersion,
                dataset.path("name").asText(), source.factorCodes(), source.targetCode(), List.copyOf(versions));
        return new Definition(definition.arrayType(), definition.factors(), definition.target(), definition.repetitions(), pinned, definition.additionalTargets());
    }

    private Task writeDefinition(UUID id, SaveDefinition request, String title, Definition definition) {
        var task = editable(id, request.revision(), true);
        checkDefinitionEditable(task);
        if ((definition.repetitions() != null) != (task.method() == Method.TAGUCHI)) {
            throw invalid("任务的实验方法已确定");
        }
        var rows = request.generate() ? designRows(definition) : task.matrix();
        var changes = new ArrayList<Change>();
        addChange(changes, "title", null, task.title(), title);
        addChange(changes, "definition", null, task.definition(), definition);
        if (!request.generate() && changes.isEmpty()) return task;
        if (request.generate()) addChange(changes, "runCount", null, task.matrix().size(), rows.size());
        jdbc.update("""
                UPDATE ai.orthogonal_optimization_task
                   SET title = ?, status = ?, definition = ?::jsonb, matrix = ?::jsonb,
                       revision = revision + 1, updated_at = now() WHERE id = ?
                """, title, request.generate() ? Status.GENERATED.name() : Status.DRAFT.name(),
                encode(definition), encode(rows), id);
        history(id, task.revision() + 1, request.generate() ? Event.MATRIX_GENERATED : Event.DEFINITION_SAVED, changes);
        return load(id, false);
    }

    private void checkDefinitionEditable(Task task) {
        if (task.status() != Status.DRAFT) throw conflict("方案已生成，原始排组已锁定");
    }

    @Transactional
    public Task saveObservations(UUID id, SaveObservations request) {
        var task = editable(id, request.revision(), true);
        if (task.status() == Status.DRAFT || task.status() == Status.COMPLETED) {
            throw conflict("当前任务状态无法保存实测");
        }
        var observations = normalizeObservations(task.matrix(), request.observations(), task.definition().targets().subList(1, task.definition().targets().size()));
        var changes = observationChanges(task, observations);
        if (changes.isEmpty()) return task;
        jdbc.update("""
                UPDATE ai.orthogonal_optimization_task
                   SET observations = ?::jsonb, status = ?, revision = revision + 1, updated_at = now() WHERE id = ?
                """, encode(observations), observations.isEmpty() ? Status.GENERATED.name() : Status.IN_PROGRESS.name(), id);
        history(id, task.revision() + 1, Event.OBSERVATIONS_SAVED, changes);
        return load(id, false);
    }

    @Transactional
    public Task changeState(UUID id, ChangeState request) {
        require(id, "UPDATE");
        var task = load(id, true);
        revision(task, request.revision());
        if (request.action() == null) throw invalid("请选择任务操作");
        var status = task.status();
        var archived = task.archived();
        switch (request.action()) {
            case ARCHIVE -> archived = true;
            case RESTORE -> archived = false;
            case COMPLETE -> {
                if (archived || (status != Status.IN_PROGRESS && status != Status.GENERATED)
                        || (task.multiObjective() == null ? task.analysis().measured() : task.multiObjective().experiments().size()) != task.matrix().size()) {
                    throw conflict("请保存各组实测结果后结束任务");
                }
                status = Status.COMPLETED;
            }
        }
        if (status == task.status() && archived == task.archived()) return task;
        jdbc.update("""
                UPDATE ai.orthogonal_optimization_task
                    SET status = ?, archived = ?, revision = revision + 1, updated_at = now() WHERE id = ?
                """, status.name(), archived, id);
        var event = switch (request.action()) {
            case COMPLETE -> Event.COMPLETED;
            case ARCHIVE -> Event.ARCHIVED;
            case RESTORE -> Event.RESTORED;
        };
        history(id, task.revision() + 1, event, List.of());
        return load(id, false);
    }

    @Transactional
    public Task createDraft(UUID id, CreateDraft request) {
        require(id, "UPDATE");
        var task = load(id, true);
        if (task.experimentId() != null) return task;
        revision(task, request.revision());
        if (task.archived() || task.status() == Status.DRAFT || task.status() == Status.COMPLETED) {
            throw conflict("当前任务状态无法生成实验草稿");
        }
        if (request.categoryId() == null || request.templateVersionId() == null || request.plannedDate() == null) {
            throw invalid("请选择实验分类、模板和计划日期");
        }
        var args = json.createObjectNode().put("title", task.title())
                .put("operation_key", BusinessViews.hash("orthogonal-experiment:" + id))
                .put("category_id", request.categoryId().toString())
                .put("template_version_id", request.templateVersionId().toString())
                .put("planned_date", request.plannedDate().toString());
        args.putObject("edit_model").put("plan", draftPlan(task));
        var result = drafts.createDraft(args);
        var experimentId = UUID.fromString(result.path("id").asText());
        jdbc.update("""
                UPDATE ai.orthogonal_optimization_task
                   SET experiment_id = ?, revision = revision + 1, updated_at = now() WHERE id = ?
                """, experimentId, id);
        history(id, task.revision() + 1, Event.DRAFT_LINKED,
                List.of(change("experiment", null, null, result.path("title").asText(task.title()))));
        return load(id, false);
    }

    private List<Change> observationChanges(Task task, List<Observation> observations) {
        var before = task.observations().stream().collect(Collectors.toMap(Observation::number, Function.identity()));
        var after = observations.stream().collect(Collectors.toMap(Observation::number, Function.identity()));
        var changes = new ArrayList<Change>();
        for (var row : task.matrix()) {
            int group = row.number();
            var empty = new Observation(group, null, "", "", null);
            var previous = before.getOrDefault(group, empty);
            var next = after.getOrDefault(group, empty);
            addChange(changes, "actualSettings", group, previous.actualSettings(), next.actualSettings());
            addChange(changes, "value", group, previous.value(), next.value());
            addChange(changes, "additionalValues", group, previous.additionalValues(), next.additionalValues());
            addChange(changes, "deviation", group, previous.deviation(), next.deviation());
            addChange(changes, "note", group, previous.note(), next.note());
        }
        return changes;
    }

    private void addChange(List<Change> changes, String field, Integer group, Object before, Object after) {
        var change = change(field, group, before, after);
        if (!Objects.equals(change.before(), change.after())) changes.add(change);
    }

    private Change change(String field, Integer group, Object before, Object after) {
        return new Change(field, group, json.valueToTree(before), json.valueToTree(after));
    }

    private void history(UUID id, long revision, Event event, List<Change> changes) {
        var actor = ActorContext.required();
        jdbc.update("""
                INSERT INTO ai.orthogonal_optimization_history(task_id, revision, event, changes, actor_id, actor_name)
                VALUES (?, ?, ?, ?::jsonb, ?, ?)
                """, id, revision, event.name(), encode(changes), actor.userId(), actor.username());
    }

    private static String draftPlan(Task task) {
        var definition = task.definition();
        var target = definition.target();
        var plan = new StringBuilder(definition.arrayType().name())
                .append(task.method() == Method.TAGUCHI ? " 田口稳健设计\n目标 " : " 正交实验\n目标 ")
                .append(target.name()).append(unit(target.unit()))
                .append(switch (target.direction()) {
                    case MAXIMIZE -> " · 最大化";
                    case MINIMIZE -> " · 最小化";
                    case MATCH -> " · 接近 " + target.targetValue().toPlainString() + " ± " + target.tolerance().toPlainString();
                }).append('\n');
        if (task.method() == Method.TAGUCHI) {
            plan.append("实验组数 ").append(task.matrix().size()).append("，每个内外表组合重复 ")
                    .append(definition.repetitions()).append(" 次。按内表、外表、重复次数顺序编号。\n");
            appendArray(plan, task, Role.CONTROL);
            appendArray(plan, task, Role.NOISE);
            return plan.toString();
        }
        for (var row : task.matrix()) {
            plan.append("第 ").append(row.number()).append(" 组");
            for (int index = 0; index < definition.factors().size(); index++) {
                var factor = definition.factors().get(index);
                plan.append(" · ").append(factor.name()).append(" = ").append(row.settings().get(index))
                        .append(unit(factor.unit()));
            }
            plan.append('\n');
        }
        return plan.toString();
    }

    private static void appendArray(StringBuilder plan, Task task, Role role) {
        boolean control = role == Role.CONTROL;
        plan.append(control ? "控制因素内表\n" : "噪声因素外表\n");
        var seen = new java.util.HashSet<Integer>();
        for (var row : task.matrix()) {
            int number = control ? row.controlCombination() : row.noiseCombination();
            if (!seen.add(number)) continue;
            plan.append(number);
            for (int index = 0; index < task.definition().factors().size(); index++) {
                var factor = task.definition().factors().get(index);
                if (factor.role() == role) plan.append(" · ").append(factor.name()).append(" = ")
                        .append(row.settings().get(index)).append(unit(factor.unit()));
            }
            plan.append('\n');
        }
    }

    private static String unit(String value) {
        return value.isBlank() ? "" : " (" + value + ")";
    }

    public ObjectNode researchBasis(UUID id) {
        get(id);
        return activities.authorizedContext(ACTIVITY_KIND, id);
    }

    @Transactional
    public ObjectNode bindResearchBasis(UUID id, ObjectNode metadata) {
        require(id, "UPDATE");
        var task = load(id, true);
        if (task.archived()) throw conflict("请先恢复已归档任务");
        if (!metadata.path("source_refs").isArray() || metadata.path("source_refs").isEmpty()
                || !metadata.path("research_basis").isArray() || metadata.path("research_basis").isEmpty()) {
            throw invalid("请提供已读取的文献出处和研究依据");
        }
        activities.bind(ACTIVITY_KIND, id, metadata);
        return activities.authorizedContext(ACTIVITY_KIND, id);
    }

    private Task editable(UUID id, long expectedRevision, boolean lock) {
        require(id, "UPDATE");
        var task = load(id, lock);
        revision(task, expectedRevision);
        if (task.archived()) throw conflict("请先恢复已归档任务");
        return task;
    }

    private Task load(UUID id, boolean lock) {
        var actor = ActorContext.required();
        return jdbc.query("""
                SELECT * FROM ai.orthogonal_optimization_task
                 WHERE id = ? AND organization_id = ? AND created_by = ?
                """ + (lock ? " FOR UPDATE" : ""), this::map, id, actor.organizationId(), actor.userId())
                .stream().findFirst().orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "优化任务不存在"));
    }

    private Task map(ResultSet row, int index) throws SQLException {
        try {
            var definition = json.readValue(row.getString("definition"), Definition.class);
            var matrix = json.readValue(row.getString("matrix"), MATRIX);
            var observations = json.readValue(row.getString("observations"), OBSERVATIONS);
            var method = Method.valueOf(row.getString("method"));
            return new Task(row.getObject("id", UUID.class), row.getString("title"), method, Status.valueOf(row.getString("status")),
                    definition, matrix, observations, analyze(definition, matrix, observations),
                    method == Method.TAGUCHI ? TaguchiDesign.analyze(definition, matrix, observations) : null,
                    row.getObject("experiment_id", UUID.class), row.getBoolean("archived"), row.getLong("revision"),
                    row.getTimestamp("updated_at").toInstant(), DesignRanking.analyze(definition, matrix, observations));
        } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
            throw new SQLException("Invalid orthogonal optimization task data", error);
        }
    }

    private String encode(Object value) {
        return json.valueToTree(value).toString();
    }

    private void require(UUID id, String action) {
        var actor = ActorContext.required();
        authorization.require(new PermissionCheck(actor.organizationId(), actor.userId(), "ai.experiment.optimize",
                "AI_EXPERIMENT", id, action));
    }

    private static void revision(Task task, long expected) {
        if (task.revision() != expected) throw conflict("任务已更新，请刷新后重试");
    }

    private static ApiException conflict(String message) {
        return new ApiException(ApiErrorCode.RESOURCE_CONFLICT, message);
    }
}
