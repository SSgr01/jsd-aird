package com.jsd.aird.ai.rnd.modeling;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.ai.formula.application.FormulaModelArtifactStore;
import com.jsd.aird.ai.rnd.optimization.OptimizationService;
import com.jsd.aird.ai.rnd.compute.ModelComputeClient;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.postgresql.util.PGobject;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

@Service
public class ModelingWorkbenchService {
    private static final int MINIMUM_ROWS = 6;
    private static final int MAXIMUM_ROWS = 20_000;

    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final OptimizationService optimization;
    private final ConfigurationHashing hashing;
    private final OpsAsyncFacade async;
    private final ModelComputeClient compute;
    private final FormulaModelArtifactStore artifacts;
    private final com.jsd.aird.mdm.api.RawMaterialFacade rawMaterials;
    private final com.jsd.aird.rnd.api.ResearchExperimentFacade sourceAccess;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    private com.jsd.aird.ai.rnd.optimization.ResearchSourceTables sourceTables;
    @org.springframework.beans.factory.annotation.Value("${JSD_AIRD_RESEARCH_DATA_NATURE:REAL}")
    private String dataNature = "REAL";
    private TransactionTemplate writes;

    public ModelingWorkbenchService(JdbcTemplate jdbc, ObjectMapper json, OptimizationService optimization,
                                    ConfigurationHashing hashing, OpsAsyncFacade async,
                                    ModelComputeClient compute, FormulaModelArtifactStore artifacts,
                                    com.jsd.aird.mdm.api.RawMaterialFacade rawMaterials,
                                    com.jsd.aird.rnd.api.ResearchExperimentFacade sourceAccess) {
        this.jdbc = jdbc;
        this.json = json;
        this.optimization = optimization;
        this.hashing = hashing;
        this.async = async;
        this.compute = compute;
        this.artifacts = artifacts;
        this.rawMaterials = rawMaterials;
        this.sourceAccess = sourceAccess;
    }

    public JsonNode datasets(String keyword) {
        return optimization.modelingHistoryDatasets(keyword);
    }

    public JsonNode dataset(UUID id) {
        return optimization.modelingHistoryDataset(id);
    }

    public JsonNode selectedDataset(UUID id,List<UUID> experiments) { return optimization.selectedModelingDataset(id,experiments,false); }

    public JsonNode pairedDataset(List<UUID> ids, Map<String,List<UUID>> selected, boolean normalize) {
        var dataset=(ObjectNode)optimization.selectedModelingDatasetSet(ids,selected,false,true);
        if(normalize) normalizeMaterialAmounts(dataset);
        return dataset;
    }

    @org.springframework.beans.factory.annotation.Autowired
    void configureTransactions(PlatformTransactionManager manager) {
        writes = new TransactionTemplate(manager);
    }

    public JsonNode train(TrainCommand command, String idempotencyKey) {
        var actor = ActorContext.required();
        if (idempotencyKey == null || idempotencyKey.isBlank()) throw validation("训练请求缺少唯一标识，请重新点击开始训练");
        var normalizedKey = idempotencyKey.strip();
        var submissionFingerprint = hashing.hash(hashing.canonical(json.valueToTree(command)));
        var accepted = jdbc.query("SELECT id,request_jsonb FROM ai.modeling_workbench_run WHERE organization_id=? AND created_by=? AND idempotency_key=?",
                (rs, n) -> new Object[]{rs.getObject(1, UUID.class), read(rs, "request_jsonb")},
                actor.organizationId(), actor.userId(), normalizedKey).stream().findFirst().orElse(null);
        if (accepted != null) {
            var saved = (JsonNode) accepted[1];
            if (!submissionFingerprint.equals(saved.path("submissionFingerprint").asText()))
                throw new ApiException(ApiErrorCode.IDEMPOTENCY_CONFLICT);
            return accepted((UUID) accepted[0]);
        }
        var datasetIds = requestedDatasetIds(command);

        var frozenRequest = prepareRequest(command, datasetIds);
        if (!Set.of("REAL", "SYNTHETIC").contains(dataNature)) throw validation("数据来源配置无效");
        frozenRequest.put("dataNature", dataNature);
        if(rawMaterials!=null)frozenRequest.set("materialDossiers",rawMaterials.snapshot(frozenRequest.path("datasetSnapshot").path("columns")));
        ((ObjectNode) frozenRequest).put("submissionFingerprint", submissionFingerprint);
        var requestHash = hashing.hash(frozenRequest);
        var savedRequest = pg(frozenRequest);
        return Objects.requireNonNull(writes.execute(transaction -> persistSubmission(
                actor, normalizedKey, submissionFingerprint, datasetIds.getFirst(), requestHash, frozenRequest, savedRequest)));
    }

    private JsonNode persistSubmission(com.jsd.aird.shared.security.Actor actor, String normalizedKey,
                                       String submissionFingerprint, UUID datasetId, String requestHash,
                                       ObjectNode frozenRequest, PGobject savedRequest) {
        jdbc.queryForObject("SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(?, 0))) AS workbench_lock", Integer.class,
                actor.organizationId() + ":" + actor.userId() + ":modeling:" + normalizedKey);
        var existing = jdbc.query("""
                SELECT id,request_jsonb->>'submissionFingerprint' AS fingerprint
                FROM ai.modeling_workbench_run WHERE organization_id=? AND created_by=? AND idempotency_key=?
                """, (rs, n) -> {
            if (!submissionFingerprint.equals(rs.getString("fingerprint")))
                throw new ApiException(ApiErrorCode.IDEMPOTENCY_CONFLICT);
            return rs.getObject("id", UUID.class);
        }, actor.organizationId(), actor.userId(), normalizedKey).stream().findFirst();
        if (existing.isPresent()) return accepted(existing.get());
        var runId = UUID.randomUUID();
        var x = (ArrayNode) frozenRequest.path("xColumns");
        var y = frozenRequest.path("yColumn");
        try {
            jdbc.update("""
                    INSERT INTO ai.modeling_workbench_run(
                        id,organization_id,created_by,dataset_id,dataset_name,idempotency_key,request_hash,
                        request_jsonb,selected_x_jsonb,selected_y_jsonb,status,progress,current_stage)
                    VALUES(?,?,?,?,?,?,?,?,?,?,'QUEUED',0,'QUEUED')
                    """, runId, actor.organizationId(), actor.userId(), datasetId,
                    frozenRequest.path("datasetName").asText("实验数据"), normalizedKey, requestHash,
                    savedRequest, pg(x), pg(y));
        } catch (org.springframework.dao.DataIntegrityViolationException conflict) {
            var raced = jdbc.queryForObject("SELECT id,request_jsonb FROM ai.modeling_workbench_run WHERE organization_id=? AND created_by=? AND idempotency_key=?",
                    (rs, n) -> new Object[]{rs.getObject(1, UUID.class), read(rs, "request_jsonb")},
                    actor.organizationId(), actor.userId(), normalizedKey);
            if (!submissionFingerprint.equals(((JsonNode) raced[1]).path("submissionFingerprint").asText())) throw new ApiException(ApiErrorCode.IDEMPOTENCY_CONFLICT);
            return accepted((UUID) raced[0]);
        }

        var payload = json.createObjectNode().put("organizationId", actor.organizationId().toString()).put("runId", runId.toString());
        var jobId = async.enqueue(actor.organizationId(), "AI_MODELING_WORKBENCH_TRAIN", payload,
                "modeling-workbench:" + runId, 50, 3);
        jdbc.update("UPDATE ai.modeling_workbench_run SET ops_job_id=?,updated_at=now() WHERE organization_id=? AND id=?",
                jobId, actor.organizationId(), runId);
        return accepted(runId);
    }

    public JsonNode run(UUID id) {
        var actor = ActorContext.required();
        var result=runView(actor.organizationId(), actor.userId(), id);
        if(rawMaterials!=null)rawMaterials.authorizeSnapshot(result.path("materialDossiers"));
        authorizeRows(actor.organizationId(),result.path("datasetSnapshot").path("rows"));
        return result;
    }

    private void authorizeRows(UUID org, JsonNode rows) {
        if (sourceAccess==null) return;
        var checked=new HashSet<String>();
        for(var row:rows) {
            if (row.hasNonNull("sourceTableId")) {
                if (sourceTables == null) throw new ApiException(ApiErrorCode.NOT_FOUND);
                if (checked.add(row.path("sourceTableId").asText())) sourceTables.verifyRow(row);
                continue;
            }
            authorizeSource(org,checked,row,"sourceExperimentId","versionId");
            if(row.hasNonNull("synthesisExperimentId"))
                authorizeSource(org,checked,row,"synthesisExperimentId","synthesisVersionId");
        }
    }

    private void authorizeSource(UUID org, Set<String> checked, JsonNode row, String experimentField, String versionField) {
        var experiment=UUID.fromString(row.path(experimentField).asText());
        var version=UUID.fromString(row.path(versionField).asText());
        if(checked.add(experiment+":"+version))sourceAccess.requireReadableVersion(org,experiment,version);
    }

    public JsonNode execute(UUID organizationId, UUID runId) {
        var existing = jdbc.query("SELECT status FROM ai.modeling_workbench_run WHERE organization_id=? AND id=?",
                (rs, n) -> rs.getString(1), organizationId, runId).stream().findFirst()
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "建模任务不存在"));
        if ("SUCCEEDED".equals(existing)) return runView(organizationId, null, runId);
        jdbc.update("""
                UPDATE ai.modeling_workbench_run
                SET status='RUNNING',progress=8,current_stage='PREPARING',updated_at=now()
                WHERE organization_id=? AND id=? AND status IN ('QUEUED','RUNNING')
                """, organizationId, runId);
        async.updateProgress(organizationId, "modeling-workbench:" + runId, 8, "PREPARING");

        var request = jdbc.query("SELECT request_jsonb FROM ai.modeling_workbench_run WHERE organization_id=? AND id=?",
                (rs, n) -> read(rs, "request_jsonb"), organizationId, runId).stream().findFirst().orElseThrow();
        var modelKey = "ai/rnd/modeling-workbench/" + organizationId + "/" + runId + "/model-bundle.zip";
        var write = artifacts.writeRef(modelKey, "application/zip");
        var computePayload = json.createObjectNode();
        for (var field : List.of("seed", "xColumns", "yColumn", "rows", "selectedRows", "evaluationProtocol", "evaluationSettings", "trainingPlan")) {
            if (request.has(field)) computePayload.set(field, request.get(field));
        }
        var computeRequest = computePayload.put("requestId", runId.toString())
                .put("output", write.url());
        async.updateProgress(organizationId, "modeling-workbench:" + runId, 35, "TRAINING");
        jdbc.update("UPDATE ai.modeling_workbench_run SET progress=35,current_stage='TRAINING',updated_at=now() WHERE organization_id=? AND id=? AND status='RUNNING'",
                organizationId, runId);
        var response = compute.trainWorkbench(computeRequest);
        if (!"SUCCEEDED".equals(response.path("status").asText()))
            throw new ApiException(ApiErrorCode.INVALID_SCHEMA, "模型训练没有返回有效结果，请检查数据后重试");
        if ("GROUP_HOLDOUT".equals(request.path("evaluationProtocol").asText())
                && !response.path("metrics").path("independentTest").path("rows").isArray())
            throw new ApiException(ApiErrorCode.INVALID_SCHEMA, "计算服务没有返回独立测试结果，请检查服务版本后重试");
        var settings = request.path("evaluationSettings");
        var metrics = response.path("metrics");
        if (settings.isObject() && (!settings.path("splitRule").equals(metrics.path("splitRule"))
                || settings.hasNonNull("seed") && settings.path("seed").asLong() != metrics.path("evaluationSeed").asLong(-1)
                || settings.hasNonNull("cvFolds") && !settings.path("cvFolds").equals(metrics.path("validationFolds"))
                || "GROUP_HOLDOUT".equals(request.path("evaluationProtocol").asText()) && settings.hasNonNull("testPercent")
                    && !settings.path("testPercent").equals(metrics.path("requestedTestPercent"))))
            throw new ApiException(ApiErrorCode.INVALID_SCHEMA, "计算服务返回的划分或评估设置与提交值不一致");
        if (request.has("trainingPlan") && !request.path("trainingPlan").equals(metrics.path("trainingPlan")))
            throw new ApiException(ApiErrorCode.INVALID_SCHEMA, "计算服务未使用当前自动训练方案");

        var expectedHash = response.path("modelBundle").path("sha256").asText();
        if (expectedHash.isBlank()) throw new ApiException(ApiErrorCode.AI_MODEL_ARTIFACT_INVALID, "模型文件校验信息缺失");
        var modelArtifact = artifacts.verify(modelKey, expectedHash, "application/zip");
        var result = json.createObjectNode();
        result.put("rowCount", response.path("rowCount").asInt());
        result.put("excludedRowCount", response.path("excludedRowCount").asInt());
        result.set("metrics", response.path("metrics").deepCopy());
        result.set("applicabilityDomain", response.path("applicabilityDomain").deepCopy());
        jdbc.update("""
                UPDATE ai.modeling_workbench_run
                SET status='SUCCEEDED',progress=100,current_stage='SUCCEEDED',result_jsonb=?::jsonb,
                    model_artifact_key=?,model_artifact_sha256=?,finished_at=now(),updated_at=now()
                WHERE organization_id=? AND id=?
                """, result.toString(), modelArtifact.objectKey(), modelArtifact.sha256(), organizationId, runId);
        async.updateProgress(organizationId, "modeling-workbench:" + runId, 100, "SUCCEEDED");
        return runView(organizationId, null, runId);
    }

    public void fail(UUID organizationId, UUID runId, Exception exception) {
        var message = exception == null ? null : exception.getMessage();
        if (message == null || message.isBlank() || message.length() > 500 || message.contains(" at "))
            message = "训练任务未能完成，请检查 X/Y 选择和实验记录后重试。";
        var error = json.createObjectNode().put("code", exception instanceof ApiException api ? api.errorCode().name() : "COMPUTE_UNAVAILABLE")
                .put("message", message);
        jdbc.update("""
                UPDATE ai.modeling_workbench_run SET status='FAILED',progress=100,current_stage='FAILED',
                    error_jsonb=?::jsonb,finished_at=now(),updated_at=now()
                WHERE organization_id=? AND id=? AND status IN ('QUEUED','RUNNING')
                """, error.toString(), organizationId, runId);
    }

    private List<UUID> requestedDatasetIds(TrainCommand command) {
        if (command == null) throw validation("请选择至少一张实验数据表");
        var supplied = command.datasetIds() == null || command.datasetIds().isEmpty()
                ? command.datasetId() == null ? List.<UUID>of() : List.of(command.datasetId())
                : command.datasetIds();
        if (supplied.isEmpty()) throw validation("请选择至少一张实验数据表");
        if (supplied.size() > 20) throw validation("一次最多合并 20 张实验数据表");
        if (new LinkedHashSet<>(supplied).size() != supplied.size() || supplied.stream().anyMatch(Objects::isNull))
            throw validation("数据表不能重复选择");
        return List.copyOf(supplied);
    }

    private ObjectNode prepareRequest(TrainCommand command, List<UUID> datasetIds) {
        if (command.pairedSamples() && command.selectedExperimentIdsByDataset() == null)
            throw validation("请先预览所选合成和测试实验的配对结果");
        var dataset = command.pairedSamples()
            ? optimization.selectedModelingDatasetSet(datasetIds,command.selectedExperimentIdsByDataset(),true,true)
            : command.selectedExperimentIdsByDataset()==null
                ? optimization.modelingHistoryDatasetSetForTraining(datasetIds)
                : optimization.selectedModelingDatasetSet(datasetIds,command.selectedExperimentIdsByDataset());
        authorizeRows(ActorContext.required().organizationId(), dataset.path("rows"));
        if (command.normalizeMaterialAmounts())
            normalizeMaterialAmounts((ObjectNode) dataset, command.confirmedBlankSynthesisAmountsAreZero());
        return freezeRequest(dataset, command, datasetIds);
    }

    public JsonNode explore(TrainCommand command, boolean splitOnly) {
        var request = prepareRequest(command, requestedDatasetIds(command));
        request.retain("seed", "xColumns", "yColumn", "rows", "selectedRows", "evaluationProtocol", "evaluationSettings");
        return compute.exploreWorkbench(request.put("requestId", UUID.randomUUID().toString()).put("splitOnly", splitOnly));
    }

    private ObjectNode freezeRequest(JsonNode dataset, TrainCommand command, List<UUID> datasetIds) {
        var columns = new LinkedHashMap<String, JsonNode>();
        dataset.path("columns").forEach(column -> columns.put(column.path("code").asText(), column));
        if (columns.isEmpty()) throw validation("这份数据没有可供选择的列");
        var ySource = columns.get(command.yColumn());
        if (ySource == null) throw validation("所选 Y 列已不存在，请刷新数据");
        boolean paired=dataset.path("pairedSamples").asBoolean();
        if(paired&&!"TARGET".equals(ySource.path("modelingRole").asText()))
            throw validation("配对训练的 Y 必须是测试结果");
        var y = selectedColumn(ySource);

        if (command.xColumns() == null || command.xColumns().isEmpty()) throw validation("至少选择一列 X（用于预测的信息）");
        int maximumInputs = command.normalizeMaterialAmounts() ? 256 : 100;
        if (command.xColumns().size() > maximumInputs) throw validation("一次最多选择 " + maximumInputs + " 列 X");
        var uniqueX = new LinkedHashSet<>(command.xColumns());
        if (uniqueX.size() != command.xColumns().size()) throw validation("X 列不能重复");
        if (uniqueX.contains(command.yColumn())) throw validation("Y 列不能同时作为 X 输入");
        var xColumns = json.createArrayNode();
        for (var code : uniqueX) {
            var source = columns.get(code);
            if (source == null) throw validation("所选 X 列已不存在，请刷新数据");
            if(paired&&(!"INPUT".equals(source.path("modelingRole").asText())
                    || "RESIN".equals(ySource.path("modelingStage").asText())
                       && "TEST".equals(source.path("modelingStage").asText())
                       && !source.path("fieldCode").asText().startsWith("bake.")))
                throw validation("所选 X 包含该检测阶段无法使用的字段");
            xColumns.add(selectedColumn(source));
        }

        var rowSources = dataset.path("rows");
        if (!rowSources.isArray()) throw validation("所选数据表没有可用记录");
        var selectedIds = selectedRowIds(dataset, command.selectedRowIdsByDataset(), datasetIds);
        int selectedCount = selectedIds.values().stream().mapToInt(Set::size).sum();
        if (selectedCount == 0) throw validation("请至少勾选一条实验记录");
        if (selectedCount > MAXIMUM_ROWS)
            throw validation("所选记录超过单次建模上限（20,000 条），请减少勾选记录");
        var rows = json.createArrayNode();
        var selectedRows = json.createArrayNode();
        var evaluation = evaluationSettings(command.evaluationSettings(), columns, uniqueX, command.yColumn());
        var groupField = evaluation.path("groupField").asText();
        var foldField = evaluation.path("foldField").asText();
        var orderField = evaluation.path("orderField").asText();
        if (!foldField.isBlank() && !"GROUP_HOLDOUT".equals(command.evaluationProtocol()))
            throw validation("固定评估划分需要保留独立留出集");
        List<JsonNode> orderedSources = new java.util.ArrayList<>();
        rowSources.forEach(orderedSources::add);
        if (!orderField.isBlank()) orderedSources.sort(java.util.Comparator.comparing(
                source -> source.path("values").path(orderField).asText("")));
        var distinct = new LinkedHashMap<String, LinkedHashSet<String>>();
        uniqueX.forEach(code -> distinct.put(code, new LinkedHashSet<>()));
        var targetValues = new LinkedHashMap<String, Integer>();
        for (var source : orderedSources) {
            var sourceDatasetId = source.path("sourceDatasetId").asText(datasetIds.getFirst().toString());
            var sourceRowId = source.path("id").asText();
            if (!selectedIds.getOrDefault(sourceDatasetId, Set.of()).contains(sourceRowId)) continue;
            var sourceValues = source.path("values");
            var selectedRow = selectedRows.addObject().put("id", sourceDatasetId + ":" + sourceRowId);
            for (var metadata : List.of("label", "title", "versionId", "sourceTableId", "sourceRowNumber", "sourceDatasetName", "sourceExperimentId", "sampleKey", "sampleNo", "sourceContextKey", "synthesisExperimentId", "synthesisVersionId", "resinSampleNo"))
                if (source.has(metadata)) selectedRow.set(metadata, source.get(metadata));
            if (!orderField.isBlank() && !sourceValues.path(orderField).asText("").isBlank())
                selectedRow.put("label", sourceValues.path(orderField).asText());
            var checkedValues = selectedRow.putObject("values");
            for (var code : uniqueX) checkedValues.set(code, sourceValues.has(code) ? sourceValues.get(code).deepCopy() : json.nullNode());
            checkedValues.set(command.yColumn(), sourceValues.has(command.yColumn()) ? sourceValues.get(command.yColumn()).deepCopy() : json.nullNode());
            var selectedValues = json.createObjectNode();
            boolean complete = true;
            for (var code : uniqueX) {
                var value = sourceValues.path(code);
                var column = columns.get(code);
                if (!validValue(value, column.path("kind").asText())) { complete = false; break; }
                selectedValues.set(code, normalizedValue(value, column.path("kind").asText()));
            }
            var targetValue = sourceValues.path(command.yColumn());
            if (!complete || !validValue(targetValue, y.path("kind").asText())) continue;
            if (!groupField.isBlank()) {
                var group = switch (groupField) {
                    case "@batch" -> source.path("sampleBatchNo");
                    case "@sample" -> source.path("sampleNo");
                    default -> sourceValues.path(groupField);
                };
                if ((!group.isTextual() && !group.isNumber()) || group.asText().isBlank())
                    throw validation("分组字段在有效记录中有空值，请补齐或选择其他字段");
                selectedRow.put("evaluationGroup", group.asText().strip());
            }
            if (!foldField.isBlank()) {
                var fold = sourceValues.path(foldField).asText("").strip();
                try {
                    int number = new java.math.BigDecimal(fold).intValueExact();
                    if (number < -1 || number > 19) throw new ArithmeticException();
                    selectedRow.put("evaluationFold", number);
                } catch (NumberFormatException | ArithmeticException exception) {
                    throw validation("固定验证折字段的有效记录须填 -1（留出）或 0 至 19：" + selectedRow.path("label").asText());
                }
            }
            selectedValues.set(command.yColumn(), normalizedValue(targetValue, y.path("kind").asText()));
            var row = rows.addObject();
            row.setAll(selectedRow);
            row.set("values", selectedValues);
            uniqueX.forEach(code -> distinct.get(code).add(selectedValues.path(code).asText()));
            targetValues.merge(selectedValues.path(command.yColumn()).asText(), 1, Integer::sum);
        }
        if (rows.size() < MINIMUM_ROWS)
            throw validation("所选 X/Y 只有 " + rows.size() + " 条完整记录，至少需要 6 条；请换列或补充实验记录。");
        if (distinct.values().stream().allMatch(values -> values.size() < 2))
            throw validation("所选 X 在完整记录中都没有变化，请选择有不同取值的输入列。");
        if ("NUMERIC".equals(y.path("kind").asText()) && targetValues.size() < 2)
            throw validation("Y 列只有一种结果，请选择有不同实测值的结果列。");
        if (!"NUMERIC".equals(y.path("kind").asText())) {
            if (targetValues.size() < 2) throw validation("Y 列只有一种结果，无法训练分类模型。");
            if (targetValues.values().stream().min(Integer::compareTo).orElse(0) < 2)
                throw validation("Y 列中每种结果至少需要 2 条记录；请补充少数类别数据或更换 Y 列。");
        }

        var request = json.createObjectNode().put("datasetId", datasetIds.getFirst().toString())
                .put("datasetName", dataset.path("name").asText("实验数据"))
                .put("seed", 17).put("rowCount", rows.size()).put("selectedRowCount", selectedCount);
        if (command.evaluationProtocol() != null) {
            if (!Set.of("CROSS_VALIDATION", "GROUP_HOLDOUT").contains(command.evaluationProtocol()))
                throw validation("请选择有效的建模评估方式");
            request.put("evaluationProtocol", command.evaluationProtocol());
        }
        if (evaluation.isObject()) request.set("evaluationSettings", evaluation);
        if (command.trainingPlan() != null) {
            var plan = command.trainingPlan();
            var numeric = "NUMERIC".equals(y.path("kind").asText());
            var algorithms = numeric ? Set.of("LINEAR_REGRESSION", "RIDGE", "GAUSSIAN_PROCESS", "RANDOM_FOREST", "LIGHTGBM",
                    "EXTRA_TREES", "LASSO", "ELASTIC_NET", "SVR", "KNN", "PLS", "HIST_GRADIENT_BOOSTING", "CATBOOST")
                    : Set.of("LOGISTIC_REGRESSION", "RANDOM_FOREST", "LIGHTGBM", "CATBOOST");
            var metrics = numeric ? Set.of("mae", "rmse", "r2") : Set.of("logLoss", "macroF1", "accuracy");
            if (!Set.of("EXCLUDE", "BLOCK").contains(Objects.toString(plan.invalidRows(), ""))
                    || !Set.of("KEEP", "CORRELATION").contains(Objects.toString(plan.featurePolicy(), ""))
                    || plan.sampleWeight() != null && !Set.of("EQUAL", "EQUAL_GROUPS").contains(plan.sampleWeight())
                    || !(numeric ? Set.of("ORIGINAL", "LOG1P", "DUAL_LOG") : Set.of("ORIGINAL")).contains(Objects.toString(plan.targetTransform(), ""))
                    || plan.selectionMetric() != null && !metrics.contains(plan.selectionMetric())
                    || plan.algorithms() != null && (plan.algorithms().isEmpty() || !algorithms.containsAll(plan.algorithms()))
                    || plan.maxCandidates() != null && (plan.maxCandidates() < 1 || plan.maxCandidates() > 20)
                    || plan.budgetMinutes() != null && (plan.budgetMinutes() < 1 || plan.budgetMinutes() > 240)
                    || plan.patience() != null && (plan.patience() < 1 || plan.patience() > 20))
                throw validation("自动训练方案与任务类型或预算范围不匹配");
            if ("DUAL_LOG".equals(plan.targetTransform()) && !List.of("EXTRA_TREES").equals(plan.algorithms()))
                throw validation("原值和对数融合需要单独选择 ExtraTrees");
            if (plan.extraTrees() != null && (!numeric || !plan.extraTrees().isObject()))
                throw validation("ExtraTrees 固定参数无效");
            if (plan.algorithmParameters() != null) {
                var parameters = plan.algorithmParameters();
                if (!parameters.isObject() || parameters.size() > algorithms.size() || parameters.toString().length() > 12000)
                    throw validation("算法固定参数格式无效");
                for (var entry : parameters.properties()) {
                    var key = entry.getKey();
                    if (!algorithms.contains(key) || Set.of("EXTRA_TREES", "LINEAR_REGRESSION").contains(key)
                            || plan.algorithms() == null || !plan.algorithms().contains(key) || !entry.getValue().isObject())
                        throw validation("固定参数必须属于已选且可配置的算法");
                }
            }
            if (plan.recipeTemplate() != null && (!"KEEP".equals(plan.featurePolicy()) || Boolean.TRUE.equals(plan.compareLongTail())
                    || !plan.recipeTemplate().isObject()
                    || plan.recipeTemplate().toString().length() > 32000
                    || uniqueX.stream().anyMatch(code -> !"NUMERIC".equals(columns.get(code).path("kind").asText()))))
                throw validation("配方特征需要原始数值 X，计算定义不能超过 32,000 字符");
            if ("BLOCK".equals(plan.invalidRows()) && rows.size() != selectedRows.size())
                throw validation("存在缺失或无效记录，请在数据检查与清洗阶段处理");
            if (plan.mrmrCount() != null && (plan.mrmrCount() < 1 || plan.mrmrCount() > 80))
                throw validation("mRMR 保留数量应在 1 到 80 之间");
            int variants = (plan.mrmrCount() == null ? 1 : 2) * (Boolean.TRUE.equals(plan.compareRobust()) ? 2 : 1)
                    + (Boolean.TRUE.equals(plan.compareLongTail()) ? 1 : 0);
            if (plan.maxCandidates() != null && plan.maxCandidates() < variants)
                throw validation("当前特征方案至少需要 " + variants + " 个候选模型");
            request.set("trainingPlan", json.valueToTree(plan));
        }
        request.set("datasetIds", json.valueToTree(datasetIds));
        request.set("selectedRowIdsByDataset", json.valueToTree(selectedIds));
        request.set("xColumns", xColumns);
        request.set("yColumn", y);
        request.set("rows", rows);
        request.set("selectedRows", selectedRows);
        var snapshot=(ObjectNode)dataset.deepCopy();
        snapshot.remove("pairingIssues");
        request.set("datasetSnapshot",snapshot);
        var materials=request.putArray("materialColumns");
        dataset.path("columns").forEach(column->{if(Set.of("MATERIAL_RATIO","MATERIAL_AMOUNT").contains(column.path("semanticType").asText()))materials.add(selectedColumn(column));});
        request.set("projectionVersion",dataset.path("projectionVersion"));
        request.set("dataIssues",dataset.path("issues"));
        return request;
    }

    private JsonNode evaluationSettings(EvaluationSettings settings, Map<String, JsonNode> columns,
                                        Set<String> xColumns, String yColumn) {
        if (settings == null) return json.nullNode();
        var split = settings.splitRule() == null ? "RELATED_RECORDS" : settings.splitRule();
        if (!Set.of("RELATED_RECORDS", "INDEPENDENT_ROWS", "GROUP_FIELD", "FIXED_FOLDS").contains(split))
            throw validation("请选择有效的数据划分规则");
        var result = json.createObjectNode().put("splitRule", split);
        if ("GROUP_FIELD".equals(split) || "FIXED_FOLDS".equals(split)) {
            var code = settings.groupField();
            if (code == null || xColumns.contains(code) || code.equals(yColumn))
                throw validation("请选择未用作 X 或 Y 的批次或样品分组字段");
            var label = switch (code) {
                case "@batch" -> "实验批次";
                case "@sample" -> "样品编号";
                default -> {
                    if (!columns.containsKey(code)) throw validation("分组字段已不存在，请重新选择");
                    yield columns.get(code).path("name").asText(code);
                }
            };
            result.put("groupField", code).put("groupFieldName", label);
        }
        if ("FIXED_FOLDS".equals(split)) {
            var fold = settings.foldField();
            var order = settings.orderField();
            if (fold == null || !columns.containsKey(fold) || xColumns.contains(fold)
                    || fold.equals(yColumn) || fold.equals(settings.groupField()))
                throw validation("请选择未用作 X、Y 或分组字段的固定验证折列");
            result.put("foldField", fold).put("foldFieldName", columns.get(fold).path("name").asText(fold));
            if (order != null) {
                if (!columns.containsKey(order) || xColumns.contains(order) || order.equals(yColumn) || order.equals(fold))
                    throw validation("请选择有效的样本排序字段");
                result.put("orderField", order);
            }
        }
        if (settings.seed() != null) {
            if (settings.seed() < 0 || settings.seed() > 4294967295L) throw validation("随机种子需在 0 至 4294967295 之间");
            result.put("seed", settings.seed());
        }
        if (settings.testPercent() != null) {
            if (settings.testPercent() < 10 || settings.testPercent() > 50) throw validation("测试集比例需在 10% 至 50% 之间");
            result.put("testPercent", settings.testPercent());
        }
        if (settings.cvFolds() != null) {
            if (settings.cvFolds() < 2 || settings.cvFolds() > 20) throw validation("CV 折数需在 2 至 20 之间");
            result.put("cvFolds", settings.cvFolds());
        }
        return result;
    }

    private void normalizeMaterialAmounts(ObjectNode dataset) {
        normalizeMaterialAmounts(dataset, false);
    }

    private void normalizeMaterialAmounts(ObjectNode dataset, boolean confirmedBlankSynthesisAmountsAreZero) {
        boolean paired=dataset.path("pairedSamples").asBoolean();
        var stages=new LinkedHashMap<String,List<ObjectNode>>();
        for (var column : dataset.path("columns")) {
            if ("MATERIAL_AMOUNT".equals(column.path("semanticType").asText())) {
                stages.computeIfAbsent(paired ? column.path("modelingStage").asText() : "", key -> new ArrayList<>())
                        .add((ObjectNode)column);
            }
        }
        if(stages.isEmpty()) {
            if(paired&&dataset.path("rows").isEmpty())return;
            throw validation("没有可换算为质量百分比的原料用量");
        }
        for (var stage : stages.entrySet())
            normalizeMaterialStage(dataset, stage.getValue(), paired,
                    paired && confirmedBlankSynthesisAmountsAreZero && "SYNTHESIS".equals(stage.getKey()));
    }

    private void normalizeMaterialStage(ObjectNode dataset, List<ObjectNode> amounts, boolean paired,
                                        boolean blankAmountsAreZero) {
        for (var column : amounts) {
                if (!"MASS_AMOUNT".equals(column.path("compositionBasis").asText())
                        || !"g".equalsIgnoreCase(column.path("unit").asText())) {
                    throw validation("质量百分比换算要求原料用量统一使用 g");
                }
        }
        var invalidRows=new HashSet<String>();
        for (var issue : dataset.path("issues")) {
            if (amounts.stream().anyMatch(column -> column.path("code").equals(issue.path("columnCode")))) {
                if(!paired)throw validation("原料用量存在待核对数据，无法换算质量百分比");
                invalidRows.add(issue.path("rowId").asText());
            }
        }
        int filled=0;
        for (var row : dataset.path("rows")) {
            var values = (ObjectNode) row.path("values");
            if(paired&&(invalidRows.contains(row.path("id").asText())||amounts.stream().anyMatch(column -> {
                var state = row.path("cellStates").path(column.path("code").asText()).asText();
                return state.matches("CONFLICT|LIMIT|RANGE") || !blankAmountsAreZero && state.equals("MISSING");
            }))) {
                amounts.forEach(column -> values.remove(column.path("code").asText()));
                continue;
            }
            var total = java.math.BigDecimal.ZERO;
            for (var column : amounts) {
                var value = values.path(column.path("code").asText());
                if (value.isMissingNode()) continue;
                if (!value.isNumber() || value.decimalValue().signum() < 0) {
                    throw validation("无法换算样品 " + row.path("sampleNo").asText() + " 的原料用量");
                }
                total = total.add(value.decimalValue());
            }
            if (total.signum() <= 0) {
                if(!paired)throw validation("样品 " + row.path("sampleNo").asText() + " 的总用量必须大于零");
                amounts.forEach(column -> values.remove(column.path("code").asText()));
                continue;
            }
            filled++;
            for (var column : amounts) {
                var code = column.path("code").asText();
                var value = values.path(code);
                // This mode is requested only for audited recipes where absent ingredients were not charged.
                var grams = value.isMissingNode() ? java.math.BigDecimal.ZERO : value.decimalValue();
                values.put(code, grams.movePointRight(2).divide(total, 12, java.math.RoundingMode.HALF_UP));
            }
        }
        for (var column : amounts) {
            column.put("unit", "%").put("semanticType", "MATERIAL_RATIO").put("compositionBasis", "MASS_PERCENT")
                    .put("filledCount", filled);
            column.put("name", column.path("name").asText().replaceFirst("用量$", "") + "质量百分比");
        }
    }

    private Map<String, Set<String>> selectedRowIds(JsonNode dataset, Map<String, List<String>> requested,
                                                    List<UUID> datasetIds) {
        var available = new LinkedHashMap<String, Set<String>>();
        for (var id : datasetIds) available.put(id.toString(), new LinkedHashSet<>());
        dataset.path("rows").forEach(row -> {
            var sourceId = row.path("sourceDatasetId").asText(datasetIds.getFirst().toString());
            var rowId = row.path("id").asText();
            if (available.containsKey(sourceId) && !rowId.isBlank()) available.get(sourceId).add(rowId);
        });
        if (requested == null) return available;
        for (var key : requested.keySet()) if (!available.containsKey(key))
            throw validation("勾选记录和数据表不匹配，请重新选择");
        var selected = new LinkedHashMap<String, Set<String>>();
        for (var datasetId : datasetIds) {
            var key = datasetId.toString();
            var values = requested.get(key);
            if (values == null) throw validation("请先确认每张数据表中要使用的记录");
            var ids = new LinkedHashSet<>(values);
            if (ids.size() != values.size()) throw validation("同一条实验记录不能重复选择");
            if (!available.get(key).containsAll(ids)) throw validation("勾选的实验记录已变化，请刷新数据后重试");
            selected.put(key, ids);
        }
        return selected;
    }

    private ObjectNode selectedColumn(JsonNode source) {
        var result = json.createObjectNode().put("code", source.path("code").asText())
                .put("name", source.path("name").asText(source.path("code").asText()))
                .put("kind", source.path("kind").asText("CATEGORICAL"));
        for(var metadata:List.of("testMethod","testMethods","testConditions","testStage","semanticKey","semanticType","materialId","materialCode","mappingStatus","compositionBasis","measurementComponent","modelingRole","modelingStage","fieldCode"))if(source.hasNonNull(metadata))result.set(metadata,source.get(metadata));
        if (source.hasNonNull("unit")) result.put("unit", source.path("unit").asText());
        else result.putNull("unit");
        return result;
    }

    private boolean validValue(JsonNode value, String kind) {
        if (value == null || value.isMissingNode() || value.isNull()) return false;
        if ("NUMERIC".equals(kind)) {
            if (!value.isNumber() && !value.isTextual()) return false;
            if (value.isTextual() && !value.asText().strip().matches("[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?")) return false;
            try { return !value.asText().isBlank() && Double.isFinite(Double.parseDouble(value.asText().strip())); }
            catch (NumberFormatException ignored) { return false; }
        }
        return (value.isTextual() || value.isNumber()) && !value.asText().isBlank();
    }

    private JsonNode normalizedValue(JsonNode value, String kind) {
        return "NUMERIC".equals(kind) ? json.getNodeFactory().numberNode(Double.parseDouble(value.asText().strip()))
                : json.getNodeFactory().textNode(value.asText().strip());
    }

    private JsonNode accepted(UUID id) {
        var result = json.createObjectNode().put("runId", id.toString()).put("status", "QUEUED").put("pollAfterMs", 1200);
        return result;
    }

    private JsonNode runView(UUID organizationId, UUID userId, UUID id) {
        var values = userId == null
                ? jdbc.query("SELECT * FROM ai.modeling_workbench_run WHERE organization_id=? AND id=?", this::runRow, organizationId, id)
                : jdbc.query("SELECT * FROM ai.modeling_workbench_run WHERE organization_id=? AND created_by=? AND id=?", this::runRow, organizationId, userId, id);
        var row = values.stream().findFirst().orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "建模任务不存在或无权查看"));
        row = syncTerminalJobFailure(organizationId, row);
        var result = json.createObjectNode().put("id", row.id().toString()).put("datasetName", row.datasetName())
                .put("status", row.status()).put("progress", row.progress()).put("currentStage", row.stage())
                .put("rowCount", row.request().path("rowCount").asInt())
                .put("selectedRowCount", row.request().path("selectedRowCount").asInt(row.request().path("rowCount").asInt()))
                .put("createdAt", row.createdAt().toString()).put("updatedAt", row.updatedAt().toString());
        result.set("xColumns", row.xColumns());
        result.set("yColumn", row.yColumn());
        result.set("result", row.result());
        result.set("datasetSnapshot",row.request().path("datasetSnapshot"));
        result.set("materialDossiers",row.request().path("materialDossiers"));
        result.set("dataNature",row.request().path("dataNature"));
        result.set("selectedRowIdsByDataset",row.request().path("selectedRowIdsByDataset"));
        result.set("error", row.error().isEmpty() ? json.nullNode() : row.error());
        return result;
    }

    private WorkbenchRun runRow(ResultSet rs, int n) throws SQLException {
        return new WorkbenchRun(rs.getObject("id", UUID.class), rs.getString("dataset_name"), rs.getString("status"),
                rs.getInt("progress"), rs.getString("current_stage"), read(rs, "request_jsonb"),
                read(rs, "selected_x_jsonb"), read(rs, "selected_y_jsonb"), read(rs, "result_jsonb"),
                read(rs, "error_jsonb"), rs.getObject("ops_job_id", UUID.class),
                rs.getTimestamp("created_at").toInstant(), rs.getTimestamp("updated_at").toInstant());
    }

    private WorkbenchRun syncTerminalJobFailure(UUID organizationId, WorkbenchRun row) {
        if (!"QUEUED".equals(row.status()) && !"RUNNING".equals(row.status())) return row;
        if (row.opsJobId() == null) return row;
        var jobStatuses = jdbc.query("SELECT status FROM ops.async_job WHERE organization_id=? AND id=?",
                (rs, n) -> rs.getString(1), organizationId, row.opsJobId());
        var jobStatus = jobStatuses.stream().findFirst().orElse(null);
        if (!"FAILED".equals(jobStatus) && !"CANCELLED".equals(jobStatus)) return row;
        var message = "CANCELLED".equals(jobStatus)
                ? "训练已取消。"
                : "训练没有完成。请检查 X/Y 选择和实验记录后重试。";
        var error = json.createObjectNode().put("code", "CANCELLED".equals(jobStatus) ? "JOB_CANCELLED" : "TRAINING_FAILED")
                .put("message", message);
        jdbc.update("""
                UPDATE ai.modeling_workbench_run
                SET status=?,progress=100,current_stage=?,error_jsonb=?::jsonb,
                    finished_at=COALESCE(finished_at,now()),updated_at=now()
                WHERE organization_id=? AND id=? AND status IN ('QUEUED','RUNNING')
                """, jobStatus, jobStatus, error.toString(), organizationId, row.id());
        return jdbc.query("SELECT * FROM ai.modeling_workbench_run WHERE organization_id=? AND id=?",
                this::runRow, organizationId, row.id()).stream().findFirst().orElse(row);
    }

    private JsonNode read(ResultSet rs, String column) throws SQLException {
        try { return json.readTree(rs.getString(column)); }
        catch (Exception exception) { throw new SQLException("建模任务记录无法读取", exception); }
    }

    private PGobject pg(JsonNode node) {
        try { var value = new PGobject(); value.setType("jsonb"); value.setValue(node == null ? "{}" : node.toString()); return value; }
        catch (Exception exception) { throw new IllegalArgumentException(exception); }
    }

    private ApiException validation(String message) { return new ApiException(ApiErrorCode.VALIDATION_ERROR, message); }

    public record EvaluationSettings(String splitRule, String groupField, Long seed, Integer testPercent, Integer cvFolds,
                                     String foldField, String orderField) {}
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    public record TrainingPlan(String invalidRows, String featurePolicy, String targetTransform, String sampleWeight,
                               String selectionMetric, List<String> algorithms, Integer budgetMinutes,
                               Integer maxCandidates, Integer patience, Boolean compareLongTail,
                               JsonNode recipeTemplate, JsonNode extraTrees, JsonNode algorithmParameters,
                               Integer mrmrCount, Boolean compareRobust) {}
    public record TrainCommand(UUID datasetId, List<UUID> datasetIds, List<String> xColumns, String yColumn,
                               Map<String, List<String>> selectedRowIdsByDataset,Map<String,List<UUID>> selectedExperimentIdsByDataset,
                               boolean normalizeMaterialAmounts,
                               @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_DEFAULT)
                               boolean pairedSamples,
                               @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_DEFAULT)
                               boolean confirmedBlankSynthesisAmountsAreZero,
                               @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                               String evaluationProtocol,
                               @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                               EvaluationSettings evaluationSettings,
                               @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                               TrainingPlan trainingPlan) {
        public TrainCommand(UUID datasetId, List<UUID> datasetIds, List<String> xColumns, String yColumn,
                            Map<String, List<String>> rows, Map<String, List<UUID>> experiments,
                            boolean normalizeMaterialAmounts, boolean pairedSamples, boolean confirmedBlankSynthesisAmountsAreZero) {
            this(datasetId, datasetIds, xColumns, yColumn, rows, experiments, normalizeMaterialAmounts, pairedSamples,
                    confirmedBlankSynthesisAmountsAreZero, null, null, null);
        }
        public TrainCommand(UUID datasetId, List<UUID> datasetIds, List<String> xColumns, String yColumn,
                            Map<String, List<String>> rows, Map<String, List<UUID>> experiments,
                            boolean normalizeMaterialAmounts, boolean pairedSamples) {
            this(datasetId, datasetIds, xColumns, yColumn, rows, experiments, normalizeMaterialAmounts, pairedSamples, false);
        }

        public TrainCommand(UUID datasetId,List<UUID> datasetIds,List<String> xColumns,String yColumn,Map<String,List<String>> rows) {
            this(datasetId,datasetIds,xColumns,yColumn,rows,null,false,false);
        }
    }
    private record WorkbenchRun(UUID id, String datasetName, String status, int progress, String stage,
                                JsonNode request, JsonNode xColumns, JsonNode yColumn, JsonNode result,
                                JsonNode error, UUID opsJobId, Instant createdAt, Instant updatedAt) {}
}
