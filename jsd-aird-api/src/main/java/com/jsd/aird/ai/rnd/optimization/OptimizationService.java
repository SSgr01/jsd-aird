package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.ai.rnd.modeling.ConfigurationHashing;
import com.jsd.aird.ai.rnd.compute.ModelComputeClient;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.ops.application.port.AuditLogFacade;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.ByteBuffer;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.HashSet;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static com.jsd.aird.ai.rnd.optimization.OptimizationContracts.*;

@Service
public class OptimizationService {
    private final OptimizationRepository repository;
    private final ModelComputeClient compute;
    private final ConfigurationHashing hashing;
    private final OpsAsyncFacade jobs;
    private final AuditLogFacade audit;
    private final AuthorizationService authorization;
    private final ObjectMapper json;
    private ResearchObservationService loopObservations;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    private ResearchSourceTables sourceTables;
    private com.jsd.aird.mdm.api.RawMaterialFacade rawMaterials;
    private final com.jsd.aird.rnd.api.ResearchExperimentFacade sourceAccess;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    private com.jsd.aird.ai.application.ResearchActivityService activities;
    @org.springframework.beans.factory.annotation.Autowired
    void loopServices(ResearchObservationService observations,com.jsd.aird.mdm.api.RawMaterialFacade materials) {
        this.loopObservations=observations;this.rawMaterials=materials;
    }

    public OptimizationService(OptimizationRepository repository, ModelComputeClient compute,
                                ConfigurationHashing hashing, OpsAsyncFacade jobs, AuditLogFacade audit,
                                AuthorizationService authorization, ObjectMapper json,
                                com.jsd.aird.rnd.api.ResearchExperimentFacade sourceAccess) {
        this.repository=repository;this.compute=compute;
        this.hashing=hashing;this.jobs=jobs;this.audit=audit;this.authorization=authorization;
        this.json=json;
        this.sourceAccess=sourceAccess;
    }

    public JsonNode historyDatasets(String keyword) {
        var a=actor();require(a,"ai.experiment.optimize","AI_EXPERIMENT_OPTIMIZATION",null,"READ");
        require(a,"experiment.view","EXPERIMENT",null,"READ");
        return withSourceTables(historyDatasetList(a.organizationId(),keyword), keyword);
    }

    public JsonNode modelingHistoryDatasets(String keyword) {
        var a=actor();require(a,"ai.modeling.read","AI_MODELING",null,"READ");
        require(a,"experiment.view","EXPERIMENT",null,"READ");
        return withSourceTables(historyDatasetList(repository.modelingDatasets(a.organizationId(),keyword)), keyword);
    }

    private JsonNode withSourceTables(JsonNode list, String keyword) {
        if (sourceTables != null) sourceTables.addOptions((ObjectNode) list, keyword);
        return list;
    }

    private JsonNode historyDatasetList(UUID organizationId,String keyword) {
        return historyDatasetList(repository.historyDatasets(organizationId,keyword));
    }

    private JsonNode historyDatasetList(List<OptimizationRepository.HistoryDatasetRow> datasets) {
        var root=json.createObjectNode();var items=root.putArray("items");
        datasets.forEach(row->items.add(json.createObjectNode()
                .put("id",row.id().toString()).put("name",row.name()).put("rowCount",row.rowCount())
                .put("updatedAt",row.updatedAt().toString())));
        return root;
    }

    @Transactional(readOnly = true)
    public JsonNode historyDataset(UUID templateVersionId) {
        var a=actor();require(a,"ai.experiment.optimize","AI_EXPERIMENT_OPTIMIZATION",templateVersionId,"READ");
        require(a,"experiment.view","EXPERIMENT",null,"READ");
        return historyDatasetData(a.organizationId(),templateVersionId,true);
    }

    @Transactional(readOnly = true)
    public JsonNode modelingHistoryDataset(UUID templateVersionId) {
        var a=actor();require(a,"ai.modeling.read","AI_MODELING",templateVersionId,"READ");
        require(a,"experiment.view","EXPERIMENT",null,"READ");
        return historyDatasetData(a.organizationId(),templateVersionId,false);
    }

    @Transactional(readOnly = true)
    public JsonNode modelingHistoryDatasetForTraining(UUID templateVersionId) {
        var a=actor();require(a,"ai.training.operate","AI_TRAINING",templateVersionId,"OPERATE");
        require(a,"experiment.view","EXPERIMENT",null,"READ");
        return historyDatasetData(a.organizationId(),templateVersionId,false);
    }

    public JsonNode modelingHistoryDatasetSetForTraining(List<UUID> templateVersionIds) {
        if (templateVersionIds == null || templateVersionIds.isEmpty()) throw validation("请选择至少一张实验数据表");
        if (templateVersionIds.size() > 20) throw validation("一次最多合并 20 张实验数据表");
        var ids = new LinkedHashSet<>(templateVersionIds);
        if (ids.size() != templateVersionIds.size() || ids.contains(null)) throw validation("数据表不能重复选择");
        var sources = ids.stream().map(this::modelingHistoryDatasetForTraining).toList();
        return mergeHistoryDatasets(sources);
    }

    @Transactional(readOnly = true)
    public JsonNode selectedModelingDataset(UUID id,List<UUID> experimentIds,boolean training) {
        return selectedModelingDataset(id,experimentIds,training,false);
    }

    private JsonNode selectedModelingDataset(UUID id,List<UUID> experimentIds,boolean training,boolean paired) {
        var a=actor();require(a,training?"ai.training.operate":"ai.modeling.read",training?"AI_TRAINING":"AI_MODELING",id,training?"OPERATE":"READ");
        if(experimentIds==null||experimentIds.isEmpty()||experimentIds.size()>500
            ||new HashSet<>(experimentIds).size()!=experimentIds.size()||experimentIds.stream().anyMatch(java.util.Objects::isNull))
            throw validation("请选择1至500份不重复的实验");
        // Authorize before reading any experiment payload, including forged identifiers.
        for(var experiment:experimentIds)sourceAccess.requireReadableVersion(a.organizationId(),experiment,null);
        List<OptimizationRepository.HistoryRecordRow> records;
        if (paired) {
            // Keep each database result small for imported workbooks with large snapshots.
            records=new ArrayList<>();
            for (int offset=0;offset<experimentIds.size();offset+=8)
                records.addAll(repository.selectedHistoryRecords(a.organizationId(),id,
                        experimentIds.subList(offset,Math.min(offset+8,experimentIds.size()))));
            records.sort(java.util.Comparator.comparing(OptimizationRepository.HistoryRecordRow::experimentId));
        } else {
            records=repository.selectedHistoryRecords(a.organizationId(),id,experimentIds);
        }
        if(records.size()!=experimentIds.size())throw validation("所选实验已变化或不属于此数据表，请重新选择");
        var name=repository.historyDatasetName(a.organizationId(),id).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND));
        return new HistorySampleProjection(json).dataset(id,name,records,repository.historyFieldNames(a.organizationId()),repository.materialCatalog(a.organizationId()));
    }

    public JsonNode selectedModelingDatasetSet(List<UUID> ids,Map<String,List<UUID>> selected) {
        return selectedModelingDatasetSet(ids,selected,true,false);
    }

    public JsonNode selectedModelingDatasetSet(List<UUID> ids, Map<String,List<UUID>> selected, boolean training, boolean paired) {
        if(ids==null||ids.isEmpty()||ids.size()>20||ids.stream().anyMatch(java.util.Objects::isNull)||new HashSet<>(ids).size()!=ids.size())
            throw validation("请选择1至20张不重复的实验数据表");
        if(selected==null||selected.size()!=ids.size()||!selected.keySet().equals(ids.stream().map(UUID::toString).collect(java.util.stream.Collectors.toSet())))
            throw validation("所选实验和数据表不匹配");
        var sources = ids.stream().map(id -> selectedModelingDataset(id,selected.get(id.toString()),training,paired)).toList();
        if (!paired) return mergeHistoryDatasets(sources);
        var org = actor().organizationId();
        var synthesis = new ArrayList<JsonNode>();
        var tests = new ArrayList<JsonNode>();
        for (int i=0;i<ids.size();i++) {
            var code=repository.historyDatasetTemplateCode(org,ids.get(i)).orElseThrow(()->validation("所选数据表已变化"));
            if (com.jsd.aird.shared.lab.UnifiedLabTemplateCodes.isSynthesis(code)) synthesis.add(sources.get(i));
            else tests.add(sources.get(i));
        }
        if (synthesis.isEmpty()||tests.isEmpty()) throw validation("样品配对需要同时选择合成实验和测试实验");
        return new PairedModelingDataset(json).assemble(ids,synthesis,tests);
    }

    private JsonNode mergeHistoryDatasets(List<JsonNode> sources) {
        if (sources.size() > 1 && sources.stream().anyMatch(source -> "RESEARCH_TABLE".equals(source.path("sourceType").asText())))
            throw validation("请单独选择导入或手填的来源表");
        if (sources.size() == 1) {
            var only = (ObjectNode) sources.getFirst().deepCopy();
            var sourceId = only.path("id").asText();
            var sourceName = only.path("name").asText("实验数据");
            only.set("sourceDatasetIds", json.valueToTree(List.of(sourceId)));
            only.path("rows").forEach(row -> {
                if (row instanceof ObjectNode object) object.put("sourceDatasetId", sourceId).put("sourceDatasetName", sourceName);
            });
            return only;
        }

        var first = sources.getFirst();
        var common = commonHistoryColumns(sources);

        var root = json.createObjectNode().put("id", first.path("id").asText());
        var names = new ArrayList<String>();
        var ids = json.createArrayNode();
        var rows = root.putArray("rows");
        int rowCount = 0;
        for (int sourceIndex = 0; sourceIndex < sources.size(); sourceIndex++) {
            var source = sources.get(sourceIndex);
            var sourceId = source.path("id").asText();
            var sourceName = source.path("name").asText("实验数据");
            names.add(sourceName);
            ids.add(sourceId);
            for (var row : source.path("rows")) {
                var merged = (ObjectNode) row.deepCopy(); rows.add(merged);
                merged.put("sourceDatasetId",sourceId).put("sourceDatasetName",sourceName);
                var values = merged.putObject("values");
                for (var mapping : common.sourceCodes().get(sourceIndex).entrySet()) {
                    var value = row.path("values").path(mapping.getValue());
                    if (!value.isMissingNode()) values.set(mapping.getKey(), value.deepCopy());
                }
                for(var metadata:List.of("sourceRefs","cellStates")) {
                    var mapped=merged.putObject(metadata);
                    for(var mapping:common.sourceCodes().get(sourceIndex).entrySet())if(row.path(metadata).has(mapping.getValue()))
                        mapped.set(mapping.getKey(),row.path(metadata).get(mapping.getValue()).deepCopy());
                }
                rowCount++;
            }
        }
        root.put("name", String.join("、", names)).put("rowCount", rowCount)
                .put("projectionVersion",first.path("projectionVersion").asInt(HistorySampleProjection.VERSION));
        var issues=root.putArray("issues");
        for(int index=0;index<sources.size();index++)for(var issue:sources.get(index).path("issues")) {
            var copy=(ObjectNode)issue.deepCopy();
            for(var mapping:common.sourceCodes().get(index).entrySet())if(mapping.getValue().equals(issue.path("columnCode").asText()))copy.put("columnCode",mapping.getKey());
            issues.add(copy);
        }
        root.set("sourceDatasetIds", ids);
        var columns = root.putArray("columns");
        common.columns().forEach(column -> {
            var code = column.path("code").asText();
            var copy = (ObjectNode) column.deepCopy();
            int filled = 0;
            for (var row : rows) if (!row.path("values").path(code).isMissingNode()) filled++;
            copy.put("filledCount", filled);
            columns.add(copy);
        });
        return root;
    }

    private JsonNode historyDatasetData(UUID organizationId,UUID templateVersionId,boolean optimization) {
        if (sourceTables != null) {
            var table = sourceTables.find(templateVersionId);
            if (table.isPresent()) return table.get();
        }
        var name=repository.historyDatasetName(organizationId,templateVersionId)
                .orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"历史实验数据不存在或无权查看"));
        var records=repository.historyRecords(organizationId,templateVersionId);
        var fieldNames=repository.historyFieldNames(organizationId);
        var projection = new HistorySampleProjection(json);
        var catalog = repository.materialCatalog(organizationId);
        var dataset = optimization ? projection.optimizationDataset(templateVersionId,name,records,fieldNames,catalog)
                : projection.dataset(templateVersionId,name,records,fieldNames,catalog);
        if (sourceTables != null) dataset.put("sourceVersion", com.jsd.aird.shared.business.BusinessViews.hash(dataset.toString()));
        return dataset;
    }

    private CommonHistoryColumns commonHistoryColumns(List<JsonNode> sources) {
        var firstColumns = new ArrayList<JsonNode>();
        sources.getFirst().path("columns").forEach(firstColumns::add);
        var commonColumns = new ArrayList<JsonNode>();
        var sourceCodes = new ArrayList<Map<String, String>>();
        for (int i = 0; i < sources.size(); i++) sourceCodes.add(new LinkedHashMap<>());

        for (var canonical : firstColumns) {
            var code = canonical.path("code").asText();
            var name = normalizeFieldName(canonical.path("name").asText());
            long firstNameCount = firstColumns.stream().filter(item -> name.equals(normalizeFieldName(item.path("name").asText()))
                    && compatibleHistoryColumn(canonical, item)).count();
            var matchedCodes = new ArrayList<String>();
            matchedCodes.add(code);
            boolean common = true;
            for (int sourceIndex = 1; sourceIndex < sources.size(); sourceIndex++) {
                var columns = new ArrayList<JsonNode>();
                sources.get(sourceIndex).path("columns").forEach(columns::add);
                var sameCode = columns.stream().filter(item -> code.equals(item.path("code").asText())
                        && compatibleHistoryColumn(canonical, item)).toList();
                JsonNode match = sameCode.size() == 1 ? sameCode.getFirst() : null;
                if (match == null && !name.isBlank() && firstNameCount == 1 && !unmappedMaterialRatio(canonical)) {
                    var sameName = columns.stream().filter(item -> name.equals(normalizeFieldName(item.path("name").asText()))
                            && compatibleHistoryColumn(canonical, item)).toList();
                    if (sameName.size() == 1) match = sameName.getFirst();
                }
                if (match == null) { common = false; break; }
                matchedCodes.add(match.path("code").asText());
            }
            if (!common) continue;
            commonColumns.add(canonical.deepCopy());
            for (int i = 0; i < matchedCodes.size(); i++) sourceCodes.get(i).put(code, matchedCodes.get(i));
        }
        return new CommonHistoryColumns(commonColumns, sourceCodes);
    }

    private boolean compatibleHistoryColumn(JsonNode left, JsonNode right) {
        return left.path("kind").asText().equals(right.path("kind").asText())
                && normalizeFieldUnit(left.path("unit").asText()).equals(normalizeFieldUnit(right.path("unit").asText()))
                && methods(left).equals(methods(right))
                && left.path("testStage").asText().equals(right.path("testStage").asText())
                && left.path("compositionBasis").asText().equals(right.path("compositionBasis").asText())
                && left.path("materialId").asText().equals(right.path("materialId").asText())
                && left.path("measurementComponent").asText().equals(right.path("measurementComponent").asText())
                && left.path("semanticType").asText().equals(right.path("semanticType").asText())
                && left.path("mappingStatus").asText().equals(right.path("mappingStatus").asText());
    }

    private boolean unmappedMaterialRatio(JsonNode column) {
        return Set.of("MATERIAL_RATIO","MATERIAL_AMOUNT").contains(column.path("semanticType").asText())
                && !"MAPPED".equals(column.path("mappingStatus").asText());
    }

    private List<String> methods(JsonNode column) {
        var values=new ArrayList<String>();column.path("testMethods").forEach(method -> values.add(normalizeFieldName(method.asText())));
        Collections.sort(values);return values;
    }

    private String normalizeFieldName(String value) {
        return Normalizer.normalize(value == null ? "" : value, Normalizer.Form.NFKC)
                .strip().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
    }

    private String normalizeFieldUnit(String value) {
        return Normalizer.normalize(value == null ? "" : value, Normalizer.Form.NFKC)
                .replaceAll("\\s+", "").toLowerCase(Locale.ROOT);
    }

    private boolean mappedFormulaColumn(JsonNode column,Set<String> knownMaterialIds) {
        if(!Set.of("MATERIAL_RATIO","MATERIAL_AMOUNT").contains(column.path("semanticType").asText())
                ||!"MAPPED".equals(column.path("mappingStatus").asText())
                ||!"NUMERIC".equals(column.path("kind").asText()))return false;
        var id=column.path("materialId").asText();
        try {
            if(!UUID.fromString(id).toString().equals(id)||!knownMaterialIds.contains(id))return false;
            var code=column.path("code").asText();var prefix="formula:"+id;
            return code.equals(prefix)||code.startsWith(prefix+"|");
        } catch(IllegalArgumentException ignored) { return false; }
    }

    private JsonNode mergedHistoryDataset(List<UUID> datasetIds, JsonNode expectedHashes) {
        var sources = new ArrayList<JsonNode>();
        for (var id : datasetIds) {
            var dataset = historyDataset(id);
            if (expectedHashes.isObject() && !hashing.hash(dataset).equals(expectedHashes.path(id.toString()).asText()))
                throw new ApiException(ApiErrorCode.VERSION_CONFLICT, "实验数据在授权读取后发生变化，请重新读取后再提交计算");
            sources.add(dataset);
        }
        return mergeHistoryDatasets(sources);
    }

    private List<UUID> requestedHistoryDatasetIds(JsonNode body) {
        var ids = new ArrayList<UUID>();
        var requested = body.path("datasetIds");
        if (requested.isArray()) {
            for (var value : requested) try { ids.add(UUID.fromString(value.asText())); }
            catch (IllegalArgumentException error) { throw validation("所选数据表无效，请重新选择"); }
        }
        if (ids.isEmpty()) try { ids.add(UUID.fromString(body.path("datasetId").asText())); }
        catch (IllegalArgumentException error) { throw validation("请选择历史实验数据"); }
        if (ids.size() > 20) throw validation("一次最多合并 20 张实验数据表");
        if (new LinkedHashSet<>(ids).size() != ids.size()) throw validation("数据表不能重复选择");
        return List.copyOf(ids);
    }

    private List<JsonNode> selectedHistoryRows(JsonNode dataset, JsonNode body) {
        var available = new LinkedHashMap<String, Set<String>>();
        dataset.path("sourceDatasetIds").forEach(id -> available.put(id.asText(), new LinkedHashSet<>()));
        if (available.isEmpty()) available.put(dataset.path("id").asText(), new LinkedHashSet<>());
        dataset.path("rows").forEach(row -> {
            var sourceId = row.path("sourceDatasetId").asText(dataset.path("id").asText());
            if (available.containsKey(sourceId)) available.get(sourceId).add(row.path("id").asText());
        });
        var requested = body.path("selectedRowIdsByDataset");
        if (requested.isMissingNode() || requested.isNull()) return streamRows(dataset.path("rows"));
        if (!requested.isObject()) throw validation("请重新勾选要使用的实验记录");
        requested.fieldNames().forEachRemaining(key -> {
            if (!available.containsKey(key)) throw validation("勾选记录和数据表不匹配，请重新选择");
        });
        var selected = new LinkedHashMap<String, Set<String>>();
        for (var entry : available.entrySet()) {
            var values = requested.path(entry.getKey());
            if (!values.isArray()) throw validation("请确认每张数据表中要使用的记录");
            var ids = new LinkedHashSet<String>();
            values.forEach(value -> ids.add(value.asText()));
            if (ids.size() != values.size()) throw validation("同一条实验记录不能重复选择");
            if (!entry.getValue().containsAll(ids)) throw validation("勾选的实验记录已变化，请刷新数据后重试");
            selected.put(entry.getKey(), ids);
        }
        var result = new ArrayList<JsonNode>();
        dataset.path("rows").forEach(row -> {
            var sourceId = row.path("sourceDatasetId").asText(dataset.path("id").asText());
            if (selected.getOrDefault(sourceId, Set.of()).contains(row.path("id").asText())) result.add(row);
        });
        return result;
    }

    private List<JsonNode> streamRows(JsonNode rows) {
        var result = new ArrayList<JsonNode>(); rows.forEach(result::add); return result;
    }

    @Transactional
    public OptimizationAccepted submit(JsonNode body,String idempotencyKey){
        var a=actor();require(a,"ai.experiment.optimize","AI_EXPERIMENT_OPTIMIZATION",null,"CREATE");
        if(idempotencyKey==null||idempotencyKey.isBlank())throw validation("必须提供幂等键");
        if(body==null||!body.isObject()||!"HISTORICAL_GP_BO".equals(body.path("mode").asText()))throw validation("请先选择实验数据和 X/Y");
        if (body.has("algorithm") && !Set.of("GAUSSIAN_PROCESS_EI", "HISTORICAL_OLS").contains(body.path("algorithm").asText()))
            throw validation("请选择有效的推荐方法");
        if (isHistoricalSurrogate(body) && body.has("roundPolicy"))
            throw validation("历史数据代理推荐只设置本次推荐组数");
        BayesianRoundBudget.policy(body);
        return submitHistorical(body,idempotencyKey,a,List.of(),null,hashing.hash(hashing.canonical(body)));
    }
    private OptimizationAccepted submitHistorical(JsonNode body,String idempotencyKey,Actor actor,List<JsonNode> supplementalRows,OptimizationRepository.RunRow previous,String submissionFingerprint){
        var title = (previous == null ? body : previous.request()).path("taskTitle");
        if (!title.isMissingNode() && !title.isNull() && !title.isTextual()) throw validation("任务名称必须为文本");
        var taskTitle = OrthogonalDesign.bounded(title.asText(null), 120, false, "任务名称");
        var key=idempotencyKey.strip();
        repository.jdbc().queryForObject("SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(?, 0))) AS optimization_lock", Integer.class,
                actor.organizationId()+":"+actor.userId()+":optimization:"+key);
        var accepted=repository.byKey(actor.organizationId(),actor.userId(),key).orElse(null);
        if(accepted!=null){
            if(!submissionFingerprint.equals(accepted.request().path("submissionFingerprint").asText()))throw new ApiException(ApiErrorCode.IDEMPOTENCY_CONFLICT);
            return accepted(accepted);
        }
        var policy = BayesianRoundBudget.policy(body);
        int candidateCount = previous == null
                ? policy.batch(policy.totalGroups() == null ? Integer.MAX_VALUE : policy.totalGroups())
                : body.path("candidateCount").asInt();
        require(actor,"experiment.view","EXPERIMENT",null,"READ");
        var datasetIds=requestedHistoryDatasetIds(body);var datasetId=datasetIds.getFirst();
        boolean useFrozenRows=previous!=null;
        var dataset=useFrozenRows?previous.request().path("datasetSnapshot"):mergedHistoryDataset(datasetIds,body.path("expectedDatasetHashes"));
        if(sourceAccess!=null) {
            var checked=new HashSet<String>();
            for(var row:dataset.path("rows"))if(checked.add(row.path("sourceExperimentId").asText()+":"+row.path("versionId").asText()))
                authorizeDatasetRow(actor.organizationId(), row);
        }
        if(!dataset.path("rows").isArray())throw validation("本任务没有保存样品数据，请重新选择数据开始优化");
        var selectedRows=selectedHistoryRows(dataset,body);
        if(selectedRows.isEmpty())throw validation("请至少勾选一条实验记录");
        var selectedIdsByDataset=json.createObjectNode();
        for(var sourceId:datasetIds){var ids=selectedIdsByDataset.putArray(sourceId.toString());for(var row:selectedRows)if(sourceId.toString().equals(row.path("sourceDatasetId").asText(datasetId.toString())))ids.add(row.path("id").asText());}
        var columns=new LinkedHashMap<String,JsonNode>();dataset.path("columns").forEach(column->columns.put(column.path("code").asText(),column));
        var knownMaterialIds=repository.materialCatalog(actor.organizationId()).validIds();
        var localMaterials = useFrozenRows ? previous.request().path("materialCodes") : body.path("materialCodes");
        var localCodes = new LinkedHashSet<String>();
        if (localMaterials.isArray() && !localMaterials.isEmpty()) {
            if (datasetIds.size()!=1) throw validation("按原料编号优化时请只选择一张数据表");
            for (var material : localMaterials) {
                var column = columns.get(material.asText());
                if (!(column instanceof ObjectNode field) || !"NUMERIC".equals(field.path("kind").asText())
                        || !localCodes.add(material.asText()) || field.path("name").asText().isBlank())
                    throw validation("原料列无效或重复，请重新选择");
                if ("RESEARCH_TABLE".equals(dataset.path("sourceType").asText())) {
                    var unit = field.path("unit").asText();
                    if (!"%".equals(unit) && !"g".equalsIgnoreCase(unit)) throw validation("请在原料列表头注明 g 或 %");
                    field.put("semanticType", "%".equals(unit) ? "MATERIAL_RATIO" : "MATERIAL_AMOUNT")
                         .put("compositionBasis", "%".equals(unit) ? "MASS_PERCENT" : "MASS_AMOUNT");
                } else if (!Set.of("MATERIAL_RATIO","MATERIAL_AMOUNT").contains(field.path("semanticType").asText())
                        || !"UNMAPPED".equals(field.path("mappingStatus").asText())) {
                    throw validation("请选择当前实验表内的原料编号列");
                }
            }
        }
        var materialColumns=columns.values().stream().filter(column->Set.of("MATERIAL_RATIO","MATERIAL_AMOUNT").contains(column.path("semanticType").asText())).toList();
        var formulaCodes=columns.values().stream().filter(column->mappedFormulaColumn(column,knownMaterialIds)
                || localCodes.contains(column.path("code").asText())).map(column->column.path("code").asText()).toList();
        var requestedX=body.path("xColumns").deepCopy();var targetCode=body.path("yColumn").asText();
        var ratioColumns=materialColumns.stream().filter(c->formulaCodes.contains(c.path("code").asText())
                && "MATERIAL_RATIO".equals(c.path("semanticType").asText())).toList();
        if(requestedX.isArray()&&java.util.stream.StreamSupport.stream(requestedX.spliterator(),false).anyMatch(x->formulaCodes.contains(x.asText()))) {
            var requestedCodes=new LinkedHashSet<String>();requestedX.forEach(x->requestedCodes.add(x.asText()));
            for(var column:columns.values())if(mappedFormulaColumn(column,knownMaterialIds)&&!requestedCodes.contains(column.path("code").asText())) {
                var observed=new LinkedHashSet<String>();int filled=0;
                for(var row:selectedRows){var v=row.path("values").path(column.path("code").asText());if(v.isNumber()){observed.add(v.asText());filled++;}}
                if(observed.size()==1&&filled>=4)((ArrayNode)requestedX).add(column.path("code").asText());
            }
        }
        if(!requestedX.isArray()||requestedX.isEmpty())throw validation("至少选择一个 X 因素");
        for(var selected:requestedX) {
            var column=columns.get(selected.asText());
            if(column!=null&&Set.of("MATERIAL_RATIO","MATERIAL_AMOUNT").contains(column.path("semanticType").asText())
                    &&!formulaCodes.contains(selected.asText()))
                throw validation("材料“"+column.path("name").asText(selected.asText())+"”的身份尚未确认，请补充材料编号后再优化");
        }
        boolean formulaSelected=false;
        for(var selected:requestedX)if(formulaCodes.contains(selected.asText())){formulaSelected=true;break;}
        if (!localCodes.isEmpty() && (!formulaSelected || formulaCodes.size()<2))
            throw validation("配方优化至少需要两列原料");
        if(formulaSelected&&materialColumns.stream().anyMatch(column->!formulaCodes.contains(column.path("code").asText())
                && selectedRows.stream().anyMatch(row->row.path("values").hasNonNull(column.path("code").asText()))))
            throw validation("配方中有材料身份尚未确认，请补充材料编号后再优化");
        if(formulaSelected && !ratioColumns.isEmpty() && materialColumns.stream().anyMatch(c ->
                formulaCodes.contains(c.path("code").asText()) && "MATERIAL_AMOUNT".equals(c.path("semanticType").asText())))
            throw validation("同一配方不能混用克数和百分比");
        if(!columns.containsKey(targetCode)||!"NUMERIC".equals(columns.get(targetCode).path("kind").asText()))throw validation("Y 指标需要是有数值记录的实验结果列");
        var featureNodes=json.createArrayNode();var featureCodes=new LinkedHashSet<String>();
        for(var selected:requestedX){
            var code=selected.asText();if(code.isBlank()||code.equals(targetCode)||!featureCodes.add(code))throw validation("X 因素不能重复，也不能与 Y 指标相同");
            var column=columns.get(code);if(column==null)throw validation("所选 X 因素已不在这份数据中，请刷新数据");
            var feature=featureNodes.addObject().put("code",code).put("name",column.path("name").asText(code)).put("kind",column.path("kind").asText("CATEGORICAL"));
            if("NUMERIC".equals(column.path("kind").asText())){
                var observed=new ArrayList<Double>();selectedRows.forEach(row->{var value=row.path("values").path(code);if(value.isNumber())observed.add(value.asDouble());});
                if(observed.size()<4)throw validation("X 因素“"+feature.path("name").asText()+"”有效记录不足4条");
                double defaultMin=observed.stream().mapToDouble(Double::doubleValue).min().orElseThrow();
                double defaultMax=observed.stream().mapToDouble(Double::doubleValue).max().orElseThrow();
                var supplied=body.path("bounds").path(code);double min=supplied.path("minimum").asDouble(defaultMin);double max=supplied.path("maximum").asDouble(defaultMax);
                if(!Double.isFinite(min)||!Double.isFinite(max)||min>max)throw validation("X 因素“"+feature.path("name").asText()+"”的最小值不能大于最大值");
                if(defaultMin==defaultMax&&(min!=defaultMin||max!=defaultMax))throw validation("X 因素“"+feature.path("name").asText()+"”历史值固定，本轮请保持原值");
                if(formulaCodes.contains(code)&&min<0)throw validation("材料比例不能为负数："+feature.path("name").asText());
                feature.put("minimum",min).put("maximum",max);
                if(min==max)feature.put("fixedValue",min);
            }
        }
        var selectedFormulaCodes=featureCodes.stream().filter(formulaCodes::contains).toList();
        for(var code:selectedFormulaCodes) {
            var column=columns.get(code);var unit=column.path("unit").asText();
            if("MATERIAL_AMOUNT".equals(column.path("semanticType").asText())
                    && "MASS_AMOUNT".equals(column.path("compositionBasis").asText()) && "g".equalsIgnoreCase(unit)) continue;
            if(!"MASS_PERCENT".equals(column.path("compositionBasis").asText())||!Set.of("","%","PERCENT").contains(unit))
                throw validation("材料“"+column.path("name").asText()+"”的计量基准不是质量百分比，当前材料优化只支持质量百分比；请先确认原始记录的单位和计量基准");
        }
        if(!selectedFormulaCodes.isEmpty()&&!featureCodes.containsAll(formulaCodes))
            throw validation("配方还缺少材料："+formulaCodes.stream().filter(code->!featureCodes.contains(code)).map(code->columns.get(code).path("name").asText(code)).collect(java.util.stream.Collectors.joining("、")));
        var compositionGroups=json.createArrayNode();
        Double amountTotal=null;
        if(ratioColumns.isEmpty() && formulaCodes.size()>=2 && featureCodes.containsAll(formulaCodes)) {
            if(useFrozenRows && previous.request().hasNonNull("formulaTotal"))amountTotal=previous.request().path("formulaTotal").asDouble();
            else if(body.has("formulaTotal")) {
                if(!body.path("formulaTotal").isNumber())throw validation("配方总量须为正数，单位为g");
                amountTotal=body.path("formulaTotal").asDouble();
            } else for(var row:selectedRows) {
                if(featureCodes.stream().anyMatch(code->!row.path("values").hasNonNull(code))||!row.path("values").path(targetCode).isNumber())continue;
                double total=0;
                for(var code:formulaCodes)total+=row.path("values").path(code).asDouble();
                if(amountTotal!=null && Math.abs(amountTotal-total)>0.001)throw validation("历史配方总量不同，请明确本轮配方总量formulaTotal，单位为g");
                amountTotal=total;
            }
            if(amountTotal==null||!Double.isFinite(amountTotal)||amountTotal<=0)throw validation("配方总量须为正数，单位为g");
            var group=compositionGroups.addObject().put("total",amountTotal);group.set("codes",json.valueToTree(formulaCodes));
        }
        if(!ratioColumns.isEmpty() && formulaCodes.size()>=2&&featureCodes.containsAll(formulaCodes)){
            for(var row:selectedRows){
                // Incomplete X/Y rows are excluded below, as shown in the selection preview.
                if(featureCodes.stream().anyMatch(code -> !row.path("values").hasNonNull(code)) || !row.path("values").path(targetCode).isNumber())continue;
                var sum=java.math.BigDecimal.ZERO;boolean complete=true;
                for(var code:formulaCodes){var v=row.path("values").path(code);if(!v.isNumber()||v.asDouble()<0){complete=false;break;}sum=sum.add(v.decimalValue());}
                if(!complete||sum.subtract(new java.math.BigDecimal("100")).abs().compareTo(new java.math.BigDecimal("0.001"))>0)
                    throw validation("样品“"+row.path("label").asText()+"”的配方比例缺失或合计不是100%，请检查原始记录");
            }
            double groupTotal=100;
            boolean materialFixed=true;double fixedTotal=0;
            for(var feature:featureNodes)if(formulaCodes.contains(feature.path("code").asText())) {
                if(feature.path("minimum").asDouble()!=feature.path("maximum").asDouble())materialFixed=false;
                fixedTotal+=feature.path("minimum").asDouble();
            }
            if(materialFixed)groupTotal=fixedTotal;
            var group=compositionGroups.addObject().put("total",groupTotal);group.set("codes",json.valueToTree(formulaCodes));
        }

        boolean adjustable=false;
        for(var feature:featureNodes) {
            var code=feature.path("code").asText();
            if(!"NUMERIC".equals(feature.path("kind").asText())) {
                var distinct=new HashSet<String>();selectedRows.forEach(row -> { var value=row.path("values").path(code);if(!value.isMissingNode()&&!value.isNull())distinct.add(value.asText()); });
                if(distinct.size()>1)adjustable=true;
            } else if(!selectedFormulaCodes.contains(code)
                    && feature.path("minimum").asDouble()<feature.path("maximum").asDouble())adjustable=true;
        }
        for(var group:compositionGroups) {
            double minimum=0,maximum=0;
            for(var feature:featureNodes)if(formulaCodes.contains(feature.path("code").asText())) { minimum+=feature.path("minimum").asDouble();maximum+=feature.path("maximum").asDouble(); }
            var total=group.path("total").asDouble();
            if(minimum>total+1e-8||maximum<total-1e-8)throw validation("原料上下限无法合计为配方目标总量，请调整对应原料的范围或固定值");
            for(var feature:featureNodes)if(formulaCodes.contains(feature.path("code").asText())) {
                var low=feature.path("minimum").asDouble();var high=feature.path("maximum").asDouble();
                if(Math.min(high,total-minimum+low)-Math.max(low,total-maximum+high)>1e-9)adjustable=true;
            }
        }
        if(!adjustable)throw validation("当前范围与配方总量约束没有留下可调整空间，请调整因素范围");

        var objectives = json.createArrayNode();
        var goalCodes = new LinkedHashSet<String>();
        var extras = useFrozenRows ? previous.request().path("objectives") : body.path("additionalTargets");
        if (extras.isArray() && !extras.isEmpty()) {
            var goals = new ArrayList<JsonNode>();
            if (!useFrozenRows) goals.add(body);
            extras.forEach(goals::add);
            for (var goal : goals) {
                var code = goal == body ? targetCode : goal.path("code").asText();
                var col = columns.get(code);
                var sense = goal.path("direction").asText();
                if (!goalCodes.add(code) || featureCodes.contains(code) || col == null || !"NUMERIC".equals(col.path("kind").asText())
                        || !Set.of("MAXIMIZE","MINIMIZE","MATCH").contains(sense))
                    throw validation("请为每个目标选择不同的数值字段和优化方向，不能与因素重复");
                var item = objectives.addObject().put("code",code).put("name",col.path("name").asText(code))
                        .put("unit",col.path("unit").asText()).put("direction",sense);
                var weight = goal.path(goal == body ? "targetWeight" : "weight");
                if (!weight.isMissingNode() && (!weight.isNumber() || !Double.isFinite(weight.asDouble())
                        || weight.asDouble() <= 0 || weight.asDouble() > 1000))
                    throw validation("目标权重须大于 0 且不超过 1000");
                item.put("weight",weight.asDouble(1));
                if (isNonNegativeCountUnit(col.path("unit").asText())) item.put("nonNegative",true);
                var range = NominalTarget.from(goal);
                if (range != null) item.put("targetValue",range.value()).put("tolerance",range.tolerance());
            }
        }
        var rows=json.createArrayNode();
        if (useFrozenRows) {
            supplementalRows.forEach(row -> appendHistoryRow(rows, row, targetCode, featureNodes, goalCodes));
        } else {
            selectedRows.forEach(row -> appendHistoryRow(rows, row.path("values"), targetCode, featureNodes, goalCodes));
        }
        if(rows.size()<4)throw validation("所选 X/Y 组合只有"+rows.size()+"条完整记录，至少需要4条");
        for (var code : goalCodes) if (java.util.stream.StreamSupport.stream(rows.spliterator(),false)
                .map(r -> r.path(code).asDouble()).distinct().limit(2).count()<2)
            throw validation("目标“"+columns.get(code).path("name").asText()+"”的历史值没有变化");
        var outcomes=new HashSet<Double>();rows.forEach(row -> outcomes.add(row.path(targetCode).asDouble()));
        if(outcomes.size()<2)throw validation("所选记录的Y结果未变化，无法学习改进方向，请补充不同结果的记录");
        var direction=body.path("direction").asText("MAXIMIZE");
        if(!List.of("MAXIMIZE","MINIMIZE","MATCH").contains(direction))throw validation("请选择目标方向");
        var nominal = NominalTarget.from(body);
        OptimizationRepository.BaselineRow anchor;
        if(useFrozenRows)anchor=new OptimizationRepository.BaselineRow(previous.baselineType(),previous.baselineEntityId(),previous.baselineVersionId(),
                previous.baseline().path("title").asText(),"历史实验数据",json.createObjectNode(),
                previous.baseline().hasNonNull("templateVersionId") ? UUID.fromString(previous.baseline().path("templateVersionId").asText()) : null,
                previous.baseline().path("templateSnapshotHash").asText(),previous.baseline().path("templateSnapshot"),previous.updatedAt());
        else if ("RESEARCH_TABLE".equals(dataset.path("sourceType").asText())) {
            anchor = new OptimizationRepository.BaselineRow("DATA_SAMPLE_REVISION", datasetId, datasetId,
                    dataset.path("name").asText(), "来源数据表", json.createObjectNode(), null,
                    null, json.createObjectNode(), java.time.Instant.EPOCH);
        } else {
            var sample=selectedRows.stream().filter(row -> row.path("values").path(targetCode).isNumber() && featureCodes.stream().allMatch(code -> row.path("values").hasNonNull(code))).findFirst().orElseThrow();
            anchor=repository.historyBaseline(actor.organizationId(),UUID.fromString(sample.path("versionId").asText()))
                    .orElseThrow(()->new ApiException(ApiErrorCode.BASELINE_NOT_CURRENT));
        }
        var frozen=json.createObjectNode().put("type","HISTORICAL_DATASET").put("entityId",anchor.entityId().toString())
                .put("versionId",anchor.versionId().toString()).put("title",dataset.path("name").asText("历史实验数据"))
                .put("datasetId",datasetId.toString()).put("templateVersionId",useFrozenRows?previous.baseline().path("templateVersionId").asText(null):anchor.templateVersionId()==null?null:anchor.templateVersionId().toString())
                .put("rowCount",selectedRows.size()).put("sourceDatasetCount",datasetIds.size()).put("contentHash",hashing.hash(dataset));
        frozen.put("templateSnapshotHash",anchor.templateSnapshotHash()==null?"":anchor.templateSnapshotHash());
        frozen.set("templateSnapshot",anchor.templateSnapshot());
        var sourceWorkbook=useFrozenRows?previous.baseline().path("sourceWorkbookSnapshot"):anchor.payload().path("documentSnapshot");
        if(sourceWorkbook.isObject())frozen.set("sourceWorkbookSnapshot",sourceWorkbook.deepCopy());
        var request=json.createObjectNode().put("mode","HISTORICAL_GP_BO").put("datasetId",datasetId.toString())
                .put("datasetName",dataset.path("name").asText()).put("target",targetCode)
                .put("targetName",columns.get(targetCode).path("name").asText(targetCode)).put("direction",direction)
                .put("candidateCount",candidateCount).put("selectedRowCount",selectedRows.size());
        if (!objectives.isEmpty()) request.set("objectives",objectives);
        if (!taskTitle.isEmpty()) request.put("taskTitle", taskTitle);
        if (isHistoricalSurrogate(body)) request.put("algorithm", "HISTORICAL_OLS");
        if (nominal != null) {
            request.put("targetValue", nominal.value()).put("tolerance", nominal.tolerance());
        }
        if(body.has("roundPolicy")) {
            request.set("roundPolicy",json.valueToTree(policy));
            request.set("roundState",previous == null
                    ? json.createObjectNode().put("number",1).put("allocatedBefore",0).put("consecutiveLowImprovement",0)
                    : body.path("roundState").deepCopy());
        }
        request.set("datasetIds",json.valueToTree(datasetIds));request.set("selectedRowIdsByDataset",selectedIdsByDataset);
        request.put("submissionFingerprint",submissionFingerprint);
        if(body.hasNonNull("trainingRunId"))request.set("sourceTrainingRunId",body.path("trainingRunId"));
        if (isNonNegativeCountUnit(targetUnit(dataset.path("columns"), targetCode)))
            request.putObject("resultConstraints").put("nonNegative", true);
        request.set("datasetSnapshot",dataset.deepCopy());
        request.put("projectionVersion",dataset.path("projectionVersion").asInt(HistorySampleProjection.VERSION));
        request.set("features",featureNodes);request.set("rows",rows);request.set("columns",dataset.path("columns").deepCopy());
        if(amountTotal!=null)request.put("formulaTotal",amountTotal);
        if (!localCodes.isEmpty()) request.set("materialCodes", json.valueToTree(localCodes));
        if(useFrozenRows) {
            request.put("parentRunId",previous.id().toString());
            request.set("priorConditions", json.valueToTree(repository.priorHistoricalConditions(
                    actor.organizationId(), actor.userId(), previous.id())));
            request.set("comparisonContext",previous.request().path("comparisonContext"));
            request.set("baseRows",previous.request().path("baseRows"));
            request.set("observationManifest",body.path("observationManifest"));
            if (body.has("roundExperience")) request.set("roundExperience", body.path("roundExperience"));
            request.set("materialDossiers",previous.request().path("materialDossiers"));
            if(rawMaterials!=null)rawMaterials.authorizeSnapshot(request.path("materialDossiers"));
        } else {
            request.set("baseRows",json.valueToTree(selectedRows));
            var context=request.putObject("comparisonContext");
            var anchorSample=selectedRows.stream().filter(row->row.path("versionId").asText().equals(anchor.versionId().toString())
                &&row.path("values").path(targetCode).isNumber()&&featureCodes.stream().allMatch(code->row.path("values").hasNonNull(code))).findFirst().orElseThrow();
            anchorSample.path("values").properties().forEach(entry->{
                if(entry.getKey().startsWith("process:")&&!featureCodes.contains(entry.getKey())&&!targetCode.equals(entry.getKey())&&!goalCodes.contains(entry.getKey()))
                    context.set(entry.getKey(),entry.getValue());
            });
            if(rawMaterials!=null)request.set("materialDossiers",rawMaterials.snapshot(dataset.path("columns")));
        }
        if(!compositionGroups.isEmpty())request.set("compositionGroups",compositionGroups);
        var normalized=hashing.canonical(request);var requestHash=hashing.hash(normalized);var requestId=RequestIdHolder.currentOrUnknown();var seed=seed(requestHash);var runId=UUID.randomUUID();
        var config=json.createObjectNode().put("algorithm",request.path("algorithm").asText("GAUSSIAN_PROCESS_EI")).put("candidateCount",candidateCount);
        var optimization=json.createObjectNode().put("datasetId",datasetId.toString()).put("sourceDatasetCount",datasetIds.size())
                .put("selectedRows",selectedRows.size()).put("trainingRows",rows.size()).put("target",targetCode);
        boolean inserted;
        try{inserted=repository.insertRun(runId,actor.organizationId(),actor.userId(),idempotencyKey.strip(),requestId,requestHash,normalized,json.createObjectNode(),seed,config,anchor,hashing.hash(frozen),frozen,optimization);}
        catch(DataIntegrityViolationException e){throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"当前组织已有实验优化任务执行中",e);}
        if(!inserted){var old=repository.byKey(actor.organizationId(),actor.userId(),idempotencyKey).orElseThrow();if(!submissionFingerprint.equals(old.request().path("submissionFingerprint").asText()))throw new ApiException(ApiErrorCode.IDEMPOTENCY_CONFLICT);return accepted(old);}
        if(useFrozenRows)repository.jdbc().update("UPDATE ai.research_run_v2 SET parent_run_id=? WHERE organization_id=? AND id=?",previous.id(),actor.organizationId(),runId);
        if(activities!=null&&previous!=null) {
            var parent=activities.authorizedContext("EXPERIMENT_OPTIMIZATION",previous.id());var metadata=json.createObjectNode();
            if(parent.hasNonNull("projectId"))metadata.set("project_id",parent.path("projectId"));
            metadata.set("source_refs",parent.path("sourceRefs").isArray()?parent.path("sourceRefs"):json.createArrayNode());
            metadata.set("research_basis",parent.path("researchBasis").isArray()?parent.path("researchBasis"):json.createArrayNode());
            activities.bind("EXPERIMENT_OPTIMIZATION",runId,metadata);
        }
        var payload=json.createObjectNode().put("organizationId",actor.organizationId().toString()).put("actorId",actor.userId().toString()).put("runId",runId.toString()).put("requestId",requestId);
        var jobId=jobs.enqueue(actor.organizationId(),"AI_EXPERIMENT_OPTIMIZATION_V2",payload,"ai-experiment-optimization:"+runId,45,3);repository.attachJob(actor.organizationId(),runId,jobId);
        audit.append(actor.organizationId(),actor.userId(),"AI_EXPERIMENT_OPTIMIZATION_STARTED","AI_RESEARCH_RUN",runId,normalized);
        return new OptimizationAccepted(runId,jobId,"QUEUED",Map.of(),1000);
    }

    private void appendHistoryRow(ArrayNode rows,JsonNode source,String targetCode,ArrayNode features,Set<String> goals){
        if (goals.stream().anyMatch(code -> !source.path(code).isNumber())) return;
        if (!BayesianRoundBudget.complete(source, targetCode, features)) return;
        var point = rows.addObject().put(targetCode, source.path(targetCode).asDouble());
        for (var code : goals) point.set(code, source.path(code));
        for (var feature : features) {
            var code = feature.path("code").asText();
            point.set(code, source.path(code).deepCopy());
        }
    }

    @Transactional
    public OptimizationAccepted continueHistorical(UUID previousRunId,String idempotencyKey){
        return continueHistorical(previousRunId, idempotencyKey, null);
    }

    record ExperienceContext(JsonNode request, JsonNode evidence, int maxGroups) {}

    ExperienceContext experienceContext(UUID runId, RoundExperience.Context input) {
        var actor = actor();
        require(actor,"ai.experiment.optimize","AI_RESEARCH_RUN",runId,"UPDATE");
        var run = get(runId);
        var request = run.frozenRequest();
        if (!"SUCCEEDED".equals(run.executionStatus()) || !"HISTORICAL_GP_BO".equals(request.path("mode").asText())
                || isHistoricalSurrogate(request) || loopObservations == null)
            throw validation("请在已生成方案的贝叶斯优化任务中补充经验");
        if (input.note().isBlank() && input.references().isEmpty()) throw validation("请输入实验经验或引用正式实测");
        var evidence = json.createObjectNode().put("note", input.note()).put("target", request.path("targetName").asText());
        var maxGroups = BayesianRoundBudget.policy(request).groupsPerRound();
        evidence.put("groupsPerRound", maxGroups);
        var fields = evidence.putArray("factors");
        for (var feature : request.path("features")) {
            if (!"NUMERIC".equals(feature.path("kind").asText())) continue;
            var code = feature.path("code").asText();
            var field = fields.addObject().put("code", code).put("name", feature.path("name").asText())
                    .put("unit", RoundExperience.find(request.path("columns"), code).path("unit").asText());
            field.set("minimum", feature.path("minimum"));
            field.set("maximum", feature.path("maximum"));
        }
        var readingEvidence = evidence.putArray("readings");
        for (var row : RoundExperience.readings(input, loopObservations.observations(actor.organizationId(), runId))) {
            var reading = readingEvidence.addObject();
            for (var field : List.of("sampleKey", "value", "actualInputs")) if (row.has(field)) reading.set(field, row.get(field));
        }
        return new ExperienceContext(request, evidence, maxGroups);
    }

    @Transactional
    public OptimizationAccepted continueHistorical(UUID previousRunId,String idempotencyKey,RoundExperience.Confirmation experience){
        var actor=actor();require(actor,"ai.experiment.optimize","AI_RESEARCH_RUN",previousRunId,"UPDATE");
        if(idempotencyKey==null||idempotencyKey.isBlank())throw validation("必须提供幂等键");
        var key=idempotencyKey.strip();
        repository.jdbc().queryForObject("SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(?, 0))) AS optimization_lock", Integer.class,
                actor.organizationId()+":"+actor.userId()+":optimization:"+key);
        var command=json.createObjectNode().put("operation","NEXT_ROUND").put("parentRunId",previousRunId.toString());
        if (experience != null) command.set("experience", json.valueToTree(experience));
        var fingerprint=hashing.hash(command);
        var accepted=repository.byKey(actor.organizationId(),actor.userId(),key).orElse(null);
        if(accepted!=null){
            if(!fingerprint.equals(accepted.request().path("submissionFingerprint").asText()))throw new ApiException(ApiErrorCode.IDEMPOTENCY_CONFLICT);
            return accepted(accepted);
        }
        var previous=repository.byId(actor.organizationId(),actor.userId(),previousRunId).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND));
        if(!"HISTORICAL_GP_BO".equals(previous.request().path("mode").asText()))throw validation("只有历史数据优化任务可以继续下一轮");
        if(isHistoricalSurrogate(previous.request()))throw validation("历史数据代理推荐按一次生成方案，请新建任务选择更新后的数据");
        if(!"SUCCEEDED".equals(previous.executionStatus()))throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"请等待本轮候选方案生成完成");
        var task = repository.bayesianTaskId(actor.organizationId(),actor.userId(),previousRunId);
        repository.lockBayesianTask(actor.organizationId(),task);
        if (repository.bayesianTaskEnded(actor.organizationId(),task))
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"任务已结束");
        var child = repository.nextHistoricalRoundId(actor.organizationId(), actor.userId(), previousRunId);
        if (child.isPresent()) throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "本轮已有下一轮，请刷新后打开该轮");
        if(loopObservations==null)throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT,"实验关联服务暂不可用");
        if(!previous.request().path("baseRows").isArray())throw validation("该轮缺少样品来源快照，请重新选择实验数据");
        var training = BayesianRoundBudget.trainingData(previous.request(),
                loopObservations.trainingManifest(actor.organizationId(),previousRunId),
                row -> loopObservations.currentSource(actor.organizationId(), row));
        var round = BayesianRoundBudget.status(previous, training.readings());
        if (round.stopReason() != null) throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, BayesianRoundBudget.stopMessage(round.stopReason()));
        if(round.newReadings()==0)
            throw validation("请先完成至少一个新增关联样品，再继续下一轮优化");
        var blocker = BayesianRoundBudget.trainingBlocker(previous.request(), training);
        if (blocker != null) throw validation(blocker);
        var body=json.createObjectNode().put("mode","HISTORICAL_GP_BO").put("datasetId",previous.request().path("datasetId").asText())
                .put("yColumn",previous.request().path("target").asText()).put("direction",previous.request().path("direction").asText())
                .put("candidateCount",round.nextCandidateCount());
        if ("MATCH".equals(body.path("direction").asText())) {
            body.set("targetValue", previous.request().path("targetValue"));
            body.set("tolerance", previous.request().path("tolerance"));
        }
        var policy = BayesianRoundBudget.policy(previous.request());
        body.set("roundPolicy",json.valueToTree(policy));
        body.putObject("roundState").put("number",round.round()+1).put("allocatedBefore",round.allocatedGroups())
                .put("consecutiveLowImprovement",round.consecutiveLowImprovement());
        body.set("observationManifest",json.valueToTree(training.readings()));
        if(previous.request().path("datasetIds").isArray())body.set("datasetIds",previous.request().path("datasetIds").deepCopy());
        if(previous.request().path("selectedRowIdsByDataset").isObject())body.set("selectedRowIdsByDataset",previous.request().path("selectedRowIdsByDataset").deepCopy());
        var x=body.putArray("xColumns");var bounds=body.putObject("bounds");
        for(var feature:previous.request().path("features")){
            x.add(feature.path("code").asText());if(feature.path("kind").asText().equals("NUMERIC")){
                bounds.putObject(feature.path("code").asText()).put("minimum",feature.path("minimum").asDouble()).put("maximum",feature.path("maximum").asDouble());
            }
        }
        if (experience != null) {
            body.set("roundExperience", RoundExperience.snapshot(json, experience, experience.context() == null
                    || experience.context().references().isEmpty() ? List.of() : loopObservations.observations(actor.organizationId(), previousRunId)));
            var applied = new HashSet<String>();
            for (var suggestion : experience.adopted()) {
                RoundExperience.validate(suggestion, previous.request(), round.nextCandidateCount());
                if ("BOUND".equals(suggestion.kind())) {
                    if (!applied.add(suggestion.code())) throw validation("同一个因素只能采用一项范围或固定值");
                    bounds.putObject(suggestion.code()).put("minimum", suggestion.minimum()).put("maximum", suggestion.maximum());
                } else if ("GROUPS".equals(suggestion.kind())) {
                    if (!applied.add("")) throw validation("每轮只能采用一项实验组数");
                    body.put("candidateCount", suggestion.groups());
                }
            }
        }
        return submitHistorical(body,idempotencyKey,actor,training.rows(),previous,fingerprint);
    }

    public OptimizationRun get(UUID runId){
        var a=actor();require(a,"ai.experiment.optimize","AI_RESEARCH_RUN",runId,"READ");
        var run=repository.byId(a.organizationId(),a.userId(),runId).orElseThrow(()->new ApiException(ApiErrorCode.NOT_FOUND,"实验优化运行不存在"));
        if(activities!=null)activities.authorizedContext("EXPERIMENT_OPTIMIZATION",runId);
        if(rawMaterials!=null)rawMaterials.authorizeSnapshot(run.request().path("materialDossiers"));
        if(sourceAccess!=null) {
            var seen=new HashSet<String>();
            for(var row:run.request().path("datasetSnapshot").path("rows")) {
                var identity=row.path("sourceExperimentId").asText()+":"+row.path("versionId").asText();
                if(seen.add(identity))authorizeDatasetRow(a.organizationId(), row);
            }
            for(var observation:run.request().path("observationManifest"))
                if(seen.add(observation.path("experimentId").asText()+":"+observation.path("experimentVersionId").asText()))
                    sourceAccess.requireReadableVersion(a.organizationId(),UUID.fromString(observation.path("experimentId").asText()),UUID.fromString(observation.path("experimentVersionId").asText()));
            for (var reference : run.request().path("roundExperience").path("references"))
                sourceAccess.requireReadableVersion(a.organizationId(), UUID.fromString(reference.path("experimentId").asText()),
                        UUID.fromString(reference.path("experimentVersionId").asText()));
        }
        return view(a.organizationId(),run);
    }

    private void authorizeDatasetRow(UUID organization, JsonNode row) {
        if (row.hasNonNull("sourceTableId")) {
            if (sourceTables == null) throw new ApiException(ApiErrorCode.NOT_FOUND);
            sourceTables.verifyRow(row);
        } else sourceAccess.requireReadableVersion(organization, UUID.fromString(row.path("sourceExperimentId").asText()),
                UUID.fromString(row.path("versionId").asText()));
    }

    public JsonNode execute(UUID org,UUID runId){
        var run=repository.any(org,runId).orElseThrow();if(!repository.markRunning(org,runId))return run.result();
        try{return executeHistorical(org,run);}
        catch(Exception e){repository.fail(org,runId,e instanceof ApiException a?a.errorCode().code():"COMPUTE_UNAVAILABLE",e.getMessage());throw e instanceof RuntimeException r?r:new IllegalStateException(e);}
    }
    private JsonNode executeHistorical(UUID org,OptimizationRepository.RunRow run){
        boolean surrogate = isHistoricalSurrogate(run.request());
        repository.progress(org,run.id(),20,surrogate ? "FITTING_LINEAR_SURROGATE" : "FITTING_GAUSSIAN_PROCESS");
        var payload=(ObjectNode)run.request().deepCopy();payload.remove(List.of("submissionFingerprint", "roundExperience"));payload.put("seed",run.seed());
        var response=compute.recommendHistoricalOptimization(payload);repository.progress(org,run.id(),78,"SELECTING_EXPERIMENTS");
        var saved=0;var limit=run.request().path("candidateCount").asInt(4);
        var targetCode=run.request().path("target").asText();var targetName=run.request().path("targetName").asText(targetCode);
        for(var proposal:response.path("candidates")){
            if(saved >= limit) break;
            if(!proposal.isObject())continue;
            var values=proposal.path("values");if(!values.isObject()||values.isEmpty())continue;
            var no=saved+1;var formula=json.createObjectNode().put("type","HISTORICAL_XY");formula.set("values",values.deepCopy());
            var result=json.createObjectNode();var target=result.putArray("targets").addObject().put("targetId",targetCode).put("targetName",targetName).put("status","SUCCEEDED");
            var predicted=proposal.path("predictedValue").asDouble();var uncertainty=proposal.path("uncertainty").asDouble();
            var prediction=json.createObjectNode().put("resultType","CONTINUOUS").put("value",predicted)
                    .put("unit",targetUnit(run.request().path("columns"),targetCode));
            var quality=json.createObjectNode();
            if (!surrogate) {
                prediction.put("lower",predicted-1.96*uncertainty).put("upper",predicted+1.96*uncertainty);
                quality.put("expectedImprovement",proposal.path("expectedImprovement").asDouble());
            }
            target.set("result",prediction);
            if (run.request().has("objectives")) {
                var goals = run.request().path("objectives");
                var outputs = proposal.path("predictions");
                if (outputs.size() != goals.size() || !proposal.has("compromiseScore")) throw validation("计算结果缺少目标预测");
                var targets = result.putArray("targets");
                for (int i=0;i<goals.size();i++) {
                    var goal=goals.get(i);var output=outputs.get(i);
                    if (!goal.path("code").equals(output.path("code")) || !output.path("value").isNumber())
                        throw validation("计算结果的指标不匹配");
                    var value=output.path("value").asDouble();
                    var p=targets.addObject().put("targetId",goal.path("code").asText()).put("targetName",goal.path("name").asText())
                            .put("status","SUCCEEDED").putObject("result").put("resultType","CONTINUOUS").put("value",value)
                            .put("unit",goal.path("unit").asText());
                    if (surrogate) p.put("mae",output.path("mae").asDouble());
                    else {
                        double width=1.96*output.path("uncertainty").asDouble();
                        p.put("lower",value-width).put("upper",value+width);
                    }
                }
                quality.put("pareto",proposal.path("pareto").asBoolean()).put("compromiseScore",proposal.path("compromiseScore").asDouble());
            }
            var evidence=json.createObjectNode().put("algorithm",surrogate ? "Ordinary Least Squares" : "Gaussian Process + Expected Improvement")
                    .put("trainingRowCount",response.path("searchEvidence").path("trainingRowCount").asInt());
            var hash=hashing.hash(values);
            var applicability = proposal.path("applicability");
            var candidateId=repository.saveCandidate(org,run.id(),no,"HISTORICAL_BO","候选方案 "+no,formula,values,result,quality,
                    applicability.isObject()?applicability:json.createObjectNode(),json.createObjectNode(),evidence,proposal.path("expectedImprovement").asDouble(),hash,
                    0,0,json.createObjectNode(),quality.deepCopy(),json.createArrayNode());
            if(candidateId!=null) saved++;
        }
        var summary=json.createObjectNode().put("requestedCandidateCount",run.request().path("candidateCount").asInt(4))
                .put("actualCandidateCount",saved).put("simulation",false).put("searchEngine",surrogate ? "HISTORICAL_OLS" : "GAUSSIAN_PROCESS_EI")
                .put("searchStrategy",surrogate ? "PREDICTED_TARGET" : "EXPECTED_IMPROVEMENT");
        summary.set("searchEvidence",response.path("searchEvidence").deepCopy());
        summary.put("missingStrategies",0);
        var outcome=saved==0?"BLOCKED":saved<run.request().path("candidateCount").asInt(4)?"PARTIAL":"SUCCEEDED";
        repository.complete(org,run.id(),outcome,summary);return summary;
    }

    private String targetUnit(JsonNode columns,String code){if(columns.isArray())for(var column:columns)if(code.equals(column.path("code").asText()))return column.path("unit").asText("");return "";}

    static boolean isHistoricalSurrogate(JsonNode request) {
        return "HISTORICAL_OLS".equals(request.path("algorithm").asText());
    }
    private boolean isNonNegativeCountUnit(String raw){var unit=Normalizer.normalize(raw==null?"":raw,Normalizer.Form.NFKC).strip().toLowerCase(Locale.ROOT);return Set.of("次","cycle","cycles").contains(unit);}

    public void fail(UUID org,UUID run,String code,String message){repository.fail(org,run,code,message);}

    private OptimizationRun view(UUID org,OptimizationRepository.RunRow run){
        var candidates=repository.candidates(org,run.id()).stream().map(c->new OptimizationCandidate(c.id(),c.candidateNo(),c.strategy(),c.title(),c.formula(),c.inputs(),c.results(),c.quality(),c.applicability(),c.ruleCheck(),c.score(),c.targetTotal(),c.distance(),c.changes(),c.strategyEvidence(),c.risks())).toList();
        var result=run.result();return new OptimizationRun(run.id(),run.executionStatus(),run.outcomeStatus(),run.progress(),run.stage(),run.request().path("candidateCount").asInt(4),candidates.size(),List.of(),json.createObjectNode(),candidates,run.error(),run.baseline(),run.request(),Map.of(),run.requestId(),run.updatedAt(),result.path("searchEngine").asText(null),result.path("searchStrategy").asText(null),result.path("searchEvidence"),false,"FORMAL");
    }
    private OptimizationAccepted accepted(OptimizationRepository.RunRow run){var map=new LinkedHashMap<UUID,UUID>();run.bindings().fields().forEachRemaining(e->map.put(UUID.fromString(e.getKey()),UUID.fromString(e.getValue().asText())));var status=List.of("QUEUED","RUNNING").contains(run.executionStatus())?"RUNNING":run.executionStatus();return new OptimizationAccepted(run.id(),run.opsJobId(),status,map,1000);}


    private long seed(String hash){return ByteBuffer.wrap(java.util.HexFormat.of().parseHex(hash.substring(0,16))).getLong();}
    private void require(Actor a,String permission,String type,UUID id,String operation){authorization.require(new PermissionCheck(a.organizationId(),a.userId(),permission,type,id,operation));}
    private Actor actor(){return ActorContext.required();}
    private ApiException validation(String m){return new ApiException(ApiErrorCode.VALIDATION_ERROR,m);}
    private record CommonHistoryColumns(List<JsonNode> columns, List<Map<String, String>> sourceCodes) {}
}
