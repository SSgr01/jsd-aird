package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.shared.office.SnapshotWorkbookExporter;
import com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog;
import com.jsd.aird.tpl.infrastructure.XlsxStructureParser;
import java.util.*;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import static org.assertj.core.api.Assertions.assertThat;

class DynamicLabRowsTest {
    private final ObjectMapper json=new ObjectMapper();

    @Test void recognizesMaterialHeaderAndCompleteFourColumnSampleGroups() throws Exception {
        var parser = new XlsxStructureParser(json);
        var pack = new UnifiedLabTemplateCatalog(json).compile("EXP_PU_OIL", parser.parseInstance(
                getClass().getResourceAsStream("/templates/unified/material-columns/聚氨酯树脂（油性）.xlsx"))).payload();
        var snapshot = pack.path("snapshot").deepCopy();
        var instance = com.jsd.aird.shared.excel.WorkbookStructure.seed(json, snapshot, pack.path("schema"), pack.path("mapping"), "material-groups");
        var validated = com.jsd.aird.shared.excel.WorkbookStructure.validate(json, snapshot, instance);
        assertThat(validated.path("records")).hasSize(6);
        assertThat(validated.path("issues").findValuesAsText("code")).doesNotContain("PARTIAL_RECORD", "UNBOUND_VALUE");
        var root = (ObjectNode) validated.path("mapping").get(0).path("locator");
        root.put("dataRange", root.path("dataRange").asText().replace(":AA", ":X"));
        var restored = com.jsd.aird.shared.excel.WorkbookStructure.validate(json, snapshot, validated);
        assertThat(restored.path("issues").findValuesAsText("code")).doesNotContain("PARTIAL_RECORD", "UNBOUND_VALUE");
    }

    @Test void retainsMaterialDetailsAndFormatsPercentagesForEachSample() throws Exception {
        var parser = new XlsxStructureParser(json);
        var pack = new UnifiedLabTemplateCatalog(json).compile("EXP_PU_OIL", parser.parseInstance(
                getClass().getResourceAsStream("/templates/unified/material-columns/聚氨酯树脂（油性）.xlsx"))).payload();
        var snapshot = pack.path("snapshot").deepCopy();
        var sheet = LabWorkbook.sheet(snapshot);
        var def = LabWorkbook.definition(snapshot);
        int start = def.path("formulaStartRow").asInt(), first = def.path("firstSampleColumn").asInt();
        int identity = LabWorkbook.findField(sheet, "sample.experimentNo")[0];
        LabWorkbook.cell(sheet, start, 2).put("v", "树脂");
        for (int sample = 0; sample < 2; sample++) {
            int column = first + 4 * sample;
            LabWorkbook.cell(sheet, identity, column).put("v", "S" + sample);
            LabWorkbook.cell(sheet, start, column).put("v", 10 + sample);
            LabWorkbook.cell(sheet, start, column + 1).put("v", "LOT-" + sample);
            LabWorkbook.cell(sheet, start, column + 2).put("v", 0.981 + sample * 0.001).putObject("s").putObject("n").put("pattern", "0.00%");
            LabWorkbook.cell(sheet, start, column + 3).put("v", "0.12%");
        }
        var model = LabWorkbook.extract(json, snapshot, json.createObjectNode(), "material-details");
        assertThat(model.path("formulaItems")).hasSize(2);
        assertThat(model.path("formulaItems").findValuesAsText("materialBatchNo")).containsExactly("LOT-0", "LOT-1");
        assertThat(model.path("formulaItems").findValuesAsText("materialPurity")).containsExactly("98.10%", "98.20%");
        assertThat(model.path("formulaItems").findValuesAsText("materialWaterContent")).containsExactly("0.12%", "0.12%");
        assertThat(LabWorkbook.cell(sheet, start, first + 2).path("v").asDouble()).isEqualTo(0.981);
    }

    @ParameterizedTest
    @ValueSource(ints = {0, 1})
    void validatesOnlyQuantitiesAndTotalsInFourColumnMaterialLayout(int quantityOffset) {
        var sheet = json.createObjectNode().put("id", "sheet-1");
        sheet.putObject("custom").putObject(LabWorkbook.DEFINITION)
                .put("firstSampleColumn", 3).put("lastSampleColumn", 7)
                .put("sampleColumnStride", 4).put("materialQuantityOffset", quantityOffset)
                .put("formulaStartRow", 10).put("formulaEndRow", 11).put("formulaTotalRow", 12);
        LabWorkbook.cell(sheet, 10, 3 + quantityOffset).put("v", 2);
        LabWorkbook.cell(sheet, 10, 3 + 1 - quantityOffset).put("v", "LOT-001");
        LabWorkbook.cell(sheet, 10, 5).put("v", "95%");
        LabWorkbook.cell(sheet, 10, 6).put("v", "0.1%");
        LabWorkbook.cell(sheet, 10, 7 + quantityOffset).put("v", "10g");
        LabWorkbook.cell(sheet, 12, 3).put("v", 1);
        LabWorkbook.cell(sheet, 12, 7).put("v", -1);
        assertThat(LabRecipeValues.issues(json, sheet).findValuesAsText("address"))
                .containsExactly(LabWorkbook.address(10, 7 + quantityOffset), "H13");
    }

    @Test void validatesRecipeValuesWithoutReplacingCustomerTotalsOrHistoricalCaches() throws Exception {
        var parser = new XlsxStructureParser(json);
        var base = new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCodes.TEST,
                parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload().path("snapshot");
        var snapshot = base.deepCopy();
        var sheet = LabWorkbook.sheet(snapshot);
        var def = LabWorkbook.definition(snapshot);
        int start = def.path("formulaStartRow").asInt(), total = def.path("formulaTotalRow").asInt();
        int first = def.path("firstSampleColumn").asInt();
        int identity = LabWorkbook.findField(sheet,"sample.experimentNo")[0];
        assertThat(LabWorkbook.cell(sheet,total,first).path("f").asText()).isEqualTo(LabWorkbook.massFormula(first,start,total-1,1));
        LabWorkbook.cell(sheet,identity,first).put("v","S1");
        LabWorkbook.cell(sheet,identity,first+1).put("v","S2");
        LabWorkbook.cell(sheet,start,1).put("v","MAT-A");
        LabWorkbook.cell(sheet,start+1,1).put("v","MAT-B");
        LabWorkbook.cell(sheet,start,first).put("v",10);
        LabWorkbook.cell(sheet,start+1,first).put("v",20);
        LabWorkbook.cell(sheet,start,first+1).put("v","10g");
        LabWorkbook.cell(sheet,start+1,first+1).put("v",-1);
        String custom = "=SUM("+LabWorkbook.address(start,first)+")";
        LabWorkbook.cell(sheet,total,first).put("f",custom).put("v",999);
        LabWorkbook.cell(sheet,total,first+1).remove("f");
        LabWorkbook.cell(sheet,total,first+1).put("v",7);
        var prepared = LabWorkbook.prepare(json,snapshot,base,"recipe-values");
        var model = LabWorkbook.extract(json,prepared,json.createObjectNode(),"recipe-values");
        var preparedSheet = LabWorkbook.sheet(prepared);
        assertThat(LabWorkbook.cell(preparedSheet,total,first).path("f").asText()).isEqualTo(custom);
        assertThat(LabWorkbook.cell(preparedSheet,total,first).path("v").asInt()).isEqualTo(10);
        assertThat(LabWorkbook.cell(preparedSheet,total,first+1).path("v").asInt()).isEqualTo(7);
        assertThat(model.path("sourceGroups")).hasSize(2);
        assertThat(model.path("sourceGroups").get(0).path("calculatedTotal").asInt()).isEqualTo(30);
        assertThat(model.at("/templateInstance/issues").findValuesAsText("code")).contains(LabRecipeValues.INVALID);
        assertThat(LabRecipeValues.invalidValues(json,prepared)).hasSize(2);
        assertThat(model.path("formulaItems")).anySatisfy(item -> {
            assertThat(item.path("rawValue").asText()).isEqualTo("10g");
            assertThat(item.path("actualQty").isNull()).isTrue();
            assertThat(item.path("trainingEligible").asBoolean()).isFalse();
        });
        var historical = prepared.deepCopy();
        LabWorkbook.cell(LabWorkbook.sheet(historical),total,first).put("v",123);
        var unchanged = historical.deepCopy();
        LabRecipeValues.evaluateFormulas(unchanged,historical);
        assertThat(LabWorkbook.cell(LabWorkbook.sheet(unchanged),total,first).path("v").asInt()).isEqualTo(123);
        var savedHistorical=json.createObjectNode();savedHistorical.set("documentSnapshot",historical);
        var historicalModel=LabWorkbook.extract(json,unchanged,json.createObjectNode(),"history",new LabNumericReviews(null,null,""),savedHistorical);
        assertThat(historicalModel.path("formulaItems")).anySatisfy(item -> {
            assertThat(item.path("rawValue").asText()).isEqualTo("10g");
            assertThat(item.path("actualQty").asInt()).isEqualTo(10);
        });
        assertThat(historicalModel.at("/templateInstance/issues").findValuesAsText("code")).doesNotContain(LabRecipeValues.INVALID);
        LabWorkbook.cell(preparedSheet,total,first).put("f","=1/0");
        var withError=LabWorkbook.extract(json,prepared,json.createObjectNode(),"recipe-values");
        assertThat(withError.at("/templateInstance/issues").findValuesAsText("code")).contains(LabRecipeValues.TOTAL_WARNING);
        assertThat(LabWorkbook.cell(preparedSheet,total,first).path("f").asText()).isEqualTo("=1/0");
    }

    @ParameterizedTest
    @ValueSource(strings = {"涂层性能", "性能测试"})
    void importsCompactTestWithEmptyWorksheets(String performanceHeading) throws Exception {
        var parser = new XlsxStructureParser(json);
        var base = new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCodes.TEST,
                parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload().path("snapshot");
        try (var workbook = new org.apache.poi.xssf.usermodel.XSSFWorkbook(); var output = new java.io.ByteArrayOutputStream()) {
            workbook.createSheet("Blank first");
            var sheet = workbook.createSheet("Experiment");
            var identity = sheet.createRow(19);
            identity.createCell(0).setCellValue("实验配方");
            identity.createCell(1).setCellValue("实验编号");
            identity.createCell(2).setCellValue("S1");
            var material = sheet.createRow(20);
            material.createCell(1).setCellValue("MAT-1");
            material.createCell(2).setCellValue(2);
            var total = sheet.createRow(21);
            total.createCell(1).setCellValue("用量合计（g）");
            total.createCell(2).setCellFormula("SUM(C21:C21)");
            var performance = sheet.createRow(22);
            performance.createCell(0).setCellValue(performanceHeading);
            performance.createCell(1).setCellValue("耐溶剂擦");
            performance.createCell(2).setCellValue("轻微溶蚀");
            var blank = workbook.createSheet("Blank last");
            blank.createRow(0).createCell(0).setCellStyle(workbook.createCellStyle());
            workbook.write(output);
            var source = parser.parseSnapshot(new java.io.ByteArrayInputStream(output.toByteArray()));
            var prepared = LabWorkbook.prepare(json, source, base, "compact-test");
            assertThat(LabWorkbookSheets.businessSheets(prepared)).hasSize(1);
            var target = LabWorkbook.sheet(prepared);
            assertThat(target.path("name").asText()).isEqualTo("Experiment");
            assertThat(LabWorkbook.findField(target, "sample.experimentNo")).startsWith(19);
            assertThat(LabWorkbook.findField(target, "formula.total")).startsWith(21);
            var model = LabWorkbook.extract(json, prepared, json.createObjectNode(), "compact-test");
            assertThat(model.path("formulaItems").findValuesAsText("materialCode")).containsExactly("MAT-1");
            assertThat(LabWorkbook.definition(prepared).path("fields").findValuesAsText("label")).contains("耐溶剂擦");
            assertThat(LabWorkbook.value(target,22,0)).isEqualTo(performanceHeading);
            assertThat(model.path("testResults")).anySatisfy(result -> {
                assertThat(result.path("value").asText()).isEqualTo("轻微溶蚀");
                assertThat(result.path("sourceRefs").get(0).path("cellRange").asText()).isEqualTo("C23");
            });
            assertThat(model.at("/templateInstance/issues").findValuesAsText("code")).doesNotContain("UNBOUND_VALUE");
        }
    }

    @Test void synthesisMaterialNamesStayWithTheirQuantitiesAcrossFormulaEditsAndRoundTrip() throws Exception {
        var code = "EXP_ACRYLIC_OIL";
        var parser = new XlsxStructureParser(json);
        try (var input = getClass().getResourceAsStream("/templates/unified/" + code + ".xlsx")) {
            var base = new UnifiedLabTemplateCatalog(json).compile(code, parser.parseInstance(input)).payload().path("snapshot");
            var draft = base.deepCopy();
            var sheet = LabWorkbook.sheet(draft);
            var def = LabWorkbook.definition(draft);
            int first = def.path("formulaStartRow").asInt();
            int total = def.path("formulaTotalRow").asInt();
            var rows = (ObjectNode) sheet.path("cellData");
            for (int row = def.path("lastRow").asInt(); row >= total; row--) {
                if (rows.has(String.valueOf(row))) rows.set(String.valueOf(row + 2), rows.remove(String.valueOf(row)));
            }
            rows.remove(String.valueOf(first));
            writeMaterial(sheet, first, "RM-002", "丙烯酸树脂", 30, 40);
            writeMaterial(sheet, first + 1, "RM-001", "丙烯酸树脂", 10, 20);
            writeMaterial(sheet, total + 1, "RM-003", "", 50, 60);

            var exported = new SnapshotWorkbookExporter(json)
                    .export(draft, json.createArrayNode(), json.createObjectNode(), null).content();
            for (var source : List.of(draft, parser.parseSnapshot(new java.io.ByteArrayInputStream(exported)))) {
                var prepared = LabWorkbook.prepare(json, source, base, "material-mapping");
                var pack = new UnifiedLabTemplateCatalog(json).describe(code, prepared, json.createObjectNode()).payload();
                var projection = pack.path("contract").path("listProjections").get(0);
                assertThat(projection.path("materialNameRange").asText()).isEqualTo("C11:C25");
                var model = LabWorkbook.extract(json, prepared, json.createObjectNode(), "material-mapping");
                var items = model.path("formulaItems");
                assertThat(items.findValuesAsText("materialCode")).containsExactly("RM-002", "RM-002", "RM-001", "RM-001", "RM-003", "RM-003");
                assertThat(items.findValuesAsText("materialName")).containsExactly("丙烯酸树脂", "丙烯酸树脂", "丙烯酸树脂", "丙烯酸树脂", "RM-003", "RM-003");
                assertThat(items.findValues("actualQty")).extracting(JsonNode::asInt).containsExactly(30, 40, 10, 20, 50, 60);
            }
        }
    }

    private void writeMaterial(ObjectNode sheet, int row, String code, String name, int firstQty, int secondQty) {
        LabWorkbook.cell(sheet, row, 1).put("v", code);
        LabWorkbook.cell(sheet, row, 2).put("v", name);
        LabWorkbook.cell(sheet, row, 3).put("v", firstQty);
        LabWorkbook.cell(sheet, row, 4).put("v", secondQty);
    }

    @TestFactory List<DynamicTest> edits() throws Exception {
        var cases=new ArrayList<DynamicTest>();
        var templates=new LinkedHashMap<String,String>();
        templates.put(UnifiedLabTemplateCodes.TEST,"test");
        templates.put(UnifiedLabTemplateCodes.SYNTHESIS,"synthesis");
        for(var code:UnifiedLabTemplateCodes.SPECIALIZED.keySet())templates.put(code,code);
        for(var entry:templates.entrySet()){
            String code=entry.getKey(), file=entry.getValue()+".xlsx";
            boolean test=code.equals(UnifiedLabTemplateCodes.TEST);
            try(var in=getClass().getResourceAsStream("/templates/unified/"+file)){
                var parsed=new XlsxStructureParser(json).parseInstance(Objects.requireNonNull(in,file));
                var base=new UnifiedLabTemplateCatalog(json).compile(code,parsed).payload().path("snapshot");
                for(var group:test?List.of("conditions","resin","coating","film"):List.of("design","process","appearance","results")){
                    for(var edit:List.of("insert","delete","replace","swap")){
                        cases.add(DynamicTest.dynamicTest(code+" "+group+" "+edit+" editor",()->verify(base,base,group,edit)));
                        cases.add(DynamicTest.dynamicTest(code+" "+group+" "+edit+" upload",()->verify(parsed.snapshot(),base,group,edit)));
                    }
                }
            }
        }
        return cases;
    }

    private void verify(JsonNode source,JsonNode base,String group,String edit){
        var src=source.deepCopy();
        var sheet=(ObjectNode)src.at("/sheets/sheet-1");
        var def=LabWorkbook.definition(base);
        var positions=new TreeMap<Integer,String>();
        for(var f:def.path("fields"))if(group.equals(f.path("groupId").asText()))
            positions.put(f.path("row").asInt(),f.path("fieldCode").asText());
        int at=positions.firstKey()+1, next=at+1;
        String old=positions.get(at), neighbor=positions.get(next);
        assertThat(old).isNotNull();
        assertThat(neighbor).isNotNull();
        int first=def.path("firstSampleColumn").asInt();
        var rows=(ObjectNode)sheet.path("cellData");
        LabWorkbook.cell(sheet,at,first).put("v","17");
        LabWorkbook.cell(sheet,next,first).put("v","23");
        int end=def.path("lastRow").asInt();
        switch(edit){
            case "insert" -> {
                for(int i=end;i>=at;i--)rows.set(""+(i+1),rows.path(""+i).deepCopy());
                rows.putObject(""+at);
                next++;
            }
            case "delete" -> {
                for(int i=at;i<end;i++)rows.set(""+i,rows.path(""+(i+1)).deepCopy());
                rows.remove(""+end);
                next--;
            }
            case "swap" -> {
                var value=rows.get(""+at);
                rows.set(""+at,rows.get(""+next));
                rows.set(""+next,value);
                next--;
            }
        }
        boolean added=edit.equals("insert")||edit.equals("replace");
        if(added){
            LabWorkbook.cell(sheet,at,1).put("v","新增指标（%）");
            LabWorkbook.cell(sheet,at,first).put("v","37");
        }
        JsonNode prepared=src;
        for(int pass=0;pass<2;pass++){
            prepared=LabWorkbook.prepare(json,prepared,base,"row-test");
            var result=LabWorkbook.sheet(prepared);
            assertThat(LabWorkbook.findField(result,neighbor)).startsWith(next);
            assertThat(LabWorkbook.value(result,next,first)).isEqualTo("23");
            if(edit.equals("delete")||edit.equals("replace"))assertThat(LabWorkbook.findField(result,old)).isNull();
            else assertThat(LabWorkbook.findField(result,old)).startsWith(at+1);
            var model=LabWorkbook.extract(json,prepared,json.createObjectNode(),"row-test");
            assertThat(model.path("sourceGroups")).hasSize(1);
            var issues=model.at("/templateInstance/issues");
            assertThat(issues.toString()).doesNotContain("UNBOUND_VALUE","FIELD_LABEL_CHANGED","DUPLICATE_FIELD");
            if(!added)assertThat(issues.toString()).doesNotContain("FIELD_UNCONFIRMED");
            if(added){
                var key=LabWorkbook.cell(result,at,1).at("/custom/lab/fieldCode").asText();
                var field=LabWorkbook.definition(prepared).path("fields").path(key);
                assertThat(field.path("groupId").asText()).isEqualTo(group);
                assertThat(field.path("unit").asText()).isEqualTo("%");
                assertThat(issues.toString()).contains("FIELD_UNCONFIRMED");
                String collection=Set.of("design","process","conditions").contains(group)?"processSteps":"testResults";
                assertThat(model.path(collection)).anyMatch(item->key.equals(item.path("fieldCode").asText()) && item.toString().contains("37"));
            }
        }
    }
}
