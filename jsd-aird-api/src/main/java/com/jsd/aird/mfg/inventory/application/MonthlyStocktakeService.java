package com.jsd.aird.mfg.inventory.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.mfg.ingest.application.DocumentImagePreprocessor;
import com.jsd.aird.mfg.ingest.application.port.InstanceDocumentRecognitionClient;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Direction;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Movement;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Scope;
import com.jsd.aird.ops.application.port.FileObjectRepository;
import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClientResponseException;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class MonthlyStocktakeService {
    private static final Logger log = LoggerFactory.getLogger(MonthlyStocktakeService.class);
    private final JdbcTemplate jdbc;
    private final InventoryService inventory;
    private final FileObjectRepository files;
    private final ObjectStorage storage;
    private final DocumentImagePreprocessor preprocessor;
    private final InstanceDocumentRecognitionClient recognition;
    private final ObjectMapper json;
    private final OpsAsyncFacade async;

    public MonthlyStocktakeService(JdbcTemplate jdbc, InventoryService inventory, FileObjectRepository files,
            ObjectStorage storage, DocumentImagePreprocessor preprocessor,
            InstanceDocumentRecognitionClient recognition, ObjectMapper json, OpsAsyncFacade async) {
        this.jdbc = jdbc;
        this.inventory = inventory;
        this.files = files;
        this.storage = storage;
        this.preprocessor = preprocessor;
        this.recognition = recognition;
        this.json = json;
        this.async = async;
    }

    public record Header(UUID id, String documentNo, String month, Scope scope, String status,
                         Instant countedAt, Instant closedAt, int total, int confirmed,
                         String reviewStatus, UUID submittedBy, Instant submittedAt,
                         UUID reviewedBy, Instant reviewedAt, String reviewComment) {
        public Header(UUID id, String documentNo, String month, Scope scope, String status,
                      Instant countedAt, Instant closedAt, int total, int confirmed) {
            this(id, documentNo, month, scope, status, countedAt, closedAt, total, confirmed,
                    "DRAFT", null, null, null, null, null);
        }
    }
    public record Line(UUID id, int lineNo, UUID productId, String productCode, String productName,
                       String batchNo, String storageLocation, BigDecimal snapshotKg,
                       BigDecimal recognizedKg, String recognitionIssue, BigDecimal recognitionConfidence,
                       UUID recognizedFileId, BigDecimal actualKg, BigDecimal adjustmentKg,
                       UUID transactionId, UUID confirmedBy, Instant confirmedAt) { }
    public record Photo(UUID fileId, String status, String issue, Instant uploadedAt) { }
    public record ReviewEvent(UUID id, String action, UUID actorId, String actorName,
                              Instant occurredAt, String comment) { }
    public record Detail(Header header, List<Line> lines, List<Photo> photos, List<ReviewEvent> reviewEvents) {
        public Detail(Header header, List<Line> lines, List<Photo> photos) {
            this(header, lines, photos, List.of());
        }
    }
    public record Confirmation(int lineNo, BigDecimal actualKg) { }

    @Transactional
    public Detail create(String month, Scope scope) {
        var actor = ActorContext.required();
        if (scope == null) throw invalid("库存类型不能为空");
        YearMonth period;
        try { period = YearMonth.parse(month); }
        catch (Exception ignored) { throw invalid("月份格式应为 YYYY-MM"); }
        if (!period.equals(YearMonth.now(java.time.ZoneId.of("Asia/Shanghai"))))
            throw invalid("只能创建当前月份盘点单，避免用当前库存作为历史月份快照");
        if (Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM mfg.inventory_stocktake
                  WHERE organization_id=? AND inventory_scope=? AND status='OPEN' AND month<?)
                """, Boolean.class, actor.organizationId(), scope.name(), month)))
            throw conflict("请先完成上一期未关闭的盘点单");
        var id = UUID.randomUUID();
        var documentNo = "ST-" + period.toString().replace("-", "") + "-" + scope.name();
        try {
            jdbc.update("INSERT INTO mfg.inventory_stocktake(id,organization_id,inventory_scope,month,document_no,created_by) VALUES(?,?,?,?,?,?)",
                    id, actor.organizationId(), scope.name(), month, documentNo, actor.userId());
        } catch (DuplicateKeyException duplicate) {
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "该月份和库存类型已有盘点单");
        }
        // Holding the lot rows while taking the snapshot keeps concurrent movements from splitting the baseline.
        var lots = jdbc.query("""
                SELECT l.product_id,p.code,p.name,l.batch_no,l.storage_location,l.quantity_kg
                FROM mfg.inventory_lot_balance l JOIN mfg.inventory_product p
                  ON p.organization_id=l.organization_id AND p.id=l.product_id
                WHERE l.organization_id=? AND l.inventory_scope=? AND p.status='ACTIVE'
                ORDER BY p.code,l.batch_no,l.storage_location FOR UPDATE OF l
                """, (rs, n) -> new Object[] {rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3),
                        rs.getString(4), rs.getString(5), rs.getBigDecimal(6)}, actor.organizationId(), scope.name());
        jdbc.update("UPDATE mfg.inventory_stocktake SET counted_at=now() WHERE id=?", id);
        for (int i = 0; i < lots.size(); i++) {
            var lot = lots.get(i);
            jdbc.update("""
                    INSERT INTO mfg.inventory_stocktake_line
                    (id,stocktake_id,line_no,product_id,product_code,product_name,batch_no,storage_location,snapshot_kg)
                    VALUES(?,?,?,?,?,?,?,?,?)
                    """, UUID.randomUUID(), id, i + 1, lot[0], lot[1], lot[2], lot[3], lot[4], lot[5]);
        }
        return get(id);
    }

    public List<Header> list() {
        return jdbc.query("""
                SELECT s.*, (SELECT count(*) FROM mfg.inventory_stocktake_line l WHERE l.stocktake_id=s.id) total,
                  (SELECT count(*) FROM mfg.inventory_stocktake_line l WHERE l.stocktake_id=s.id AND l.confirmed_at IS NOT NULL) confirmed
                FROM mfg.inventory_stocktake s WHERE s.organization_id=? ORDER BY s.month DESC,s.inventory_scope
                """, (rs, n) -> header(rs), ActorContext.required().organizationId());
    }

    public Detail get(UUID id) {
        var actor = ActorContext.required();
        var headers = jdbc.query("""
                SELECT s.*, (SELECT count(*) FROM mfg.inventory_stocktake_line l WHERE l.stocktake_id=s.id) total,
                  (SELECT count(*) FROM mfg.inventory_stocktake_line l WHERE l.stocktake_id=s.id AND l.confirmed_at IS NOT NULL) confirmed
                FROM mfg.inventory_stocktake s WHERE s.organization_id=? AND s.id=?
                """, (rs, n) -> header(rs), actor.organizationId(), id);
        if (headers.isEmpty()) throw new ApiException(ApiErrorCode.NOT_FOUND, "盘点单不存在");
        var lines = jdbc.query("""
                SELECT l.* FROM mfg.inventory_stocktake_line l
                JOIN mfg.inventory_stocktake s ON s.id=l.stocktake_id
                WHERE s.organization_id=? AND s.id=? ORDER BY l.line_no
                """, (rs, n) -> new Line(rs.getObject("id", UUID.class), rs.getInt("line_no"),
                rs.getObject("product_id", UUID.class), rs.getString("product_code"), rs.getString("product_name"),
                rs.getString("batch_no"), rs.getString("storage_location"), rs.getBigDecimal("snapshot_kg"),
                rs.getBigDecimal("recognized_kg"), rs.getString("recognition_issue"),
                rs.getBigDecimal("recognition_confidence"), rs.getObject("recognized_file_id", UUID.class),
                rs.getBigDecimal("actual_kg"), rs.getBigDecimal("adjustment_kg"),
                rs.getObject("transaction_id", UUID.class), rs.getObject("confirmed_by", UUID.class),
                rs.getTimestamp("confirmed_at") == null ? null : rs.getTimestamp("confirmed_at").toInstant()),
                actor.organizationId(), id);
        var photos = jdbc.query("SELECT file_id,status,issue,uploaded_at FROM mfg.inventory_stocktake_photo WHERE stocktake_id=? ORDER BY uploaded_at",
                (rs, n) -> new Photo(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3),
                        rs.getTimestamp(4).toInstant()), id);
        var reviewEvents = jdbc.query("""
                SELECT e.id,e.action,e.actor_id,COALESCE(u.display_name,u.username,'未知用户'),
                  e.occurred_at,e.comment FROM mfg.inventory_stocktake_review_event e
                LEFT JOIN iam.app_user u ON u.id=e.actor_id
                WHERE e.stocktake_id=? ORDER BY e.occurred_at,e.id
                """, (rs, n) -> new ReviewEvent(rs.getObject(1, UUID.class), rs.getString(2),
                rs.getObject(3, UUID.class), rs.getString(4), rs.getTimestamp(5).toInstant(), rs.getString(6)), id);
        return new Detail(headers.getFirst(), lines, photos, reviewEvents);
    }

    public Detail recognize(UUID id, UUID fileId) {
        var actor = ActorContext.required();
        var detail = get(id);
        if (!"OPEN".equals(detail.header().status())) throw conflict("盘点单已关闭");
        if (!editable(detail.header())) throw conflict("盘点单已提交审核，暂不可上传照片");
        if (detail.header().confirmed() >= detail.header().total()) throw conflict("盘点行已全部确认，不能重新识别");
        var file = files.find(actor.organizationId(), fileId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "照片不存在"));
        if (file.contentType() == null || !file.contentType().startsWith("image/")) throw invalid("仅支持图片文件");
        jdbc.update("""
                INSERT INTO mfg.inventory_stocktake_photo(stocktake_id,file_id,status,issue) VALUES(?,?,'PENDING',NULL)
                ON CONFLICT(stocktake_id,file_id) DO UPDATE SET status='PENDING',issue=NULL,uploaded_at=now()
                """, id, fileId);
        files.activate(fileId);
        var payload = json.createObjectNode().put("organizationId", actor.organizationId().toString())
                .put("actorId", actor.userId().toString()).put("stocktakeId", id.toString())
                .put("fileId", fileId.toString());
        try {
            async.enqueue(actor.organizationId(), "INVENTORY_STOCKTAKE_OCR", payload,
                    "stocktake-ocr:" + id + ":" + fileId + ":" + UUID.randomUUID(), 50);
        } catch (RuntimeException failure) {
            failRecognition(id, fileId);
            throw failure;
        }
        return get(id);
    }

    public Detail processRecognition(UUID id, UUID fileId) {
        var actor = ActorContext.required();
        var detail = get(id);
        var file = files.find(actor.organizationId(), fileId)
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "照片不存在"));
        if (detail.photos().stream().noneMatch(photo -> photo.fileId().equals(fileId) && "PENDING".equals(photo.status())))
            return detail;
        if (!editable(detail.header())) {
            jdbc.update("UPDATE mfg.inventory_stocktake_photo SET status='FAILED',issue=? WHERE stocktake_id=? AND file_id=? AND status='PENDING'",
                    "盘点单已提交审核，识别结果未应用", id, fileId);
            return get(id);
        }
        if (detail.header().confirmed() >= detail.header().total()) {
            jdbc.update("UPDATE mfg.inventory_stocktake_photo SET status='FAILED',issue=? WHERE stocktake_id=? AND file_id=? AND status='PENDING'",
                    "盘点行已全部确认，识别结果未应用", id, fileId);
            return get(id);
        }
        try {
            if (!recognition.isConfigured()) throw new IllegalStateException("图片识别服务尚未配置");
            byte[] bytes;
            try (var stored = storage.get(file.objectKey())) { bytes = stored.stream().readAllBytes(); }
            var processed = preprocessor.process(bytes, file.contentType());
            var schema = json.createObjectNode().put("documentType", "月度库存盘点表")
                    .put("dataOnly", true)
                    .put("sourceLocatorOptional", true)
                    .put("instruction", "只读取纸面月份、库存类型，以及实盘数量 KG 列有清晰填写内容的行号和数字。数字可以是手写或电子填写。月份规范为 YYYY-MM。空白行不要输出；不得从相邻的账面数量列复制，不得猜测。返回紧凑 JSON，不要输出其他列。");
            var mapping = json.createArrayNode();
            mapping.addObject().put("bindingId", "month").put("fieldCode", "COUNT_MONTH")
                    .put("label", "纸面月份 YYYY-MM").put("dataPath", "/month");
            mapping.addObject().put("bindingId", "scope").put("fieldCode", "INVENTORY_SCOPE")
                    .put("label", "纸面库存类型（研发或生产）").put("dataPath", "/scope");
            mapping.addObject().put("bindingId", "line-no").put("fieldCode", "LINE_NO")
                    .put("label", "印刷行号").put("dataPath", "/rows/*/lineNo");
            mapping.addObject().put("bindingId", "actual-kg").put("fieldCode", "ACTUAL_KG")
                    .put("label", "同一行实盘数量 KG（手写或电子填写）").put("dataPath", "/rows/*/actualKg");
            var result = recognition.recognize(schema, mapping,
                    List.of(new InstanceDocumentRecognitionClient.ImageSource(processed.contentType(), processed.content())));
            var data = result.data();
            var latest = get(id).header();
            if (!editable(latest) || latest.confirmed() >= latest.total()) {
                jdbc.update("UPDATE mfg.inventory_stocktake_photo SET status='FAILED',issue=? WHERE stocktake_id=? AND file_id=? AND status='PENDING'",
                        "盘点行已全部确认或已提交审核，识别结果未应用", id, fileId);
                return get(id);
            }
            var issue = !detail.header().month().replace("-", "").equals(field(data, "month", "/month").asText().replaceAll("[^0-9]", ""))
                    || !scopeMatches(detail.header().scope(), field(data, "scope", "/scope").asText())
                    ? "月份或库存类型不匹配" : null;
            var exceptions = new ArrayList<String>();
            if (issue != null) exceptions.add(issue);
            var counts = new HashMap<Integer, Integer>();
            var rows = field(data, "rows", "/rows");
            if (rows.isArray()) for (var row : rows)
                counts.merge(field(row, "lineNo", "/rows/*/lineNo").asInt(-1), 1, Integer::sum);
            var known = new HashMap<Integer, Line>();
            detail.lines().forEach(line -> known.put(line.lineNo(), line));
            var excelFileIds = new java.util.HashSet<>(jdbc.query(
                    "SELECT file_id FROM mfg.inventory_stocktake_import WHERE stocktake_id=?",
                    (rs, ignored) -> rs.getObject(1, UUID.class), id));
            var accepted = 0;
            if (rows.isArray() && issue == null) for (var row : rows) {
                int number = field(row, "lineNo", "/rows/*/lineNo").asInt(-1);
                var line = known.get(number);
                if (line == null) { exceptions.add("未知行号 " + number); continue; }
                if (line.confirmedAt() != null) continue;
                if (excelFileIds.contains(line.recognizedFileId())) continue;
                var actualItems = result.items().stream().filter(item -> "ACTUAL_KG".equals(item.fieldCode())
                        && item.recordIndex() != null && item.recordIndex() >= 0 && item.recordIndex() < rows.size()
                        && field(rows.get(item.recordIndex()), "lineNo", "/rows/*/lineNo").asInt(-1) == number).toList();
                var value = decimal(field(row, "actualKg", "/rows/*/actualKg"));
                var rowIssue = counts.getOrDefault(number, 0) > 1 ? "重复识别行号" : value == null ? "数量空白或无法辨认" : null;
                if (actualItems.size() > 1) {
                    value = null;
                    rowIssue = "实盘数量识别结果重复";
                }
                if (value != null && (value.signum() < 0 || value.scale() > 6)) { value = null; rowIssue = "数量格式无效"; }
                if (line.recognizedFileId() != null && !fileId.equals(line.recognizedFileId())) {
                    value = null; rowIssue = "多张照片重复识别此行";
                }
                double confidence = actualItems.stream()
                        .mapToDouble(InstanceDocumentRecognitionClient.ValueItem::confidence).min()
                        .orElseGet(() -> field(row, "confidence", "/rows/*/confidence").asDouble(0));
                confidence = Math.max(0, Math.min(1, confidence));
                if (value != null) accepted++;
                jdbc.update("""
                        UPDATE mfg.inventory_stocktake_line SET
                          recognized_kg=CASE WHEN recognized_file_id IS NOT NULL AND recognized_file_id<>? THEN NULL ELSE ? END,
                          recognition_issue=CASE WHEN recognized_file_id IS NOT NULL AND recognized_file_id<>?
                            THEN '多张照片重复识别此行' ELSE ? END,
                          recognition_confidence=?,recognized_file_id=?
                        WHERE id=? AND confirmed_at IS NULL
                          AND EXISTS (SELECT 1 FROM mfg.inventory_stocktake s WHERE s.id=stocktake_id
                            AND s.status='OPEN' AND s.review_status IN ('DRAFT','REJECTED')
                            AND EXISTS (SELECT 1 FROM mfg.inventory_stocktake_line pending
                              WHERE pending.stocktake_id=s.id AND pending.confirmed_at IS NULL))
                        """, fileId, value, fileId, rowIssue, confidence, fileId, line.id());
            }
            if (accepted == 0 && issue == null) exceptions.add("未识别到可用的实盘数量，请检查实盘列或逐行人工核对");
            var raw = json.createObjectNode();
            raw.set("data", data);
            raw.set("items", json.valueToTree(result.items()));
            jdbc.update("UPDATE mfg.inventory_stocktake_photo SET status='DONE',issue=?,recognition_jsonb=?::jsonb WHERE stocktake_id=? AND file_id=?",
                    exceptions.isEmpty() ? null : String.join("; ", exceptions), raw.toString(), id, fileId);
        } catch (Exception failure) {
            log.warn("月度盘点照片识别失败 stocktakeId={} fileId={}", id, fileId, failure);
            jdbc.update("UPDATE mfg.inventory_stocktake_photo SET status='FAILED',issue=? WHERE stocktake_id=? AND file_id=? AND status='PENDING'",
                    recognitionFailureMessage(failure), id, fileId);
        }
        return get(id);
    }

    public void failRecognition(UUID id, UUID fileId) {
        jdbc.update("UPDATE mfg.inventory_stocktake_photo SET status='FAILED',issue=? WHERE stocktake_id=? AND file_id=? AND status='PENDING'",
                "照片识别任务失败，请重试或人工核对", id, fileId);
    }

    static String recognitionFailureMessage(Exception failure) {
        if (failure instanceof ResourceAccessException) return "识别服务连接或读取超时，请分段拍照后重试";
        if (failure instanceof RestClientResponseException response) {
            if (response.getStatusCode().value() == 429) return "识别服务繁忙，请稍后重试";
            return "识别服务返回错误（HTTP " + response.getStatusCode().value() + "），请稍后重试";
        }
        if (failure instanceof IllegalArgumentException && failure.getMessage() != null
                && failure.getMessage().contains("INSTANCE_VALUE_EXTRACTION"))
            return "识别结果格式错误，请分段拍照后重试";
        if (failure instanceof IllegalStateException && "图片识别服务尚未配置".equals(failure.getMessage()))
            return failure.getMessage();
        return "照片识别处理失败，请稍后重试或人工核对";
    }

    @Transactional
    public Detail confirm(UUID id, int lineNo, BigDecimal actualKg) {
        var header = lockHeader(id);
        if (!"OPEN".equals(header.status())) throw conflict("盘点单已关闭");
        if (!editable(header)) throw conflict("盘点单已提交审核，暂不可修改实盘数");
        confirmLine(header, lineNo, actualKg);
        return get(id);
    }

    @Transactional
    public Detail confirmAll(UUID id, List<Confirmation> lines) {
        if (lines == null || lines.isEmpty()) throw invalid("没有可确认的盘点行");
        if (lines.size() > 10000) throw invalid("一次最多确认 10000 行");
        var header = lockHeader(id);
        if (!"OPEN".equals(header.status())) throw conflict("盘点单已关闭");
        if (!editable(header)) throw conflict("盘点单已提交审核，暂不可修改实盘数");
        var seen = new java.util.HashSet<Integer>();
        for (var line : lines) {
            if (line == null || !seen.add(line.lineNo())) throw invalid("确认行号重复或无效");
            validateActualKg(line.actualKg());
        }
        for (var line : lines) confirmLine(header, line.lineNo(), line.actualKg());
        return get(id);
    }

    private void confirmLine(Header header, int lineNo, BigDecimal actualKg) {
        validateActualKg(actualKg);
        var actor = ActorContext.required();
        var rows = jdbc.query("SELECT id,product_id,batch_no,storage_location,snapshot_kg,confirmed_at FROM mfg.inventory_stocktake_line WHERE stocktake_id=? AND line_no=? FOR UPDATE",
                (rs, n) -> new Object[] {rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                        rs.getString(3), rs.getString(4), rs.getBigDecimal(5), rs.getTimestamp(6)}, header.id(), lineNo);
        if (rows.isEmpty()) throw new ApiException(ApiErrorCode.NOT_FOUND, "盘点行不存在");
        var row = rows.getFirst();
        if (row[5] != null) throw conflict("该行已经确认");
        var difference = actualKg.subtract((BigDecimal) row[4]);
        var lineId = (UUID) row[0];
        var transactionId = moveDifference(header, lineId, lineNo, (UUID) row[1],
                (String) row[2], (String) row[3], difference);
        jdbc.update("""
                UPDATE mfg.inventory_stocktake_line SET actual_kg=?,adjustment_kg=?,transaction_id=?,confirmed_by=?,confirmed_at=now()
                WHERE id=? AND confirmed_at IS NULL
                """, actualKg, difference, transactionId, actor.userId(), lineId);
    }

    private UUID moveDifference(Header header, UUID lineId, int lineNo, UUID productId,
                                String batchNo, String storageLocation, BigDecimal difference) {
        if (difference.signum() == 0) return null;
        var movement = new Movement(productId, header.scope(),
                difference.signum() > 0 ? Direction.INBOUND : Direction.OUTBOUND,
                "STOCKTAKE", difference.abs(), java.time.LocalDate.now(java.time.ZoneId.of("Asia/Shanghai")),
                header.documentNo() + "-" + lineNo, "STOCKTAKE", lineId,
                "月度盘点差额", null, batchNo, storageLocation, difference.abs(), "KG");
        return inventory.move(movement, "STOCKTAKE:" + lineId, true).id();
    }

    private static void validateActualKg(BigDecimal actualKg) {
        if (actualKg == null || actualKg.signum() < 0 || actualKg.scale() > 6)
            throw invalid("实盘数量必须是非负数，最多六位小数");
    }

    @Transactional
    public Detail submitReview(UUID id) {
        var header = lockHeader(id);
        if (!"OPEN".equals(header.status()) || !editable(header)) throw conflict("盘点单当前不可提交审核");
        if (header.confirmed() != header.total()) throw conflict("请先确认全部盘点行");
        var actor = ActorContext.required();
        appendReviewEvent(id, "SUBMITTED", null);
        jdbc.update("""
                UPDATE mfg.inventory_stocktake SET review_status='SUBMITTED',submitted_by=?,submitted_at=now(),
                  reviewed_by=NULL,reviewed_at=NULL,review_comment=NULL WHERE id=?
                """, actor.userId(), id);
        return get(id);
    }

    @Transactional
    public Detail approveReview(UUID id) {
        var header = lockHeader(id);
        if ("APPROVED".equals(header.reviewStatus())) return get(id);
        requireReviewer(header);
        var detail = get(id);
        if (detail.lines().size() != header.total() || detail.lines().stream().anyMatch(line -> line.confirmedAt() == null || line.actualKg() == null))
            throw conflict("仍有未确认的盘点行");
        for (var line : detail.lines()) {
            if (line.adjustmentKg() != null) continue;
            var difference = line.actualKg().subtract(line.snapshotKg());
            UUID transactionId = moveDifference(header, line.id(), line.lineNo(), line.productId(),
                    line.batchNo(), line.storageLocation(), difference);
            jdbc.update("UPDATE mfg.inventory_stocktake_line SET adjustment_kg=?,transaction_id=? WHERE id=? AND adjustment_kg IS NULL",
                    difference, transactionId, line.id());
        }
        appendReviewEvent(id, "APPROVED", null);
        jdbc.update("""
                UPDATE mfg.inventory_stocktake SET review_status='APPROVED',reviewed_by=?,reviewed_at=now(),review_comment=NULL
                WHERE id=? AND review_status='SUBMITTED'
                """, ActorContext.required().userId(), id);
        return get(id);
    }

    @Transactional
    public Detail rejectReview(UUID id, String reason) {
        var header = lockHeader(id);
        requireReviewer(header);
        if (reason == null || reason.isBlank() || reason.trim().length() > 1000)
            throw invalid("请填写不超过 1000 字的驳回原因");
        appendReviewEvent(id, "REJECTED", reason.trim());
        jdbc.update("""
                UPDATE mfg.inventory_stocktake_line SET actual_kg=NULL,confirmed_by=NULL,confirmed_at=NULL
                WHERE stocktake_id=? AND adjustment_kg IS NULL
                """, id);
        jdbc.update("""
                UPDATE mfg.inventory_stocktake SET review_status='REJECTED',reviewed_by=?,reviewed_at=now(),review_comment=?
                WHERE id=? AND review_status='SUBMITTED'
                """, ActorContext.required().userId(), reason.trim(), id);
        return get(id);
    }

    private void requireReviewer(Header header) {
        if (!"OPEN".equals(header.status()) || !"SUBMITTED".equals(header.reviewStatus()))
            throw conflict("盘点单当前不在待审核状态");
    }

    private void appendReviewEvent(UUID id, String action, String comment) {
        var lines = get(id).lines();
        var snapshot = json.createArrayNode();
        for (var line : lines) {
            var item = snapshot.addObject().put("lineNo", line.lineNo()).put("productCode", line.productCode())
                    .put("batchNo", line.batchNo()).put("storageLocation", line.storageLocation())
                    .put("snapshotKg", line.snapshotKg());
            if (line.actualKg() != null) item.put("actualKg", line.actualKg());
            if (line.adjustmentKg() != null) item.put("adjustmentKg", line.adjustmentKg());
            if (line.transactionId() != null) item.put("transactionId", line.transactionId().toString());
            if (line.confirmedBy() != null) item.put("confirmedBy", line.confirmedBy().toString());
            if (line.confirmedAt() != null) item.put("confirmedAt", line.confirmedAt().toString());
        }
        jdbc.update("""
                INSERT INTO mfg.inventory_stocktake_review_event
                  (id,stocktake_id,action,actor_id,comment,lines_jsonb)
                VALUES(?,?,?,?,?,?::jsonb)
                """, UUID.randomUUID(), id, action, ActorContext.required().userId(), comment,
                snapshot.toString());
    }

    @Transactional
    public Detail close(UUID id) {
        var header = lockHeader(id);
        if (!"OPEN".equals(header.status())) throw conflict("盘点单已关闭");
        if (!"APPROVED".equals(header.reviewStatus())) throw conflict("盘点单须审核通过后才能关单");
        if (header.confirmed() != header.total()) throw conflict("仍有未确认的盘点行");
        jdbc.update("UPDATE mfg.inventory_stocktake SET status='CLOSED',closed_at=now() WHERE id=?", id);
        return get(id);
    }

    private Header lockHeader(UUID id) {
        var found = jdbc.query("""
                SELECT s.*, (SELECT count(*) FROM mfg.inventory_stocktake_line l WHERE l.stocktake_id=s.id) total,
                  (SELECT count(*) FROM mfg.inventory_stocktake_line l WHERE l.stocktake_id=s.id AND l.confirmed_at IS NOT NULL) confirmed
                FROM mfg.inventory_stocktake s WHERE s.organization_id=? AND s.id=? FOR UPDATE OF s
                """, (rs, n) -> header(rs), ActorContext.required().organizationId(), id);
        if (found.isEmpty()) throw new ApiException(ApiErrorCode.NOT_FOUND, "盘点单不存在");
        return found.getFirst();
    }

    private static Header header(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Header(rs.getObject("id", UUID.class), rs.getString("document_no"), rs.getString("month"),
                Scope.valueOf(rs.getString("inventory_scope")), rs.getString("status"),
                rs.getTimestamp("counted_at").toInstant(),
                rs.getTimestamp("closed_at") == null ? null : rs.getTimestamp("closed_at").toInstant(),
                rs.getInt("total"), rs.getInt("confirmed"),
                rs.getString("review_status") == null ? "DRAFT" : rs.getString("review_status"),
                rs.getObject("submitted_by", UUID.class),
                rs.getTimestamp("submitted_at") == null ? null : rs.getTimestamp("submitted_at").toInstant(),
                rs.getObject("reviewed_by", UUID.class),
                rs.getTimestamp("reviewed_at") == null ? null : rs.getTimestamp("reviewed_at").toInstant(),
                rs.getString("review_comment"));
    }
    private static boolean editable(Header header) {
        return "DRAFT".equals(header.reviewStatus()) || "REJECTED".equals(header.reviewStatus());
    }

    private static BigDecimal decimal(JsonNode value) {
        if (value == null || value.isNull() || value.asText().isBlank()) return null;
        try { return new BigDecimal(value.asText().trim()).stripTrailingZeros(); }
        catch (NumberFormatException ignored) { return null; }
    }
    static JsonNode field(JsonNode object, String name, String mappingPath) {
        var value = object.path(name);
        return value.isMissingNode() ? object.path(mappingPath) : value;
    }
    private static boolean scopeMatches(Scope scope, String value) {
        var normalized = value == null ? "" : value.trim().toUpperCase(java.util.Locale.ROOT);
        return scope == Scope.RND ? normalized.contains("研发") || normalized.equals("RND")
                : normalized.contains("生产") || normalized.equals("PRODUCTION");
    }
    private static ApiException invalid(String message) { return new ApiException(ApiErrorCode.VALIDATION_ERROR, message); }
    private static ApiException conflict(String message) { return new ApiException(ApiErrorCode.RESOURCE_CONFLICT, message); }
}
