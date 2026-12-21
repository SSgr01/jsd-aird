package com.jsd.aird.kb.application.port;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import com.jsd.aird.shared.api.AllowedActions;
import com.jsd.aird.iam.api.RecordDataScope;

public interface KnowledgeRepository {
    record ResearchDocument(UUID id, UUID publicationId, UUID versionId, String title) { }
    default List<ResearchDocument> researchTitleMatches(UUID organizationId, List<String> titles) {
        return List.of();
    }
    default List<ResearchDocument> researchDocuments(UUID organizationId, int offset, int limit) {
        throw new UnsupportedOperationException("Authorized research discovery requires published AI document enumeration");
    }
    void lockCategory(UUID organizationId,UUID categoryId);


    void lockDocument(UUID organizationId, UUID documentId);
    void insertDocument(NewDocument document);
    void insertVersion(NewVersion version);
    Optional<DocumentRow> findDocument(UUID organizationId, UUID documentId);
    Map<UUID, UUID> currentPublicationIds(UUID organizationId, Set<UUID> documentIds);
    List<DocumentRow> listDocuments(UUID organizationId, String keyword, String status,
                                    String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                                    int page, int size);
    default List<DocumentRow> listDocuments(UUID organizationId, String keyword, String status,
                                            String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                                            Set<UUID> allowedDocumentIds, int page, int size) {
        if (allowedDocumentIds != null && allowedDocumentIds.isEmpty()) return List.of();
        return listDocuments(organizationId, keyword, status, scope, categoryId, lifecycleStatus,
                reviewStatus, page, size).stream()
                .filter(row -> allowedDocumentIds == null || allowedDocumentIds.contains(row.id())).toList();
    }
    default List<DocumentRow> listDocuments(UUID organizationId, String keyword, String status,
                                            String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                                            Set<UUID> allowedDocumentIds, int page, int size, RecordDataScope dataScope) {
        return listDocuments(organizationId, keyword, status, scope, categoryId, lifecycleStatus,
                reviewStatus, allowedDocumentIds, page, size);
    }
    List<DocumentRow> listDocuments(UUID organizationId, String keyword, String status,
                                    String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                                    Boolean translated, Set<UUID> allowedDocumentIds, int page, int size, RecordDataScope dataScope);
    long countDocuments(UUID organizationId, String keyword, String status,
                        String scope, UUID categoryId, String lifecycleStatus, String reviewStatus);
    default long countDocuments(UUID organizationId, String keyword, String status,
                                String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                                Set<UUID> allowedDocumentIds) {
        if (allowedDocumentIds != null && allowedDocumentIds.isEmpty()) return 0;
        return countDocuments(organizationId, keyword, status, scope, categoryId,
                lifecycleStatus, reviewStatus);
    }
    default long countDocuments(UUID organizationId, String keyword, String status,
                                String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                                Set<UUID> allowedDocumentIds, RecordDataScope dataScope) {
        return countDocuments(organizationId, keyword, status, scope, categoryId,
                lifecycleStatus, reviewStatus, allowedDocumentIds);
    }
    long countDocuments(UUID organizationId, String keyword, String status,
                        String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                        Boolean translated, Set<UUID> allowedDocumentIds, RecordDataScope dataScope);

    List<CategoryRow> listCategories(UUID organizationId, String scope);
    default List<CategoryRow> listCategories(UUID organizationId, String scope, RecordDataScope dataScope) {
        return listCategories(organizationId, scope);
    }
    Optional<CategoryRow> findCategory(UUID organizationId, UUID categoryId);
    Optional<CategoryRow> findDefaultCategory(UUID organizationId, String scope);
    void lockCategoryName(UUID organizationId, String scope, String name);
    boolean categoryNameExists(UUID organizationId, String scope, String name, UUID excludingCategoryId);
    CategoryRow createCategory(UUID organizationId, UUID actorId, String scope, String name, String description);
    CategoryRow renameCategory(UUID organizationId, UUID categoryId, String name, String description);
    void deleteCategory(UUID organizationId, UUID categoryId, UUID replacementCategoryId);
    void assignCategory(UUID organizationId, UUID documentId, UUID categoryId);
    void renameDocument(UUID organizationId, UUID documentId, String title);
    void deleteDocument(UUID organizationId, UUID documentId);

    Optional<VersionRow> findVersion(UUID organizationId, UUID versionId);
    Optional<ChunkAnchorRow> findChunkAnchor(UUID organizationId, UUID chunkId);
    Map<UUID, PublishedFileVersion> findPublishedFileVersions(UUID organizationId, List<UUID> versionIds);
    Map<UUID, ChunkAnchorRow> findChunkAnchors(UUID organizationId, List<UUID> chunkIds);

    record PublishedFileVersion(UUID documentId, UUID fileObjectId, String originalName, String contentType,
                                long size, int versionNo, Instant publishedAt, List<String> tags) { }

    List<VersionRow> listVersions(UUID organizationId, UUID documentId);
    void updateCurrentVersion(UUID organizationId, UUID documentId, int versionNo);
    void updateVersionParsingPolicy(UUID organizationId, UUID versionId, String ocrMode,
                                    boolean allowAgentFallback);
    void updateVersionParseOutcome(UUID organizationId, UUID versionId, Boolean effectiveOcr,
                                   String parserMode, String parserMetadataJson);
    void updateProcessing(UUID documentId, UUID versionId);
    void updateScanStatus(UUID documentId, String scanStatus);
    void replaceChunks(UUID documentId, UUID versionId, UUID parseRunId, List<ChunkWrite> chunks);
    void rebuildTermStats(UUID organizationId);

    void startProcessingStep(UUID organizationId, UUID documentId, UUID versionId, UUID parseRunId,
                             String stepKey, String provider, String model, String inputSha256);
    void finishProcessingStep(UUID organizationId, UUID versionId, UUID parseRunId, String stepKey,
                              String status, String outputSha256, String errorMessage);
    void attachProcessingSteps(UUID organizationId, UUID versionId, UUID parseRunId);
    void markReady(UUID documentId, UUID versionId, String parserVersion, String textSha256);
    void markFailed(UUID documentId, UUID versionId, String status, String error);

    boolean isAiApproved(UUID organizationId, UUID documentId);
    List<ChunkEmbeddingRow> chunksForEmbedding(UUID organizationId, UUID documentId, UUID parseRunId);
    default List<ChunkEmbeddingRow> chunksForEmbedding(UUID org,UUID doc,UUID revision,String model,int dimension) {
        return chunksForEmbedding(org,doc,revision);
    }
    void updateChunkEmbedding(UUID organizationId, UUID chunkId, String vector, String embeddingModel);
    void clearDocumentEmbeddings(UUID organizationId, UUID documentId);
    void cancelPendingVectorJobs(UUID organizationId, UUID documentId);

    List<SearchRow> fullTextSearch(UUID organizationId, String query, boolean aiOnly, int limit);
    default List<SearchRow> searchPublishedTitles(UUID organizationId, List<String> queries,
                                                  Set<UUID> allowedDocumentIds, int limit) {
        return searchPublishedMetadata(organizationId, queries, true, List.of(), allowedDocumentIds, limit);
    }
    default List<SearchRow> searchPublishedMetadata(UUID organizationId, List<String> queries, boolean aiOnly,
                                                    List<UUID> categoryIds, Set<UUID> allowedDocumentIds,
                                                    int limit) {
        return List.of();
    }
      default List<SearchRow> searchPublishedTags(UUID organizationId, List<String> queries, boolean aiOnly,
                                                List<UUID> categoryIds, Set<UUID> allowedDocumentIds, int limit) {
          return List.of();
      }
    default List<SearchRow> fullTextSearch(UUID organizationId, String query, boolean aiOnly,
                                           List<UUID> categoryIds, int limit) {
        return fullTextSearch(organizationId, query, aiOnly, limit);
    }
    default List<SearchRow> fullTextSearch(UUID organizationId, String query, boolean aiOnly,
                                           List<UUID> categoryIds, java.util.Set<UUID> allowedDocumentIds, int limit) {
        if (allowedDocumentIds != null && allowedDocumentIds.isEmpty()) return List.of();
        return fullTextSearch(organizationId, query, aiOnly, categoryIds, limit).stream()
                .filter(row -> allowedDocumentIds == null || allowedDocumentIds.contains(row.documentId())).toList();
    }
    List<SearchRow> bm25Search(UUID organizationId, List<AnalyzedTerm> terms, boolean aiOnly,
                               List<UUID> categoryIds, int limit);
    default List<TermDiscrimination> termDiscrimination(UUID organizationId, List<AnalyzedTerm> terms,
                                                        List<UUID> categoryIds, Set<UUID> allowedDocumentIds) {
        return List.of();
    }
    default List<SearchRow> bm25Search(UUID organizationId, List<AnalyzedTerm> terms, boolean aiOnly,
                                      List<UUID> categoryIds, java.util.Set<UUID> allowedDocumentIds, int limit) {
        if (allowedDocumentIds != null && allowedDocumentIds.isEmpty()) return List.of();
        return bm25Search(organizationId, terms, aiOnly, categoryIds, limit).stream()
                .filter(row -> allowedDocumentIds == null || allowedDocumentIds.contains(row.documentId())).toList();
    }
    List<SearchRow> vectorSearch(UUID organizationId, String vector, boolean aiOnly, int limit);
    default List<SearchRow> phraseSearch(UUID organizationId, List<String> phrases, boolean aiOnly,
                                        List<UUID> categoryIds, int limit) {
        if (phrases == null) return List.of();
        return phrases.stream().flatMap(phrase -> fullTextSearch(organizationId, phrase, aiOnly,
                        categoryIds, limit).stream()).distinct().limit(limit).toList();
    }
    default List<SearchRow> vectorSearch(UUID organizationId, String vector, boolean aiOnly,
                                         List<UUID> categoryIds, int limit) {
        return vectorSearch(organizationId, vector, aiOnly, limit);
    }
    default List<SearchRow> vectorSearch(UUID organizationId, String vector, boolean aiOnly,
                                         List<UUID> categoryIds, int limit, int dimension) {
        return vectorSearch(organizationId, vector, aiOnly, categoryIds, limit);
    }

    default List<SearchRow> vectorSearch(UUID organizationId, String vector, boolean aiOnly,
                                         List<UUID> categoryIds, Set<UUID> documentIds, int limit, int dimension) {
        if (documentIds != null && documentIds.isEmpty()) return List.of();
        throw new UnsupportedOperationException("Scoped vector search must filter before ranking");
    }

    /** Implementations must filter model and scope before ranking, even when dimensions match. */
    default List<SearchRow> vectorSearch(UUID organizationId, String vector, boolean aiOnly,
            List<UUID> categoryIds, Set<UUID> documentIds, int limit, int dimension, String model) {
        if (model == null || model.isBlank() || (documentIds != null && documentIds.isEmpty())) return List.of();
        throw new UnsupportedOperationException("Vector search must filter embedding model before ranking");
    }

    default List<RankedChunk> batchBm25Rank(UUID organizationId, List<AnalyzedQuery> queries,
                                            boolean aiOnly, List<UUID> categoryIds, int limit) {
        if (queries == null || queries.isEmpty()) return List.of();
        var result = new java.util.ArrayList<RankedChunk>();
        for (var query : queries) {
            var rows = bm25Search(organizationId, query.terms(), aiOnly, categoryIds, limit);
            for (var index = 0; index < rows.size(); index++) {
                var row = rows.get(index);
                result.add(new RankedChunk(query.ordinal(), row.chunkId(), row.score(), index + 1));
            }
        }
        return List.copyOf(result);
    }

    default List<RankedChunk> batchVectorRank(UUID organizationId, List<VectorQuery> queries,
                                              boolean aiOnly, List<UUID> categoryIds, int limit, int dimension) {
        if (queries == null || queries.isEmpty()) return List.of();
        var result = new java.util.ArrayList<RankedChunk>();
        for (var query : queries) {
            var rows = vectorSearch(organizationId, query.vector(), aiOnly, categoryIds, null, limit, dimension, query.model());
            for (var index = 0; index < rows.size(); index++) {
                var row = rows.get(index);
                result.add(new RankedChunk(query.ordinal(), row.chunkId(), row.score(), index + 1));
            }
        }
        return List.copyOf(result);
    }

    default List<RankedChunk> batchBm25Rank(UUID organizationId, List<AnalyzedQuery> queries,
            boolean aiOnly, List<UUID> categoryIds, Set<UUID> documentIds, int limit) {
        if (documentIds == null) return batchBm25Rank(organizationId, queries, aiOnly, categoryIds, limit);
        if (documentIds.isEmpty() || queries == null) return List.of();
        var result = new java.util.ArrayList<RankedChunk>();
        for (var query : queries) {
            com.jsd.aird.shared.resource.OperationBudget.check();
            var rows = bm25Search(organizationId, query.terms(), aiOnly, categoryIds, documentIds, limit);
            for (var i = 0; i < rows.size(); i++) result.add(new RankedChunk(query.ordinal(), rows.get(i).chunkId(), rows.get(i).score(), i+1));
        }
        return List.copyOf(result);
    }

    default List<RankedChunk> batchVectorRank(UUID organizationId, List<VectorQuery> queries,
            boolean aiOnly, List<UUID> categoryIds, Set<UUID> documentIds, int limit, int dimension) {
        if (documentIds == null) return batchVectorRank(organizationId, queries, aiOnly, categoryIds, limit, dimension);
        if (documentIds.isEmpty() || queries == null) return List.of();
        var result = new java.util.ArrayList<RankedChunk>();
        for (var query : queries) {
            com.jsd.aird.shared.resource.OperationBudget.check();
            var rows = vectorSearch(organizationId, query.vector(), aiOnly, categoryIds, documentIds, limit, dimension, query.model());
            for (var i = 0; i < rows.size(); i++) result.add(new RankedChunk(query.ordinal(), rows.get(i).chunkId(), rows.get(i).score(), i+1));
        }
        return List.copyOf(result);
    }

    default List<SearchRow> loadSearchRows(UUID organizationId, List<UUID> chunkIds) {
        return List.of();
    }

    record ChunkPublication(UUID chunkId, UUID publicationId) { }
    record ParentChunk(UUID childId, UUID parentId, UUID documentId, UUID versionId, UUID publicationId,
                       UUID reviewRevisionId, String originalName, String content, String childContent) { }
    default List<ParentChunk> loadParents(UUID organizationId, List<ChunkPublication> children) { return List.of(); }
    default Optional<ParentChunk> parentAtPublication(UUID organizationId, UUID parentId, UUID publicationId) { return Optional.empty(); }

    record CategoryRow(UUID id, String scope, String name, String description, int sortOrder, long documentCount) {
        public String getRevision(){return com.jsd.aird.shared.json.RevisionToken.of(id,scope,name,description,sortOrder);}
        public List<String> getAllowedActions() { return AllowedActions.category(false); }
    }
    record NewDocument(UUID id, UUID organizationId, String title, UUID actorId, String scope, UUID categoryId) { }
    record NewVersion(UUID id, UUID documentId, int versionNo, UUID fileObjectId, String originalName,
                      String contentType, long size, String sha256, String ocrMode,
                      boolean allowAgentFallback) { }
    record DocumentRow(UUID id, UUID organizationId, String title, String status, String scanStatus,
                       String aiStatus, int currentVersionNo, UUID currentVersionId, String originalName,
                       String contentType, long size, String sha256, String parseError,
                       java.time.Instant createdAt, java.time.Instant updatedAt, String libraryScope,
                       UUID categoryId, String categoryName, String lifecycleStatus, String reviewStatus,
                       String reviewRevisionStatus, int reviewRevision,
                       UUID currentPublicationId, Integer currentPublicationNo) { }
    record VersionRow(UUID id, UUID documentId, int versionNo, UUID fileObjectId, String originalName,
                      String contentType, long size, String sha256, String status, String parserVersion,
                      String errorMessage, String reviewStatus, int reviewRevision, String ocrMode,
                      boolean allowAgentFallback, Boolean effectiveOcr, String parserMode,
                      String parserMetadataJson) { }
    record ChunkWrite(String chunkKey, String parentKey, String chunkRole, int chunkNo, Integer pageNo,
                      String section, String content, String vector, int tokenLength, int modelTokenLength,
                      String analyzerVersion, String embeddingModel, List<TermFrequency> terms,
                      List<String> headingPath, List<UUID> reviewNodeIds, List<UUID> sourceNodeKeys,
                      String sourceAnchorJson, String sourceAnchorsJson, String relationsJson,
                      String sheetName, String cellRange, String paragraphId, List<Double> bbox,
                      Long startTimeMs, Long endTimeMs) { }
    record ChunkEmbeddingRow(UUID id, String content) { }
    record ChunkAnchorRow(Integer pageNo, String sheetName, String cellRange, String paragraphId,
                          List<Double> bbox, Long startTimeMs, Long endTimeMs, String section,
                          String primaryAnchorJson, String anchorsJson, List<UUID> reviewNodeIds,
                          List<UUID> sourceNodeKeys) { }
    record TermFrequency(String term, int frequency) { }
    record AnalyzedTerm(int familyOrdinal, String analyzerVersion, String term) {
        public AnalyzedTerm(String analyzerVersion, String term) { this(0, analyzerVersion, term); }
    }
    record TermDiscrimination(int familyOrdinal, double inverseDocumentFrequency) { }
    record AnalyzedQuery(int ordinal, String query, List<AnalyzedTerm> terms) {
        public AnalyzedQuery {
            terms = terms == null ? List.of() : List.copyOf(terms);
        }
    }
    record VectorQuery(int ordinal, String query, String vector, String model) {
        public VectorQuery(int ordinal, String query, String vector) { this(ordinal, query, vector, null); }
    }
    record RankedChunk(int queryOrdinal, UUID chunkId, double score, int rank) { }
    record SearchRow(UUID chunkId, UUID documentId, UUID versionId, String title, String originalName,
                     Integer pageNo, String section, String content, double score, int chunkNo,
                     ChunkAnchorRow provenance) {
        public SearchRow(UUID chunkId, UUID documentId, UUID versionId, String title, String originalName,
                         Integer pageNo, String section, String content, double score, int chunkNo) {
            this(chunkId, documentId, versionId, title, originalName, pageNo, section, content, score, chunkNo, null);
        }

        public SearchRow(UUID chunkId, UUID documentId, UUID versionId, String title, String originalName,
                         Integer pageNo, String section, String content, double score) {
            this(chunkId, documentId, versionId, title, originalName, pageNo, section, content, score, -1, null);
        }
    }
}
