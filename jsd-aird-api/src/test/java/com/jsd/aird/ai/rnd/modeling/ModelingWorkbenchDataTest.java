package com.jsd.aird.ai.rnd.modeling;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ModelingWorkbenchDataTest {
    private final ObjectMapper json = new ObjectMapper();
    private final ModelingWorkbenchService service = new ModelingWorkbenchService(null, json, null, null, null, null, null, null, null);

    @Test
    void freezesAllSelectedRecordsForChecksAndKeepsOnlyNormalizedCompleteRowsForRegistration() {
        var id = UUID.randomUUID();
        var data = dataset();
        var rows = data.withArray("rows");
        rows.addObject().put("id", "missing").put("label", "缺少固含").putObject("values").put("y", 20).put("constant", "PET");
        rows.addObject().put("id", "invalid").putObject("values").put("x", "0x10").put("y", 20).put("constant", "PET");
        var command = new ModelingWorkbenchService.TrainCommand(id, List.of(id), List.of("x", "constant"), "y", null);
        ObjectNode frozen = ReflectionTestUtils.invokeMethod(service, "freezeRequest", data, command, List.of(id));
        assertThat(frozen).isNotNull();
        assertThat(frozen.path("rowCount").asInt()).isEqualTo(6);
        assertThat(frozen.path("selectedRowCount").asInt()).isEqualTo(8);
        assertThat(frozen.path("selectedRows").size()).isEqualTo(8);
        assertThat(frozen.path("selectedRows").get(6).path("label").asText()).isEqualTo("缺少固含");
        assertThat(frozen.path("rows").size()).isEqualTo(6);
        assertThat(frozen.path("rows").get(0).path("values").path("x").isNumber()).isTrue();
        assertThat(frozen.path("rows").get(0).path("values").path("constant").asText()).isEqualTo("PET");
        assertThat(frozen.path("xColumns").size()).isEqualTo(2);
    }

    @Test
    void uncheckedRecordsDoNotEnterTrainingOrDiagnostics() {
        var id = UUID.randomUUID();
        var data = dataset();
        data.withArray("rows").addObject().put("id", "unchecked").putObject("values").put("x", "bad");
        var command = new ModelingWorkbenchService.TrainCommand(id, List.of(id), List.of("x"), "y",
                Map.of(id.toString(), List.of("row-0", "row-1", "row-2", "row-3", "row-4", "row-5")));
        ObjectNode frozen = ReflectionTestUtils.invokeMethod(service, "freezeRequest", data, command, List.of(id));
        assertThat(frozen.path("selectedRows").size()).isEqualTo(6);
        assertThat(frozen.path("rows").size()).isEqualTo(6);
    }

    @Test
    void rejectsInputsThatCannotDistinguishAnyCompleteRecords() {
        var id = UUID.randomUUID();
        var command = new ModelingWorkbenchService.TrainCommand(id, List.of(id), List.of("constant"), "y", null);
        assertThatThrownBy(() -> ReflectionTestUtils.invokeMethod(service, "freezeRequest", dataset(), command, List.of(id)))
                .hasMessageContaining("所选 X 在完整记录中都没有变化");
    }

    @Test void ordinaryModelingAllowsPartialRecipeInputsAndKeepsTheMissingMaterialMetadata() {
        var id=UUID.randomUUID();var data=formulaDataset();
        var x=data.path("columns").get(0).path("code").asText();
        var command=new ModelingWorkbenchService.TrainCommand(id,List.of(id),List.of(x),"y",null);
        ObjectNode frozen=ReflectionTestUtils.invokeMethod(service,"freezeRequest",data,command,List.of(id));
        assertThat(frozen.path("rows")).hasSize(6);
        assertThat(frozen.path("xColumns")).hasSize(1);
        assertThat(frozen.path("materialColumns")).hasSize(2);
    }

    @Test void aMaterialRatioCanBeYWithoutRequiringItAsAnInput() {
        var id=UUID.randomUUID();var data=formulaDataset();
        var x=data.path("columns").get(0).path("code").asText();
        var y=data.path("columns").get(1).path("code").asText();
        var command=new ModelingWorkbenchService.TrainCommand(id,List.of(id),List.of(x,"y"),y,null);
        ObjectNode frozen=ReflectionTestUtils.invokeMethod(service,"freezeRequest",data,command,List.of(id));
        assertThat(frozen.path("rows")).hasSize(6);
        assertThat(frozen.path("yColumn").path("code").asText()).isEqualTo(y);
        assertThat(frozen.path("xColumns").findValuesAsText("code")).doesNotContain(y);
    }

    @Test void pairedCoatingTrainingUsesBothRecipesWithSeparateDenominators() {
        var datasetId=UUID.randomUUID();
        var data=dataset().put("pairedSamples",true);
        var columns=data.withArray("columns");
        columns.removeAll();
        for(var stage:List.of("SYNTHESIS","TEST")) for(var material:List.of("A","B"))
            columns.addObject().put("code",stage+material).put("name",stage+material).put("kind","NUMERIC")
                    .put("unit","g").put("compositionBasis","MASS_AMOUNT").put("semanticType","MATERIAL_AMOUNT")
                    .put("modelingStage",stage).put("modelingRole","INPUT");
        columns.addObject().put("code","y").put("name","耐磨次数").put("kind","NUMERIC")
                .put("modelingStage","FILM").put("modelingRole","TARGET");
        int n=0;
        for(var row:data.path("rows")) {
            ((ObjectNode)row).put("synthesisExperimentId","synthesis-"+n).putObject("values")
                    .put("SYNTHESISA",50+n).put("SYNTHESISB",50).put("TESTA",4+n).put("TESTB",16).put("y",20+n);
            n++;
        }
        ReflectionTestUtils.invokeMethod(service,"normalizeMaterialAmounts",data);
        var first=data.path("rows").get(0).path("values");
        assertThat(first.path("SYNTHESISA").asDouble()).isEqualTo(50);
        assertThat(first.path("TESTA").asDouble()).isEqualTo(20);
        var command=new ModelingWorkbenchService.TrainCommand(datasetId,List.of(datasetId),List.of("SYNTHESISA","TESTA"),
                "y",null,null,true,true);
        ObjectNode frozen=ReflectionTestUtils.invokeMethod(service,"freezeRequest",data,command,List.of(datasetId));
        assertThat(frozen.path("rows")).hasSize(6);
        assertThat(frozen.path("rows").get(0).path("synthesisExperimentId").asText()).isEqualTo("synthesis-0");
        ((ObjectNode)columns.get(4)).put("modelingStage","RESIN");
        assertThatThrownBy(()->ReflectionTestUtils.invokeMethod(service,"freezeRequest",data,command,List.of(datasetId)))
                .hasMessageContaining("该检测阶段");
    }

    @Test void confirmedBlankSynthesisAmountsPreserveRecordedCharges() {
        var data = dataset().put("pairedSamples", true);
        var columns = data.withArray("columns");
        columns.removeAll();
        for (var code : List.of("recorded", "blank", "test")) {
            columns.addObject().put("code", code).put("unit", "g")
                    .put("compositionBasis", "MASS_AMOUNT").put("semanticType", "MATERIAL_AMOUNT")
                    .put("modelingStage", code.equals("test") ? "TEST" : "SYNTHESIS");
        }
        var row = (ObjectNode) data.path("rows").get(0);
        row.putObject("values").put("recorded", 25).put("test", 10);
        row.putObject("cellStates").put("recorded", "MISSING").put("blank", "MISSING").put("test", "MISSING");
        ReflectionTestUtils.invokeMethod(service, "normalizeMaterialAmounts", data, true);

        assertThat(row.path("values").path("recorded").asInt()).isEqualTo(100);
        assertThat(row.path("values").path("blank").asInt(-1)).isZero();
        assertThat(row.path("values").has("test")).isFalse();
    }

    private ObjectNode formulaDataset() {
        var data=json.createObjectNode().put("name","涂层配方");
        var columns=data.putArray("columns");
        var resin=UUID.randomUUID().toString();var additive=UUID.randomUUID().toString();
        for(var material:List.of(resin,additive))columns.addObject().put("code","formula:"+material)
                .put("name",material).put("kind","NUMERIC").put("unit","%")
                .put("materialId",material).put("semanticType","MATERIAL_RATIO").put("mappingStatus","MAPPED").put("compositionBasis","MASS_PERCENT");
        columns.addObject().put("code","y").put("name","耐磨").put("kind","NUMERIC");
        var rows=data.putArray("rows");
        for(int i=0;i<6;i++)rows.addObject().put("id","row-"+i).putObject("values")
                .put("formula:"+resin,70+i).put("formula:"+additive,30-i).put("y",200+i*10);
        return data;
    }

    private ObjectNode dataset() {
        var data = json.createObjectNode().put("name", "涂层配方");
        var columns = data.putArray("columns");
        columns.addObject().put("code", "x").put("name", "固含").put("kind", "NUMERIC");
        columns.addObject().put("code", "constant").put("name", "基材").put("kind", "CATEGORICAL");
        columns.addObject().put("code", "y").put("name", "耐磨次数").put("kind", "NUMERIC");
        var rows = data.putArray("rows");
        for (int i = 0; i < 6; i++) rows.addObject().put("id", "row-" + i).put("label", "涂层 " + i)
                .putObject("values").put("x", " " + (30 + i) + " ").put("constant", " PET ").put("y", i * 10);
        return data;
    }
}
