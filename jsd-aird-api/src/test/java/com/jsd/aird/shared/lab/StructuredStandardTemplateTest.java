package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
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
                var old = LabWorkbook.prepare(json, original.snapshot(), baseline, "old-" + kind);
                var oldDefinition = LabWorkbook.definition(old);
                var fields = LabWorkbook.definition(baseline).path("fields");
                var codeToCheck = test ? "bake.method" : "process.additionOilTemperature";
                assertThat(fields.path(codeToCheck).path("required").asBoolean()).isFalse();
                assertThat(LabWorkbook.findField(LabWorkbook.sheet(old), codeToCheck)).isNull();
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
                    put(sheet, column, "bake.method", "杯子法");
                    put(sheet, column, "mechanical.curvature.after12h", "反翘 18mm");
                } else {
                    put(sheet, column, "process.additionOilTemperature", "105℃");
                    put(sheet, column, "process.addition.time", "3h");
                    put(sheet, column, "design.theoreticalSolids", "73%");
                }
                var bytes = new SnapshotWorkbookExporter(json).export(source, json.createArrayNode(), null, null).content();
                var reopened = LabWorkbook.prepare(json, parser.parseInstance(new ByteArrayInputStream(bytes)).snapshot(),
                        baseline, "new-" + kind);
                var model = LabWorkbook.extract(json, reopened, json.createObjectNode(), "new-" + kind);
                assertThat(model.path("sourceGroups")).hasSize(1);
                assertThat(model.path("templateInstance").path("issues")).isEmpty();
                if (test) {
                    assertThat(find(model.path("processSteps"), "bake.method").path("value").asText()).isEqualTo("杯子法");
                    assertThat(model.path("formulaItems")).isEmpty();
                    var result = find(model.path("testResults"), "mechanical.curvature.after12h");
                    assertThat(result.path("value").asInt()).isEqualTo(18);
                    assertThat(result.path("direction").asText()).isEqualTo("REVERSE");
                    assertThat(result.path("testCondition").path("holdTimeHours").asInt()).isEqualTo(12);
                } else {
                    var steps = model.path("processSteps");
                    assertThat(find(steps, "process.additionOilTemperature").path("value").asInt()).isEqualTo(105);
                    assertThat(find(steps, "process.addition.time").path("value").asInt()).isEqualTo(10_800);
                    assertThat(find(steps, "design.theoreticalSolids").path("value").asInt()).isEqualTo(73);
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
