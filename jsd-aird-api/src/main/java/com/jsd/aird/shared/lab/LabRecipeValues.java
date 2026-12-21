package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.FormulaError;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.HashSet;
import java.util.Set;

/** The recorded recipe and the customer's total have independent meanings. */
public final class LabRecipeValues {
    public static final String INVALID = "RECIPE_VALUE_INVALID";
    public static final String TOTAL_WARNING = "RECIPE_TOTAL_UNVERIFIED";
    public static final String MESSAGE = "用量仅允许非负数字、空白或 /，请直接填写克数";

    private LabRecipeValues() {}

    public static boolean isTotal(String code) {
        return code != null && ("formula.total".equals(code) || code.endsWith(".formula.total"));
    }

    public static JsonNode input(JsonNode cell) {
        if (cell.hasNonNull("v")) return cell.path("v");
        return com.fasterxml.jackson.databind.node.TextNode.valueOf(
                cell.path("p").path("body").path("dataStream").asText("").strip());
    }

    public static boolean allowed(JsonNode value) {
        if (value == null || value.isNull() || value.isMissingNode()) return true;
        if (value.isNumber()) return Double.isFinite(value.asDouble()) && value.decimalValue().signum() >= 0;
        return value.isTextual() && (value.asText().isBlank() || value.asText().strip().equals("/"));
    }

    /** A correction typed into a form is converted to an actual numeric cell. */
    public static JsonNode correction(ObjectMapper json, String value) {
        if (value == null || value.isBlank() || value.strip().equals("/")) return json.getNodeFactory().textNode(value == null ? "" : value.strip());
        try {
            if (!value.strip().matches("[+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?")) return json.getNodeFactory().textNode(value);
            var number = new java.math.BigDecimal(value.strip());
            if (Double.isFinite(number.doubleValue())) return json.getNodeFactory().numberNode(number);
        } catch (NumberFormatException ignored) { }
        return json.getNodeFactory().textNode(value);
    }

    public static ArrayNode issues(ObjectMapper json, JsonNode sheet) {
        var issues = json.createArrayNode();
        var definition = sheet.path("custom").path(LabWorkbook.DEFINITION);
        if (!definition.has("formulaTotalRow")) return issues;
        int first = definition.path("firstSampleColumn").asInt(2);
        int end = definition.path("lastSampleColumn").asInt(first);
        int total = definition.path("formulaTotalRow").asInt();
        for (int row = definition.path("formulaStartRow").asInt(); row <= total; row++) {
            if (row > definition.path("formulaEndRow").asInt() && row != total) continue;
            int offset = row == total ? 0 : LabWorkbook.materialQuantityOffset(definition);
            int stride = definition.path("sampleColumnStride").asInt(1);
            for (int column = first + offset; column <= end + offset; column += stride) {
                var cell = sheet.path("cellData").path("" + row).path("" + column);
                var value = input(cell);
                boolean totalFormulaUnverified = row == total && cell.hasNonNull("f")
                        && "UNVERIFIED".equals(cell.at("/custom/lab/totalCalculationStatus").asText());
                boolean quantityFormulaUnverified = row != total && cell.hasNonNull("f")
                        && "UNVERIFIED".equals(cell.at("/custom/lab/quantityCalculationStatus").asText());
                if (!totalFormulaUnverified && !quantityFormulaUnverified && allowed(value)) continue;
                var issue = issues.addObject().put("code", totalFormulaUnverified ? TOTAL_WARNING : INVALID)
                        .put("severity", totalFormulaUnverified ? "WARNING" : "BLOCKER")
                        .put("sheetId", sheet.path("id").asText()).put("sheetName", sheet.path("name").asText())
                        .put("address", LabWorkbook.address(row, column))
                        .put("message", totalFormulaUnverified ? "合计公式结果待核对，请检查公式或直接填写合计" : MESSAGE);
                issue.set("rawValue", value.deepCopy());
                // The total formula remains in the workbook; duplicating long legacy
                // formulas in warning metadata makes the AI overview unnecessarily large.
                if (cell.hasNonNull("f") && !totalFormulaUnverified) issue.set("formula", cell.path("f"));
                issue.put("recipeKey", key(sheet,row,column));
            }
        }
        return issues;
    }

    public static Map<String, JsonNode> invalidValues(ObjectMapper json, JsonNode snapshot) {
        var result = new HashMap<String, JsonNode>();
        for (var sheet : LabWorkbookSheets.businessSheets(snapshot)) for (var issue : issues(json, sheet))
            if (INVALID.equals(issue.path("code").asText())) result.put(issue.path("recipeKey").asText(), issue);
        return result;
    }

    public static String key(JsonNode sheet,int row,int column) {
        var definition=sheet.path("custom").path(LabWorkbook.DEFINITION);
        int total=definition.path("formulaTotalRow").asInt();
        var cell=sheet.path("cellData").path(""+row).path(""+column);
        int sampleColumn=row==total?column:column-LabWorkbook.materialQuantityOffset(definition);
        var sample=sheet.path("columnData").path(""+sampleColumn).at("/custom/lab/sampleKey").asText(""+sampleColumn);
        var line=row==total?"total":cell.at("/custom/lab/lineId").asText(""+row);
        return sheet.path("id").asText()+":"+line+":"+sample;
    }

    static Set<String> unchangedHistoricalValues(ObjectMapper json,JsonNode snapshot,JsonNode savedModel) {
        if(savedModel==null || !savedModel.path("documentSnapshot").isObject())return Set.of();
        var previous=invalidValues(json,savedModel.path("documentSnapshot"));
        var formerlyBlocked=new HashSet<String>();
        for(var issue:savedModel.path("templateInstance").path("issues"))
            if(INVALID.equals(issue.path("code").asText()))formerlyBlocked.add(issue.path("recipeKey").asText());
        var retained=new HashSet<String>();
        invalidValues(json,snapshot).forEach((key,issue)->{
            var old=previous.get(key);
            if(!formerlyBlocked.contains(key)&&sameInvalidValue(old,issue))retained.add(key);
        });
        return retained;
    }

    public static boolean sameInvalidValue(JsonNode old,JsonNode current) {
        if(old==null || !old.path("formula").equals(current.path("formula")))return false;
        var before=old.path("rawValue");var after=current.path("rawValue");
        return before.isNumber()&&after.isNumber()?before.decimalValue().compareTo(after.decimalValue())==0:before.equals(after);
    }

    /** Compare only authored values, not calculated caches or layout metadata. */
    public static boolean sameInput(JsonNode left, JsonNode right) {
        return authored(left).equals(authored(right));
    }

    private static Map<String, JsonNode> authored(JsonNode snapshot) {
        var values = new HashMap<String, JsonNode>();
        snapshot.path("sheets").fields().forEachRemaining(sheet -> sheet.getValue().path("cellData").fields().forEachRemaining(row ->
                row.getValue().fields().forEachRemaining(column -> {
                    var cell = column.getValue();
                    var value = cell.hasNonNull("f") ? cell.path("f") : input(cell);
                    if(value.isNumber())value=com.fasterxml.jackson.databind.node.DecimalNode.valueOf(value.decimalValue().stripTrailingZeros());
                    if (!value.isTextual() || !value.asText().isBlank()) values.put(sheet.getKey() + "/" + row.getKey() + "/" + column.getKey(), value);
                })));
        return values;
    }

    /** Evaluate the customer's actual formula with Excel semantics. Never substitute the recipe subtotal. */
    public static void evaluateFormulas(JsonNode snapshot, JsonNode saved) {
        if (saved != null && saved.isObject() && sameInput(snapshot, saved)) {
            for (var sheet : LabWorkbookSheets.businessSheets(snapshot)) {
                var old = saved.path("sheets").path(sheet.path("id").asText());
                var def = sheet.path("custom").path(LabWorkbook.DEFINITION);
                if(!def.has("formulaTotalRow"))continue;
                for (int row = def.path("formulaStartRow").asInt(); row <= def.path("formulaTotalRow").asInt(); row++) {
                    int offset = row == def.path("formulaTotalRow").asInt() ? 0 : LabWorkbook.materialQuantityOffset(def);
                    for (int column = def.path("firstSampleColumn").asInt(2)+offset; column <= def.path("lastSampleColumn").asInt()+offset; column+=def.path("sampleColumnStride").asInt(1)) {
                        var cell = sheet.path("cellData").path("" + row).path("" + column);
                        var prior = old.path("cellData").path("" + row).path("" + column);
                        if (cell instanceof ObjectNode target && cell.hasNonNull("f") && cell.path("f").equals(prior.path("f"))) {
                            for (var key : List.of("v", "t")) if (prior.has(key)) target.set(key, prior.path(key).deepCopy()); else target.remove(key);
                            var meta = target.withObject("/custom/lab");
                            String status = row == def.path("formulaTotalRow").asInt() ? "totalCalculationStatus" : "quantityCalculationStatus";
                            if (prior.path("custom").path("lab").path(status).isMissingNode()) meta.remove(status);
                            else meta.set(status, prior.path("custom").path("lab").path(status));
                        }
                    }
                }
            }
            return;
        }
        var targets = new ArrayList<RecipeFormula>();
        for (var sheet : LabWorkbookSheets.businessSheets(snapshot)) {
            var def = sheet.path("custom").path(LabWorkbook.DEFINITION);
            int total = def.path("formulaTotalRow").asInt(-1);
            if (total < 0) continue;
            for (int row = def.path("formulaStartRow").asInt(); row <= total; row++) {
                int offset = row == total ? 0 : LabWorkbook.materialQuantityOffset(def);
                for (int column = def.path("firstSampleColumn").asInt(2)+offset; column <= def.path("lastSampleColumn").asInt()+offset; column+=def.path("sampleColumnStride").asInt(1)) {
                    var cell = sheet.path("cellData").path("" + row).path("" + column);
                    if (cell instanceof ObjectNode object && object.hasNonNull("f")) targets.add(new RecipeFormula(sheet.path("id").asText(), row, column, row == total, object));
                }
            }
        }
        if (targets.isEmpty()) return;
        try (var workbook = new XSSFWorkbook()) {
            var sheets = new HashMap<String, org.apache.poi.xssf.usermodel.XSSFSheet>();
            snapshot.path("sheets").fields().forEachRemaining(entry -> sheets.put(entry.getKey(), workbook.createSheet(entry.getValue().path("name").asText(entry.getKey()))));
            // Create all sheets and scalar cells before assigning formulas, including cross-sheet references.
            snapshot.path("sheets").fields().forEachRemaining(entry -> entry.getValue().path("cellData").fields().forEachRemaining(row -> {
                var target = sheets.get(entry.getKey()).createRow(Integer.parseInt(row.getKey()));
                row.getValue().fields().forEachRemaining(column -> {
                    var cell = target.createCell(Integer.parseInt(column.getKey()));
                    var value = input(column.getValue());
                    if (value.isNumber()) cell.setCellValue(value.asDouble());
                    else if (value.isBoolean()) cell.setCellValue(value.asBoolean());
                    else if (!value.asText("").isEmpty()) cell.setCellValue(value.asText());
                });
            }));
            snapshot.path("sheets").fields().forEachRemaining(entry -> entry.getValue().path("cellData").fields().forEachRemaining(row -> row.getValue().fields().forEachRemaining(column -> {
                if (!column.getValue().hasNonNull("f")) return;
                var cell = sheets.get(entry.getKey()).getRow(Integer.parseInt(row.getKey())).getCell(Integer.parseInt(column.getKey()));
                try { cell.setCellFormula(column.getValue().path("f").asText().replaceFirst("^=", "")); }
                catch (RuntimeException invalid) { cell.setCellErrorValue(FormulaError.VALUE.getCode()); }
            })));
            var evaluator = workbook.getCreationHelper().createFormulaEvaluator();
            for (var target : targets) {
                var metadata = target.cell().withObject("/custom/lab");
                String status=target.statusKey();
                try {
                    var evaluated = evaluator.evaluate(sheets.get(target.sheet()).getRow(target.row()).getCell(target.column()));
                    if (evaluated == null || evaluated.getCellType() == CellType.ERROR) {
                        metadata.put(status, "UNVERIFIED");
                        continue;
                    }
                    switch (evaluated.getCellType()) {
                        case NUMERIC -> target.cell().put("v", evaluated.getNumberValue()).put("t", 2);
                        case STRING -> target.cell().put("v", evaluated.getStringValue()).put("t", 1);
                        case BOOLEAN -> target.cell().put("v", evaluated.getBooleanValue()).put("t", 3);
                        default -> target.cell().remove("v");
                    }
                    metadata.put(status, "VALID");
                } catch (RuntimeException invalid) { metadata.put(status, "UNVERIFIED"); }
            }
        } catch (Exception unavailable) {
            for (var target : targets) target.cell().withObject("/custom/lab").put(target.statusKey(), "UNVERIFIED");
        }
    }

    private record RecipeFormula(String sheet, int row, int column, boolean total, ObjectNode cell) {
        String statusKey() { return total ? "totalCalculationStatus" : "quantityCalculationStatus"; }
    }
}
