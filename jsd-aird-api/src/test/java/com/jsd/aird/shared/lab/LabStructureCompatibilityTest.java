package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.shared.excel.WorkbookStructure;
import com.jsd.aird.shared.office.SnapshotWorkbookExporter;
import com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog;
import com.jsd.aird.tpl.infrastructure.XlsxStructureParser;
import org.junit.jupiter.api.Test;
import java.io.ByteArrayInputStream;
import static org.assertj.core.api.Assertions.*;

class LabStructureCompatibilityTest {
    @Test void importsTestContextColumnsAndOldLayoutsAgainstTheNewTemplate() throws Exception {
        var json=new ObjectMapper();
        var parser=new XlsxStructureParser(json);
        var catalog=new UnifiedLabTemplateCatalog(json);
        var legacy=catalog.compile(UnifiedLabTemplateCatalog.TEST,parser.parseInstance(
                getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload().path("snapshot");
        var contextSource=parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test-context.xlsx"));
        var latest=catalog.compileContextTest(contextSource,legacy).payload().path("snapshot");
        var sheet=LabWorkbook.sheet(latest);
        var def=LabWorkbook.definition(latest);
        int first=def.path("firstSampleColumn").asInt(), last=def.path("lastSampleColumn").asInt();
        assertThat(first).isEqualTo(4);
        assertThat(last).isEqualTo(14);
        assertThat(LabWorkbook.findField(sheet,"basic.projectNo")).isNull();
        assertThat(LabWorkbook.value(sheet,78,2)).isEqualTo("素材");
        assertThat(LabWorkbook.value(sheet,78,3)).isEqualTo("条件");
        assertThat(LabWorkbook.value(sheet,78,14)).isEqualTo("样品 6");
        assertThat(LabWorkbook.value(sheet,121,1)).startsWith("橡皮擦耐磨");
        assertThat(LabWorkbook.value(sheet,121,3)).isEmpty();
        assertThat(LabWorkbook.value(sheet,179,1)).isEmpty();
        assertThat(LabWorkbook.value(sheet,180,1)).isEmpty();
        assertThat(sheet.path("cellData").path("74").path("5").hasNonNull("f")).isFalse();
        assertThat(sheet.path("mergeData").valueStream()).noneMatch(m->m.path("startColumn").asInt()==1
                && m.path("endColumn").asInt()==3 && java.util.Set.of(79,80).contains(m.path("startRow").asInt()));
        int identity=LabWorkbook.findField(sheet,"sample.experimentNo")[0];
        LabWorkbook.cell(sheet,identity,first).put("v","CTX-1").put("t",1);
        LabWorkbook.cell(sheet,identity,last).put("v","CTX-6").put("t",1);
        int gloss=83;
        assertThat(LabWorkbook.value(sheet,gloss,1)).contains("光泽");
        LabWorkbook.cell(sheet,gloss,3).put("v","20°").put("t",1);
        LabWorkbook.cell(sheet,gloss,first).put("v",81).put("t",2);
        LabWorkbook.cell(sheet,gloss+1,2).put("v","PET").put("t",1);
        LabWorkbook.cell(sheet,gloss+1,3).put("v","60°").put("t",1);
        LabWorkbook.cell(sheet,gloss+1,last).put("v",92).put("t",2);
        int recipe=def.path("formulaStartRow").asInt();
        LabWorkbook.cell(sheet,recipe,1).put("v","M-01").put("t",1);
        LabWorkbook.cell(sheet,recipe,last).put("v",12).put("t",2);
        LabWorkbook.cell(sheet,recipe,last+1).put("v","0012").put("t",1);
        var bytes=new SnapshotWorkbookExporter(json).exportForImport(latest).content();
        var raw=parser.parseInstance(new ByteArrayInputStream(bytes)).snapshot();
        var bound=LabWorkbook.prepare(json,raw,latest,"context");
        var model=LabWorkbook.extract(json,bound,json.createObjectNode(),"context");
        assertThat(model.path("sourceGroups").findValuesAsText("sourceIdentity")).containsExactly("CTX-1","CTX-6");
        var glossValues=model.path("testResults").valueStream().filter(v->v.path("testItem").asText().contains("光泽")
                && v.path("value").isNumber()).toList();
        assertThat(glossValues).hasSize(2);
        assertThat(glossValues.get(0).path("legacyMetricLabel").asText()).contains("20°");
        assertThat(glossValues.get(1).path("substrate").asText()).isEqualTo("PET");
        assertThat(glossValues.get(1).path("testCondition").asText()).isEqualTo("60°");
        assertThat(model.path("templateInstance").path("issues").findValuesAsText("code"))
                .doesNotContain("FIELD_UNCONFIRMED","UNBOUND_VALUE","DUPLICATE_FIELD");
        var pack=catalog.describe(UnifiedLabTemplateCatalog.TEST,bound,json.createObjectNode()).payload();
        var instance=WorkbookStructure.seed(json,bound,pack.path("schema"),pack.path("mapping"),"context");
        assertThat(WorkbookStructure.validate(json,bound,instance).path("issues").findValuesAsText("code"))
                .doesNotContain("UNBOUND_VALUE","PARTIAL_RECORD");
        var rebound=LabWorkbook.prepare(json,legacy,latest,"legacy");
        assertThat(LabWorkbook.definition(rebound).path("firstSampleColumn").asInt()).isEqualTo(2);
        assertThat(LabWorkbook.findField(LabWorkbook.sheet(rebound),"optical.gloss20")).isNotNull();
    }

    @Test void publishesTheCurrentTemplateWithoutTheProjectNumberRow() throws Exception {
        var json = new ObjectMapper();
        var parser = new XlsxStructureParser(json);
        var raw = parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"));
        var pack = new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST, raw).payload();
        var sheet = LabWorkbook.sheet(pack.path("snapshot"));
        assertThat(LabWorkbook.value(sheet, 2, 0)).isEqualTo("关联项目");
        assertThat(LabWorkbook.value(sheet, 3, 0)).isEqualTo("实验背景");
        assertThat(LabWorkbook.findField(sheet, "basic.projectNo")).isNull();
        assertThat(pack.path("mapping").findValuesAsText("fieldCode")).doesNotContain("basic.projectNo");
        assertThat(pack.path("mapping").get(0).at("/locator/range").asText()).startsWith("B6:");
        assertThat(LabWorkbook.findField(sheet, "formula.total")[0]).isEqualTo(63);
    }

    @Test void importsTheFirstAndLastTestRecipeBatchesFromExcel() throws Exception {
        var json = new ObjectMapper();
        var parser = new XlsxStructureParser(json);
        var catalog = new UnifiedLabTemplateCatalog(json);
        var source = parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"));
        var legacySnapshot = catalog.compile(UnifiedLabTemplateCatalog.TEST, source).payload().path("snapshot");
        var contextSource = parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test-context.xlsx"));
        var pack = catalog.compileContextTest(contextSource, legacySnapshot).payload();
        var baseline = pack.path("snapshot");
        var def = LabWorkbook.definition(baseline);
        var sheet = LabWorkbook.sheet(baseline.deepCopy());
        int start = def.path("formulaStartRow").asInt();
        int first = def.path("firstSampleColumn").asInt();
        int last = def.path("lastSampleColumn").asInt();
        int identity = LabWorkbook.findField(sheet, "sample.experimentNo")[0];
        assertThat(LabWorkbook.value(sheet, start - 1, 1)).isEqualTo("物料编码");
        assertThat(LabWorkbook.value(sheet, start - 1, first)).isEqualTo("数量");
        assertThat(LabWorkbook.value(sheet, start - 1, last + 1)).isEqualTo("批号");
        assertThat(pack.at("/mapping/0/locator/dataRange").asText()).matches("E\\d+:P\\d+");
        var ranges = pack.at("/schema/x-jsd-experiment-import/listProjections/0/materialColumnRanges");
        assertThat(ranges.path("quantity")).hasSize(6);
        assertThat(ranges.path("batch")).hasSize(6);

        var filled = baseline.deepCopy();
        sheet = LabWorkbook.sheet(filled);
        LabWorkbook.cell(sheet, identity, first).put("v", "S-01").put("t", 1);
        LabWorkbook.cell(sheet, identity, last).put("v", "S-06").put("t", 1);
        LabWorkbook.cell(sheet, start, 1).put("v", "M-01").put("t", 1);
        LabWorkbook.cell(sheet, start, first).put("v", 12.5).put("t", 2);
        LabWorkbook.cell(sheet, start, first + 1).put("v", "0007").put("t", 1);
        LabWorkbook.cell(sheet, start, last).put("v", 18.5).put("t", 2);
        LabWorkbook.cell(sheet, start, last + 1).put("v", "0012").put("t", 1);
        LabWorkbook.cell(sheet, start + 1, 1).put("v", "M-02").put("t", 1);
        LabWorkbook.cell(sheet, start + 1, first).put("v", 2.5).put("t", 2);

        var exporter = new SnapshotWorkbookExporter(json);
        var xlsx = exporter.exportForImport(filled);
        try (var workbook = new org.apache.poi.xssf.usermodel.XSSFWorkbook(new ByteArrayInputStream(xlsx.content()))) {
            var excel = workbook.getSheetAt(0);
            assertThat(excel.getMergedRegions()).anyMatch(r -> r.getFirstRow() == start - 1
                    && r.getLastRow() == start - 1 && r.getFirstColumn() == 1 && r.getLastColumn() == first - 1);
            assertThat(excel.getMergedRegions()).anyMatch(r -> r.getFirstRow() == identity
                    && r.getFirstColumn() == last && r.getLastColumn() == last + 1);
            assertThat(excel.getMergedRegions()).anyMatch(r -> r.getFirstRow() == identity
                    && r.getFirstColumn() == first && r.getLastColumn() == first + 1);
            assertThat(excel.getRow(identity).getCell(last + 1).getCellStyle().getBorderBottom())
                    .isEqualTo(excel.getRow(identity).getCell(last).getCellStyle().getBorderBottom())
                    .isNotEqualTo(org.apache.poi.ss.usermodel.BorderStyle.NONE);
            assertThat(excel.getRow(start).getCell(last + 1).getCellStyle().getDataFormatString()).isEqualTo("@");
            assertThat(excel.getRow(start - 1).getCell(last + 1).getCellStyle().getBorderRight())
                    .isNotEqualTo(org.apache.poi.ss.usermodel.BorderStyle.NONE);
        }
        var uploaded = parser.parseInstance(new ByteArrayInputStream(xlsx.content())).snapshot();
        var prepared = LabWorkbook.prepare(json, uploaded, baseline, "paired-recipe");
        assertThat(LabWorkbook.definition(prepared).path("formulaStartRow").asInt()).isEqualTo(start);
        var actual = LabWorkbook.extract(json, prepared, json.createObjectNode(), "paired-recipe");
        assertThat(actual.path("sourceGroups").findValuesAsText("sourceIdentity")).containsExactly("S-01", "S-06");
        assertThat(actual.path("sourceGroups").get(0).path("filledAmountSubtotal").asDouble()).isEqualTo(15);
        assertThat(actual.path("sourceGroups").get(1).path("filledAmountSubtotal").asDouble()).isEqualTo(18.5);
        assertThat(actual.path("formulaItems").findValuesAsText("materialBatchNo")).contains("0007", "0012", "");
        assertThat(actual.path("issues").findValuesAsText("code")).doesNotContain("UNBOUND_VALUE");

        var legacy = LabWorkbook.prepare(json, source.snapshot(), baseline, "legacy-recipe");
        assertThat(LabWorkbook.definition(legacy).path("sampleColumnStride").asInt(1)).isEqualTo(1);
    }

    @Test void importsAReportWithOnlySampleNumbersAndTestResults() throws Exception {
        var json = new ObjectMapper();
        var parser = new XlsxStructureParser(json);
        var catalog = new UnifiedLabTemplateCatalog(json);
        var baseline = catalog.compile(UnifiedLabTemplateCatalog.TEST, parser.parseInstance(
                getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload().path("snapshot");
        var source = json.createObjectNode();
        source.putArray("sheetOrder").add("s");
        var sheet = source.withObject("/sheets/s").put("id", "s").put("name", "测试实验")
                .put("rowCount", 30).put("columnCount", 10);
        LabWorkbook.cell(sheet, 0, 0).put("v", "实验题目");
        LabWorkbook.cell(sheet, 0, 1).put("v", "无配方的性能报告");
        LabWorkbook.cell(sheet, 5, 0).put("v", "实验条件");
        LabWorkbook.cell(sheet, 5, 1).put("v", "样品/方案编号");
        LabWorkbook.cell(sheet, 5, 2).put("v", "S-01");
        LabWorkbook.cell(sheet, 7, 0).put("v", "涂层性能");
        LabWorkbook.cell(sheet, 7, 1).put("v", "膜厚（μm）");
        LabWorkbook.cell(sheet, 7, 2).put("v", 9.5);

        var prepared = LabWorkbook.prepare(json, source, baseline, "no-recipe");
        var result = LabWorkbook.extract(json, prepared, json.createObjectNode(), "no-recipe");
        assertThat(result.path("sourceGroups").findValuesAsText("sourceIdentity")).containsExactly("S-01");
        assertThat(result.path("sourceGroups").get(0).has("filledAmountSubtotal")).isFalse();
        assertThat(result.path("formulaItems")).isEmpty();
        assertThat(result.path("testResults")).hasSize(1);
        var pack = catalog.describe(UnifiedLabTemplateCatalog.TEST, prepared, json.createObjectNode()).payload();
        var config = pack.path("schema").path("x-jsd-experiment-import");
        assertThat(config.at("/identities/0/bindingId").asText()).isEqualTo("sample.number");
        assertThat(config.path("listProjections")).isEmpty();
        assertThat(LabWorkbook.prepare(json, LabWorkbook.present(json, prepared).snapshot(), baseline, "no-recipe"))
                .isNotNull();

        LabWorkbook.cell(sheet, 6, 0).put("v", "实验配方");
        assertThatThrownBy(() -> LabWorkbook.prepare(json, source, baseline, "broken-recipe"))
                .hasMessageContaining("配方合计边界");
    }

    @Test void retainsTheLabSectionWhenTheEditorRegeneratesGroupIds() throws Exception {
        var json = new ObjectMapper();
        var parser = new XlsxStructureParser(json);
        var raw = parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"));
        var pack = new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST, raw).payload();
        var snapshot = pack.path("snapshot").deepCopy();
        var instance = WorkbookStructure.seed(json, snapshot, pack.path("schema"), pack.path("mapping"), "revision");
        for (var group : instance.path("model").path("groups")) {
            if ("film".equals(group.path("id").asText())) ((ObjectNode) group).put("id", "group-custom-film");
        }
        for (var field : instance.path("model").path("fields")) {
            if ("film".equals(field.path("groupId").asText())) ((ObjectNode) field).put("groupId", "group-custom-film");
            if ("film.thickness".equals(field.path("fieldCode").asText())) ((ObjectNode) field).put("valueType", "string");
        }
        WorkbookStructure.attach(snapshot, instance);

        var prepared = LabWorkbook.prepare(json, raw.snapshot(), snapshot, "upload");
        var field = LabWorkbook.definition(prepared).at("/fields/film.thickness");
        assertThat(field.path("groupId").asText()).isEqualTo("film");
        assertThat(field.path("resultKind").asText()).isEqualTo("TEXT");
        assertThat(LabWorkbook.findField(LabWorkbook.sheet(prepared), "film.thickness")).isNotNull();
    }

    @Test void inheritsPublishedHardnessDefinitionAfterLegacyMetadataDrifts() throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);
        var raw=parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx")).snapshot();
        var baseline=new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST,
                parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var snapshot=baseline.path("snapshot").deepCopy();
        WorkbookStructure.seed(json,snapshot,baseline.path("schema"),baseline.path("mapping"),"published");
        ((ObjectNode)LabWorkbook.definition(snapshot).path("fields").path("hardness.750g")).put("label","旧版硬度名称");
        var prepared=LabWorkbook.prepare(json,raw,snapshot,"new-file");
        var field=LabWorkbook.definition(prepared).path("fields").path("hardness.750g");
        assertThat(LabWorkbook.findField(LabWorkbook.sheet(prepared),"hardness.750g")).isNotNull();
        assertThat(field.path("local").asBoolean()).isFalse();
        assertThat(field.path("resultKind").asText()).isEqualTo("HARDNESS");
        assertThat(LabWorkbook.findField(LabWorkbook.sheet(prepared),"hardness.500g")).isNotNull();
    }

    @Test void readsPu62SynthesisWorkbookWithoutSkippingAnySheetWhenProvided() throws Exception {
        var path=System.getProperty("lab.pu62.workbook");org.junit.jupiter.api.Assumptions.assumeTrue(path!=null);
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);
        var catalog=new UnifiedLabTemplateCatalog(json);
        var pack=catalog.compile(UnifiedLabTemplateCatalog.SYNTHESIS,parser.parseInstance(
                getClass().getResourceAsStream("/templates/unified/synthesis.xlsx"))).payload();
        try(var stream=java.nio.file.Files.newInputStream(java.nio.file.Path.of(path))) {
            var source=parser.parseInstance(stream).snapshot();
            var prepared=LabWorkbook.prepare(json,source,pack.path("snapshot"),"pu62");
            var model=LabWorkbook.extract(json,prepared,json.createObjectNode(),"pu62");
            assertThat(LabWorkbookSheets.businessSheets(prepared)).hasSize(12);
            assertThat(model.path("sourceGroups")).hasSize(12);
            assertThat(model.path("formulaItems").size()).isGreaterThan(60);
            assertThat(model.path("templateInstance").path("issues")).isEmpty();
            for(var sheet:LabWorkbookSheets.businessSheets(prepared)) {
                assertThat(LabWorkbook.findField(sheet,"sample.experimentNo")[0]).isEqualTo(8);
                assertThat(LabWorkbook.findField(sheet,"formula.total")[0]).isEqualTo(23);
            }
        }
    }
    @Test void keepsConfirmedLocalFieldWhenTemplateContainsAnOlderPendingDefinition() throws Exception {
        var json = new ObjectMapper();
        var parser = new XlsxStructureParser(json);
        var pack = new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST,
                parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var baseline = pack.path("snapshot").deepCopy();
        var local = ((ObjectNode) LabWorkbook.definition(baseline)).withObject("/fields/LOCAL_hardness")
                .put("fieldCode", "LOCAL_hardness").put("label", "硬度：750g").put("groupId", "film")
                .put("scope", "SAMPLE").put("domain", "TEST").put("semantic", "VALUE")
                .put("resultKind", "TEXT").put("unit", "").put("local", true).put("confirmed", false);
        var source = baseline.deepCopy();
        var reviewed = ((ObjectNode) LabWorkbook.definition(source)).withObject("/fields/LOCAL_hardness");
        reviewed.put("confirmed", true).put("unit", "g");
        var sheet = LabWorkbook.sheet(source);
        LabWorkbook.cell(sheet, 72, 1).put("v", "硬度：750g").withObject("/custom/lab")
                .put("role", "LABEL").put("fieldCode", "LOCAL_hardness");
        var prepared = LabWorkbook.prepare(json, source, baseline, "local-review");
        assertThat(LabWorkbook.definition(prepared).at("/fields/LOCAL_hardness/confirmed").asBoolean()).isTrue();
        assertThat(LabWorkbook.definition(prepared).at("/fields/LOCAL_hardness/unit").asText()).isEqualTo("g");
        assertThat(local.path("confirmed").asBoolean()).isFalse();
    }
    @Test void matchesUniqueKnownLabelsWhenASectionTitleIsMissingOrAFieldMovesSections() throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);
        var pack=new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST,parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var source=json.createObjectNode();var sheet=source.withObject("/sheets/s").put("id","s").put("name","测试实验").put("rowCount",32);
        var definitions=LabWorkbook.definition(pack.path("snapshot")).path("fields");
        var codes=java.util.List.of("condition.substrate","condition.application","curing.mode","curing.equipment","curing.intensity","curing.energy");
        for(int i=0;i<codes.size();i++) {
            LabWorkbook.cell(sheet,6+i,1).put("v",definitions.path(codes.get(i)).path("label").asText());
            LabWorkbook.cell(sheet,6+i,2).put("v",i<4?"条件"+i:"200");
        }
        LabWorkbook.cell(sheet,12,0).put("v","树脂物性");
        LabWorkbook.cell(sheet,14,0).put("v","实验配方");
        LabWorkbook.cell(sheet,14,1).put("v",definitions.path("plan.variable").path("label").asText());
        for(int c=2;c<=6;c++)LabWorkbook.cell(sheet,14,c).put("v",(c-2)*3+"%B-2157");
        LabWorkbook.cell(sheet,15,1).put("v",definitions.path("sample.experimentNo").path("label").asText());
        LabWorkbook.cell(sheet,15,2).put("v","S001");
        LabWorkbook.cell(sheet,16,1).put("v","MAT-A");LabWorkbook.cell(sheet,16,2).put("v",100);
        LabWorkbook.cell(sheet,20,1).put("v",definitions.path("formula.total").path("label").asText());
        var prepared=LabWorkbook.prepare(json,source,pack.path("snapshot"),"missing-heading");
        WorkbookStructure.seed(json,prepared,pack.path("schema"),pack.path("mapping"),"missing-heading");
        var checked=WorkbookStructure.validate(json,prepared,WorkbookStructure.instance(prepared));
        var model=LabWorkbook.extract(json,prepared,json.createObjectNode(),"missing-heading");
        assertThat(checked.path("issues").findValuesAsText("code")).doesNotContain("UNBOUND_VALUE");
        assertThat(model.path("templateInstance").path("issues").findValuesAsText("code")).doesNotContain("UNBOUND_VALUE");
        for(int i=0;i<codes.size();i++)assertThat(LabWorkbook.findField(LabWorkbook.sheet(prepared),codes.get(i))[0]).isEqualTo(6+i);
        assertThat(LabWorkbook.findField(LabWorkbook.sheet(prepared),"plan.variable")[0]).isEqualTo(14);
    }

    @Test void checksCustomerWorkbookWhenProvided() throws Exception {
        var path=System.getProperty("lab.customer.workbook");
        org.junit.jupiter.api.Assumptions.assumeTrue(path!=null);
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);
        var pack=new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST,parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        try(var input=java.nio.file.Files.newInputStream(java.nio.file.Path.of(path))) {
            var prepared=LabWorkbook.prepare(json,parser.parseInstance(input).snapshot(),pack.path("snapshot"),"customer");
            WorkbookStructure.seed(json,prepared,pack.path("schema"),pack.path("mapping"),"customer");
            for(int pass=0;pass<2;pass++) {
                prepared=LabWorkbook.prepare(json,prepared,pack.path("snapshot"),"customer");
                var model=LabWorkbook.extract(json,prepared,json.createObjectNode(),"customer");
                assertThat(model.path("templateInstance").path("issues").findValuesAsText("code")).doesNotContain("UNBOUND_VALUE");
                assertThat(model.path("processSteps").findValuesAsText("fieldCode")).contains("condition.substrate","plan.variable");
            }
        }
    }

    @Test void reportsAnActuallyUnboundCellOnceAcrossBothValidators() throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);
        var pack=new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST,parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var source=pack.path("snapshot").deepCopy();
        var prepared=LabWorkbook.prepare(json,source,pack.path("snapshot"),"unbound");
        var outside=LabWorkbook.definition(prepared).path("lastRow").asInt()+2;
        LabWorkbook.cell(LabWorkbook.sheet(prepared),outside,2).put("v","待定位内容");
        WorkbookStructure.seed(json,prepared,pack.path("schema"),pack.path("mapping"),"unbound");
        for(int pass=0;pass<2;pass++) {
            var model=LabWorkbook.extract(json,prepared,json.createObjectNode(),"unbound");
            assertThat(java.util.stream.StreamSupport.stream(model.path("templateInstance").path("issues").spliterator(),false)
                .filter(i->i.path("code").asText().equals("UNBOUND_VALUE")&&i.path("address").asText().equals("C"+(outside+1)))).hasSize(1);
        }
    }

    @Test void keepsDeletedFieldsDeletedWhenAnEditedInstanceIsPreparedAgain() throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);var catalog=new UnifiedLabTemplateCatalog(json);
        var pack=catalog.compile(UnifiedLabTemplateCatalog.TEST,parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var snapshot=pack.path("snapshot").deepCopy();var sheet=LabWorkbook.sheet(snapshot);
        var instance=WorkbookStructure.seed(json,snapshot,pack.path("schema"),pack.path("mapping"),"delete-field");
        String removedCode="contact.water";
        var removedAt=LabWorkbook.findField(sheet,removedCode);assertThat(removedAt).isNotNull();
        String label=LabWorkbook.value(sheet,removedAt[0],1);
        instance.withArray("/model/fields").removeIf(f->f.path("fieldCode").asText().equals(removedCode));
        instance.withArray("/mapping").removeIf(b->b.path("fieldCode").asText().equals(removedCode));
        WorkbookStructure.attach(snapshot,instance);
        var prepared=LabWorkbook.prepare(json,snapshot,pack.path("snapshot"),"delete-field-save");
        var reopened=WorkbookStructure.seed(json,prepared,pack.path("schema"),pack.path("mapping"),"delete-field-reopen");
        assertThat(LabWorkbook.definition(prepared).path("fields").has(removedCode)).isFalse();
        assertThat(reopened.path("model").path("fields").findValuesAsText("fieldCode")).doesNotContain(removedCode);
        assertThat(reopened.path("model").path("fields").findValuesAsText("name")).doesNotContain(label);
        assertThat(LabWorkbook.value(LabWorkbook.sheet(prepared),removedAt[0],1)).isEqualTo(label);
    }

    @Test void duplicateAndUnlabelledSampleRowsRetainIndependentValues() throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);var catalog=new UnifiedLabTemplateCatalog(json);
        var pack=catalog.compile(UnifiedLabTemplateCatalog.TEST,parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var source=pack.path("snapshot").deepCopy();var sheet=LabWorkbook.sheet(source);
        int first=LabWorkbook.findField(sheet,"contact.water")[0], second=LabWorkbook.findField(sheet,"contact.hexadecane")[0];
        LabWorkbook.cell(sheet,second,1).put("v",LabWorkbook.value(sheet,first,1));
        int note=133;LabWorkbook.cell(sheet,note,1).put("v","");
        LabWorkbook.cell(sheet,135,1).put("v","验收结论");
        for(int c=2;c<10;c++){LabWorkbook.cell(sheet,6,c).put("v","S"+c);LabWorkbook.cell(sheet,first,c).put("v",c);LabWorkbook.cell(sheet,second,c).put("v",c+10);}
        LabWorkbook.cell(sheet,note,7).put("v","方案甲说明");LabWorkbook.cell(sheet,note,8).put("v","方案乙说明");
        var prepared=LabWorkbook.prepare(json,source,pack.path("snapshot"),"duplicates");
        var model=LabWorkbook.extract(json,prepared,json.createObjectNode(),"duplicates");
        assertThat(model.path("sourceGroups")).hasSize(8);
        assertThat(java.util.stream.StreamSupport.stream(model.path("templateInstance").path("issues").spliterator(),false).map(i->i.path("code").asText())).contains("DUPLICATE_FIELD");
        assertThat(java.util.stream.StreamSupport.stream(model.path("testResults").spliterator(),false).filter(i->i.has("duplicateOf")&&i.path("valueStatus").asText().equals("RECORDED"))).hasSize(8);
        assertThat(java.util.stream.StreamSupport.stream(model.path("processSteps").spliterator(),false).filter(i->i.path("supplemental").asBoolean()&&i.path("valueStatus").asText().equals("RECORDED"))).hasSize(2);
        var described=catalog.describe(UnifiedLabTemplateCatalog.TEST,prepared,json.createObjectNode()).payload();
        assertThat(java.util.stream.StreamSupport.stream(described.path("mapping").spliterator(),false).filter(i->i.path("experimentField").path("supplemental").asBoolean()).findFirst().orElseThrow().path("locator").has("labelRange")).isFalse();
        var exported=new SnapshotWorkbookExporter(json).export(LabWorkbook.present(json,prepared).snapshot(),json.createArrayNode(),json.createObjectNode(),null).content();
        var restored=parser.parseInstance(new ByteArrayInputStream(exported)).snapshot();
        var rebound=LabWorkbook.prepare(json,restored,pack.path("snapshot"),"roundtrip");
        var roundtrip=LabWorkbook.extract(json,rebound,json.createObjectNode(),"roundtrip");
        assertThat(java.util.stream.StreamSupport.stream(roundtrip.path("processSteps").spliterator(),false).filter(i->i.path("supplemental").asBoolean()&&i.path("valueStatus").asText().equals("RECORDED"))).hasSize(2);
    }
    @Test void invalidQuantityNeverClaimsTheObservedUnitWasGrams() {
        var json=new ObjectMapper();var field=json.createObjectNode().put("semantic","ACTUAL_QTY").put("resultKind","NUMBER").put("unit","g");
        var parsed=LabValues.parse(json,json.getNodeFactory().textNode("10000 mg"),field,"");
        assertThat(parsed.path("rawUnit").asText()).isEqualTo("mg");
        assertThat(parsed.path("unit").asText()).isEmpty();
        assertThat(parsed.path("parseStatus").asText()).isEqualTo("CONFLICT");
    }
    @Test void preservesAnEnteredTotalWhenTheRecipeIsIncomplete() throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);
        var pack=new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST,parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var snapshot=pack.path("snapshot").deepCopy();var sheet=LabWorkbook.sheet(snapshot);
        LabWorkbook.cell(sheet,6,2).put("v","S001");
        int start=LabWorkbook.definition(snapshot).path("formulaStartRow").asInt();
        int originalTotalRow=LabWorkbook.findField(sheet,"formula.total")[0];
        LabWorkbook.cell(sheet,start,1).put("v","MAT-A");LabWorkbook.cell(sheet,start,2).put("v",10);
        LabWorkbook.cell(sheet,start+1,1).put("v","MAT-B");
        var total=LabWorkbook.cell(sheet,originalTotalRow,2);total.remove("f");total.put("v",10.2);
        var prepared=LabWorkbook.prepare(json,snapshot,pack.path("snapshot"),"entered-total");
        var model=LabWorkbook.extract(json,prepared,json.createObjectNode(),"entered-total");
        assertThat(LabWorkbook.cell(LabWorkbook.sheet(prepared),originalTotalRow,2).path("v").asDouble()).isEqualTo(10.2);
        assertThat(model.path("formulaItems").get(0).path("formulaComplete").asBoolean()).isFalse();
        var exported=new SnapshotWorkbookExporter(json).export(LabWorkbook.present(json,prepared).snapshot(),json.createArrayNode(),json.createObjectNode(),null).content();
        var restored=parser.parseInstance(new ByteArrayInputStream(exported)).snapshot();
        var rebound=LabWorkbook.prepare(json,restored,pack.path("snapshot"),"entered-total-reimport");
        LabWorkbook.extract(json,rebound,json.createObjectNode(),"entered-total-reimport");
        var reboundSheet=LabWorkbook.sheet(rebound);var totalRow=LabWorkbook.findField(reboundSheet,"formula.total")[0];
        assertThat(LabWorkbook.cell(reboundSheet,totalRow,2).path("v").asDouble()).isEqualTo(10.2);
        assertThat(LabWorkbook.cell(reboundSheet,totalRow,2).hasNonNull("f")).isFalse();
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"string","number","integer","date","datetime","time","duration","boolean"})
    void preservesEveryLocalFieldTypeThroughResultExcelAndReimport(String type)throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);var catalog=new UnifiedLabTemplateCatalog(json);
        var pack=catalog.compile(UnifiedLabTemplateCatalog.TEST,parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var snapshot=pack.path("snapshot").deepCopy();var sheet=LabWorkbook.sheet(snapshot);
        sheet.withObject("/columnData/2").put("w",170);sheet.withObject("/rowData/138").put("h",36);
        LabWorkbook.cell(sheet,6,2).put("v","S001");LabWorkbook.cell(sheet,138,1).put("v","验收格式");
        LabWorkbook.cell(sheet,138,2).put("v",switch(type){case "date"->"2026-10-26";case "datetime"->"2026-10-26 12:34:56";case "time"->"12:34:56";case "duration"->"36:00:00";case "boolean"->"否";case "string"->"00123";default->"9";});
        double day=org.apache.poi.ss.usermodel.DateUtil.getExcelDate(java.time.LocalDate.of(2026,10,26));
        if(java.util.Set.of("date","datetime","time").contains(type)) {
            LabWorkbook.cell(sheet,138,2).put("v",type.equals("time")?0.5:day+(type.equals("datetime")?0.5:0));
            LabWorkbook.cell(sheet,138,2).putObject("s").putObject("n").put("pattern",type.equals("date")?"yyyy-mm-dd":type.equals("time")?"hh:mm:ss":"yyyy-mm-dd hh:mm:ss");
        }
        var instance=WorkbookStructure.seed(json,snapshot,pack.path("schema"),pack.path("mapping"),"types");
        instance.withArray("/model/fields").addObject().put("id","typed").put("bindingId","typed").put("fieldCode","INSTANCE_LOCAL.typed").put("name","验收格式").put("groupId","film").put("kind","SCALAR").put("valueType",type).put("fieldOrigin","INSTANCE_LOCAL").put("reviewStatus","CONFIRMED").withObject("/experimentField").put("domain","TEST").put("field","VALUE");
        instance.withArray("/mapping").addObject().put("bindingId","typed").put("fieldCode","INSTANCE_LOCAL.typed").put("parentBindingId","comparison").put("componentId","comparison").put("dataPath","/customFields/typed").put("mappingKind","REPEAT_FIELD").put("repeatAxis","COLUMN").put("bindingStatus","VALID")
            .withObject("/locator").put("sheetId",sheet.path("id").asText()).put("sheetName",sheet.path("name").asText()).put("labelRange","B139").put("address","C139:H139").put("valueRange","C139:H139");
        WorkbookStructure.attach(snapshot,instance);
        var prepared=LabWorkbook.prepare(json,snapshot,pack.path("snapshot"),"types");
        var bytes=new SnapshotWorkbookExporter(json).export(LabWorkbook.present(json,prepared).snapshot(),json.createArrayNode(),json.createObjectNode(),null).content();
        var restored=parser.parseInstance(new ByteArrayInputStream(bytes)).snapshot();
        var rebound=LabWorkbook.prepare(json,restored,pack.path("snapshot"),"types-reimport");
        assertThat(LabWorkbook.sheet(rebound).path("columnData").path("2").path("w").asDouble()).isCloseTo(170,within(2d));
        assertThat(LabWorkbook.definition(rebound).path("fields").path("INSTANCE_LOCAL.typed").path("valueType").asText()).isEqualTo(type);
        var described=catalog.describe(UnifiedLabTemplateCatalog.TEST,rebound,json.createObjectNode()).payload();
        var field=java.util.stream.StreamSupport.stream(described.path("schema").path("x-jsd-field-model").path("fields").spliterator(),false).filter(f->f.path("fieldCode").asText().equals("INSTANCE_LOCAL.typed")).findFirst().orElseThrow();
        assertThat(field.path("valueType").asText()).isEqualTo(type);
        assertThat(field.path("fieldOrigin").asText()).isEqualTo("INSTANCE_LOCAL");
        var again=LabWorkbook.extract(json,rebound,json.createObjectNode(),"types-reimport");
        var value=java.util.stream.StreamSupport.stream(again.path("testResults").spliterator(),false).filter(f->f.path("fieldCode").asText().equals("INSTANCE_LOCAL.typed")).findFirst().orElseThrow();
        assertThat(value.path("parseStatus").asText()).isNotEqualTo("CONFLICT");
        if(type.equals("date"))assertThat(value.path("value").asText()).isEqualTo("2026-10-26");
        if(type.equals("datetime"))assertThat(value.path("value").asText()).isEqualTo("2026-10-26 12:00:00");
        if(type.equals("time"))assertThat(value.path("value").asText()).isEqualTo("12:00:00");
    }
    @Test void editingLocalFieldTypeAndUnitReplacesItsPreviouslyTextParser()throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);var catalog=new UnifiedLabTemplateCatalog(json);
        var pack=catalog.compile(UnifiedLabTemplateCatalog.TEST,parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var snapshot=pack.path("snapshot").deepCopy();var sheet=LabWorkbook.sheet(snapshot);
        var instance=WorkbookStructure.seed(json,snapshot,pack.path("schema"),pack.path("mapping"),"unit-edit");
        var field=instance.withArray("/model/fields").addObject().put("id","water").put("bindingId","water").put("fieldCode","INSTANCE_LOCAL.water").put("name","涂料含水").put("groupId","coating").put("kind","SCALAR").put("valueType","number").put("unit","g").put("fieldOrigin","INSTANCE_LOCAL").put("reviewStatus","CONFIRMED");
        field.withObject("/experimentField").put("domain","TEST").put("field","VALUE");
        instance.withArray("/mapping").addObject().put("bindingId","water").put("fieldCode","INSTANCE_LOCAL.water").put("parentBindingId","comparison").put("componentId","comparison").put("dataPath","/customFields/water").put("mappingKind","REPEAT_FIELD").put("repeatAxis","COLUMN").put("bindingStatus","VALID")
            .withObject("/locator").put("sheetId",sheet.path("id").asText()).put("sheetName",sheet.path("name").asText()).put("labelRange","B139").put("address","C139:H139").put("valueRange","C139:H139");
        var definitions=(ObjectNode)LabWorkbook.definition(snapshot).path("fields");
        definitions.putObject("INSTANCE_LOCAL.water").put("local",true).put("resultKind","TEXT").put("unit","%");
        var gradeCode=java.util.stream.StreamSupport.stream(java.util.Spliterators.spliteratorUnknownSize(definitions.fields(),0),false).filter(entry->entry.getValue().path("resultKind").asText().equals("ADHESION")).findFirst().orElseThrow().getKey();
        WorkbookStructure.attach(snapshot,instance);LabStructureAdapter.apply(json,snapshot);
        var updated=definitions.path("INSTANCE_LOCAL.water");
        assertThat(updated.path("resultKind").asText()).isEqualTo("NUMBER");assertThat(updated.path("unit").asText()).isEqualTo("g");
        assertThat(LabValues.parse(json,json.getNodeFactory().numberNode(9),updated,"General").path("value").decimalValue()).isEqualByComparingTo("9");
        assertThat(definitions.path(gradeCode).path("resultKind").asText()).isEqualTo("ADHESION");
        field.put("valueType","string").put("unit","");WorkbookStructure.attach(snapshot,instance);LabStructureAdapter.apply(json,snapshot);
        assertThat(updated.path("resultKind").asText()).isEqualTo("TEXT");assertThat(updated.path("unit").asText()).isEmpty();
    }
    @Test void seedsTheBoundVersionWithoutChangingGroupsOrLosingSourceIdentities()throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);var catalog=new UnifiedLabTemplateCatalog(json);
        for(var kind:java.util.List.of("test","synthesis")) {
            var pack=catalog.compile(kind.equals("test")?UnifiedLabTemplateCatalog.TEST:UnifiedLabTemplateCatalog.SYNTHESIS,
                parser.parseInstance(getClass().getResourceAsStream("/templates/unified/"+kind+".xlsx"))).payload();
            var snapshot=LabWorkbook.prepare(json,parser.parseInstance(getClass().getResourceAsStream("/unified-lab/"+kind+"-example.xlsx")).snapshot(),pack.path("snapshot"),"acceptance");
            var def=LabWorkbook.definition(snapshot);
            var sheet=LabWorkbook.sheet(snapshot);
            var identity=LabWorkbook.findField(sheet,"sample.experimentNo")[0];
            for(int i=0;i<6;i++) {
                int col=def.path("firstSampleColumn").asInt()+i;
                if(LabWorkbook.value(sheet,identity,col).isBlank())LabWorkbook.cell(sheet,identity,col).put("v","S"+i);
            }
            var source=LabWorkbook.extract(json,snapshot,json.createObjectNode(),"acceptance");
            var instance=WorkbookStructure.seed(json,snapshot,pack.path("schema"),pack.path("mapping"),"acceptance");
            assertThat(instance.path("model").path("groups")).isEqualTo(pack.path("schema").path("x-jsd-field-model").path("groups"));
            assertThat(instance.path("records")).hasSize(6);
            for(int i=0;i<6;i++)assertThat(instance.path("records").get(i).path("id")).isEqualTo(source.path("templateInstance").path("sampleOrder").get(i));
            var expected=pack.path("schema").path("x-jsd-field-model").path("fields");
            for(var field:expected) {
                var actual=java.util.stream.StreamSupport.stream(instance.path("model").path("fields").spliterator(),false)
                    .filter(f->f.path("id").equals(field.path("id"))).findFirst().orElseThrow();
                for(var key:java.util.List.of("name","groupId","unit","valueType","required","experimentField"))assertThat(actual.path(key)).as(key).isEqualTo(field.path(key));
            }
            var before=snapshot.deepCopy();var again=WorkbookStructure.seed(json,snapshot,pack.path("schema"),pack.path("mapping"),"another-seed");
            assertThat(again).isEqualTo(instance);assertThat(snapshot).isEqualTo(before);
        }
    }
    @Test void genericLocalFieldsKeepTheirMeaningAndStayOutOfTrainingAcrossExcelRoundTrip()throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);var catalog=new UnifiedLabTemplateCatalog(json);
        var pack=catalog.compile(UnifiedLabTemplateCatalog.TEST,parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var snapshot=pack.path("snapshot").deepCopy();var sheet=LabWorkbook.sheet(snapshot);
        LabWorkbook.cell(sheet,0,1).put("v","Generic test");LabWorkbook.cell(sheet,1,1).put("v","Tester");LabWorkbook.cell(sheet,1,3).put("v","2026-10-25");
        int start=LabWorkbook.definition(snapshot).path("formulaStartRow").asInt();
        LabWorkbook.cell(sheet,6,2).put("v","S001");LabWorkbook.cell(sheet,start,1).put("v","MAT-A");LabWorkbook.cell(sheet,start,2).put("v",100);
        LabWorkbook.cell(sheet,138,1).put("v","临时耐湿热");LabWorkbook.cell(sheet,138,2).put("v","轻微发白");
        var instance=WorkbookStructure.seed(json,snapshot,pack.path("schema"),pack.path("mapping"),"instance");
        instance.withArray("/model/fields").addObject().put("id","new-field").put("bindingId","new-binding").put("fieldCode","INSTANCE_LOCAL.test.FIELD_generic").put("name","临时耐湿热").put("groupId","film").put("kind","SCALAR").put("valueType","string").put("fieldOrigin","INSTANCE_LOCAL").put("reviewStatus","CONFIRMED").withObject("/experimentField").put("domain","TEST").put("field","VALUE");
        var binding=instance.withArray("/mapping").addObject().put("bindingId","new-binding").put("fieldCode","INSTANCE_LOCAL.test.FIELD_generic").put("parentBindingId","comparison").put("componentId","comparison").put("dataPath","/customFields/new-field").put("mappingKind","REPEAT_FIELD").put("repeatAxis","COLUMN").put("bindingStatus","VALID");
        binding.withObject("/locator").put("sheetId",sheet.path("id").asText()).put("sheetName",sheet.path("name").asText()).put("labelRange","B139").put("address","C139:H139").put("valueRange","C139:H139");
        WorkbookStructure.attach(snapshot,instance);
        var prepared=LabWorkbook.prepare(json,snapshot,pack.path("snapshot"),"generic");var model=LabWorkbook.extract(json,prepared,json.createObjectNode(),"generic");
        assertThat(model.path("sourceGroups")).hasSize(1);assertThat(model.path("templateInstance").path("issues")).isEmpty();
        var description=catalog.describe(UnifiedLabTemplateCatalog.TEST,prepared,json.createObjectNode()).payload();
        var found=false;for(var b:description.path("mapping"))if(b.path("fieldCode").asText().equals("INSTANCE_LOCAL.test.FIELD_generic")){found=true;assertThat(b.path("trainingEligible").asBoolean()).isFalse();}
        assertThat(found).isTrue();
        var bytes=new SnapshotWorkbookExporter(json).export(LabWorkbook.present(json,prepared).snapshot(),json.createArrayNode(),json.createObjectNode(),null).content();
        var restored=parser.parseInstance(new ByteArrayInputStream(bytes)).snapshot();
        assertThat(WorkbookStructure.instance(restored).isObject()).isFalse();
        var rebound=LabWorkbook.prepare(json,restored,pack.path("snapshot"),"reimport");
        var at=LabWorkbook.findField(LabWorkbook.sheet(rebound),"INSTANCE_LOCAL.test.FIELD_generic");assertThat(at).isNotNull();
        assertThat(LabWorkbook.value(LabWorkbook.sheet(rebound),at[0],2)).isEqualTo("轻微发白");
        var again=LabWorkbook.extract(json,rebound,json.createObjectNode(),"reimport");
        assertThat(again.path("sourceGroups").get(0).path("sampleKey")).isEqualTo(model.path("sourceGroups").get(0).path("sampleKey"));
    }
}
