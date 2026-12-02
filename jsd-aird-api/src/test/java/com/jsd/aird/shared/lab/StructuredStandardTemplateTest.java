package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.shared.excel.WorkbookStructure;
import com.jsd.aird.shared.office.SnapshotWorkbookExporter;
import com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog;
import com.jsd.aird.tpl.infrastructure.XlsxStructureParser;
import java.io.ByteArrayInputStream;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;

class StructuredStandardTemplateTest {
    private final ObjectMapper json = new ObjectMapper();
    private final XlsxStructureParser parser = new XlsxStructureParser(json);

    @Test
    void keepsOldFormsAndBindsOptionalFieldsAfterExcelRoundTrip() throws Exception {
        for (var kind : List.of("synthesis", "test")) {
            boolean test = kind.equals("test");
            try (var input = getClass().getResourceAsStream("/templates/unified/" + kind + ".xlsx")) {
                var original = parser.parseInstance(input);
                var code = test ? UnifiedLabTemplateCatalog.TEST : UnifiedLabTemplateCatalog.SYNTHESIS;
                var template = new UnifiedLabTemplateCatalog(json).compile(code, original).payload();
                var baseline = template.path("snapshot");
                assertThat(LabWorkbook.supported(baseline)).isTrue();
                var old = LabWorkbook.prepare(json, original.snapshot(), baseline, "old-" + kind);
                var oldDefinition = LabWorkbook.definition(old);
                var instance = WorkbookStructure.seed(json, baseline.deepCopy(), template.path("schema"),
                        template.path("mapping"), "instance-" + kind);
                if (test) {
                    assertThat(template.toString()).doesNotContain("结构化测试补充", "structuredDetails",
                            "bake.method", "condition.substrateThickness", "condition.wetFilmThickness",
                            "coating.theoreticalSolids", "mechanical.curvature.after12h",
                            "adhesion.pc.after3Days", "adhesion.pet.after3Days");
                    assertThat(LabWorkbook.definition(baseline).path("lastRow").asInt()).isEqualTo(190);
                    int row = 97;
                    for (int cycles : List.of(10, 30, 50, 100, 150, 200, 250, 300)) {
                        for (String metric : List.of("deltaE", "uva", "uvb", "uvc", "uvv", "haze")) {
                            String fieldCode = "quv." + cycles + "." + metric;
                            var field = find(instance.path("model").path("fields"), fieldCode);
                            var locator = find(instance.path("mapping"), fieldCode).path("locator");
                            assertThat(field.path("name").asText()).isEqualTo(LabWorkbook.value(LabWorkbook.sheet(baseline), row - 1, 1));
                            assertThat(locator.path("labelRange").asText()).isEqualTo("B" + row);
                            assertThat(locator.path("valueRange").asText()).isEqualTo("C" + row + ":H" + row);
                            row++;
                        }
                    }
                } else {
                    assertThat(template.toString()).doesNotContain("结构化工艺补充", "structuredDetails",
                            "process.additionOilTemperature", "design.theoreticalSolids");
                    var material = instance.path("execution").path("listProjections").get(0);
                    assertThat(material.path("labelField").path("name").asText()).isEqualTo("物料编号");
                    assertThat(material.path("labelRange").asText()).isEqualTo("B11:B23");
                    assertThat(material.path("valueRange").asText()).isEqualTo("D11:I23");
                }
                assertThat(oldDefinition.path("formulaStartRow").asInt())
                        .isEqualTo(LabWorkbook.definition(baseline).path("formulaStartRow").asInt());
                assertThat(LabWorkbook.findField(LabWorkbook.sheet(old), "formula.total"))
                        .containsExactly(test ? 64 : 23, 1);

                var source = (ObjectNode) baseline.deepCopy();
                var sheet = LabWorkbook.sheet(source);
                int column = LabWorkbook.definition(source).path("firstSampleColumn").asInt();
                put(sheet, column, "sample.experimentNo", "sample-1");
                if (test) {
                    put(sheet, column, "resin.materialCode", "SJ-253");
                    put(sheet, column, "hardness.1000g", "2H");
                } else {
                    LabWorkbook.cell(sheet, 10, 1).put("v", "MAT-001");
                    LabWorkbook.cell(sheet, 10, 2).put("v", "物料一");
                    LabWorkbook.cell(sheet, 10, column).put("v", 20);
                }
                var bytes = new SnapshotWorkbookExporter(json).export(source, json.createArrayNode(), null, null).content();
                var reopened = LabWorkbook.prepare(json, parser.parseInstance(new ByteArrayInputStream(bytes)).snapshot(),
                        baseline, "new-" + kind);
                var model = LabWorkbook.extract(json, reopened, json.createObjectNode(), "new-" + kind);
                assertThat(model.path("sourceGroups")).hasSize(1);
                assertThat(model.path("templateInstance").path("issues")).isEmpty();
                if (test) {
                    assertThat(model.path("formulaItems")).isEmpty();
                    var result = find(model.path("testResults"), "hardness.1000g");
                    assertThat(result.path("value").asText()).isEqualTo("2H");
                    assertThat(result.path("parseStatus").asText()).isEqualTo("GRADE");
                } else {
                    var material = model.path("formulaItems").get(0);
                    assertThat(material.path("materialCode").asText()).isEqualTo("MAT-001");
                    assertThat(material.path("materialName").asText()).isEqualTo("物料一");
                }
            }
        }
    }

    private static void put(ObjectNode sheet, int sampleColumn, String code, String value) {
        var at = LabWorkbook.findField(sheet, code);
        LabWorkbook.cell(sheet, at[0], sampleColumn).put("v", value);
    }

    private static JsonNode find(JsonNode array, String code) {
        for (var item : array) if (code.equals(item.path("fieldCode").asText())) return item;
        throw new AssertionError("Missing field " + code);
    }
}
