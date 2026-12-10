package com.jsd.aird.platform.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.shared.resource.*;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.context.properties.bind.*;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;
import org.springframework.mock.web.*;
import java.nio.file.Path;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;

class CapacityFilterTest {
    @Test void fileSearchUsesBoundedHeavyCapacityBeyondTheOrdinaryWriteDeadline() throws Exception {
        var limits = CapacityProperties.defaults();
        var filter = filter(Map.of());
        for (var path : List.of("/api/v1/search/files", "/api/v1/assistant/file-search")) {
            var response = new MockHttpServletResponse();
            filter.doFilter(new MockHttpServletRequest("POST", path), response, (req, res) -> {
                assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.HEAVY);
                assertThat(OperationBudget.remainingMillis()).isGreaterThan(limits.writeMillis());
                assertThat(OperationBudget.transactionMillis(limits)).isEqualTo(limits.heavyTransactionMillis());
            });
            assertThat(response.getStatus()).isEqualTo(200);
        }
    }

    @Test void workbookReadsAndWritesKeepTheirOwnBoundedDeadlines() throws Exception {
        var filter=filter(Map.of());
        for(var owner:List.of("import-jobs","experiment-import-jobs")) {
            var base="/api/v1/data/"+owner+"/"+UUID.randomUUID();
            filter.doFilter(new MockHttpServletRequest("GET",base+"/workbook-snapshot"),new MockHttpServletResponse(),(req,res)->{
                assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.HEAVY);
                assertThat(OperationBudget.remainingMillis()).isBetween(59000L,60000L);
            });
            filter.doFilter(new MockHttpServletRequest("PUT",base+"/workbook-draft"),new MockHttpServletResponse(),(req,res)->
                assertThat(OperationBudget.remainingMillis()).isBetween(119000L,120000L));
        }
    }
    @Test void multiSheetReviewAndPresentationReadsOwnHeavyAdmission() throws Exception {
        var limits=CapacityProperties.defaults();var metrics=new SimpleMeterRegistry();
        var filter=new CapacityFilter(limits,new TemporarySpace(limits.temporaryBytes(),directory),new ObjectMapper(),metrics);
        var base="/api/v1/experiments/"+UUID.randomUUID();
        for(var action:List.of("data-review","presentation")) {
            filter.doFilter(new MockHttpServletRequest("GET",base+"/"+action),new MockHttpServletResponse(),(req,res)->{
                assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.HEAVY);
                assertThat(metrics.get("aird.capacity.heavy.active").gauge().value()).isEqualTo(1);
            });
            assertThat(metrics.get("aird.capacity.heavy.active").gauge().value()).isZero();
        }
        for(var suffix:List.of("","/versions"))filter.doFilter(new MockHttpServletRequest("GET",base+suffix),new MockHttpServletResponse(),(req,res)->
            assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.READ));
    }
    @Test void experimentReviewCommandsUseTheWorkbookBudget() throws Exception {
        var filter=filter(Map.of());
        for(var action:List.of("draft","confirm-data","submit-review","approve","return","publish")) {
            var path="/api/v1/experiments/"+UUID.randomUUID()+"/"+action;
            filter.doFilter(new MockHttpServletRequest("POST",path),new MockHttpServletResponse(),(req,res) -> {
                assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.HEAVY);
                assertThat(OperationBudget.transactionMillis(CapacityProperties.defaults()))
                        .isEqualTo(CapacityProperties.defaults().heavyTransactionMillis());
            });
            filter.doFilter(new MockHttpServletRequest("GET",path),new MockHttpServletResponse(),(req,res) ->
                    assertThat(OperationBudget.kind()).isEqualTo(List.of("draft","publish").contains(action)?OperationBudget.Kind.HEAVY:OperationBudget.Kind.READ));
        }
    }
    @Test void importCommitAndMappingValidationOwnHeavyAdmissionAndTransactionBudget() throws Exception {
        var limits = CapacityProperties.defaults();
        var metrics = new SimpleMeterRegistry();
        var filter = new CapacityFilter(limits,new TemporarySpace(limits.temporaryBytes(),directory),new ObjectMapper(),metrics);
        for (var owner : List.of("import-jobs","experiment-import-jobs")) {
            var path = "/api/v1/data/" + owner + "/" + UUID.randomUUID();
            var response = new MockHttpServletResponse();
            filter.doFilter(new MockHttpServletRequest("POST",path + "/commit"),response,(req,res) -> {
                assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.HEAVY);
                assertThat(OperationBudget.transactionMillis(limits)).isEqualTo(limits.heavyTransactionMillis());
                assertThat(metrics.get("aird.capacity.heavy.active").gauge().value()).isEqualTo(1);
                assertThat(metrics.get("aird.capacity.writes.active").gauge().value()).isZero();
            });
            assertThat(response.getStatus()).isEqualTo(200);
            assertThat(metrics.get("aird.capacity.heavy.active").gauge().value()).isZero();
            filter.doFilter(new MockHttpServletRequest("GET",path + "/preview"),new MockHttpServletResponse(),(req,res) ->
                    assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.HEAVY));
            filter.doFilter(new MockHttpServletRequest("GET","/api/v1/data/" + owner),new MockHttpServletResponse(),(req,res) ->
                    assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.READ));
            filter.doFilter(new MockHttpServletRequest("PUT",path + "/mappings"),new MockHttpServletResponse(),(req,res) -> {
                assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.HEAVY);
                assertThat(OperationBudget.transactionMillis(limits)).isEqualTo(limits.heavyTransactionMillis());
            });
            filter.doFilter(new MockHttpServletRequest("GET",path + "/mappings"),new MockHttpServletResponse(),(req,res) ->
                    assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.READ));
            filter.doFilter(new MockHttpServletRequest("PUT",path + "/other"),new MockHttpServletResponse(),(req,res) ->
                    assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.WRITE));
        }
        var publication = "/api/v1/data/sources/" + UUID.randomUUID() + "/publication/";
        for (var action : List.of("confirm", "submit")) {
            filter.doFilter(new MockHttpServletRequest("POST", publication + action), new MockHttpServletResponse(), (req, res) -> {
                assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.HEAVY);
                assertThat(OperationBudget.transactionMillis(limits)).isEqualTo(limits.heavyTransactionMillis());
                assertThat(metrics.get("aird.capacity.heavy.active").gauge().value()).isEqualTo(1);
            });
            assertThat(metrics.get("aird.capacity.heavy.active").gauge().value()).isZero();
        }
    }
    @Test void datasetProjectionUsesHeavyAdmissionButCatalogAndExperimentPagesRemainReads()throws Exception {
        var filter=filter(Map.of());
        var id=UUID.randomUUID();
        for(var path:List.of("/api/v1/ai/rnd/optimization-datasets/"+id,
                "/api/v1/ai/rnd/modeling-workbench/datasets/"+id,
                "/api/v1/ai/rnd/modeling-workbench/datasets/"+id+"/selection",
                "/api/v1/ai/rnd/experiment-optimizations",
                "/api/v1/ai/rnd/modeling-workbench/runs")) {
            var method=path.endsWith("selection") || path.endsWith("optimizations") || path.endsWith("runs")?"POST":"GET";
            var response=new MockHttpServletResponse();
            filter.doFilter(new MockHttpServletRequest(method,path),response,(req,res)->
                    assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.HEAVY));
            assertThat(response.getStatus()).isEqualTo(200);
        }
        for(var path:List.of("/api/v1/ai/rnd/optimization-datasets",
                "/api/v1/ai/rnd/modeling-workbench/datasets/"+id+"/experiments")) {
            filter.doFilter(new MockHttpServletRequest("GET",path),new MockHttpServletResponse(),(req,res)->
                    assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.READ));
        }
    }

    @Test void optimizationDefinitionSaveCanWaitForHistoricalDatasetProjection() throws Exception {
        var filter = filter(Map.of());
        var path = "/api/v1/ai/rnd/optimization-tasks/" + UUID.randomUUID() + "/definition";
        var response = new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("PUT", path), response, (req, res) -> {
            assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.HEAVY);
            assertThat(OperationBudget.remainingMillis()).isGreaterThan(CapacityProperties.defaults().writeMillis());
        });
        assertThat(response.getStatus()).isEqualTo(200);
    }
    @Test void deadlineReplacesUncommittedPartialJsonWithOneValidError()throws Exception {
        var filter=filter(Map.of("app.capacity.read-millis",40));var response=new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("GET","/api/v1/ai/rnd/optimization-datasets"),response,(req,res)->{
            res.getOutputStream().write("{\"data\":".getBytes(java.nio.charset.StandardCharsets.UTF_8));
            try {Thread.sleep(5000);}catch(InterruptedException error){Thread.currentThread().interrupt();}
        });
        assertThat(response.getStatus()).isEqualTo(504);
        assertThat(new ObjectMapper().readTree(response.getContentAsString()).path("code").asText()).isEqualTo("OPERATION_TIMEOUT");
        assertThat(Thread.currentThread().isInterrupted()).isFalse();
    }
    @Test void workbookDraftUsesTheExistingWorkspacePayloadAndHeavyBudget()throws Exception {
        var filter=filter(Map.of("app.capacity.json-bytes",16,"app.capacity.workspace-json-bytes",64));
        for(var owner:List.of("import-jobs","experiment-import-jobs")) {
            var request=new MockHttpServletRequest("PUT","/api/v1/data/"+owner+"/id/workbook-draft");request.setContent(new byte[32]);
            var response=new MockHttpServletResponse();
            filter.doFilter(request,response,(req,res)->{assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.HEAVY);req.getInputStream().readAllBytes();});
            assertThat(response.getStatus()).isEqualTo(200);
        }
    }
    @Test void earlyCapacityErrorsKeepCorsAndTheRequestId()throws Exception{
        var filter=filter(Map.of("app.capacity.json-bytes",16));
        var configuration=new org.springframework.web.cors.CorsConfiguration();configuration.setAllowedOrigins(List.of("https://client.example"));configuration.setAllowedMethods(List.of("POST"));configuration.setExposedHeaders(List.of("Retry-After","X-Request-Id"));configuration.setAllowCredentials(true);
        var source=new org.springframework.web.cors.UrlBasedCorsConfigurationSource();source.registerCorsConfiguration("/**",configuration);filter.setCorsSource(source);
        var request=new MockHttpServletRequest("POST","/api/v1/projects");request.setContent(new byte[17]);request.addHeader("Origin","https://client.example");request.addHeader("X-Request-Id","capacity-correlation-123");var response=new MockHttpServletResponse();
        filter.doFilter(request,response,(req,res)->{throw new AssertionError("Oversize request entered business handling");});
        assertThat(response.getStatus()).isEqualTo(413);assertThat(response.getHeader("Access-Control-Allow-Origin")).isEqualTo("https://client.example");assertThat(response.getHeader("Access-Control-Expose-Headers")).contains("Retry-After");assertThat(response.getHeader("X-Request-Id")).isEqualTo("capacity-correlation-123");
    }
    @TempDir Path directory;
    private CapacityFilter filter(Map<String,Object> values){
        var limits=new Binder(new MapConfigurationPropertySource(values)).bindOrCreate("app.capacity",Bindable.of(CapacityProperties.class));
        return new CapacityFilter(limits,new TemporarySpace(limits.temporaryBytes(),directory),new ObjectMapper().findAndRegisterModules(),new SimpleMeterRegistry());
    }
    @Test void chunkedJsonCountsRealBytesAndReleasesAdmissionAfterFailure()throws Exception{
        var filter=filter(Map.of("app.capacity.json-bytes",16,"app.capacity.requests",1));
        var request=new MockHttpServletRequest("POST","/api/v1/projects"){@Override public long getContentLengthLong(){return -1;}};
        request.setContent(new byte[17]);var denied=new MockHttpServletResponse();
        filter.doFilter(request,denied,(req,res)->req.getInputStream().readAllBytes());
        assertThat(denied.getStatus()).isEqualTo(413);assertThat(denied.getContentAsString()).contains("PAYLOAD_TOO_LARGE");
        var next=new MockHttpServletResponse();filter.doFilter(new MockHttpServletRequest("GET","/api/v1/projects"),next,(req,res)->res.getWriter().write("ok"));
        assertThat(next.getContentAsString()).isEqualTo("ok");
    }
    @Test void saturatedAdmissionRejectsMultipartBeforeParsingAndHealthRemainsAvailable()throws Exception{
        var filter=filter(Map.of("app.capacity.requests",1,"app.capacity.request-queue",0,"app.capacity.admission-millis",1));
        var entered=new CountDownLatch(1);var release=new CountDownLatch(1);
        try(var pool=Executors.newSingleThreadExecutor()){
            var active=pool.submit(()->{try{filter.doFilter(new MockHttpServletRequest("GET","/api/v1/projects"),new MockHttpServletResponse(),(req,res)->{entered.countDown();try{release.await(3,TimeUnit.SECONDS);}catch(InterruptedException error){Thread.currentThread().interrupt();}});}catch(Exception error){throw new RuntimeException(error);}});
            try{
                assertThat(entered.await(2,TimeUnit.SECONDS)).isTrue();
                var multipart=new MockHttpServletRequest("POST","/api/v1/files");multipart.setContentType("multipart/form-data; boundary=x");
                var response=new MockHttpServletResponse();
                filter.doFilter(multipart,response,(req,res)->{throw new AssertionError("Rejected upload reached multipart/business processing");});
                assertThat(response.getStatus()).isEqualTo(503);assertThat(response.getHeader("Retry-After")).isEqualTo("2");assertThat(response.getContentAsString()).contains("SERVER_BUSY");
                var health=new MockHttpServletResponse();filter.doFilter(new MockHttpServletRequest("GET","/actuator/health"),health,(req,res)->res.getWriter().write("UP"));assertThat(health.getContentAsString()).isEqualTo("UP");
            }finally{release.countDown();active.get(3,TimeUnit.SECONDS);}
        }
    }
    @Test void simultaneousLoginsLeaveTheBusinessWriteSlotFree() throws Exception {
        var filter = filter(Map.of("app.capacity.writes", 1));
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var active = pool.submit(() -> {
                filter.doFilter(new MockHttpServletRequest("POST", "/api/v1/auth/login"), new MockHttpServletResponse(), (req, res) -> {
                    entered.countDown();
                    try { release.await(3, TimeUnit.SECONDS); }
                    catch (InterruptedException error) { Thread.currentThread().interrupt(); }
                });
                return null;
            });
            try {
                assertThat(entered.await(2, TimeUnit.SECONDS)).isTrue();
                var write = new MockHttpServletResponse();
                filter.doFilter(new MockHttpServletRequest("POST", "/api/v1/projects"), write, (req, res) -> res.getWriter().write("saved"));
                assertThat(write.getContentAsString()).isEqualTo("saved");
                var secondLogin = new MockHttpServletResponse();
                filter.doFilter(new MockHttpServletRequest("POST", "/api/v1/auth/login"), secondLogin, (req, res) -> res.getWriter().write("logged in"));
                assertThat(secondLogin.getContentAsString()).isEqualTo("logged in");
            } finally {
                release.countDown();
                active.get(3, TimeUnit.SECONDS);
            }
        }
    }
    @Test void asyncLeaseStaysOwnedUntilActualCompletion()throws Exception{
        var filter=filter(Map.of("app.capacity.requests",1,"app.capacity.request-queue",0));
        var request=new MockHttpServletRequest("GET","/api/v1/projects");request.setAsyncSupported(true);
        filter.doFilter(request,new MockHttpServletResponse(),(req,res)->req.startAsync());
        var denied=new MockHttpServletResponse();filter.doFilter(new MockHttpServletRequest("GET","/api/v1/projects"),denied,(req,res)->{});assertThat(denied.getStatus()).isEqualTo(503);
        request.getAsyncContext().complete();
        var recovered=new MockHttpServletResponse();filter.doFilter(new MockHttpServletRequest("GET","/api/v1/projects"),recovered,(req,res)->{});assertThat(recovered.getStatus()).isEqualTo(200);
    }
    @Test void deadlineInterruptsWaitingWorkAndDoesNotPoisonTheNextRequest()throws Exception{
        var filter=filter(Map.of("app.capacity.read-millis",40));var response=new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("GET","/api/v1/projects"),response,(req,res)->{try{Thread.sleep(5000);}catch(InterruptedException error){Thread.currentThread().interrupt();}});
        assertThat(response.getStatus()).isEqualTo(504);assertThat(Thread.currentThread().isInterrupted()).isFalse();
        var next=new MockHttpServletResponse();filter.doFilter(new MockHttpServletRequest("GET","/api/v1/projects"),next,(req,res)->{});assertThat(next.getStatus()).isEqualTo(200);
    }
}
