package com.jsd.aird.kb.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.kb.api.*;
import com.jsd.aird.kb.application.port.*;
import com.jsd.aird.kb.domain.LexicalAnalyzer;
import com.jsd.aird.ops.application.port.*;
import com.jsd.aird.shared.resource.OperationBudget;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.test.util.ReflectionTestUtils;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

@Timeout(8)
class KnowledgeRetrievalBudgetTest {
    final KnowledgeRepository repository=mock(KnowledgeRepository.class);
    final KnowledgeEmbeddingFacade embeddings=mock(KnowledgeEmbeddingFacade.class);
    final UUID org=UUID.randomUUID();

    @SuppressWarnings("unchecked")
    KnowledgeService service(Executor executor) {
        var provider=(ObjectProvider<KnowledgeEmbeddingFacade>)mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(embeddings);
        when(embeddings.embedQueryVectors(anyList(), eq(KnowledgeEmbeddingFacade.QueryTask.KNOWLEDGE))).thenReturn(List.of(Optional.of("[0.1,0.2]")));
        var analyzer=mock(LexicalAnalyzer.class);
        when(analyzer.analyzeCompatibleQuery(anyString())).thenReturn(List.of(new LexicalAnalyzer.QueryTermFamily(0,
            List.of(new LexicalAnalyzer.QueryAlternative("material-smartcn-v2","resin")))));
        var mapper=new ObjectMapper();
        var service=new KnowledgeService(repository,mock(KnowledgeGovernanceRepository.class),mock(FileStorageFacade.class),
            mock(OpsAsyncFacade.class),mock(AuditLogFacade.class),mapper,new StructuredDocumentCodec(mapper),List.of(),
            mock(FileSafetyScanner.class),provider,List.of(),"embedding-model",2,Duration.ofMinutes(15),
            new BlockAwareChunker(mapper),analyzer,executor);
        ReflectionTestUtils.setField(service,"channelTimeoutMs",250L);
        ReflectionTestUtils.setField(service,"recallTimeoutMs",1500L);
        return service;
    }
    KnowledgeSearchFacade.SearchRequest request(){return new KnowledgeSearchFacade.SearchRequest(org,"resin",true,12,
        List.of(),List.of(),List.of(),List.of(),"resin",new KnowledgeSearchFacade.RecallOptions(true,true,false));}

    @Test void timedOutBm25KeepsCompletedVectorEvidenceWithoutStartingPhraseFallback() throws Exception {
        var stopped=new CountDownLatch(1);
        var row=new KnowledgeRepository.SearchRow(UUID.randomUUID(),UUID.randomUUID(),UUID.randomUUID(),"Resin","resin.pdf",1,"Results","Measured result",.9,1);
        when(repository.batchBm25Rank(any(),anyList(),anyBoolean(),anyList(),anyInt())).thenAnswer(call->{
            assertThat(OperationBudget.kind()).isEqualTo(OperationBudget.Kind.READ);
            try{new CountDownLatch(1).await();return List.of();}finally{stopped.countDown();}
        });
        when(repository.batchVectorRank(any(),anyList(),anyBoolean(),anyList(),anyInt(),anyInt()))
            .thenReturn(List.of(new KnowledgeRepository.RankedChunk(0,row.chunkId(),.9,1)));
        when(repository.loadSearchRows(eq(org),anyList())).thenReturn(List.of(row));
        try(var executor=Executors.newFixedThreadPool(2)) {
            var service = service(executor);
            // Keep the deliberate BM25 timeout, while allowing JVM/provider startup
            // under a loaded workstation to finish the independent vector channel.
            ReflectionTestUtils.setField(service, "channelTimeoutMs", 1500L);
            ReflectionTestUtils.setField(service, "recallTimeoutMs", 5000L);
            var result=service.search(request());
            assertThat(result.hits()).extracting(KnowledgeSearchFacade.SearchHit::content).containsExactly("Measured result");
            assertThat(result.trace().fallbacks()).contains("BM25_TIMEOUT");
            assertThat(stopped.await(1,TimeUnit.SECONDS)).isTrue();
            verify(repository,never()).fullTextSearch(any(),anyString(),anyBoolean(),anyList(),anyInt());
            assertThat(OperationBudget.active()).isFalse();
        }
    }

    @Test void expiredQueuedChannelsNeverReadDatabaseWhenEventuallyDequeued() {
        var queued=new ArrayList<Runnable>();
        var service=service(queued::add);
        ReflectionTestUtils.setField(service,"channelTimeoutMs",50L);
        var result=service.recall(request());
        assertThat(result.trace().fallbacks()).contains("BM25_TIMEOUT","VECTOR_TIMEOUT");
        queued.forEach(Runnable::run);
        verify(repository,never()).batchBm25Rank(any(),anyList(),anyBoolean(),anyList(),anyInt());
        verify(embeddings,never()).embedQueryVectors(anyList(), any());
    }

    @Test void metadataAndTagsRunBeforeSlowBm25Finishes() throws Exception {
        var discoveries = new CountDownLatch(2);
        var bm25Finished = new CountDownLatch(1);
        var row = new KnowledgeRepository.SearchRow(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(),
            "Resin Handbook", "resin.pdf", 1, "Results", "Published evidence", 1, 1);
        when(repository.batchBm25Rank(any(), anyList(), anyBoolean(), anyList(), anyInt())).thenAnswer(call -> {
            if (discoveries.await(4, TimeUnit.SECONDS)) bm25Finished.countDown();
            return List.of(new KnowledgeRepository.RankedChunk(0, row.chunkId(), 1, 1));
        });
        when(repository.searchPublishedMetadata(eq(org), anyList(), eq(true), anyList(), isNull(), eq(24)))
            .thenAnswer(call -> {
                discoveries.countDown();
                return List.of(row);
            });
        when(repository.searchPublishedTags(eq(org), anyList(), eq(true), anyList(), isNull(), eq(24)))
            .thenAnswer(call -> {
                discoveries.countDown();
                throw new org.springframework.dao.QueryTimeoutException("statement timed out");
            });
        var request = new KnowledgeSearchFacade.SearchRequest(org, "resin", true, 12, List.of(), List.of(),
            List.of(), List.of(), "resin", new KnowledgeSearchFacade.RecallOptions(true, true, true, 24));
        try (var executor = Executors.newFixedThreadPool(4)) {
            var service = service(executor);
            ReflectionTestUtils.setField(service, "channelTimeoutMs", 1000L);
            var result = service.recall(request);
            assertThat(bm25Finished.getCount()).isZero();
            assertThat(result.channels()).anySatisfy(channel -> {
                assertThat(channel.name()).isEqualTo("METADATA");
                assertThat(channel.hits()).extracting(KnowledgeSearchFacade.SearchHit::content)
                    .containsExactly("Published evidence");
            });
            assertThat(result.trace().fallbacks()).contains("DOCUMENT_TAG_TIMEOUT").doesNotContain("BM25_TIMEOUT");
        }
    }

    @Test void sqlTimeoutDoesNotLaunchMorePhraseQueriesEvenWithTimeRemaining() {
        when(repository.batchBm25Rank(any(),anyList(),anyBoolean(),anyList(),anyInt()))
            .thenThrow(new org.springframework.dao.QueryTimeoutException("statement timed out"));
        var result=service(Runnable::run).recall(request());
        assertThat(result.trace().fallbacks()).contains("BM25_TIMEOUT");
        assertThat(result.trace().timings()).containsKeys("bm25PoolAcquireUs", "bm25SqlExecuteUs", "bm25ResultReadUs");
        assertThat(com.jsd.aird.shared.observability.QueryPhases.current()).isNull();
        verify(repository,never()).fullTextSearch(any(),anyString(),anyBoolean(),anyList(),anyInt());
    }

    @Test void workerInterruptCompletingBeforeAwaitStillPreventsFallback() {
        when(repository.batchBm25Rank(any(),anyList(),anyBoolean(),anyList(),anyInt()))
            .thenAnswer(call -> { throw new InterruptedException("Retrieval deadline reached"); });
        var result=service(Runnable::run).recall(request());
        assertThat(result.trace().fallbacks()).contains("BM25_TIMEOUT").doesNotContain("BM25_ERROR","BM25_EMPTY");
        verify(repository,never()).fullTextSearch(any(),anyString(),anyBoolean(),anyList(),anyInt());
        assertThat(Thread.currentThread().isInterrupted()).isFalse();
    }
    @Test void parallelRetrievalReceivesActorAndClearsItBeforeExecutorReuse() throws Exception {
        var actor = new com.jsd.aird.shared.security.Actor(org, UUID.randomUUID(), "reader");
        var seen = new java.util.concurrent.ConcurrentLinkedQueue<com.jsd.aird.shared.security.Actor>();
        when(repository.searchPublishedMetadata(eq(org), anyList(), eq(true), anyList(), isNull(), anyInt()))
                .thenAnswer(call -> { seen.add(com.jsd.aird.shared.security.ActorContext.required()); return List.of(); });
        when(repository.searchPublishedTags(eq(org), anyList(), eq(true), anyList(), isNull(), anyInt()))
                .thenAnswer(call -> { seen.add(com.jsd.aird.shared.security.ActorContext.required()); return List.of(); });
        try (var executor = Executors.newSingleThreadExecutor()) {
            com.jsd.aird.shared.security.ActorContext.set(actor);
            try {
                var request = new KnowledgeSearchFacade.SearchRequest(org, "resin", true, 12, List.of(), List.of(),
                        List.of(), List.of(), "resin", new KnowledgeSearchFacade.RecallOptions(false, false, true));
                var service = service(executor);
                ReflectionTestUtils.setField(service, "channelTimeoutMs", 2000L);
                ReflectionTestUtils.setField(service, "recallTimeoutMs", 5000L);
                service.recall(request);
                assertThat(seen).hasSize(2).containsOnly(actor);
                assertThat(executor.submit(com.jsd.aird.shared.security.ActorContext::current).get()).isNull();
            } finally { com.jsd.aird.shared.security.ActorContext.clear(); }
        }
    }

}
