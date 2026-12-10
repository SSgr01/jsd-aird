package com.jsd.aird.ai.application;

import com.jsd.aird.ai.application.FileSearchService.FileResult;
import com.jsd.aird.ai.application.FileSearchService.FileSearchResponse;
import com.jsd.aird.ai.application.FileSearchService.Hit;
import com.jsd.aird.ai.application.FileSearchService.SourceAnchor;
import com.jsd.aird.ai.application.FileSearchService.SourceLocation;
import com.jsd.aird.ai.application.port.FileCatalogRepository;
import com.jsd.aird.ai.application.port.FileCatalogRepository.Match;
import com.jsd.aird.core.api.ProjectResourceFacade;
import com.jsd.aird.core.api.ProjectResourceFacade.RelatedProjectView;
import com.jsd.aird.core.api.ProjectResourceFacade.ResourceType;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.rnd.api.QuotationReadAccess;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.AuthorizationReadScope;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SystemFileSearch {
    private static final List<String> MODULES = List.of("KNOWLEDGE","DATA_CENTER","EXPERIMENT","PROJECT","TEMPLATE",
            "RESEARCH_TEST","QUALITY","SPECTRUM","PRODUCTION","QUOTATION");
    private final FileCatalogRepository catalog;
    private final AuthorizationService authorization;
    private final DomainBusinessAccess business;
    private final ProjectResourceFacade projects;
    private final QuotationReadAccess quotations;

    public SystemFileSearch(FileCatalogRepository catalog, AuthorizationService authorization, DomainBusinessAccess business,
                            ProjectResourceFacade projects, QuotationReadAccess quotations) {
        this.catalog = catalog;
        this.authorization = authorization;
        this.business = business;
        this.projects = projects;
        this.quotations = quotations;
    }

    @Transactional(readOnly = true)
    public FileSearchResponse search(Actor actor, String query, int limit, List<String> modules, String fileType,
                                     UUID project, List<UUID> knowledgeCategories, List<UUID> dataCategories) {
        try (var authorizationReads = AuthorizationReadScope.open()) {
            if (project != null && !check(actor, "project.view", "PROJECT", project)) return new FileSearchResponse(List.of());
            var selected = modules == null || modules.isEmpty() ? MODULES : modules.stream().filter(MODULES::contains).distinct().toList();
            if (selected.isEmpty()) return new FileSearchResponse(List.of());
            var allowed = new HashMap<SourceKey, Boolean>();
            var files = new LinkedHashMap<UUID, List<Match>>();
            for (var row : catalog.search(new FileCatalogRepository.Scope(actor.organizationId(), actor.userId(), actor.role(), query.strip(), selected,
                    Objects.toString(fileType,""), project, list(knowledgeCategories), list(dataCategories), Math.min(240,limit*6)))) {
                if (!allowed.computeIfAbsent(new SourceKey(row.kind(), row.resourceId()), ignored -> mayView(actor,row))) continue;
                files.computeIfAbsent(row.fileId(), ignored -> new ArrayList<>()).add(row);
            }
            return new FileSearchResponse(files.values().stream().limit(limit).map(rows -> file(actor, rows, query)).toList());
        }
    }

    private boolean mayView(Actor actor, Match row) {
        String kind = row.kind();
        UUID id = row.resourceId();
        return switch (kind) {
            case "KNOWLEDGE_DOCUMENT" -> check(actor,"knowledge.view","KNOWLEDGE",id);
            case "DATA_IMPORT_JOB" -> business.allowed(actor,"DATA_IMPORT",id,"READ",null);
            case "EXPERIMENT", "EXPERIMENT_ATTACHMENT" -> check(actor,"experiment.view","EXPERIMENT",id);
            case "TEMPLATE" -> check(actor,"template.view","TEMPLATE",id);
            case "REPORT", "STANDARD" -> business.allowed(actor,"RESEARCH_TEST",id,"READ",null);
            case "QUOTATION" -> quotations.mayRead(actor,id);
            default -> business.allowed(actor,kind,id,"READ",null);
        };
    }

    private boolean check(Actor actor, String permission, String type, UUID id) {
        return authorization.check(new PermissionCheck(actor.organizationId(),actor.userId(),permission,type,id,"READ")).allowed();
    }

    private FileResult file(Actor actor, List<Match> rows, String query) {
        var first = rows.getFirst();
        var sources = new LinkedHashSet<SourceLocation>();
        var associations = new LinkedHashSet<RelatedProjectView>();
        var sourceKeys = new LinkedHashSet<SourceKey>();
        for (var row : rows) {
            if (!sourceKeys.add(new SourceKey(row.kind(),row.resourceId()))) continue;
            sources.add(new SourceLocation(row.module(),row.title(),row.businessNo(),sourcePath(row)));
            var type = switch (row.kind()) {
                case "KNOWLEDGE_DOCUMENT" -> ResourceType.KNOWLEDGE_DOCUMENT;
                case "DATA_IMPORT_JOB" -> ResourceType.DATA_IMPORT_JOB;
                case "SPECTRUM" -> ResourceType.SPECTRUM_CHART;
                default -> null;
            };
            if (type != null) associations.addAll(projects.links(actor,type,row.resourceId()));
        }
        var hits = rows.stream().filter(row -> row.snippet()!=null).map(row -> new Hit(
                row.hitId()!=null ? row.hitId() : UUID.nameUUIDFromBytes((row.resourceId()+row.snippet()).getBytes(java.nio.charset.StandardCharsets.UTF_8)),
                row.snippet(),3,new SourceAnchor(row.page(),row.sheet(),row.cell(),null,List.of(),null,null,
                row.cell()!=null ? "SOURCE_CELL" : null,null,null))).distinct().limit(8).toList();
        boolean exactFile = first.originalName().equalsIgnoreCase(query.strip());
        boolean exactNumber = first.businessNo()!=null && first.businessNo().equalsIgnoreCase(query.strip());
        return new FileResult(first.fileId(),"KNOWLEDGE".equals(first.module()) ? first.resourceId() : null,
                first.versionId()!=null ? first.versionId() : first.fileId(), first.kind(),first.resourceId(),first.module(),
                Objects.toString(first.title(),first.originalName()),first.originalName(),first.contentType(),first.size(),1,List.of(),
                first.updatedAt(),hits,exactFile ? "EXACT_FILENAME" : exactNumber ? "EXACT_IDENTIFIER" : "CONTENT",
                List.of(exactFile ? "文件名" : exactNumber ? "编号" : hits.isEmpty() ? "文件资料" : "文件内容"),List.of(query.strip()),
                List.copyOf(associations),null,null,null,null,List.copyOf(sources));
    }

    private String sourcePath(Match row) {
        var id = row.resourceId();
        return switch (row.module()) {
            case "KNOWLEDGE" -> "/knowledge/documents/" + id;
            case "DATA_CENTER" -> "/data/import-jobs/" + id;
            case "EXPERIMENT" -> "/experiments/" + id;
            case "PROJECT" -> "/projects/" + row.projectId() + "/documents/" + id;
            case "TEMPLATE" -> "/templates/" + row.versionId() + "/workspace";
            case "RESEARCH_TEST" -> "/research-test/" + ("STANDARD".equals(row.kind()) ? "standards/" : "reports/") + id;
            case "QUALITY" -> "QUALITY_UPLOAD".equals(row.kind()) ? "/quality/upload" : "/quality/records/" + id;
            case "SPECTRUM" -> "/spectrum/view?chartId=" + id;
            case "PRODUCTION" -> "PRODUCTION_UPLOAD".equals(row.kind()) ? "/production-orders/uploads/" + id + "/workspace" : "/production-orders/" + id + "/workspace";
            case "QUOTATION" -> "/quotations/" + id;
            default -> null;
        };
    }

    private <T> List<T> list(List<T> value) { return value==null ? List.of() : value; }
    private record SourceKey(String kind, UUID id) { }
}
