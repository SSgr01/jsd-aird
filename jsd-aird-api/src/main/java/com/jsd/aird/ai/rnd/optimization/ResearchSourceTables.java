package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.shared.business.BusinessViews;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import com.jsd.aird.tpl.api.TemplateDataImportFacade;
import java.io.IOException;
import java.math.BigDecimal;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

@Service
public class ResearchSourceTables {
    private static final int MAX_ROWS = 2000, MAX_COLUMNS = 100;
    private static final Pattern UNIT = Pattern.compile("^(.+?)\\s*[（(]([^（）()]+)[）)]$");
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final TemplateDataImportFacade parser;
    private final AuthorizationService authorization;

    public ResearchSourceTables(JdbcTemplate jdbc, ObjectMapper json, TemplateDataImportFacade parser,
                                AuthorizationService authorization) {
        this.jdbc = jdbc;
        this.json = json;
        this.parser = parser;
        this.authorization = authorization;
    }

    public record ManualTable(String name, List<String> headers, List<List<String>> rows) {}

    JsonNode upload(String area, MultipartFile file) throws IOException {
        require(area);
        if (file.isEmpty() || file.getSize() > 10L * 1024 * 1024) throw invalid("请选择 10 MB 以内的文件");
        var name = file.getOriginalFilename();
        if (name == null || !name.toLowerCase(Locale.ROOT).matches(".+\\.(csv|xlsx?)"))
            throw invalid("请选择 CSV、XLS 或 XLSX 文件");
        TemplateDataImportFacade.ParsedTabularFile parsed;
        try (var input = file.getInputStream()) {
            parsed = parser.parseSourceTable(input, name);
        } catch (IllegalArgumentException error) {
            throw invalid("无法读取表格，请检查文件格式和内容");
        }
        var sheet = parsed.sheets().stream().filter(item -> item.rows().stream()
                .anyMatch(row -> row.stream().anyMatch(cell -> cell != null && !cell.isBlank()))).findFirst()
                .orElseThrow(() -> invalid("表格没有可读取的数据"));
        int header = Math.max(0, sheet.suggestedHeaderRow() - 1);
        if (header >= sheet.rows().size() - 1) throw invalid("表格须包含表头和数据行");
        return save(name, "FILE", sheet.sheetName(), header + 2, sheet.rows().get(header),
                sheet.rows().subList(header + 1, sheet.rows().size()));
    }

    JsonNode manual(String area, ManualTable request) {
        require(area);
        if (request == null) throw invalid("请填写表格数据");
        return save(request.name(), "MANUAL", null, 2, request.headers(), request.rows());
    }

    Optional<JsonNode> find(UUID id) {
        var actor = ActorContext.required();
        return jdbc.query("""
                SELECT snapshot::text FROM ai.research_source_table WHERE id=? AND organization_id=? AND created_by=?
                """, (rs, index) -> read(rs.getString(1)), id, actor.organizationId(), actor.userId()).stream().findFirst();
    }

    public void verifyRow(JsonNode row) {
        var id = UUID.fromString(row.path("sourceTableId").asText());
        var actor = ActorContext.required();
        if (!id.toString().equals(row.path("versionId").asText()) || !Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM ai.research_source_table WHERE id=? AND organization_id=? AND created_by=?)
                """, Boolean.class, id, actor.organizationId(), actor.userId())))
            throw new ApiException(ApiErrorCode.NOT_FOUND, "来源数据表不存在或无权查看");
    }

    void addOptions(ObjectNode list, String keyword) {
        var actor = ActorContext.required();
        var query = keyword == null ? "" : keyword.strip().toLowerCase(Locale.ROOT);
        jdbc.query("""
                SELECT id,name,snapshot->>'rowCount' AS row_count,created_at FROM ai.research_source_table
                WHERE organization_id=? AND created_by=? AND strpos(lower(name),?)>0
                ORDER BY created_at DESC,id LIMIT 100
                """, rs -> {
            list.withArray("items").insert(0, json.createObjectNode().put("id", rs.getString("id"))
                    .put("name", rs.getString("name")).put("rowCount", rs.getInt("row_count"))
                    .put("sourceType", "RESEARCH_TABLE").put("updatedAt", rs.getTimestamp("created_at").toInstant().toString()));
        }, actor.organizationId(), actor.userId(), query);
    }

    private JsonNode save(String name, String kind, String sheet, int firstRow, List<String> headers, List<List<String>> rows) {
        if (name == null || name.isBlank() || name.length() > 240) throw invalid("请填写 240 字以内的表格名称");
        var data = project(name.strip(), kind, sheet, firstRow, headers, rows);
        var hash = BusinessViews.hash(data.toString());
        var actor = ActorContext.required();
        var id = UUID.randomUUID();
        data.put("id", id.toString()).put("sourceVersion", id.toString()).put("contentHash", hash);
        for (var row : data.path("rows")) {
            ((ObjectNode) row).put("sourceTableId", id.toString()).put("versionId", id.toString())
                    .put("sourceDatasetId", id.toString()).put("sourceDatasetName", name.strip());
        }
        jdbc.update("""
                INSERT INTO ai.research_source_table (id,organization_id,created_by,name,content_hash,snapshot)
                VALUES (?,?,?,?,?,?::jsonb) ON CONFLICT (organization_id,created_by,content_hash) DO NOTHING
                """, id, actor.organizationId(), actor.userId(), name.strip(), hash, data.toString());
        return jdbc.queryForObject("""
                SELECT snapshot::text FROM ai.research_source_table WHERE organization_id=? AND created_by=? AND content_hash=?
                """, (rs, index) -> read(rs.getString(1)), actor.organizationId(), actor.userId(), hash);
    }

    ObjectNode project(String name, String kind, String sheet, int firstRow, List<String> headers, List<List<String>> input) {
        if (headers == null || headers.size() < 2 || headers.size() > MAX_COLUMNS || input == null)
            throw invalid("表格须有 2 至 100 列");
        var data = json.createObjectNode().put("name", name).put("sourceType", "RESEARCH_TABLE").put("entryType", kind);
        if (sheet != null) data.put("sheetName", sheet);
        var rows = data.putArray("rows");
        var cols = data.putArray("columns");
        var populated = new ArrayList<List<String>>(headers.size());
        for (int index = 0; index < headers.size(); index++) populated.add(new ArrayList<>());
        var rowNumbers = new ArrayList<Integer>();
        for (int index = 0; index < input.size(); index++) {
            var cells = input.get(index);
            if (cells == null || cells.stream().allMatch(value -> value == null || value.isBlank())) continue;
            if (cells.size() > headers.size() && cells.subList(headers.size(), cells.size()).stream().anyMatch(cell -> cell != null && !cell.isBlank()))
                throw invalid("第 " + (index + firstRow) + " 行有数据缺少对应表头");
            if (rowNumbers.size() == MAX_ROWS) throw invalid("一次最多导入 2,000 行数据");
            rowNumbers.add(index + firstRow);
            for (int c = 0; c < headers.size(); c++) {
                var value = c < cells.size() ? cells.get(c) : null;
                if (value != null && value.length() > 500) throw invalid("单元格内容不能超过 500 字");
                populated.get(c).add(value == null ? "" : value.strip());
            }
        }
        if (rowNumbers.isEmpty()) throw invalid("请至少填写一行数据");
        var codes = new HashSet<String>();
        for (int i = 0; i < rowNumbers.size(); i++) {
            var label = "第 " + rowNumbers.get(i) + " 行";
            rows.addObject().put("id", "row-" + rowNumbers.get(i)).put("sourceRowNumber", rowNumbers.get(i))
                    .put("label", label).put("title", name).put("sampleKey", "row-" + rowNumbers.get(i)).putObject("values");
        }
        for (int c = 0; c < headers.size(); c++) {
            var header = headers.get(c);
            var values = populated.get(c);
            var filled = values.stream().filter(value -> !value.isEmpty()).toList();
            if ((header == null || header.isBlank()) && filled.isEmpty()) continue;
            if (header == null || header.isBlank() || header.length() > 120) throw invalid("请为每列填写有效表头");
            var matcher = UNIT.matcher(header.strip());
            boolean hasUnit = matcher.matches();
            var field = hasUnit ? matcher.group(1).strip() : header.strip();
            var unit = hasUnit ? matcher.group(2).strip() : "";
            var code = "table:" + BusinessViews.hash(Normalizer.normalize(field + "|" + unit, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT));
            if (!codes.add(code)) throw invalid("表头重复，请先区分同名字段");
            var numbers = values.stream().map(value -> decimal(value, unit)).toList();
            boolean numeric = !filled.isEmpty() && numbers.stream().filter(java.util.Objects::nonNull).count() == filled.size();
            var column = cols.addObject().put("code", code).put("name", field).put("unit", unit)
                    .put("kind", numeric ? "NUMERIC" : "CATEGORICAL").put("filledCount", filled.size());
            if (numeric && field.endsWith("用量") && "g".equals(unit)) {
                column.put("semanticType", "MATERIAL_AMOUNT").put("compositionBasis", "MASS_AMOUNT")
                        .put("mappingStatus", "UNMAPPED");
            }
            for (int i = 0; i < values.size(); i++) {
                var value = values.get(i);
                if (!value.isEmpty()) {
                    var fields = (ObjectNode) rows.get(i).path("values");
                    if (numeric) fields.put(code, numbers.get(i));
                    else fields.put(code, value);
                }
            }
        }
        if (cols.size() < 2) throw invalid("请至少填写两个表头");
        return data.put("rowCount", rows.size());
    }

    private void require(String area) {
        var actor = ActorContext.required();
        var check = switch (area) {
            case "optimization" -> new PermissionCheck(actor.organizationId(), actor.userId(),
                    "ai.experiment.optimize", "AI_EXPERIMENT_OPTIMIZATION", null, "CREATE");
            case "modeling" -> new PermissionCheck(actor.organizationId(), actor.userId(),
                    "ai.training.operate", "AI_TRAINING", null, "OPERATE");
            default -> throw invalid("未知数据使用场景");
        };
        authorization.require(check);
    }

    private static BigDecimal decimal(String value, String unit) {
        if (!unit.isEmpty() && value.endsWith(unit)) value = value.substring(0, value.length() - unit.length()).strip();
        try {
            var parsed = new BigDecimal(value);
            return Math.abs((long) parsed.scale()) <= 500 && Double.isFinite(parsed.doubleValue()) ? parsed : null;
        } catch (NumberFormatException error) {
            return null;
        }
    }

    private JsonNode read(String value) {
        try { return json.readTree(value); }
        catch (IOException error) { throw new IllegalStateException("来源表无法读取", error); }
    }

    private static ApiException invalid(String message) {
        return new ApiException(ApiErrorCode.VALIDATION_ERROR, message);
    }
}
