package com.jsd.aird.ai.application;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.Locale;
import java.util.Objects;

import com.jsd.aird.core.api.ProjectResourceFacade;
import com.jsd.aird.core.api.ProjectResourceFacade.ResourceType;
import com.jsd.aird.data.api.DataSourceFileSearchFacade;
import com.jsd.aird.kb.api.KnowledgeFileSearchFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.observability.OperationTiming;
import com.jsd.aird.shared.resource.OperationBudget;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import com.jsd.aird.shared.security.Actor;
import org.springframework.beans.factory.annotation.Autowired;

@Service
public class FileSearchService {


    private final KnowledgeFileSearchFacade knowledge;
    private final DataSourceFileSearchFacade dataSources;
    private final ProjectResourceFacade projectResources;
    private final DataSearchAuthorizationService dataAuthorization;

    @Autowired
    public FileSearchService(KnowledgeFileSearchFacade knowledge, DataSourceFileSearchFacade dataSources,
                             ProjectResourceFacade projectResources,
                             DataSearchAuthorizationService dataAuthorization) {
        this.knowledge = knowledge;
        this.dataSources = dataSources;
        this.projectResources = projectResources;
        this.dataAuthorization = dataAuthorization;
    }

    FileSearchService(KnowledgeFileSearchFacade knowledge, DataSourceFileSearchFacade dataSources,
                      ProjectResourceFacade projectResources) {
        this(knowledge, dataSources, projectResources, null);
    }

    public FileSearchResponse search(Actor actor, SearchCommand command) {
        if (!StringUtils.hasText(command.query())) throw new ApiException(ApiErrorCode.BAD_REQUEST, "检索关键词不能为空");
        try (var timing = new OperationTiming("file-search")) {
            return search(actor, command, timing);
        }
    }

    private FileSearchResponse search(Actor actor, SearchCommand command, OperationTiming timing) {
        var query = command.query().trim();
        var identifierQuery = isIdentifier(query);
        var limit = Math.min(50, Math.max(1, command.limit()));
        var candidates = new ArrayList<FileResult>();
        Set<UUID> allowedKnowledge = command.projectId() == null ? null
                : timing.phase("projectScope", () ->
                        projectResources.resourceIdsForProject(actor, ResourceType.KNOWLEDGE_DOCUMENT, command.projectId()));
        Set<UUID> allowedData = command.projectId() == null ? null
                : timing.phase("projectScope", () ->
                        projectResources.resourceIdsForProject(actor, ResourceType.DATA_IMPORT_JOB, command.projectId()));
        var dataEnabled = !safe(command.dataCategoryIds()).isEmpty();
        var retrievalAccessScope = !dataEnabled ? DataSourceFileSearchFacade.RetrievalAccessScope.denied()
                : dataAuthorization == null
                ? DataSourceFileSearchFacade.RetrievalAccessScope.all()
                : timing.phase("dataAuthorization", () -> dataAuthorization.requireRetrievalScopes(actor));
        var analyzedCoreTerms = timing.phase("queryTerms", () -> knowledge.discriminativeTerms(actor.organizationId(),
                query, safe(command.knowledgeCategoryIds()), allowedKnowledge));
        var explicitCoreTerms = identifierQuery ? List.<String>of() : explicitQueryTerms(query);
        var coreTerms = explicitCoreTerms.size() > 1 && explicitCoreTerms.size() <= 3
                ? explicitCoreTerms.stream().limit(3).toList()
                : analyzedCoreTerms;
        timing.phase("knowledge", () -> knowledge.searchFiles(actor.organizationId(), query,
                safe(command.knowledgeCategoryIds()), allowedKnowledge, limit))
                .stream().map(file -> knowledgeFile(file, query, coreTerms)).filter(Objects::nonNull).forEach(candidates::add);
        var dataFilesById = new LinkedHashMap<UUID, DataSourceFileSearchFacade.SourceFileMatch>();
        var dataTerms = new LinkedHashSet<String>();
        dataTerms.add(query);
        if (!identifierQuery && coreTerms != null) dataTerms.addAll(coreTerms);
        dataTerms.addAll(searchTerms(query, identifierQuery));
        for (var term : dataEnabled ? dataTerms.stream().limit(12).toList() : List.<String>of()) {
            var matches = timing.phase("data", () -> {
                try (var budget = OperationBudget.heavyDatabaseWork(60_000, 65_000)) {
                    return dataSources.searchSourceFiles(actor.organizationId(), term,
                            safe(command.dataCategoryIds()), retrievalAccessScope, limit);
                }
            });
            matches.stream()
                    .filter(file -> allowedData == null || allowedData.contains(file.importJobId()))
                    .forEach(file -> dataFilesById.merge(file.fileObjectId(), file, this::mergeDataFile));
        }
        dataFilesById.values().stream().map(file -> dataFile(file, query, coreTerms)).filter(Objects::nonNull).forEach(candidates::add);
        var hasExactFilename = candidates.stream().anyMatch(file -> "EXACT_FILENAME".equals(file.matchType()));
        var selectedCandidates = candidates.stream()
                .filter(file -> !hasExactFilename || "EXACT_FILENAME".equals(file.matchType())).toList();
        var knowledgeIds = selectedCandidates.stream().filter(file -> ResourceType.KNOWLEDGE_DOCUMENT.name().equals(file.resourceType()))
                .map(FileResult::resourceId).toList();
        var dataIds = selectedCandidates.stream().filter(file -> ResourceType.DATA_IMPORT_JOB.name().equals(file.resourceType()))
                .map(FileResult::resourceId).toList();
        var knowledgeProjects = timing.phase("projectLinks", () ->
                projectResources.links(actor, ResourceType.KNOWLEDGE_DOCUMENT, knowledgeIds));
        var dataProjects = timing.phase("projectLinks", () ->
                projectResources.links(actor, ResourceType.DATA_IMPORT_JOB, dataIds));
        var files = selectedCandidates.stream()
                .filter(file -> !identifierQuery || Set.of("EXACT_FILENAME", "EXACT_IDENTIFIER").contains(file.matchType()))
                .map(file -> withProjects(file, ResourceType.KNOWLEDGE_DOCUMENT.name().equals(file.resourceType())
                        ? knowledgeProjects.getOrDefault(file.resourceId(), List.of())
                        : dataProjects.getOrDefault(file.resourceId(), List.of())))
                .sorted(Comparator.comparingDouble(this::bestScore).reversed()
                        .thenComparing(FileResult::updatedAt, Comparator.nullsLast(Comparator.reverseOrder())))
                .limit(limit).toList();
        return new FileSearchResponse(files);
    }

    private FileResult knowledgeFile(KnowledgeFileSearchFacade.FileMatch file, String query, List<String> coreTerms) {
        var hits = file.hits().stream().map(item -> new Hit(item.hitId(), item.snippet(), item.score(),
                new SourceAnchor(item.pageNo(), item.sheetName(), item.cellRange(), item.paragraphId(),
                        item.bbox(), item.startTimeMs(), item.endTimeMs(), item.section(), null, null))).toList();
        var classification = classify(query, file.originalName(), file.title(), hits.stream().map(Hit::snippet).toList(),
                file.matchedTerms(), coreTerms);
        if (classification == null) return null;
        return new FileResult(file.fileObjectId(), file.logicalDocumentId(), file.fileVersionId(),
                ResourceType.KNOWLEDGE_DOCUMENT.name(), file.logicalDocumentId(), "KNOWLEDGE",
                file.title(), file.originalName(), file.contentType(), file.size(), file.version(), file.tags(),
                file.updatedAt(), hits, classification.type(), classification.fields(), classification.terms(), List.of(),
                null, null, null, null, List.of());
    }

    private FileResult dataFile(DataSourceFileSearchFacade.SourceFileMatch file, String query, List<String> coreTerms) {
        var hits = file.hits().stream().map(item -> new Hit(item.hitId(), item.snippet(), item.score(),
                new SourceAnchor(null, item.sheetName(), item.cellAddress(), null, List.of(), null, null,
                        "SOURCE_CELL", item.rowNumber(), item.columnName()))).toList();
        var classification = classify(query, file.originalName(), file.originalName(), hits.stream().map(Hit::snippet).toList(),
                file.matchedTerms(), coreTerms);
        if (classification == null) return null;
        return new FileResult(file.fileObjectId(), null, file.importJobId(), ResourceType.DATA_IMPORT_JOB.name(),
                file.importJobId(), "DATA_CENTER", file.originalName(),
                file.originalName(), file.contentType(), file.size(), 1, List.of(), file.updatedAt(), hits,
                classification.type(), classification.fields(), classification.terms(), List.of(),
                file.sourceOwner(), file.recognitionMode(), file.experimentId(), file.experimentVersionId(), List.of());
    }

    private double bestScore(FileResult file) {
        var best = file.hits().stream().mapToDouble(Hit::score).max().orElse(0);
        var exactBoost = "EXACT_FILENAME".equals(file.matchType()) ? 10.0
                : "EXACT_IDENTIFIER".equals(file.matchType()) ? 8.0
                : "CONTENT".equals(file.matchType()) ? 2.0 : 0.0;
        return exactBoost + best + Math.min(0.05, file.hits().size() * 0.005);
    }

    private DataSourceFileSearchFacade.SourceFileMatch mergeDataFile(
            DataSourceFileSearchFacade.SourceFileMatch left,
            DataSourceFileSearchFacade.SourceFileMatch right) {
        var hits = new LinkedHashMap<UUID, DataSourceFileSearchFacade.Hit>();
        left.hits().forEach(hit -> hits.put(hit.hitId(), hit));
        right.hits().forEach(hit -> hits.putIfAbsent(hit.hitId(), hit));
        var merged = hits.values().stream()
                .sorted(Comparator.comparingDouble(DataSourceFileSearchFacade.Hit::score).reversed())
                .limit(10).toList();
        return new DataSourceFileSearchFacade.SourceFileMatch(left.fileObjectId(), left.importJobId(),
                left.originalName(), left.contentType(), left.size(),
                left.updatedAt().isAfter(right.updatedAt()) ? left.updatedAt() : right.updatedAt(), merged,
                java.util.stream.Stream.concat(left.matchedTerms().stream(), right.matchedTerms().stream()).distinct().toList(),
                left.sourceOwner(), left.recognitionMode(), left.experimentId(), left.experimentVersionId());
    }

    private List<String> searchTerms(String query, boolean identifierQuery) {
        var terms = new LinkedHashSet<String>();
        terms.add(query.trim());
        if (identifierQuery) return List.copyOf(terms);
        for (var term : query.split("[\\s,，、；;：:()（）]+")) {
            if (term.length() >= 2) terms.add(term);
        }
        return terms.stream().limit(12).toList();
    }

    private List<String> explicitQueryTerms(String query) {
        var terms = new LinkedHashSet<String>();
        for (var term : query.split("[\\s,，、；;：:()（）]+")) {
            if (normalize(term).length() >= 2) terms.add(term.trim());
        }
        return List.copyOf(terms);
    }

    private boolean isIdentifier(String value) {
        return value.matches("(?i)[A-Z]{2,}[-_][A-Z0-9]+") || value.matches("(?i)[A-Z]{2,}\\d{3,}");
    }

    private MatchClassification classify(String query, String originalName, String title, List<String> snippets,
                                          List<String> evidenceTerms, List<String> coreTerms) {
        var normalizedQuery = normalize(query);
        var normalizedName = normalize(originalName);
        var normalizedNameWithoutExtension = normalize(removeExtension(originalName));
        var normalizedTitle = normalize(title);
        if (normalizedName.equals(normalizedQuery) || normalizedNameWithoutExtension.equals(normalizedQuery)
                || normalizedTitle.equals(normalizedQuery)) {
            return new MatchClassification("EXACT_FILENAME", List.of("文件名"), List.of(query));
        }
        if (isIdentifier(query) && (normalizedName.contains(normalizedQuery) || normalizedTitle.contains(normalizedQuery))) {
            return new MatchClassification("EXACT_IDENTIFIER", List.of("文件名"), List.of(query));
        }
        if (isIdentifier(query) && snippets.stream().anyMatch(snippet -> normalize(snippet).contains(normalizedQuery))) {
            return new MatchClassification("EXACT_IDENTIFIER", List.of("产品编号/标识符"), List.of(query));
        }
        if (snippets.stream().anyMatch(snippet -> normalize(snippet).contains(normalizedQuery))) {
            return new MatchClassification("CONTENT", List.of("文件内容"), List.of(query));
        }
        var evidence = new LinkedHashSet<String>();
        if (evidenceTerms != null) evidenceTerms.stream().filter(StringUtils::hasText).filter(term -> normalize(term).length() >= 2)
                .forEach(evidence::add);
        var haystacks = new ArrayList<String>();
        haystacks.add(originalName);
        haystacks.add(title);
        haystacks.addAll(snippets);
        for (var term : searchTerms(query, false)) {
            var normalizedTerm = normalize(term);
            if (normalizedTerm.length() >= 2 && haystacks.stream().anyMatch(value -> normalize(value).contains(normalizedTerm))) {
                evidence.add(term);
            }
        }
        if (coreTerms != null && !coreTerms.isEmpty()) {
            var matchedCoreTerms = coreTerms.stream().filter(StringUtils::hasText).distinct()
                    .filter(term -> {
                        var normalizedTerm = normalize(term);
                        return !normalizedTerm.isEmpty() && (evidence.stream()
                                .anyMatch(item -> normalize(item).contains(normalizedTerm))
                                || haystacks.stream().anyMatch(value -> normalize(value).contains(normalizedTerm)));
                    }).count();
            var requiredCoreTerms = coreTerms.size() == 1 ? 1 : 2;
            if (matchedCoreTerms < requiredCoreTerms) return null;
        }
        if (!evidence.isEmpty()) {
            return new MatchClassification("CONTENT", List.of("文件内容"), evidence.stream().limit(20).toList());
        }
        return null;
    }

    private FileResult withProjects(FileResult file, List<ProjectResourceFacade.RelatedProjectView> projects) {
        return new FileResult(file.fileObjectId(), file.logicalDocumentId(), file.fileVersionId(), file.resourceType(),
                file.resourceId(), file.sourceModule(), file.title(), file.originalName(), file.contentType(), file.size(),
                file.version(), file.tags(), file.updatedAt(), file.hits(), file.matchType(), file.matchedFields(),
                file.matchedTerms(), projects, file.sourceOwner(), file.recognitionMode(), file.experimentId(),
                file.experimentVersionId(), file.sources());
    }

    private String normalize(String value) {
        return value == null ? "" : value.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9\\u4E00-\\u9FFF]", "");
    }

    private String removeExtension(String value) {
        if (value == null) return "";
        var index = value.lastIndexOf('.');
        return index > 0 ? value.substring(0, index) : value;
    }

    private <T> List<T> safe(List<T> values) { return values == null ? List.of() : values; }

    public record SearchCommand(String query, int limit, List<UUID> knowledgeCategoryIds,
                                List<UUID> dataCategoryIds, UUID projectId) { }
    public record FileSearchResponse(List<FileResult> files) { }
    public record FileResult(UUID fileObjectId, UUID logicalDocumentId, UUID fileVersionId,
                             String resourceType, UUID resourceId, String sourceModule,
                             String title, String originalName, String contentType, long size, int version,
                             List<String> tags, Instant updatedAt,
                             List<Hit> hits, String matchType, List<String> matchedFields,
                             List<String> matchedTerms,
                             List<ProjectResourceFacade.RelatedProjectView> relatedProjects,
                             String sourceOwner, String recognitionMode, UUID experimentId,
                             UUID experimentVersionId, List<SourceLocation> sources) { }
    public record SourceLocation(String module, String title, String businessNo, String path) { }
    private record MatchClassification(String type, List<String> fields, List<String> terms) { }
    public record Hit(UUID id, String snippet, double score, SourceAnchor anchor) { }
    public record SourceAnchor(Integer pageNo, String sheetName, String cellRange, String paragraphId,
                               List<Double> bbox, Long startTimeMs, Long endTimeMs, String section,
                               Integer rowNumber, String columnName) { }
}
