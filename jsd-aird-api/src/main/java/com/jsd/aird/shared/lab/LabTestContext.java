package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.text.Normalizer;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/** Common context columns in the revised test workbook. Row and column indexes are zero-based. */
public final class LabTestContext {
    public static final int FIRST_SAMPLE = 4;
    private static final int LABEL = 1;
    private static final int SUBSTRATE = 2;
    private static final int CONDITION = 3;
    private static final Pattern UNIT_SUFFIX = Pattern.compile("\\s*[（(][^()（）]*[）)]$");
    private static final Pattern QUV_CYCLE = Pattern.compile("(10|30|50|100|150|200|250|300)次");
    private static final Map<String, String> FILM_FAMILIES = Map.ofEntries(
            Map.entry("光泽", "optical.gloss20"), Map.entry("硬度", "hardness.1000g"),
            Map.entry("附着力", "adhesion.pc"), Map.entry("水煮后附着力", "adhesion.afterBoiling.pc"),
            Map.entry("钢丝绒耐磨", "abrasion.steel300g1cm"), Map.entry("抗刮伤", "scratch.nail"),
            Map.entry("quv后δe", "quv.10.deltaE"), Map.entry("quv后uva", "quv.10.uva"),
            Map.entry("quv后uvb", "quv.10.uvb"), Map.entry("quv后uvc", "quv.10.uvc"),
            Map.entry("quv后uvv", "quv.10.uvv"), Map.entry("quv后雾度", "quv.10.haze"));

    private LabTestContext() {}

    public static boolean hasLayout(JsonNode sheet) {
        for (var row : sheet.path("cellData").properties()) {
            int index = Integer.parseInt(row.getKey());
            if (isHeader(sheet, index)) return true;
        }
        return false;
    }

    static boolean isHeader(JsonNode sheet, int row) {
        String label = LabWorkbook.value(sheet, row, LABEL);
        String context = LabWorkbook.value(sheet, row, SUBSTRATE);
        return "测试项目".equals(label) && "测试条件".equals(context)
                || "指标".equals(label) && ("素材".equals(context) || "测试基材／厚度".equals(context))
                && ("条件".equals(LabWorkbook.value(sheet, row, CONDITION))
                || "测试条件".equals(LabWorkbook.value(sheet, row, CONDITION)));
    }

    public static boolean isSampleHeader(JsonNode sheet, int row, int column) {
        var definition = sheet.at("/custom/labTemplate");
        return definition.path("testContextColumns").asBoolean() && column >= FIRST_SAMPLE
                && column <= definition.path("lastSampleColumn").asInt()
                && isHeader(sheet, row);
    }

    static int labelRow(JsonNode sheet, int row) {
        if (!LabWorkbook.value(sheet, row, LABEL).isBlank()) return row;
        for (var merge : sheet.path("mergeData")) {
            if (merge.path("startColumn").asInt() == LABEL && merge.path("endColumn").asInt() <= CONDITION
                    && merge.path("startRow").asInt() < row && merge.path("endRow").asInt() >= row)
                return merge.path("startRow").asInt();
        }
        return row;
    }

    static String substrate(JsonNode sheet, int row, String group) {
        return "film".equals(group) ? contextValue(sheet, row, SUBSTRATE) : "";
    }

    static String condition(JsonNode sheet, int row, String group) {
        return contextValue(sheet, row, "resin".equals(group) ? SUBSTRATE : CONDITION);
    }

    private static String contextValue(JsonNode sheet, int row, int column) {
        for (var merge : sheet.path("mergeData")) {
            int firstRow = merge.path("startRow").asInt();
            int firstColumn = merge.path("startColumn").asInt();
            if (firstRow <= row && row <= merge.path("endRow").asInt()
                    && firstColumn <= column && column <= merge.path("endColumn").asInt()) {
                return firstColumn == column ? LabWorkbook.value(sheet, firstRow, column).strip() : "";
            }
        }
        return LabWorkbook.value(sheet, row, column).strip();
    }

    static boolean measurement(String group) {
        return "film".equals(group) || "resin".equals(group);
    }

    static void bind(ObjectNode sheet, int row, String group, ObjectNode definition, Map<String,Integer> ordinals) {
        int labelRow = labelRow(sheet, row);
        String title = LabWorkbook.value(sheet, labelRow, LABEL);
        if (title.isBlank() || title.startsWith("同一行按") || title.startsWith("水煮条件示例")) return;
        var fields = definition.withObject("/fields");
        var standards = definition.path("legacyTestFields");
        if (!standards.isObject()) standards = fields;
        String material = substrate(sheet, row, group), setup = condition(sheet, row, group);
        String family = "film".equals(group) ? representative(title)
                : normalize(title).equals("比重,(g/ml)") ? "resin.density" : "";
        var exact = standards.valueStream().filter(field -> group.equals(field.path("groupId").asText())
                && normalize(title).equals(normalize(field.path("label").asText()))).findFirst().orElse(null);
        var standard = exact != null ? exact : standards.path(family);
        String identity = group + ":" + normalize(title);
        int ordinal = ordinals.merge(identity, 1, Integer::sum);
        String standardCode = standard.path("fieldCode").asText();
        boolean direct = exact != null && ordinal == 1;
        String code = direct ? standardCode : (standardCode.isBlank() ? "LOCAL_" : "context.")
                + LabWorkbook.id("test-context", identity + ":" + ordinal).replace("-", "");
        var previous = fields.path(code);
        ObjectNode field;
        if (previous instanceof ObjectNode existing) field = existing;
        else if (standard instanceof ObjectNode known) field = known.deepCopy();
        else field = fields.objectNode().put("valueType", "string").put("resultKind", "TEXT")
                .put("unit", "").put("local", true).put("confirmed", false).put("trainingEligible", false);
        field.put("fieldCode", code).put("label", title).put("groupId", group).put("scope", "SAMPLE")
                .put("domain", "TEST").put("semantic", "VALUE").put("row", row).put("column", FIRST_SAMPLE);
        field.remove("legacyMetricLabel");
        String legacy = legacyCode(family, material, setup);
        if(legacy.isBlank() && material.isBlank() && setup.isBlank()
                && (family.startsWith("boiling.contact") || family.equals("abrasion.taberHaze") || family.equals("resin.density")))
            legacy = family;
        if (!legacy.isBlank() && standards.path(legacy).hasNonNull("label"))
            field.set("legacyMetricLabel", standards.path(legacy).get("label"));
        fields.set(code, field);
        LabWorkbook.cell(sheet, row, LABEL).withObject("/custom/lab").put("role", "LABEL").put("fieldCode", code);
    }

    static String representative(String title) {
        String normalized = normalize(title);
        if (normalized.startsWith("钢丝绒耐磨")) return "abrasion.steel300g1cm";
        if (normalized.startsWith("taber耐磨雾度/变化")) return "abrasion.taberHaze";
        if (normalized.startsWith("橡皮擦耐磨")) return "abrasion.eraser";
        if (normalized.startsWith("水煮后水接触角")) return "boiling.contactWater";
        if (normalized.startsWith("水煮后正十六烷接触角")) return "boiling.contactHexadecane";
        if (normalized.startsWith("水煮后二碘甲烷接触角")) return "boiling.contactDiiodomethane";
        if (normalized.startsWith("quv后") && normalized.endsWith("雾度")) return "quv.10.haze";
        return FILM_FAMILIES.getOrDefault(normalize(UNIT_SUFFIX.matcher(title).replaceFirst("")), "");
    }

    /** Return an old code only when the old label already establishes the stated context. */
    static String legacyCode(String representative, String substrate, String condition) {
        String material = normalize(substrate), setup = normalize(condition);
        if (representative.equals("optical.gloss20") && material.isEmpty() && setup.matches("(?:20|60|85)°"))
            return "optical.gloss" + setup.substring(0, 2);
        if (representative.equals("hardness.1000g") && material.isEmpty()) return switch (setup) {
            case "1kg", "1000g" -> "hardness.1000g";
            case "750g" -> "hardness.750g";
            case "500g" -> "hardness.500g";
            default -> "";
        };
        if (representative.equals("adhesion.pc") && setup.isEmpty()) return switch (material) {
            case "pc", "pet", "abs", "pmma", "pp", "tpu", "pvc" -> "adhesion." + material;
            case "abs/pc" -> "adhesion.abs_pc";
            case "玻璃" -> "adhesion.glass";
            case "马口铁" -> "adhesion.tinplate";
            case "铝片" -> "adhesion.aluminum";
            case "不锈钢" -> "adhesion.steel";
            case "尼龙" -> "adhesion.nylon";
            default -> "";
        };
        if (representative.equals("adhesion.afterBoiling.pc") && setup.isEmpty()
                && material.matches("pc|pet|pmma")) return "adhesion.afterBoiling." + material;
        if (representative.equals("abrasion.steel300g1cm") && material.isEmpty()) {
            var test = Pattern.compile("(300g|500g|1kg|1000g)[/、,]([12])(?:cm)?[×x]\\2cm").matcher(setup);
            if (test.matches()) return "abrasion.steel" + (test.group(1).equals("1kg") ? "1000g" : test.group(1)) + test.group(2) + "cm";
        }
        if (representative.startsWith("quv.10.") && material.isEmpty()) {
            var cycle = QUV_CYCLE.matcher(setup);
            if (cycle.matches()) return "quv." + cycle.group(1) + representative.substring("quv.10".length());
        }
        return "";
    }

    public static String normalize(String text) {
        return Normalizer.normalize(text, Normalizer.Form.NFKC).replaceAll("[\\s　]+", "").toLowerCase(Locale.ROOT);
    }

    static void attach(ObjectNode result, JsonNode field, JsonNode sheet, int row) {
        String group = field.path("groupId").asText();
        String substrate = substrate(sheet, row, group), condition = condition(sheet, row, group);
        result.put("substrate", substrate).put("testCondition", condition).put("testContextColumns", true);
        if (field.hasNonNull("legacyMetricLabel")) result.set("legacyMetricLabel", field.get("legacyMetricLabel"));
    }
}
