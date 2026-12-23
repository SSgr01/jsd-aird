package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.ai.rnd.modeling.ConfigurationHashing;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.ops.application.port.AuditLogFacade;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.error.ApiErrorCode;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class HistoricalOptimizationFrozenDataTest {
    @Test void previewLooksUpOnlyTheChosenDatasetAndRetainsTheProjectedSamples() {
        var json=new ObjectMapper();var repository=mock(OptimizationRepository.class);
        var org=UUID.randomUUID();var dataset=UUID.randomUUID();var experiment=UUID.randomUUID();var version=UUID.randomUUID();
        when(repository.historyDatasetName(org,dataset)).thenReturn(Optional.of("水性丙烯酸记录"));
        var model=json.createObjectNode();model.putObject("dynamicValues").put("固含量",45);
        var materials = model.putArray("formulaItems");
        materials.addObject().put("materialName", "树脂").put("unit", "g").put("compositionBasis", "MASS_AMOUNT").put("actualQty", 80);
        materials.addObject().put("materialName", "助剂").put("unit", "g").put("compositionBasis", "MASS_AMOUNT").put("actualQty", 120);
        when(repository.historyRecords(org,dataset)).thenReturn(List.of(new OptimizationRepository.HistoryRecordRow(experiment,version,"B-3616","水性丙烯酸",model,Instant.EPOCH)));
        when(repository.historyFieldNames(org)).thenReturn(Map.of());
        when(repository.materialCatalog(org)).thenReturn(MaterialCatalogSnapshot.empty());
        var service=new OptimizationService(repository,null,null,null,null,mock(AuthorizationService.class),json,null);
        ActorContext.set(new Actor(org,UUID.randomUUID(),"researcher"));
        try {
            var result=service.historyDataset(dataset);
            assertThat(result.path("rowCount").asInt()).isEqualTo(1);
            assertThat(result.path("rows").get(0).path("sourceExperimentId").asText()).isEqualTo(experiment.toString());
            assertThat(result.at("/rows/0/values").path("input:固含量").asInt()).isEqualTo(45);
            var optimizationColumn = result.at("/columns/0");
            assertThat(optimizationColumn.path("unit").asText()).isEqualTo("%");
            assertThat(result.at("/rows/0/values").path(optimizationColumn.path("code").asText()).asInt()).isEqualTo(40);
            var modeling = service.modelingHistoryDataset(dataset);
            var modelingColumn = modeling.at("/columns/0");
            assertThat(modelingColumn.path("unit").asText()).isEqualTo("g");
            assertThat(modeling.at("/rows/0/values").path(modelingColumn.path("code").asText()).asInt()).isEqualTo(80);
            verify(repository,never()).historyDatasets(any(),any());
        } finally {ActorContext.clear();}
    }
    @Test void submissionRechecksAccessWithoutReloadingEveryFullSourceReport() {
        var json=new ObjectMapper();var repository=mock(OptimizationRepository.class);
        when(repository.jdbc()).thenReturn(mock(JdbcTemplate.class));
        var org=UUID.randomUUID();var datasetId=UUID.randomUUID();var experiment=UUID.randomUUID();var version=UUID.randomUUID();
        when(repository.materialCatalog(org)).thenReturn(MaterialCatalogSnapshot.empty());
        var source=mock(com.jsd.aird.rnd.api.ResearchExperimentFacade.class);
        var service=spy(new OptimizationService(repository,null,new ConfigurationHashing(json),null,null,mock(AuthorizationService.class),json,source));
        var dataset=json.createObjectNode().put("id",datasetId.toString()).put("name","水性丙烯酸");
        dataset.putArray("rows").addObject().put("id","sample-1").put("sourceExperimentId",experiment.toString()).put("versionId",version.toString());
        doReturn(dataset).when(service).historyDataset(datasetId);
        var request=json.createObjectNode().put("mode","HISTORICAL_GP_BO").put("datasetId",datasetId.toString());
        ActorContext.set(new Actor(org,UUID.randomUUID(),"researcher"));
        try {
            assertThatThrownBy(()->service.submit(request,"sample-access-check")).isInstanceOf(ApiException.class);
            verify(source).requireReadableVersion(org,experiment,version);
            verify(source,never()).record(any(),any(),any());
        } finally {ActorContext.clear();}
    }
    @Test void reopeningAnOptimizationRechecksCurrentExperimentAccess() {
        var json=new ObjectMapper();var repository=mock(OptimizationRepository.class);
        var org=UUID.randomUUID();var user=UUID.randomUUID();var run=UUID.randomUUID();var experiment=UUID.randomUUID();var version=UUID.randomUUID();
        var request=json.createObjectNode();request.putObject("datasetSnapshot").putArray("rows").addObject()
            .put("sourceExperimentId",experiment.toString()).put("versionId",version.toString());
        when(repository.byId(org,user,run)).thenReturn(Optional.of(new OptimizationRepository.RunRow(run,"SUCCEEDED","SUCCEEDED",100,"SUCCEEDED","request","hash",request,
            json.createObjectNode(),json.createObjectNode(),json.createObjectNode(),user,null,1,json.createObjectNode(),"EXPERIMENT_VERSION",
            experiment,version,"hash",json.createObjectNode(),json.createObjectNode(),Instant.EPOCH)));
        var source=mock(com.jsd.aird.rnd.api.ResearchExperimentFacade.class);
        doThrow(new ApiException(ApiErrorCode.DATA_SCOPE_DENIED)).when(source).requireReadableVersion(org,experiment,version);
        var service=new OptimizationService(repository,null,new ConfigurationHashing(json),mock(OpsAsyncFacade.class),mock(AuditLogFacade.class),mock(AuthorizationService.class),json,source);
        ActorContext.set(new Actor(org,user,"researcher"));
        try {
            assertThatThrownBy(()->service.get(run)).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(ApiErrorCode.DATA_SCOPE_DENIED));
        } finally {ActorContext.clear();}
    }
    @Test void dataChangeBetweenAuthorizedReadAndSubmissionRejectsBeforeAnyRunIsCreated() {
        var json=new ObjectMapper();var repo=mock(OptimizationRepository.class);var jdbc=mock(JdbcTemplate.class);
        when(repo.jdbc()).thenReturn(jdbc);var datasetId=UUID.randomUUID();
        var service=spy(new OptimizationService(repo,null,new ConfigurationHashing(json),mock(OpsAsyncFacade.class),mock(AuditLogFacade.class),mock(AuthorizationService.class),json,null));
        var changed=json.createObjectNode().put("id",datasetId.toString()).put("name","隔离数据的新版本");
        changed.putArray("rows").addObject().put("sourceExperimentId",UUID.randomUUID().toString()).put("versionId",UUID.randomUUID().toString());
        doReturn(changed).when(service).historyDataset(datasetId);
        var request=json.createObjectNode().put("mode","HISTORICAL_GP_BO").put("datasetId",datasetId.toString());
        request.putObject("expectedDatasetHashes").put(datasetId.toString(),"0".repeat(64));
        ActorContext.set(ActorContext.developmentDefault());
        try {
            assertThatThrownBy(()->service.submit(request,"isolated-snapshot-key"))
                .isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(ApiErrorCode.VERSION_CONFLICT));
            verify(repo,never()).materialCatalog(any());
        } finally { ActorContext.clear(); }
    }
    @Test void nextRoundUsesTheSavedSamplesAndObservationsWithoutReloadingOriginalReports() throws Exception {
        var json=new ObjectMapper();var captured=new AtomicReference<JsonNode>();
        var repository=mock(OptimizationRepository.class,call->{
            if(call.getMethod().getName().equals("insertRun")){captured.set(call.getArgument(6));return true;}
            return RETURNS_DEFAULTS.answer(call);
        });
        var jdbc=mock(JdbcTemplate.class);when(repository.jdbc()).thenReturn(jdbc);
        when(repository.materialCatalog(any())).thenReturn(MaterialCatalogSnapshot.empty());
        var jobs=mock(OpsAsyncFacade.class,call->call.getMethod().getName().equals("enqueue")?UUID.randomUUID():RETURNS_DEFAULTS.answer(call));
        var org=UUID.randomUUID();var user=UUID.randomUUID();var run=UUID.randomUUID();var dataset=UUID.randomUUID();
        var request=json.createObjectNode().put("mode","HISTORICAL_GP_BO").put("datasetId",dataset.toString())
                .put("datasetName","涂层配方").put("taskTitle","涂层配方筛选").put("target","gloss").put("direction","MAXIMIZE").put("candidateCount",4);
        request.putObject("roundPolicy").put("groupsPerRound",4).put("totalGroups",5);
        request.putObject("roundState").put("number",1).put("allocatedBefore",0);
        request.putArray("datasetIds").add(dataset.toString());
        request.putArray("features").addObject().put("code","temperature").put("kind","NUMERIC").put("minimum",20).put("maximum",32);
        var snapshot=request.putObject("datasetSnapshot").put("id",dataset.toString()).put("name","涂层配方");
        snapshot.putArray("sourceDatasetIds").add(dataset.toString());
        var columns=snapshot.putArray("columns");
        columns.addObject().put("code","temperature").put("name","温度").put("kind","NUMERIC");
        columns.addObject().put("code","gloss").put("name","光泽").put("kind","NUMERIC");
        request.set("columns", columns.deepCopy());
        var selected=request.putObject("selectedRowIdsByDataset").putArray(dataset.toString());
        var rows=request.putArray("rows");var samples=snapshot.putArray("rows");
        for(int i=0;i<4;i++){
            var values=json.createObjectNode().put("temperature",20+i).put("gloss",70+i);
            rows.add(values);selected.add("sample-"+i);
            samples.addObject().put("id","sample-"+i).put("label","样品"+i).put("sourceDatasetId",dataset.toString()).set("values",values);
        }
        var previous=new OptimizationRepository.RunRow(run,"SUCCEEDED","SUCCEEDED",100,"SUCCEEDED","request","hash",request,
                json.createObjectNode(),json.createObjectNode().put("actualCandidateCount",4),json.createObjectNode(),user,null,1,json.createObjectNode(),"EXPERIMENT_VERSION",
                UUID.randomUUID(),UUID.randomUUID(),"hash",json.createObjectNode().put("title","涂层配方"),json.createObjectNode(),Instant.EPOCH);
        when(repository.byId(org,user,run)).thenReturn(Optional.of(previous));
        var service=new OptimizationService(repository,null,new ConfigurationHashing(json),jobs,mock(AuditLogFacade.class),mock(AuthorizationService.class),json,null);
        request.set("baseRows",samples.deepCopy());
        var observations=mock(ResearchObservationService.class);
        when(observations.currentSource(eq(org),any())).thenAnswer(call->!"experiment-2".equals(((JsonNode)call.getArgument(1)).path("sourceExperimentId").asText()));
        var measured=json.createObjectNode().put("experimentId",UUID.randomUUID().toString()).put("experimentVersionId",UUID.randomUUID().toString())
            .put("sampleKey","new-sample").put("fieldCode","gloss").put("value",85);
        measured.putObject("actualInputs").put("temperature",29);
        when(observations.trainingManifest(org,run)).thenReturn(List.of(measured,measured.deepCopy()));
        // The same physical sample must enter the next training matrix once.
        for(int i=0;i<4;i++)((com.fasterxml.jackson.databind.node.ObjectNode)request.path("baseRows").get(i))
            .put("sourceExperimentId","experiment-"+i).put("sampleKey","sample-"+i);
        ((com.fasterxml.jackson.databind.node.ArrayNode)request.path("baseRows")).add(request.path("baseRows").get(0).deepCopy());
        service.loopServices(observations,null);
        ActorContext.set(new Actor(org,user,"researcher"));
        try {
            measured.put("comparisonStatus", "COMPARABLE");
            when(observations.observations(org,run)).thenReturn(List.of(measured));
            var experience = new RoundExperience.Context("本轮限定温度", List.of(RoundExperience.Reference.of(measured)));
            var outsideBudget = new RoundExperience.Suggestion("GROUPS", "做两组", null, null, null, null, 2);
            assertThatThrownBy(() -> service.continueHistorical(run, "too-many", new RoundExperience.Confirmation(experience, List.of(outsideBudget))))
                    .isInstanceOf(ApiException.class);
            var bound = new RoundExperience.Suggestion("BOUND", "温度 25 至 30", "temperature", "", 25d, 30d, null);
            service.continueHistorical(run,"next-round",new RoundExperience.Confirmation(experience, List.of(bound)));
            assertThat(captured.get().path("features").get(0).path("minimum").asDouble()).isEqualTo(25);
            assertThat(captured.get().path("roundExperience").path("references").get(0).path("sampleKey").asText()).isEqualTo("new-sample");
            assertThat(captured.get().path("taskTitle").asText()).isEqualTo("涂层配方筛选");
            assertThat(captured.get().path("candidateCount").asInt()).isEqualTo(1);
            assertThat(captured.get().path("observationManifest")).hasSize(1);
            assertThat(captured.get().path("roundState").path("allocatedBefore").asInt()).isEqualTo(4);
            assertThat(captured.get().path("roundState").path("number").asInt()).isEqualTo(2);
            assertThat(captured.get().path("rows")).hasSize(4);
            assertThat(captured.get().path("rows").get(3).path("gloss").asInt()).isEqualTo(85);
            assertThat(captured.get().path("rows").get(3).path("temperature").asInt()).isEqualTo(29);
            assertThat(captured.get().path("rows")).noneSatisfy(row->assertThat(row.path("temperature").asInt()).isEqualTo(22));
            assertThat(captured.get().path("rows").get(0).path("temperature").asInt()).isEqualTo(20);
            assertThat(captured.get().path("datasetSnapshot")).isEqualTo(snapshot);
            verify(repository,never()).historyRecords(any(),any());
            verify(repository,never()).historyDatasets(any(),any());
        } finally { ActorContext.clear(); }
    }
}
