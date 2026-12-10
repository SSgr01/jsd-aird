package com.jsd.aird.ai.rnd.modeling;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;

/** Bridges immutable table-column identities to composition inputs without renaming model features. */
public final class WorkbenchFormulaSupport {
    private WorkbenchFormulaSupport() {}

    public static boolean supports(String contract) { return "modeling-workbench.v1".equals(contract); }

    private static final String COLUMN_KEY_PREFIX = "column:";

    private static boolean isFormulaAmount(JsonNode field) {
        if (!Set.of("NUMERIC", "NUMBER").contains(field.path("kind").asText(field.path("valueType").asText())))
            return false;
        var unit = field.path("unit").asText();
        var basis = field.path("compositionBasis").asText();
        return switch (field.path("semanticType").asText()) {
            case "MATERIAL_AMOUNT" -> "g".equalsIgnoreCase(unit) && "MASS_AMOUNT".equals(basis);
            case "MATERIAL_RATIO" -> Set.of("%", "PERCENT").contains(unit) && "MASS_PERCENT".equals(basis);
            default -> false;
        };
    }

    public static String materialId(JsonNode field) {
        if (!isFormulaAmount(field) || !"MAPPED".equals(field.path("mappingStatus").asText())) return null;
        var code = field.path("code").asText();
        boolean mass = "MATERIAL_AMOUNT".equals(field.path("semanticType").asText());
        var id = field.path("materialId").asText();
        try {
            var canonical = UUID.fromString(id).toString();
            var materialCode = code.substring(materialStage(code).length());
            var ratioCode = "formula:" + id;
            var amountCode = ratioCode + "|g|mass_amount";
            return canonical.equals(id) && (mass ? materialCode.equals(amountCode)
                    // Phase conversion changes the unit and values while retaining the original column key.
                    : Set.of(ratioCode, amountCode).contains(materialCode)) ? id : null;
        }
        catch (IllegalArgumentException ignored) { return null; }
    }

    /** An unbound recipe column can be scored by its exact frozen feature code. */
    public static String formulaKey(JsonNode field) {
        if ("UNMAPPED".equals(field.path("mappingStatus").asText())) {
            var code = field.path("code").asText();
            return !code.isBlank() && isFormulaAmount(field) ? COLUMN_KEY_PREFIX + code : null;
        }
        return materialId(field);
    }

    static boolean isColumnKey(String key) {
        return key.startsWith(COLUMN_KEY_PREFIX);
    }

    private static String materialStage(String code) {
        if (code.startsWith("synthesis:")) return "synthesis:";
        if (code.startsWith("test:")) return "test:";
        return "";
    }

    public static Set<String> formulaKeys(JsonNode scheme) {
        var ids = new LinkedHashSet<String>();
        for (var field : scheme.path("fields")) { var id = formulaKey(field); if (id != null) ids.add(id); }
        return ids;
    }

    public static Set<String> materialStages(JsonNode scheme) {
        var stages = new LinkedHashSet<String>();
        for (var field : scheme.path("fields")) {
            if (formulaKey(field) != null) stages.add(materialStage(field.path("code").asText()));
        }
        return stages;
    }

    public static ObjectNode dictionary(ObjectMapper json, JsonNode scheme, JsonNode rows) {
        var dictionary = json.createObjectNode().put("id", "workbench-materials:" + scheme.path("id").asText("columns")).put("version", 1);
        var materials = dictionary.putArray("materials");
        for (var field : scheme.path("fields")) {
            var id = formulaKey(field);
            if (id == null) continue;
            var name = field.path("name").asText(id);
            if (name.endsWith("比例") || name.endsWith("用量")) name = name.substring(0, name.length() - 2);
            var code = isColumnKey(id) ? field.path("code").asText() : field.path("materialCode").asText(id);
            materials.addObject().put("materialId", id).put("code", code).put("name", name).put("encoderIndex", materials.size() - 1);
            var observed=new java.util.LinkedHashSet<java.math.BigDecimal>();int filled=0;
            for(var row:rows){var value=row.path("values").path(field.path("code").asText());if(value.isNumber()){observed.add(value.decimalValue().stripTrailingZeros());filled++;}}
            if(rows.size()>=6&&filled==rows.size()&&observed.size()==1)((ObjectNode)materials.get(materials.size()-1)).put("fixedValue",observed.iterator().next());
        }
        boolean hasRatioColumns=false, hasUnusableRatio=false;
        for(var field:scheme.path("fields"))if(Set.of("MATERIAL_RATIO", "MATERIAL_AMOUNT").contains(field.path("semanticType").asText())){
            hasRatioColumns=true;
            if(formulaKey(field)==null)hasUnusableRatio=true;
        }
        boolean singleRecipe = materialStages(scheme).size() <= 1;
        boolean complete = rows.isArray() && !rows.isEmpty() && !materials.isEmpty() && !hasUnusableRatio && singleRecipe;
        var issues=dictionary.putArray("compositionIssues");
        if (!singleRecipe) issues.add("模型包含多个阶段的材料，生成配方时请选择单个阶段的模型");
        for (var row : rows) {
            if(materials.isEmpty() || !singleRecipe)break;
            java.math.BigDecimal total = java.math.BigDecimal.ZERO;
            boolean rowComplete=true;
            for (var field : scheme.path("fields")) if (formulaKey(field) != null) {
                var value = row.path("values").path(field.path("code").asText());
                boolean fieldComplete=true;
                try {
                    var number = new java.math.BigDecimal(value.asText().strip());
                    if (!Double.isFinite(number.doubleValue()) || number.signum() < 0) { complete = false;fieldComplete=false; }
                    total = total.add(number);
                } catch (NumberFormatException ignored) { complete = false;fieldComplete=false; }
                if(!fieldComplete){rowComplete=false;issues.add("样品“"+row.path("label").asText(row.path("id").asText())+"”的“"+field.path("name").asText(field.path("code").asText())+"”比例缺失或无效");}
            }
            boolean percentage = java.util.stream.StreamSupport.stream(scheme.path("fields").spliterator(), false)
                    .anyMatch(field -> formulaKey(field) != null && "MATERIAL_RATIO".equals(field.path("semanticType").asText()));
            if (percentage && rowComplete&&total.subtract(new java.math.BigDecimal("100")).abs().compareTo(new java.math.BigDecimal("0.001"))>0) {complete = false;issues.add("样品“"+row.path("label").asText(row.path("id").asText())+"”的材料比例合计为"+total.stripTrailingZeros().toPlainString()+"%");}
        }
        dictionary.put("compositionStatus", materials.isEmpty() ? (hasRatioColumns?"INCOMPLETE":"NOT_USED") : complete ? "COMPLETE" : "INCOMPLETE");
        dictionary.put("sha256", new ConfigurationHashing(json).hash(dictionary));
        return dictionary;
    }
}
