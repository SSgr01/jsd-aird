package com.jsd.aird.kb.application;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import com.jsd.aird.kb.api.KnowledgeFileSearchFacade;
import com.jsd.aird.kb.application.port.KnowledgeRepository;
import com.jsd.aird.kb.domain.LexicalAnalyzer;
import com.jsd.aird.shared.observability.OperationTiming;
import com.jsd.aird.shared.retrieval.RankFusion;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class KnowledgeFileSearchService implements KnowledgeFileSearchFacade {

    private final KnowledgeRepository documents;
    private final LexicalAnalyzer lexicalAnalyzer;
    private final ObjectMapper objectMapper = new ObjectMapper();
    @org.springframework.beans.factory.annotation.Value("${app.ai.retrieval.rrf-k:60}")
    private int rrfK=60;

    public KnowledgeFileSearchService(KnowledgeRepository documents, LexicalAnalyzer lexicalAnalyzer) {
        this.documents = documents;
        this.lexicalAnalyzer = lexicalAnalyzer;
    }

    @Override
    public List<FileMatch> searchFiles(UUID organizationId, String query, List<UUID> categoryIds, int limit) {
        return searchFiles(organizationId, query, categoryIds, null, limit);
    }

    @Override
    public List<FileMatch> searchFiles(UUID organizationId, String query, List<UUID> categoryIds,
                                       Set<UUID> allowedDocumentIds, int limit) {
        if (limit <= 0 || (allowedDocumentIds != null && allowedDocumentIds.isEmpty())) return List.of();
        var candidateLimit = Math.min(400, Math.max(40, limit * 12));
        var terms = new java.util.LinkedHashSet<KnowledgeRepository.AnalyzedTerm>();
        lexicalAnalyzer.analyzeCompatibleQuery(query).forEach(family -> family.alternatives().forEach(term -> terms.add(
                new KnowledgeRepository.AnalyzedTerm(family.ordinal(), term.analyzerVersion(), term.term()))));
        try (var timing = new OperationTiming("knowledge-file-search")) {
            var bm25 = timing.phase("bm25", () -> documents.bm25Search(organizationId, List.copyOf(terms),
                    false, categoryIds, allowedDocumentIds, candidateLimit));
            var fullText = timing.phase("fullText", () -> documents.fullTextSearch(organizationId, query,
                    false, categoryIds, allowedDocumentIds, candidateLimit));
            var metadata = timing.phase("metadata", () -> documents.searchPublishedMetadata(organizationId,
                    List.of(query), false, categoryIds, allowedDocumentIds, Math.min(100, Math.max(10, limit * 5))));
            var channels = List.of(new RankFusion.Channel<>("BM25", 1, bm25),
                    new RankFusion.Channel<>("FULLTEXT", 1, fullText), new RankFusion.Channel<>("METADATA", 1, metadata));
            var ranked = RankFusion.fuse(channels, row -> row.versionId() + ":" + row.chunkId(), rrfK);
            if (ranked.isEmpty()) return List.of();
            var scores = new java.util.HashMap<UUID, Double>();
            var grouped = new LinkedHashMap<UUID, List<KnowledgeRepository.SearchRow>>();
            for (var item : ranked) {
                var hit = item.value();
                scores.put(hit.chunkId(), item.score());
                grouped.computeIfAbsent(hit.versionId(), ignored -> new ArrayList<>()).add(hit);
            }
            var versions = timing.phase("publishedVersions", () ->
                    documents.findPublishedFileVersions(organizationId, List.copyOf(grouped.keySet())));
            var selected = grouped.entrySet().stream().filter(entry -> versions.containsKey(entry.getKey()))
                    .limit(limit).toList();
            var chunkIds = selected.stream().flatMap(entry -> entry.getValue().stream().limit(8))
                    .map(KnowledgeRepository.SearchRow::chunkId).distinct().toList();
            var anchors = timing.phase("chunkAnchors", () -> documents.findChunkAnchors(organizationId, chunkIds));
            return fileMatches(selected, versions, anchors, scores, terms);
        }
    }

    private List<FileMatch> fileMatches(List<Map.Entry<UUID, List<KnowledgeRepository.SearchRow>>> selected,
                                        Map<UUID, KnowledgeRepository.PublishedFileVersion> versions,
                                        Map<UUID, KnowledgeRepository.ChunkAnchorRow> anchors,
                                        Map<UUID, Double> scores, Set<KnowledgeRepository.AnalyzedTerm> terms) {
        var result = new ArrayList<FileMatch>(selected.size());
        for (var entry : selected) {
            var version = versions.get(entry.getKey());
            var first = entry.getValue().getFirst();
            var hits = entry.getValue().stream().limit(8)
                    .map(hit -> {
                        var anchor = anchors.get(hit.chunkId());
                        if (anchor == null) {
                            anchor = new KnowledgeRepository.ChunkAnchorRow(hit.pageNo(), null, null, null, List.of(),
                                    null, null, hit.section(), null, "[]", List.of(), List.of());
                        }
                        return new Hit(hit.chunkId(), hit.content(), scores.get(hit.chunkId()), anchor.pageNo(), anchor.sheetName(),
                                anchor.cellRange(), anchor.paragraphId(), anchor.bbox(), anchor.startTimeMs(),
                                anchor.endTimeMs(), anchor.section(), read(anchor.primaryAnchorJson()),
                                readArray(anchor.anchorsJson()), anchor.reviewNodeIds(), anchor.sourceNodeKeys());
                    }).toList();
            var matchedTerms = terms.stream().map(KnowledgeRepository.AnalyzedTerm::term)
                    .filter(term -> normalize(term).length() >= 2)
                    .filter(term -> hits.stream().anyMatch(hit -> normalize(hit.snippet()).contains(normalize(term))))
                    .distinct().limit(20).toList();
            result.add(new FileMatch(version.fileObjectId(), version.documentId(), entry.getKey(), first.title(),
                    version.originalName(), version.contentType(), version.size(), version.versionNo(),
                    version.tags(), version.publishedAt(), hits, matchedTerms));
        }
        return result;
    }

    @Override
    public List<String> discriminativeTerms(UUID organizationId, String query, List<UUID> categoryIds,
                                            Set<UUID> allowedDocumentIds) {
        var families = lexicalAnalyzer.analyzeCompatibleQuery(query);
        if (families.isEmpty()) return List.of();
        if (families.size() <= 3) {
            return families.stream().map(family -> family.alternatives().getFirst().term()).distinct().toList();
        }
        var terms = families.stream().flatMap(family -> family.alternatives().stream()
                .map(alternative -> new KnowledgeRepository.AnalyzedTerm(family.ordinal(),
                        alternative.analyzerVersion(), alternative.term()))).toList();
        var idfByFamily = documents.termDiscrimination(organizationId, terms, categoryIds,
                allowedDocumentIds).stream().collect(
                java.util.stream.Collectors.toMap(KnowledgeRepository.TermDiscrimination::familyOrdinal,
                        KnowledgeRepository.TermDiscrimination::inverseDocumentFrequency, Math::max));
        var unknownTermIdf = idfByFamily.values().stream().mapToDouble(Double::doubleValue).max().orElse(0.0) + 1.0;
        var ranked = families.stream().sorted(java.util.Comparator
                .comparingDouble((LexicalAnalyzer.QueryTermFamily family) ->
                        idfByFamily.getOrDefault(family.ordinal(), idfByFamily.isEmpty() ? 0.0 : unknownTermIdf)).reversed()
                .thenComparingInt(LexicalAnalyzer.QueryTermFamily::ordinal)).limit(3).toList();
        return ranked.stream().map(family -> family.alternatives().getFirst().term()).distinct().toList();
    }

    private String normalize(String value) {
        return value == null ? "" : java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFKC)
                .toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9\\u4E00-\\u9FFF]", "");
    }

    private JsonNode read(String value) {
        if (value == null || value.isBlank()) return null;
        try { return objectMapper.readTree(value); } catch (Exception ignored) { return null; }
    }

    private List<JsonNode> readArray(String value) {
        var parsed = read(value);
        if (parsed == null || !parsed.isArray()) return List.of();
        var result = new ArrayList<JsonNode>();
        parsed.forEach(result::add);
        return List.copyOf(result);
    }
}
