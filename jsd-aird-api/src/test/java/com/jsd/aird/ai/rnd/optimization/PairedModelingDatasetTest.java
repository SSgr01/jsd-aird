package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class PairedModelingDatasetTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void sharesResinAcrossVariantsAndKeepsRecipeStagesAndMetricTargetsSeparate() throws Exception {
        var projection = new HistorySampleProjection(json);
        var synthesisId = UUID.randomUUID();
        var testId = UUID.randomUUID();
        var synthesis = project(projection,synthesisId,"""
            {"sourceGroups":[
              {"sampleKey":"a","sourceIdentity":"F-1886-1","batchNo":"A1"},
              {"sampleKey":"b","sourceIdentity":"F-1886-1","batchNo":"A2"},
              {"sampleKey":"c","sourceIdentity":"F-1886-2"}
             ],"formulaItems":[
              {"sampleKey":"a","materialName":"S-5","compositionBasis":"MASS_AMOUNT","actualQty":40},
              {"sampleKey":"b","materialName":"S-5","compositionBasis":"MASS_AMOUNT","actualQty":60}
             ]}
            """);
        var test = project(projection,testId,"""
            {"sourceGroups":[
              {"sampleKey":"t1","sourceIdentity":"涂料一","batchNo":"A2"},
              {"sampleKey":"t2","sourceIdentity":"涂料二","batchNo":"A2"},
              {"sampleKey":"t3","sourceIdentity":"同号批次不明"},
              {"sampleKey":"t4","sourceIdentity":"F-1886-2"}
            ],"formulaItems":[
              {"sampleKey":"t1","materialName":"S-5","compositionBasis":"MASS_AMOUNT","actualQty":10},
              {"sampleKey":"t2","materialName":"S-5","compositionBasis":"MASS_AMOUNT","actualQty":15}
            ],"testResults":[
              {"sampleKey":"t1","fieldCode":"resin.materialCode","trainingEligible":false,"rawValue":"F-1886-1"},
              {"sampleKey":"t2","trainingEligible":false,"rawValue":"Ｆ-1886-1","sourceRefs":[{"bindingId":"s969a87ee6a32312c.resin.materialCode"}]},
              {"sampleKey":"t3","fieldCode":"resin.materialCode","trainingEligible":false,"rawValue":"F-1886-1"},
              {"sampleKey":"t1","fieldCode":"resin.solids","testItem":"树脂固含","rawValue":42,"unit":"%","testStage":"resin"},
              {"sampleKey":"t2","testItem":"PC附着力","rawValue":"5B","labelPathSegments":["涂层性能","PC附着力"],"sourceRefs":[{"bindingId":"s969a87ee6a32312c.adhesion.pc"}]}
            ]}
            """);
        var result = new PairedModelingDataset(json).assemble(List.of(synthesisId,testId),List.of(synthesis),List.of(test));
        var rows = result.path("rows");
        assertThat(rows.size()).isEqualTo(2);
        assertThat(rows.get(0).path("synthesisSampleNo").asText()).isEqualTo("F-1886-1");
        assertThat(rows.get(0).path("sampleNo").asText()).isEqualTo("涂料一");
        assertThat(rows.get(0).path("id")).isNotEqualTo(rows.get(1).path("id"));
        var columns = result.path("columns");
        String synthInput = column(columns,"SYNTHESIS").path("code").asText();
        String testInput = column(columns,"TEST").path("code").asText();
        assertThat(rows.get(0).path("values").path(synthInput).asInt()).isEqualTo(60);
        assertThat(rows.get(1).path("values").path(synthInput).asInt()).isEqualTo(60);
        assertThat(rows.get(0).path("values").path(testInput).asInt()).isEqualTo(10);
        assertThat(rows.get(1).path("values").path(testInput).asInt()).isEqualTo(15);
        assertThat(column(columns,"RESIN").path("modelingRole").asText()).isEqualTo("TARGET");
        assertThat(column(columns,"FILM").path("modelingRole").asText()).isEqualTo("TARGET");
        assertThat(result.path("pairingIssues").size()).isEqualTo(2);
        assertThat(result.path("pairingIssues").get(0).path("candidates").size()).isEqualTo(2);
        assertThat(result.path("pairingIssues").get(1).path("message").asText()).contains("缺少");
    }

    private JsonNode project(HistorySampleProjection projection, UUID id, String model) throws Exception {
        return projection.dataset(id,"实验",List.of(new OptimizationRepository.HistoryRecordRow(
                UUID.randomUUID(),UUID.randomUUID(),"EX-1","实验",json.readTree(model),Instant.EPOCH)),
                Map.of(),new MaterialCatalogSnapshot(Map.of(),Map.of(),java.util.Set.of()));
    }

    private JsonNode column(JsonNode columns,String stage) {
        for(var column:columns) if(stage.equals(column.path("modelingStage").asText())) return column;
        throw new AssertionError(stage);
    }
}
