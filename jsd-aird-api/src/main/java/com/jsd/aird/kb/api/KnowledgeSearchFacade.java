package com.jsd.aird.kb.api;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import java.util.UUID;

public interface KnowledgeSearchFacade {
    default RecallResult recallTitle(SearchRequest request) { return recall(request); }

    List<SearchHit> search(UUID organizationId, String query, boolean aiOnly, int limit);

    SearchResult search(SearchRequest request);

    /** Raw source channels. The Agent pipeline owns fusion, reranking and selection. */
    default RecallResult recall(SearchRequest request) {
        var result = search(request);
        return new RecallResult(List.of(new RecallChannel("COMPAT", request.query(), 1, result.hits())),
            result.trace(), result.factCandidates());
    }
    record RecallChannel(String name, String query, double weight, List<SearchHit> hits) { }
    record RecallResult(List<RecallChannel> channels, RetrievalTrace trace, List<FactCandidateSet> factCandidates) { }

    record SearchRequest(UUID organizationId, String query, boolean aiOnly, int limit,
                          List<UUID> categoryIds, List<String> queryVariants,
                          List<SearchTerm> retrievalTerms, List<RequiredFact> requiredFacts,
                          String originalQuery, RecallOptions options, java.util.Set<UUID> allowedDocumentIds) {
        public SearchRequest {
            categoryIds = categoryIds == null ? List.of() : List.copyOf(categoryIds);
            queryVariants = queryVariants == null ? List.of() : List.copyOf(queryVariants);
            retrievalTerms = retrievalTerms == null ? List.of() : List.copyOf(retrievalTerms);
            requiredFacts = requiredFacts == null ? List.of() : List.copyOf(requiredFacts);
            originalQuery = originalQuery == null ? query : originalQuery;
            options = options == null ? new RecallOptions(true, true, true) : options;
            allowedDocumentIds = allowedDocumentIds == null ? null : java.util.Set.copyOf(allowedDocumentIds);
        }

        public SearchRequest(UUID organizationId, String query, boolean aiOnly, int limit,
                             List<UUID> categoryIds, List<String> queryVariants, List<SearchTerm> retrievalTerms,
                             List<RequiredFact> requiredFacts, String originalQuery, RecallOptions options) {
            this(organizationId, query, aiOnly, limit, categoryIds, queryVariants, retrievalTerms, requiredFacts, originalQuery, options, null);
        }

        public SearchRequest(UUID organizationId, String query, boolean aiOnly, int limit,
                             List<UUID> categoryIds, List<String> queryVariants, List<SearchTerm> retrievalTerms,
                             List<RequiredFact> requiredFacts, String originalQuery) {
            this(organizationId, query, aiOnly, limit, categoryIds, queryVariants, retrievalTerms, requiredFacts, originalQuery, null);
        }

        public SearchRequest(UUID organizationId, String query, boolean aiOnly, int limit,
                             List<UUID> categoryIds, List<String> queryVariants) {
            this(organizationId, query, aiOnly, limit, categoryIds, queryVariants,
                    List.of(), List.of(), query);
        }
    }

    record RecallOptions(boolean bm25, boolean vector, boolean metadata, int metadataLimit) {
        public RecallOptions(boolean bm25,boolean vector,boolean metadata) {this(bm25,vector,metadata,60);}
    }

    record SearchTerm(String text, List<String> aliases, String kind) {
        public SearchTerm {
            aliases = aliases == null ? List.of() : List.copyOf(aliases);
        }
    }

    record RequiredFact(String label, String retrievalQuery) { }

    record SearchResult(List<SearchHit> hits, RetrievalTrace trace, List<FactCandidateSet> factCandidates) {
        public SearchResult {
            hits = hits == null ? List.of() : List.copyOf(hits);
            factCandidates = factCandidates == null ? List.of() : List.copyOf(factCandidates);
        }

        public SearchResult(List<SearchHit> hits, RetrievalTrace trace) {
            this(hits, trace, List.of());
        }
    }

    record FactCandidateSet(String label, String retrievalQuery, List<UUID> chunkIds) {
        public FactCandidateSet {
            chunkIds = chunkIds == null ? List.of() : List.copyOf(chunkIds);
        }
    }

    record RetrievalTrace(String strategy, int bm25Candidates, int vectorCandidates, int mergedCandidates,
                          int phraseCandidates, List<String> fallbacks, List<QueryTrace> queries,
                          int variantCount, java.util.Map<String, Long> timings) {
        public RetrievalTrace {
            fallbacks = fallbacks == null ? List.of() : List.copyOf(fallbacks);
            queries = queries == null ? List.of() : List.copyOf(queries);
            timings = timings == null ? java.util.Map.of() : java.util.Map.copyOf(timings);
        }

        public RetrievalTrace(String strategy, int bm25Candidates, int vectorCandidates, int mergedCandidates,
                              int phraseCandidates, List<String> fallbacks, List<QueryTrace> queries) {
            this(strategy, bm25Candidates, vectorCandidates, mergedCandidates, phraseCandidates,
                    fallbacks, queries, 0, java.util.Map.of());
        }

        public RetrievalTrace(String strategy, int bm25Candidates, int vectorCandidates, int mergedCandidates,
                              List<String> fallbacks) {
            this(strategy, bm25Candidates, vectorCandidates, mergedCandidates, 0, fallbacks, List.of(),
                    0, java.util.Map.of());
        }
    }

    record QueryTrace(String query, String channel, String status, int resultCount, long elapsedMs,
                      String error, List<UUID> topChunkIds) {
        public QueryTrace {
            topChunkIds = topChunkIds == null ? List.of() : List.copyOf(topChunkIds);
        }
    }

    record SearchHit(
            UUID chunkId,
            UUID documentId,
            UUID versionId,
            String title,
            String originalName,
            Integer pageNo,
            String section,
            String content,
            double score,
            double retrievalScore,
            double rrfScore,
            double rerankScore,
            String sourceType,
            Integer rowNumber,
            String fieldCode,
            String sourceLocator,
            Integer chunkNo,
            JsonNode anchor,
            List<JsonNode> anchors,
            List<UUID> reviewNodeIds,
            List<UUID> sourceNodeKeys
    ) {
        public SearchHit(UUID chunkId, UUID documentId, UUID versionId, String title, String originalName,
                         Integer pageNo, String section, String content, double score) {
            this(chunkId, documentId, versionId, title, originalName, pageNo, section, content, score,
                    score, score, score, "KNOWLEDGE_CHUNK", null, null, null, -1,
                    null, List.of(), List.of(), List.of());
        }

        public SearchHit withScores(double retrieval, double rrf, double rerank) {
            return new SearchHit(chunkId, documentId, versionId, title, originalName, pageNo, section, content,
                    rerank, retrieval, rrf, rerank, sourceType, rowNumber, fieldCode, sourceLocator, chunkNo,
                    anchor, anchors, reviewNodeIds, sourceNodeKeys);
        }
    }
}
