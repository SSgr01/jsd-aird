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
import static org.assertj.core.api.Assertions.assertThat;

class DynamicLabRowsTest {
    private final ObjectMapper json=new ObjectMapper();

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
