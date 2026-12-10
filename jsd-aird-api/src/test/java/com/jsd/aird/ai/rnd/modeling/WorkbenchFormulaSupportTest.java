package com.jsd.aird.ai.rnd.modeling;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;

class WorkbenchFormulaSupportTest {
    private final ObjectMapper json = new ObjectMapper();
    private static final String A="f44a3459-05c1-4958-a246-b5736c0aa682", B="fa09039b-f0a2-48bd-9acc-71ed839ce94d";

    @Test void absoluteMassInputsDoNotRequireOneHundredTotal() {
        var scheme=json.createObjectNode().put("id","mass"); var fields=scheme.putArray("fields");
        for(var id : java.util.List.of(A,B)) fields.add(json.createObjectNode().put("code","formula:"+id+"|g|mass_amount")
                .put("name","物料用量").put("valueType","NUMBER").put("unit","g").put("semanticType","MATERIAL_AMOUNT")
                .put("mappingStatus","MAPPED").put("materialId",id).put("compositionBasis","MASS_AMOUNT"));
        var rows=json.createArrayNode(); rows.addObject().putObject("values").put("formula:"+A+"|g|mass_amount",250).put("formula:"+B+"|g|mass_amount",40);
        var result=WorkbenchFormulaSupport.dictionary(json,scheme,rows);
        assertThat(result.path("compositionStatus").asText()).isEqualTo("COMPLETE");
        assertThat(result.path("materials")).hasSize(2);
    }

    private com.fasterxml.jackson.databind.node.ObjectNode material(String id,String name) {
        return json.createObjectNode().put("code","formula:"+id).put("name",name).put("valueType","NUMBER")
                .put("unit","%").put("semanticType","MATERIAL_RATIO").put("mappingStatus","MAPPED")
                .put("materialId",id).put("compositionBasis","MASS_PERCENT");
    }

    @Test void derivesMaterialIdentityFromFrozenColumnCodesAndChecksCompleteProportions() {
        var scheme=json.createObjectNode().put("id","scheme");var fields=scheme.putArray("fields");
        fields.add(material(A,"树脂 A比例"));
        fields.add(material(B,"树脂 B比例"));
        var rows=json.createArrayNode();rows.addObject().putObject("values").put("formula:"+A,40).put("formula:"+B,60);
        var dictionary=WorkbenchFormulaSupport.dictionary(json,scheme,rows);
        assertThat(dictionary.path("materials").size()).isEqualTo(2);
        assertThat(dictionary.path("materials").get(0).path("materialId").asText()).isEqualTo(A);
        assertThat(dictionary.path("compositionStatus").asText()).isEqualTo("COMPLETE");
        rows.get(0).withObject("values").put("formula:"+B,50);
        assertThat(WorkbenchFormulaSupport.dictionary(json,scheme,rows).path("compositionStatus").asText()).isEqualTo("INCOMPLETE");
        ((com.fasterxml.jackson.databind.node.ObjectNode)fields.get(1)).put("mappingStatus","UNMAPPED");
        assertThat(WorkbenchFormulaSupport.dictionary(json,scheme,rows).path("compositionStatus").asText()).isEqualTo("INCOMPLETE");
        rows.get(0).withObject("values").put("formula:"+B,60);
        var unbound = WorkbenchFormulaSupport.dictionary(json, scheme, rows);
        assertThat(unbound.path("compositionStatus").asText()).isEqualTo("COMPLETE");
        assertThat(unbound.path("materials").get(1).path("materialId").asText()).isEqualTo("column:formula:"+B);
    }

    @Test void neverInfersMaterialIdentityFromNamesOrNonPercentageAmounts() {
        var ordinary=material(A,"树脂 A比例");ordinary.put("code","resin-ratio");
        assertThat(WorkbenchFormulaSupport.materialId(ordinary)).isNull();
        var legacy=json.createObjectNode().put("code","formula:"+A).put("valueType","NUMBER").put("unit","%");
        assertThat(WorkbenchFormulaSupport.materialId(legacy)).isNull();
        ordinary.put("code","formula:"+A).put("unit","g");
        assertThat(WorkbenchFormulaSupport.materialId(ordinary)).isNull();
        ordinary.put("unit","%").put("valueType","CATEGORY");
        assertThat(WorkbenchFormulaSupport.materialId(ordinary)).isNull();
        ordinary.put("code","formula:not-a-uuid").put("unit","%").put("valueType","NUMBER");
        assertThat(WorkbenchFormulaSupport.materialId(ordinary)).isNull();
        ordinary.put("code","formula:"+A).put("valueType","NUMBER").put("compositionBasis","UNSPECIFIED");
        assertThat(WorkbenchFormulaSupport.materialId(ordinary)).isNull();
        ordinary.put("compositionBasis","MASS_PERCENT").put("semanticType","RESULT");
        assertThat(WorkbenchFormulaSupport.materialId(ordinary)).isNull();
        ordinary.put("semanticType","MATERIAL_RATIO").put("mappingStatus","UNMAPPED");
        assertThat(WorkbenchFormulaSupport.materialId(ordinary)).isNull();
    }

    @Test void retainsFixedZeroAndAcceptsOnlySmallDecimalRoundingDifferences() {
        var scheme=json.createObjectNode().put("id","scheme");var fields=scheme.putArray("fields");
        fields.add(material(A,"助剂比例"));
        fields.add(material(B,"树脂比例"));
        var rows=json.createArrayNode();
        for(int i=0;i<6;i++)rows.addObject().putObject("values").put("formula:"+A,0).put("formula:"+B,new java.math.BigDecimal(i%2==0?"99.9999":"100.0001"));
        var dictionary=WorkbenchFormulaSupport.dictionary(json,scheme,rows);
        assertThat(dictionary.path("compositionStatus").asText()).isEqualTo("COMPLETE");
        assertThat(dictionary.path("materials").get(0).path("fixedValue").decimalValue()).isEqualByComparingTo("0");
        rows.get(0).withObject("values").put("formula:"+B,98.8);
        assertThat(WorkbenchFormulaSupport.dictionary(json,scheme,rows).path("compositionStatus").asText()).isEqualTo("INCOMPLETE");
    }
}
