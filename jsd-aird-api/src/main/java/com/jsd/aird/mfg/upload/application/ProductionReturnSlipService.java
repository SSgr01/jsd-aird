package com.jsd.aird.mfg.upload.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.mfg.ingest.application.port.InstanceDocumentRecognitionClient;
import com.jsd.aird.mfg.inventory.application.InventoryService;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Direction;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Movement;
import com.jsd.aird.mfg.upload.application.port.ProductionUploadRepository;
import com.jsd.aird.ops.application.port.FileObjectRepository;
import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.postgresql.util.PGobject;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProductionReturnSlipService {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final ProductionUploadRepository uploads;
    private final FileObjectRepository files;
    private final ObjectStorage storage;
    private final InstanceDocumentRecognitionClient recognition;
    private final InventoryService inventory;
    private final OpsAsyncFacade async;

    public ProductionReturnSlipService(JdbcTemplate jdbc, ObjectMapper json, ProductionUploadRepository uploads,
            FileObjectRepository files, ObjectStorage storage, InstanceDocumentRecognitionClient recognition,
            InventoryService inventory, OpsAsyncFacade async) {
        this.jdbc = jdbc;
        this.json = json;
        this.uploads = uploads;
        this.files = files;
        this.storage = storage;
        this.recognition = recognition;
        this.inventory = inventory;
        this.async = async;
    }

    public record Line(String key, String name, String batch, String recognizedBatch, UUID productId,
                       BigDecimal planned, BigDecimal posted, BigDecimal actual,
                       String issue, JsonNode source) { }
    public record View(UUID uploadId, UUID fileId, String status, int revision, List<Line> rows,
                       JsonNode outputs, JsonNode recognition, JsonNode audit, java.time.Instant updatedAt) { }
    public record Decision(String key, String recognizedBatch, BigDecimal actual, UUID productId, String name) {
        public Decision(String key, String recognizedBatch, BigDecimal actual, UUID productId) {
            this(key, recognizedBatch, actual, productId, null);
        }
    }

    public View get(UUID uploadId) {
        var actor = ActorContext.required();
        var upload = published(uploadId);
        var existing = jdbc.query("SELECT file_id,status,revision,rows_jsonb::text,outputs_jsonb::text,"
                        + "recognition_jsonb::text,audit_jsonb::text,updated_at,approved_rows_jsonb::text FROM mfg.production_return_slip "
                        + "WHERE organization_id=? AND upload_id=?",
                (rs, n) -> view(uploadId, rs.getObject(1, UUID.class), rs.getString(2), rs.getInt(3),
                        parse(rs.getString(4)), parse(rs.getString(5)), parse(rs.getString(6)),
                        parse(rs.getString(7)), rs.getTimestamp(8).toInstant(), parse(rs.getString(9))),
                actor.organizationId(), uploadId);
        if (!existing.isEmpty()) return existing.getFirst();
        return view(uploadId, null, "EMPTY", 0, plannedRows(upload.workbookSnapshot()),
                json.createArrayNode(), json.createObjectNode(), json.createArrayNode(), null, json.createArrayNode());
    }

    @Transactional
    public View recognize(UUID uploadId, UUID fileId) {
        var actor = ActorContext.required();
        var upload = published(uploadId);
        var current = get(uploadId);
        if (List.of("RECOGNIZING", "SUBMITTED", "APPROVED", "REJECTED").contains(current.status()))
            throw new ApiException(ApiErrorCode.REVIEW_STATE_CONFLICT, "请先处理当前回单审核状态");
        var file = files.find(actor.organizationId(), fileId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "回单照片不存在"));
        if (file.contentType() == null || !file.contentType().startsWith("image/"))
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "回单必须上传图片");
        var planned = plannedRows(upload.workbookSnapshot());
        if (planned.isEmpty())
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "生产单没有可核对的计划投料项目");
        var revision = current.revision() == 0 ? 1 : current.revision();
        if (current.fileId() != null && !current.fileId().equals(fileId)) {
            var detail = json.createObjectNode().put("oldFileId", current.fileId().toString())
                    .put("newFileId", fileId.toString());
            appendAudit(uploadId, "PHOTO_REPLACED", detail);
        }
        var queued = json.createObjectNode().put("stage", "QUEUED");
        queued.set("previousRows", json.valueToTree(current.rows()));
        queued.set("previousOutputs", current.outputs());
        queued.set("previousRecognition", current.recognition());
        save(uploadId, fileId, revision, "RECOGNIZING", planned, json.createArrayNode(), queued, "OCR_QUEUED");
        files.activate(fileId);
        var payload = json.createObjectNode().put("organizationId", actor.organizationId().toString())
                .put("actorId", actor.userId().toString()).put("uploadId", uploadId.toString())
                .put("fileId", fileId.toString()).put("revision", revision);
        async.enqueue(actor.organizationId(), "PRODUCTION_RETURN_SLIP_OCR", payload,
                "production-return-ocr:" + uploadId + ":" + revision + ":" + UUID.randomUUID(), 50);
        return get(uploadId);
    }

    public View processRecognition(UUID uploadId, UUID fileId, int revision) {
        var actor = ActorContext.required();
        var upload = published(uploadId);
        var current = get(uploadId);
        if (!"RECOGNIZING".equals(current.status()) || current.revision() != revision
                || !fileId.equals(current.fileId()))
            throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT, "回单识别任务已过期");
        var file = files.find(actor.organizationId(), fileId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "回单照片不存在"));
        var planned = plannedRows(upload.workbookSnapshot());
        var schema = json.createObjectNode();
        schema.put("documentType", "已填写的生产回单");
        schema.put("sourceLocatorOptional", true);
        schema.put("instruction", "先读取纸面品名、订单号、每行序号和原料编号，再读取同一行手写实际投料量及实际产量。不得把计划量当实际量，不得按预期生产单内容猜测纸面值；模糊处返回 null");
        var mapping = json.createArrayNode();
        mapping.addObject().put("bindingId", "document-product").put("fieldCode", "PRODUCT_NAME")
                .put("label", "纸面品名（原样读取）").put("dataPath", "/document/productName");
        mapping.addObject().put("bindingId", "document-order").put("fieldCode", "ORDER_NO")
                .put("label", "纸面订单号（原样读取）").put("dataPath", "/document/orderNo");
        for (int i = 0; i < planned.size(); i++) {
            var row = planned.get(i);
            mapping.addObject().put("bindingId", "material-number-" + i).put("fieldCode", "MATERIAL_NUMBER")
                    .put("label", "纸面第 " + (i + 1) + " 行序号").put("dataPath", "/materials/" + i + "/number");
            mapping.addObject().put("bindingId", "material-name-" + i).put("fieldCode", "MATERIAL_CODE")
                    .put("label", "纸面第 " + (i + 1) + " 行原料编号（原样读取）")
                    .put("dataPath", "/materials/" + i + "/name");
            mapping.addObject().put("bindingId", "material-batch-" + i).put("fieldCode", "MATERIAL_BATCH")
                    .put("label", row.path("name").asText() + " 对应的纸面投料批号")
                    .put("dataPath", "/materials/" + i + "/batch");
            mapping.addObject().put("bindingId", "material-" + i).put("fieldCode", "ACTUAL_USAGE")
                    .put("label", row.path("name").asText() + " / " + row.path("batch").asText()
                            + " 实际投料量 KG").put("dataPath", "/materials/" + i + "/actual");
        }
        mapping.addObject().put("bindingId", "output-quantity").put("fieldCode", "OUTPUT_QUANTITY")
                .put("label", "纸面实际产量 KG").put("dataPath", "/outputs/*/quantity");
        InstanceDocumentRecognitionClient.Result result;
        try {
            byte[] content;
            try (var stored = storage.get(file.objectKey())) {
                content = stored.stream().readAllBytes();
            }
            if (!recognition.isConfigured()) throw new IllegalStateException("图片识别服务尚未配置");
            result = recognition.recognize(schema, mapping,
                    List.of(new InstanceDocumentRecognitionClient.ImageSource(file.contentType(), content)));
        } catch (Exception failure) {
            var rawFailure = json.createObjectNode().put("error", failure.getMessage() == null
                    ? "照片识别失败，请人工核对" : failure.getMessage());
            restoreAfterRecognitionFailure(uploadId, fileId, revision, current, rawFailure);
            return get(uploadId);
        }
        var sourceByBinding = new HashMap<String, JsonNode>();
        var bindingCounts = new HashMap<String, Integer>();
        for (var item : result.items()) {
            sourceByBinding.put(item.bindingId(), item.sourceLocator());
            bindingCounts.merge(item.bindingId(), 1, Integer::sum);
        }
        var recognizedData = structuredRecognitionData(result, planned.size());
        var documentIssue = documentIssue(upload, recognizedData);
        for (int i = 0; i < planned.size(); i++) {
            var row = (ObjectNode) planned.get(i);
            var recognized = recognizedData.path("materials").path(i);
            var candidate = recognized.path("actual");
            var duplicate = bindingCounts.getOrDefault("material-" + i, 0) > 1;
            var materialIssue = materialIssue(row.path("name").asText(), i + 1, recognized);
            var amount = duplicate || !documentIssue.isBlank() || !materialIssue.isBlank()
                    ? null : optionalAmount(candidate);
            var recognizedBatch = recognized.path("batch").asText("").trim();
            row.put("recognizedBatch", recognizedBatch);
            if (amount != null) row.put("actual", amount);
            row.put("issue", !documentIssue.isBlank() ? documentIssue : !materialIssue.isBlank() ? materialIssue
                    : duplicate ? "识别到多个候选值" : amount == null ? "待核对"
                    : !row.path("batch").asText().isBlank() && !recognizedBatch.isBlank()
                    && !row.path("batch").asText().equals(recognizedBatch) ? "批号不一致" : "");
            var source = sourceByBinding.get("material-" + i);
            if (source != null) row.set("source", source);
        }
        for (var previous : current.recognition().path("previousRows")) {
            if (manual(previous.path("key").asText())) planned.add(previous.deepCopy());
        }
        var raw = json.createObjectNode();
        raw.put("model", result.model());
        raw.set("data", recognizedData);
        raw.set("rawData", result.data());
        raw.set("items", json.valueToTree(result.items()));
        raw.set("mapping", mapping);
        raw.put("documentIssue", documentIssue);
        var outputs = documentIssue.isBlank() && recognizedData.path("outputs").isArray()
                ? recognizedData.path("outputs").deepCopy() : json.createArrayNode();
        var plannedTotal = planned.isEmpty() ? BigDecimal.ZERO : java.util.stream.StreamSupport.stream(planned.spliterator(), false)
                .map(row -> optionalAmount(row.path("planned"))).reduce(BigDecimal.ZERO, BigDecimal::add);
        for (var output : outputs) {
            var quantity = optionalAmount(output.path("quantity"));
            if (quantity != null && plannedTotal.signum() > 0
                    && quantity.compareTo(plannedTotal.multiply(BigDecimal.valueOf(3))) > 0) {
                ((ObjectNode) output).remove("quantity");
                raw.put("outputIssue", "识别的实际产量与计划投料量不一致，请对照照片核对");
            }
        }
        save(uploadId, fileId, revision, "REVIEW",
                planned, outputs, raw, "OCR_RECOGNIZED");
        return get(uploadId);
    }

    public void failRecognition(UUID uploadId, UUID fileId, int revision, String reason) {
        var current = get(uploadId);
        if (!"RECOGNIZING".equals(current.status()) || current.revision() != revision
                || !fileId.equals(current.fileId())) return;
        var raw = json.createObjectNode().put("error", reason == null || reason.isBlank()
                ? "照片识别任务失败，请人工核对" : reason);
        restoreAfterRecognitionFailure(uploadId, fileId, revision, current, raw);
    }

    private void restoreAfterRecognitionFailure(UUID uploadId, UUID fileId, int revision,
            View current, ObjectNode failure) {
        var queued = current.recognition();
        var previousRows = queued.path("previousRows");
        var previousOutputs = queued.path("previousOutputs");
        var previousRecognition = queued.path("previousRecognition");
        if (previousRecognition.isObject()) {
            failure.set("previousRecognition", previousRecognition);
        }
        save(uploadId, fileId, revision, "REVIEW",
                previousRows.isArray() ? previousRows : json.valueToTree(current.rows()),
                previousOutputs.isArray() ? previousOutputs : current.outputs(), failure, "OCR_FAILED");
    }

    @Transactional
    public View confirm(UUID uploadId, List<Decision> decisions, JsonNode outputs) {
        lock(uploadId);
        var current = get(uploadId);
        if ("CONFIRMED".equals(current.status()) && sameConfirmed(current, decisions, outputs)) return current;
        requireStatus(current, "REVIEW");
        if (current.fileId() == null) throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "请先上传回单照片");
        validateRecognition(current);
        var rows = decisionRows(current, decisions, true);
        outputs = calculatedOutputs(rows);
        requirePostedLines(current);
        save(uploadId, current.fileId(), current.revision(), "CONFIRMED", rows, outputs,
                current.recognition(), "DATA_CONFIRMED_PENDING_APPROVAL");
        return get(uploadId);
    }

    @Transactional
    public View saveDraft(UUID uploadId, List<Decision> decisions, JsonNode outputs) {
        lock(uploadId);
        var current = get(uploadId);
        requireStatus(current, "REVIEW", "CONFIRMED");
        if (current.fileId() == null) throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "请先上传回单照片");
        var rows = decisionRows(current, decisions, false);
        outputs = calculatedOutputs(rows);
        save(uploadId, current.fileId(), current.revision(), "REVIEW", rows, outputs,
                current.recognition(), "DRAFT_SAVED");
        return get(uploadId);
    }

    private ArrayNode decisionRows(View current, List<Decision> decisions, boolean complete) {
        if (decisions == null) throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "请保存投料项目");
        var byKey = new HashMap<String, Decision>();
        for (var decision : decisions) {
            if (decision.key() == null || (complete && decision.actual() == null)
                    || (decision.actual() != null && decision.actual().signum() < 0)
                    || byKey.putIfAbsent(decision.key(), decision) != null)
                throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "回单实际投料量无效或项目重复");
        }
        var rows = json.createArrayNode();
        for (var line : current.rows()) {
            if (manual(line.key()) && !byKey.containsKey(line.key())) continue;
            var decision = byKey.remove(line.key());
            if (decision == null) throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "请核对全部投料项目");
            var observedBatch = decision.recognizedBatch() == null ? "" : decision.recognizedBatch().trim();
            if (manual(line.key())) {
                var name = decision.name() == null ? line.name() : decision.name().trim();
                if (name.isBlank() && decision.productId() != null) name = manualProduct(decision.productId()).code();
                if (complete && (name.isBlank() || observedBatch.isBlank()))
                    throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "请为新增原料填写编号和批号");
                var productId = decision.productId();
                if (complete && productId == null) productId = inventory.ensureProductionRawMaterial(name).id();
                var product = productId == null ? null : manualProduct(productId);
                if (line.posted() != null && !java.util.Objects.equals(productId, line.productId()))
                    throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "已调账的新增原料不可更换库存项目，请删除后重新添加");
                var row = json.createObjectNode().put("key", line.key())
                        .put("name", product == null ? name : product.code()).put("batch", "")
                        .put("recognizedBatch", observedBatch).put("planned", BigDecimal.ZERO).put("issue", "");
                if (productId != null) row.put("productId", productId.toString());
                if (decision.actual() != null) row.put("actual", decision.actual());
                rows.add(row);
                continue;
            }
            if (complete && observedBatch.isBlank())
                throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "请填写回单批号：" + line.name());
            var row = json.createObjectNode().put("key", line.key()).put("name", line.name())
                    .put("batch", line.batch()).put("recognizedBatch", observedBatch)
                    .put("planned", line.planned()).put("issue", complete ? "" : line.issue());
            if (decision.actual() != null) row.put("actual", decision.actual());
            if (line.source() != null) row.set("source", line.source());
            rows.add(row);
        }
        for (var decision : byKey.values()) {
            if (!manual(decision.key()))
                throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "回单包含生产单以外的项目");
            var batch = decision.recognizedBatch() == null ? "" : decision.recognizedBatch().trim();
            var name = decision.name() == null ? "" : decision.name().trim();
            if (name.isBlank() && decision.productId() != null) name = manualProduct(decision.productId()).code();
            if (complete && (name.isBlank() || batch.isBlank()))
                throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "请为新增原料填写编号和批号");
            var productId = decision.productId();
            if (complete && productId == null) productId = inventory.ensureProductionRawMaterial(name).id();
            var product = productId == null ? null : manualProduct(productId);
            var row = json.createObjectNode().put("key", decision.key()).put("name", product == null ? name : product.code())
                    .put("batch", "").put("recognizedBatch", batch).put("planned", BigDecimal.ZERO).put("issue", "");
            if (product != null) row.put("productId", productId.toString());
            if (decision.actual() != null) row.put("actual", decision.actual());
            rows.add(row);
        }
        return rows;
    }

    private static boolean manual(String key) {
        if (key == null || !key.startsWith("manual:")) return false;
        try { UUID.fromString(key.substring(7)); return true; }
        catch (IllegalArgumentException ignored) { return false; }
    }

    private record ManualProduct(String code) { }

    private ManualProduct manualProduct(UUID productId) {
        var actor = ActorContext.required();
        return jdbc.query("SELECT code FROM mfg.inventory_product WHERE organization_id=? AND id=? "
                        + "AND inventory_scope='PRODUCTION' AND status='ACTIVE'",
                (rs, n) -> new ManualProduct(rs.getString(1)), actor.organizationId(), productId)
                .stream().findFirst().orElseThrow(() -> new ApiException(ApiErrorCode.VALIDATION_ERROR,
                        "新增原料不是有效的生产库存项目"));
    }

    @Transactional
    public View submit(UUID uploadId, List<Decision> decisions, JsonNode outputs) {
        lock(uploadId);
        var current = get(uploadId);
        requireStatus(current, "REVIEW", "CONFIRMED");
        if (current.fileId() == null) throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "请先上传回单照片");
        validateRecognition(current);
        var rows = decisionRows(current, decisions, true);
        if (rows.isEmpty())
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "回单没有投料项目");
        outputs = calculatedOutputs(rows);
        requirePostedLines(current);
        save(uploadId, current.fileId(), current.revision(), "SUBMITTED", rows, outputs,
                current.recognition(), "SUBMITTED");
        return get(uploadId);
    }

    @Transactional
    public View reject(UUID uploadId, String reason) {
        lock(uploadId);
        var current = get(uploadId);
        requireStatus(current, "SUBMITTED");
        if (reason == null || reason.isBlank())
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "请填写驳回原因");
        changeStatus(uploadId, "REJECTED", "REJECTED: " + reason.trim());
        return get(uploadId);
    }

    @Transactional
    public View revise(UUID uploadId) {
        lock(uploadId);
        var current = get(uploadId);
        requireStatus(current, "APPROVED", "REJECTED");
        save(uploadId, current.fileId(), current.revision() + 1, "REVIEW",
                json.valueToTree(current.rows()), current.outputs(), current.recognition(), "REVISION_STARTED");
        return get(uploadId);
    }

    @Transactional
    public View approve(UUID uploadId) {
        var actor = ActorContext.required();
        lock(uploadId);
        var current = get(uploadId);
        if ("APPROVED".equals(current.status())) return current;
        requireStatus(current, "SUBMITTED");
        validateRecognition(current);
        var rows = (ArrayNode) parse(jdbc.queryForObject(
                "SELECT rows_jsonb::text FROM mfg.production_return_slip WHERE upload_id=? AND organization_id=?",
                String.class, uploadId, actor.organizationId()));
        postAdjustment(current, rows, requirePostedLines(current));
        jdbc.update("UPDATE mfg.production_return_slip SET status='APPROVED',approved_at=now(),"
                        + "approved_rows_jsonb=?,updated_at=now(),updated_by=? "
                        + "WHERE upload_id=? AND organization_id=? AND status='SUBMITTED'",
                pg(rows), actor.userId(), uploadId, actor.organizationId());
        appendAudit(uploadId, "APPROVED");
        return get(uploadId);
    }

    void postAdjustment(View current, ArrayNode rows, Map<String, UUID> baselines) {
        var uploadId = current.uploadId();
        var previous = jdbc.queryForObject("SELECT approved_rows_jsonb::text FROM mfg.production_return_slip WHERE upload_id=?",
                String.class, uploadId);
        Map<String, JsonNode> prior = new HashMap<>();
        for (var row : parse(previous)) prior.put(row.path("key").asText(), row);
        var effectiveRows = rows.deepCopy();
        for (var old : parse(previous)) {
            var key = old.path("key").asText();
            if (manual(key) && java.util.stream.StreamSupport.stream(rows.spliterator(), false)
                    .noneMatch(row -> key.equals(row.path("key").asText()))) {
                var removed = old.deepCopy();
                ((ObjectNode) removed).put("actual", BigDecimal.ZERO);
                effectiveRows.add(removed);
            }
        }
        for (var line : effectiveRows) {
            var key = line.path("key").asText();
            var baseline = baselines.get(key);
            var original = baseline == null ? null : inventory.transaction(baseline);
            var previousRow = prior.get(key);
            var previousActual = previousRow == null
                    ? original == null ? BigDecimal.ZERO : original.quantityKg()
                    : optionalAmount(previousRow.path("actual"));
            var oldBatch = previousRow == null ? original == null ? "" : original.batchNo()
                    : previousRow.path("recognizedBatch").asText("").trim();
            if (oldBatch.isBlank() && original != null) oldBatch = original.batchNo();
            if (previousRow != null && original != null && !oldBatch.equals(original.batchNo())) {
                var transferred = jdbc.queryForObject(
                        "SELECT EXISTS (SELECT 1 FROM mfg.production_return_slip_posting "
                                + "WHERE upload_id=? AND line_key=?)",
                        Boolean.class, uploadId, key + ":new");
                if (!Boolean.TRUE.equals(transferred)) oldBatch = original.batchNo();
            }
            var actual = optionalAmount(line.path("actual"));
            var batch = line.path("recognizedBatch").asText("").trim();
            var productId = original == null ? UUID.fromString(line.path("productId").asText()) : original.productId();
            if (original == null) manualProduct(productId);
            var direction = original == null ? Direction.OUTBOUND : original.direction();
            var scope = original == null ? com.jsd.aird.mfg.inventory.domain.InventoryModels.Scope.PRODUCTION : original.scope();
            var location = original == null ? "" : original.storageLocation();
            if (!oldBatch.equals(batch) && previousActual.signum() > 0)
                moveAdjustment(current, key + ":old", line.path("name").asText(), productId,
                        scope, reverse(direction), previousActual, oldBatch, location);
            var delta = oldBatch.equals(batch) ? actual.subtract(previousActual) : actual;
            if (delta.signum() != 0)
                moveAdjustment(current, oldBatch.equals(batch) ? key : key + ":new",
                        line.path("name").asText(), productId, scope,
                        delta.signum() > 0 ? direction : reverse(direction), delta.abs(), batch, location);
        }
    }

    private static Direction reverse(Direction direction) {
        return direction == Direction.OUTBOUND ? Direction.INBOUND : Direction.OUTBOUND;
    }

    private void moveAdjustment(View current, String postingKey, String name, UUID productId,
            com.jsd.aird.mfg.inventory.domain.InventoryModels.Scope scope, Direction direction,
            BigDecimal amount, String batch, String location) {
        var uploadId = current.uploadId();
        var documentNo = "PR-" + UUID.nameUUIDFromBytes((uploadId + ":" + current.revision()
                + ":" + postingKey).getBytes(java.nio.charset.StandardCharsets.UTF_8));
        var tx = inventory.move(new Movement(productId, scope, direction, "生产回单差额", amount,
                LocalDate.now(), documentNo, "PRODUCTION_RETURN_SLIP", uploadId,
                "项目=" + name + ";批号=" + batch, null, batch, location, amount, "KG"),
                "production-return:" + uploadId + ":" + current.revision() + ":" + postingKey, true);
        jdbc.update("INSERT INTO mfg.production_return_slip_posting(upload_id,revision,line_key,transaction_id) VALUES (?,?,?,?)",
                uploadId, current.revision(), postingKey, tx.id());
    }

    static boolean sameConfirmed(View current, List<Decision> decisions, JsonNode outputs) {
        if (decisions == null || decisions.size() != current.rows().size()
                || outputs == null || !outputs.equals(current.outputs())) return false;
        var byKey = new HashMap<String, Decision>();
        for (var decision : decisions) {
            if (decision.key() == null || byKey.putIfAbsent(decision.key(), decision) != null) return false;
        }
        for (var row : current.rows()) {
            var decision = byKey.get(row.key());
            if (decision == null || decision.actual() == null || row.actual() == null
                    || decision.actual().compareTo(row.actual()) != 0
                    || !java.util.Objects.equals(decision.productId(), row.productId())
                    || !java.util.Objects.equals(decision.recognizedBatch() == null ? "" : decision.recognizedBatch().trim(),
                            row.recognizedBatch())) return false;
        }
        return true;
    }

    private Map<String, UUID> requirePostedLines(View current) {
        var actor = ActorContext.required();
        var rows = jdbc.query("SELECT l.line_key,l.planned_transaction_id FROM mfg.production_return_slip_line l "
                        + "JOIN mfg.inventory_transaction t ON t.id=l.planned_transaction_id "
                        + "WHERE l.upload_id=? AND t.organization_id=? AND NOT EXISTS "
                        + "(SELECT 1 FROM mfg.inventory_transaction r WHERE r.reversal_of=t.id)",
                (rs, n) -> Map.entry(rs.getString(1), rs.getObject(2, UUID.class)),
                current.uploadId(), actor.organizationId());
        var result = new HashMap<String, UUID>();
        rows.forEach(row -> result.put(row.getKey(), row.getValue()));
        if (result.size() != current.rows().stream().filter(line -> !manual(line.key())).count()) {
            var transactionIds = jdbc.query("SELECT t.id FROM mfg.inventory_transaction t "
                            + "WHERE t.organization_id=? AND t.business_type='PRODUCTION_UPLOAD' AND t.business_id=? "
                            + "AND NOT EXISTS (SELECT 1 FROM mfg.inventory_transaction r WHERE r.reversal_of=t.id)",
                    (rs, n) -> rs.getObject(1, UUID.class), actor.organizationId(), current.uploadId());
            for (var line : current.rows()) {
                if (manual(line.key())) continue;
                if (result.containsKey(line.key())) continue;
                var candidates = transactionIds.stream().filter(id -> !result.containsValue(id))
                        .filter(id -> {
                            var tx = inventory.transaction(id);
                            return tx.productName().equalsIgnoreCase(line.name())
                                    && tx.batchNo().equals(line.batch().isBlank() ? "LEGACY" : line.batch());
                        }).toList();
                if (candidates.size() != 1) continue;
                jdbc.update("INSERT INTO mfg.production_return_slip_line(upload_id,line_key,planned_transaction_id) "
                                + "VALUES (?,?,?) ON CONFLICT (upload_id,line_key) DO NOTHING",
                        current.uploadId(), line.key(), candidates.getFirst());
                result.put(line.key(), candidates.getFirst());
            }
        }
        if (current.rows().stream().anyMatch(line -> !manual(line.key()) && !result.containsKey(line.key())))
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR,
                    "生产单投料项目缺少明确的库存过账对应关系，无法按差额调账");
        return result;
    }

    private ArrayNode plannedRows(JsonNode snapshot) {
        var rows = json.createArrayNode();
        for (var material : ProductionMaterialReader.read(snapshot))
            rows.addObject().put("key", material.key()).put("name", material.name())
                    .put("batch", material.batch()).put("planned", material.quantityKg())
                    .put("issue", "待核对");
        return rows;
    }

    static JsonNode structuredRecognitionData(InstanceDocumentRecognitionClient.Result result, int materialCount) {
        var data = result.data();
        if (data.path("document").isObject() && data.path("materials").isArray()) return data;
        var root = com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode();
        var document = root.putObject("document");
        copyRecognizedValue(document, "productName", recognizedValue(result, "document-product", "/document/productName"));
        copyRecognizedValue(document, "orderNo", recognizedValue(result, "document-order", "/document/orderNo"));
        var materials = root.putArray("materials");
        for (int i = 0; i < materialCount; i++) {
            var row = materials.addObject();
            copyRecognizedValue(row, "number", recognizedValue(result, "material-number-" + i, "/materials/" + i + "/number"));
            copyRecognizedValue(row, "name", recognizedValue(result, "material-name-" + i, "/materials/" + i + "/name"));
            copyRecognizedValue(row, "batch", recognizedValue(result, "material-batch-" + i, "/materials/" + i + "/batch"));
            copyRecognizedValue(row, "actual", recognizedValue(result, "material-" + i, "/materials/" + i + "/actual"));
        }
        var outputs = root.putArray("outputs");
        int outputCount = result.items().stream().filter(item -> "output-batch".equals(item.bindingId())
                || "output-quantity".equals(item.bindingId())).mapToInt(item -> item.recordIndex() == null
                ? 1 : item.recordIndex() + 1).max().orElse(0);
        if (outputCount == 0 && (data.has("/outputs/*/batch") || data.has("/outputs/*/quantity"))) outputCount = 1;
        for (int i = 0; i < outputCount; i++) {
            var output = outputs.addObject();
            copyRecognizedValue(output, "batch", recognizedOutput(result, "output-batch", "/outputs/*/batch", i));
            copyRecognizedValue(output, "quantity", recognizedOutput(result, "output-quantity", "/outputs/*/quantity", i));
        }
        return root;
    }

    private static JsonNode recognizedValue(InstanceDocumentRecognitionClient.Result result,
            String bindingId, String flatPath) {
        for (var item : result.items()) {
            if (bindingId.equals(item.bindingId()) && item.normalizedValue() != null
                    && !item.normalizedValue().isNull()) return item.normalizedValue();
        }
        return result.data().path(flatPath);
    }

    private static JsonNode recognizedOutput(InstanceDocumentRecognitionClient.Result result,
            String bindingId, String flatPath, int index) {
        for (var item : result.items()) {
            if (bindingId.equals(item.bindingId()) && (item.recordIndex() == null ? index == 0
                    : item.recordIndex() == index) && item.normalizedValue() != null
                    && !item.normalizedValue().isNull()) return item.normalizedValue();
        }
        return index == 0 ? result.data().path(flatPath) : com.fasterxml.jackson.databind.node.MissingNode.getInstance();
    }

    private static void copyRecognizedValue(ObjectNode target, String field, JsonNode value) {
        if (value != null && !value.isMissingNode() && !value.isNull()) target.set(field, value.deepCopy());
    }

    static String documentIssue(ProductionUploadRepository.UploadView upload, JsonNode data) {
        var document = data.path("document");
        var product = normalized(document.path("productName").asText(""));
        var order = normalized(document.path("orderNo").asText(""));
        var expectedProduct = normalized(upload.productName());
        var expectedOrder = normalized(upload.orderNo());
        if (expectedProduct.isBlank()) expectedProduct = normalized(workbookHeaderValue(upload.workbookSnapshot(), "品名"));
        if (expectedOrder.isBlank()) expectedOrder = normalized(workbookHeaderValue(upload.workbookSnapshot(), "订单号"));
        if (product.isBlank() && order.isBlank()) return "未识别到纸面品名或订单号，不能确认回单归属";
        if (!product.isBlank() && !expectedProduct.isBlank() && !product.equals(expectedProduct))
            return "回单品名与生产单不一致：" + document.path("productName").asText();
        if (!order.isBlank() && !expectedOrder.isBlank() && !order.equals(expectedOrder))
            return "回单订单号与生产单不一致：" + document.path("orderNo").asText();
        if ((!expectedProduct.isBlank() && product.isBlank()) && (!expectedOrder.isBlank() && order.isBlank()))
            return "未能核实回单品名和订单号";
        return "";
    }

    private static String workbookHeaderValue(JsonNode snapshot, String label) {
        if (snapshot == null) return "";
        for (var sheets = snapshot.path("sheets").elements(); sheets.hasNext();) {
            var cells = sheets.next().path("cellData");
            for (int row = 0; row < 20; row++) {
                for (int column = 0; column < 30; column++) {
                    var candidate = cells.path(String.valueOf(row)).path(String.valueOf(column)).path("v").asText("");
                    if (!normalized(candidate).equals(label)) continue;
                    return cells.path(String.valueOf(row)).path(String.valueOf(column + 1)).path("v").asText("");
                }
            }
        }
        return "";
    }

    static String materialIssue(String expectedName, int expectedNumber, JsonNode recognized) {
        var name = normalized(recognized.path("name").asText(""));
        var number = recognized.path("number").asText("").trim();
        if (name.isBlank() || number.isBlank()) return "原料编号或序号未识别，不能自动匹配";
        if (!name.equals(normalized(expectedName))) return "纸面原料编号与生产单不一致";
        if (!number.equals(String.valueOf(expectedNumber))) return "纸面原料序号与生产单不一致";
        return "";
    }

    private void validateRecognition(View current) {
        var data = current.recognition().path("data");
        var issue = documentIssue(published(current.uploadId()), data);
        if (!issue.isBlank()) throw new ApiException(ApiErrorCode.VALIDATION_ERROR, issue);
        for (int i = 0; i < current.rows().size(); i++) {
            var line = current.rows().get(i);
            if (manual(line.key())) continue;
            issue = materialIssue(line.name(), i + 1, data.path("materials").path(i));
            if (!issue.isBlank())
                throw new ApiException(ApiErrorCode.VALIDATION_ERROR, line.name() + "：" + issue);
        }
    }

    private static String normalized(String value) {
        return value == null ? "" : value.replaceAll("[\\s－–—‑-]", "").trim().toUpperCase(java.util.Locale.ROOT);
    }

    private ProductionUploadRepository.UploadView published(UUID id) {
        var actor = ActorContext.required();
        var upload = uploads.find(actor.organizationId(), id)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "生产单不存在"));
        if (!"PUBLISHED".equals(upload.status()))
            throw new ApiException(ApiErrorCode.REVIEW_STATE_CONFLICT, "生产单发布后才能上传实际投料回单");
        return upload;
    }

    private View view(UUID id, UUID fileId, String status, int revision, JsonNode rows,
            JsonNode outputs, JsonNode recognitionResult, JsonNode audit, java.time.Instant updatedAt,
            JsonNode approvedRows) {
        var posted = new HashMap<String, BigDecimal>();
        jdbc.query("SELECT l.line_key,t.quantity_kg FROM mfg.production_return_slip_line l "
                        + "JOIN mfg.inventory_transaction t ON t.id=l.planned_transaction_id WHERE l.upload_id=?",
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
                    posted.put(rs.getString(1), rs.getBigDecimal(2));
                }, id);
        if (posted.size() < rows.size()) {
            var actor = ActorContext.required();
            var ids = jdbc.query("SELECT t.id FROM mfg.inventory_transaction t WHERE t.organization_id=? "
                            + "AND t.business_type='PRODUCTION_UPLOAD' AND t.business_id=? "
                            + "AND NOT EXISTS (SELECT 1 FROM mfg.inventory_transaction r WHERE r.reversal_of=t.id)",
                    (rs, n) -> rs.getObject(1, UUID.class), actor.organizationId(), id);
            for (var row : rows) {
                var key = row.path("key").asText();
                if (manual(key)) continue;
                if (posted.containsKey(key)) continue;
                var matches = ids.stream().map(inventory::transaction).filter(tx ->
                        tx.productName().equalsIgnoreCase(row.path("name").asText())
                                && tx.batchNo().equals(row.path("batch").asText().isBlank()
                                ? "LEGACY" : row.path("batch").asText())).toList();
                if (matches.size() == 1) posted.put(key, matches.getFirst().quantityKg());
            }
        }
        for (var row : approvedRows) posted.put(row.path("key").asText(), optionalAmount(row.path("actual")));
        var lines = new java.util.ArrayList<Line>();
        for (var row : rows) lines.add(new Line(row.path("key").asText(), row.path("name").asText(),
                row.path("batch").asText(), row.path("recognizedBatch").asText(""),
                row.hasNonNull("productId") ? UUID.fromString(row.path("productId").asText()) : null,
                optionalAmount(row.path("planned")),
                posted.get(row.path("key").asText()),
                optionalAmount(row.path("actual")), row.path("issue").asText(""),
                row.path("source")));
        return new View(id, fileId, status, revision, List.copyOf(lines), outputs, recognitionResult, audit, updatedAt);
    }

    private BigDecimal originalQuantity(UUID transactionId) {
        return inventory.transaction(transactionId).quantityKg();
    }

    private void save(UUID uploadId, UUID fileId, int revision, String status, JsonNode rows,
            JsonNode outputs, JsonNode raw, String action) {
        var actor = ActorContext.required();
        var audit = json.createObjectNode().put("action", action).put("actorId", actor.userId().toString())
                .put("at", java.time.Instant.now().toString());
        var updated = jdbc.update("INSERT INTO mfg.production_return_slip(upload_id,organization_id,file_id,status,revision,"
                        + "rows_jsonb,outputs_jsonb,recognition_jsonb,audit_jsonb,updated_by) "
                        + "VALUES (?,?,?,?,?,?,?,?,jsonb_build_array(?::jsonb),?) "
                        + "ON CONFLICT (upload_id) DO UPDATE SET file_id=excluded.file_id,status=excluded.status,"
                        + "revision=excluded.revision,rows_jsonb=excluded.rows_jsonb,outputs_jsonb=excluded.outputs_jsonb,"
                        + "recognition_jsonb=excluded.recognition_jsonb,audit_jsonb=mfg.production_return_slip.audit_jsonb || excluded.audit_jsonb,"
                        + "updated_by=excluded.updated_by,updated_at=now() "
                        + (action.startsWith("OCR_")
                        ? "WHERE mfg.production_return_slip.status IN ('EMPTY','REVIEW','CONFIRMED','REJECTED','RECOGNIZING') "
                          + "AND mfg.production_return_slip.revision=excluded.revision"
                          + ("OCR_QUEUED".equals(action) ? "" : " AND mfg.production_return_slip.file_id=excluded.file_id")
                        : ""),
                uploadId, actor.organizationId(), fileId, status, revision, pg(rows), pg(outputs), pg(raw),
                audit.toString(), actor.userId());
        if (updated != 1) throw new ApiException(ApiErrorCode.REVIEW_STATE_CONFLICT, "回单状态已变化，请重新打开页面");
    }

    private void lock(UUID uploadId) {
        var actor = ActorContext.required();
        jdbc.query("SELECT upload_id FROM mfg.production_return_slip WHERE upload_id=? AND organization_id=? FOR UPDATE",
                (rs, n) -> rs.getObject(1, UUID.class), uploadId, actor.organizationId());
    }

    private void changeStatus(UUID uploadId, String status, String action) {
        var actor = ActorContext.required();
        jdbc.update("UPDATE mfg.production_return_slip SET status=?,updated_by=?,updated_at=now() "
                        + "WHERE upload_id=? AND organization_id=?", status, actor.userId(), uploadId, actor.organizationId());
        appendAudit(uploadId, action);
    }

    private void appendAudit(UUID uploadId, String action) {
        appendAudit(uploadId, action, null);
    }

    private void appendAudit(UUID uploadId, String action, JsonNode detail) {
        var actor = ActorContext.required();
        var event = json.createObjectNode().put("action", action).put("actorId", actor.userId().toString())
                .put("at", java.time.Instant.now().toString());
        if (detail != null) event.set("detail", detail);
        jdbc.update("UPDATE mfg.production_return_slip SET audit_jsonb=audit_jsonb || jsonb_build_array(?::jsonb) "
                + "WHERE upload_id=? AND organization_id=?", event.toString(), uploadId, actor.organizationId());
    }

    private static void requireStatus(View view, String... allowed) {
        if (!List.of(allowed).contains(view.status()))
            throw new ApiException(ApiErrorCode.REVIEW_STATE_CONFLICT, "当前回单状态不允许此操作");
    }

    ArrayNode calculatedOutputs(ArrayNode rows) {
        var outputs = json.createArrayNode();
        var total = BigDecimal.ZERO;
        for (var row : rows) {
            var actual = optionalAmount(row.path("actual"));
            if (actual == null) return outputs;
            total = total.add(actual);
        }
        if (!rows.isEmpty()) outputs.addObject().put("quantity", total);
        return outputs;
    }

    private static BigDecimal optionalAmount(JsonNode node) {
        if (node == null || node.isNull() || node.isMissingNode() || node.asText().isBlank()) return null;
        try {
            var value = new BigDecimal(node.asText().replace(",", ""));
            return value.signum() < 0 ? null : value;
        } catch (NumberFormatException exception) { return null; }
    }

    private JsonNode parse(String value) {
        try { return value == null ? json.createObjectNode() : json.readTree(value); }
        catch (Exception exception) { throw new IllegalStateException("回单数据读取失败", exception); }
    }

    private static PGobject pg(JsonNode value) {
        try {
            var result = new PGobject();
            result.setType("jsonb");
            result.setValue(value.toString());
            return result;
        } catch (Exception exception) { throw new IllegalStateException("回单数据序列化失败", exception); }
    }
}
