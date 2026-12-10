package com.jsd.aird.ai.adapter.in.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.ai.application.AgentDelegation;
import com.jsd.aird.ai.application.LiteratureResearchService;
import com.jsd.aird.ai.application.AgentArtifactService;
import com.jsd.aird.ai.application.AgentHostService;
import com.jsd.aird.ai.application.SharedRetrievalService;
import com.jsd.aird.ai.application.PrivateResearchSourceService;
import com.jsd.aird.mdm.api.AgentProjectFacade;
import com.jsd.aird.ai.application.port.WebSearchProvider;
import com.jsd.aird.kb.api.ResearchKnowledgeFacade;
import com.jsd.aird.kb.api.ScholarlyLiteratureFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.*;

@RestController
public class AgentToolsController {
    private final AgentDelegation delegation;
    private final LiteratureResearchService research;
    private final ResearchKnowledgeFacade knowledge;
    private final WebSearchProvider web;
    private final AgentHostService host;
    private final SharedRetrievalService retrieval;
    private final AgentProjectFacade projects;
    private final ObjectMapper mapper;
    private final boolean enabled;
    private final AgentArtifactService artifacts;
    private final PrivateResearchSourceService privateSources;
    private final ScholarlyLiteratureFacade scholarly;
    @Value("${app.ai.retrieval.tool-timeout-ms:30000}")
    private long retrievalTimeoutMs = 30000;
    @Value("${app.ai.retrieval.knowledge-tool-timeout-ms:75000}")
    private long knowledgeToolTimeoutMs = 75000;
    private static final Set<String> RETRIEVAL_ACTIONS = Set.of("knowledge_search", "retrieval_context",
        "private_source_search", "query_structured_data");
    private com.jsd.aird.rnd.api.AgentExperimentFacade experiments;
    private org.springframework.beans.factory.ObjectProvider<com.jsd.aird.ai.application.BusinessDataService> businessData;
    private org.springframework.beans.factory.ObjectProvider<com.jsd.aird.ai.application.BusinessComputeService> businessCompute;
    @org.springframework.beans.factory.annotation.Autowired private com.jsd.aird.ai.rnd.optimization.ResearchLoopService loops;
    @org.springframework.beans.factory.annotation.Autowired private com.jsd.aird.ai.rnd.optimization.OptimizationTaskAgentTools optimizationTasks;
    private final com.jsd.aird.rnd.api.ResearchExperimentFacade measurements;

    @org.springframework.beans.factory.annotation.Autowired
    void businessServices(org.springframework.beans.factory.ObjectProvider<com.jsd.aird.ai.application.BusinessDataService> data,
            org.springframework.beans.factory.ObjectProvider<com.jsd.aird.ai.application.BusinessComputeService> compute) {
        this.businessData = data; this.businessCompute = compute;
    }

    @org.springframework.beans.factory.annotation.Autowired
    void experiments(com.jsd.aird.rnd.api.AgentExperimentFacade experiments) { this.experiments = experiments; }

    public AgentToolsController(AgentDelegation delegation, LiteratureResearchService research,
            ResearchKnowledgeFacade knowledge, WebSearchProvider web, ObjectMapper mapper, AgentArtifactService artifacts,
            AgentHostService host, SharedRetrievalService retrieval, AgentProjectFacade projects,
            @Value("${app.ai.harness.enabled:false}") boolean enabled, PrivateResearchSourceService privateSources,
            ScholarlyLiteratureFacade scholarly, com.jsd.aird.rnd.api.ResearchExperimentFacade measurements) {
        this.delegation = delegation; this.research = research; this.knowledge = knowledge;
        this.web = web; this.mapper = mapper; this.enabled = enabled;
        this.host = host; this.retrieval = retrieval; this.projects = projects;
        this.artifacts = artifacts;
        this.privateSources = privateSources;
        this.scholarly = scholarly;
        this.measurements = measurements;
    }

    @org.springframework.beans.factory.annotation.Autowired
    private com.jsd.aird.ai.application.ResearchBriefingService briefings;

    @org.springframework.beans.factory.annotation.Autowired
    private com.jsd.aird.ai.application.ExpertCatalogService experts;

    @org.springframework.beans.factory.annotation.Autowired
    private com.jsd.aird.ai.application.ExperimentConversionTools conversions;

    @org.springframework.beans.factory.annotation.Autowired
    private com.jsd.aird.ai.application.AgentFileTranslationService fileTranslations;

    @org.springframework.beans.factory.annotation.Autowired
    private com.jsd.aird.ops.application.port.TemplateOfficeNormalizationFacade officeNormalization;

    private Object normalizeConversionOffice(ObjectNode args) {
        String name = args.path("name").asText();
        if (!name.toLowerCase(java.util.Locale.ROOT).matches(".*\\.(xls|doc)$") || name.contains("/") || name.contains("\\"))
            throw new ApiException(ApiErrorCode.BAD_REQUEST);
        byte[] bytes = Base64.getDecoder().decode(args.path("base64").asText());
        if (bytes.length > 8 * 1024 * 1024) throw new ApiException(ApiErrorCode.BAD_REQUEST);
        var normalized = officeNormalization.normalizeOfficeFile(name, "application/octet-stream", bytes);
        boolean xlsWithWarning = "XLS".equals(normalized.originalFormat()) && "DEGRADED".equals(normalized.status());
        if (!"NORMALIZED".equals(normalized.status()) && !xlsWithWarning)
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "旧版 Office 转换未生成可用的工作副本");
        return Map.of("name", normalized.normalizedName(), "base64", Base64.getEncoder().encodeToString(normalized.content()),
            "status", normalized.status(), "message", normalized.message(), "original_format", normalized.originalFormat(), "working_format", normalized.normalizedFormat());
    }

    public record ToolRequest(String action, ObjectNode arguments) { }

    @PostMapping("/internal/v1/agent-tools")
    public Object invoke(@RequestHeader(value="X-Jsd-Agent-Ticket", defaultValue="") String ticket, @RequestBody ToolRequest command) {
        var previousTiming = com.jsd.aird.platform.web.RequestTimingHolder.snapshot();
        com.jsd.aird.platform.web.RequestTimingHolder.put("agent_tool", 1);
        long started = System.nanoTime();
        try (var authorizationReads = com.jsd.aird.shared.security.AuthorizationReadScope.open()) {
        if (RETRIEVAL_ACTIONS.contains(command.action())) {
            long timeoutMs = switch (command.action()) {
                case "knowledge_search", "retrieval_context" -> knowledgeToolTimeoutMs;
                default -> retrievalTimeoutMs;
            };
            try (var budget = com.jsd.aird.shared.resource.OperationBudget.open(
                    com.jsd.aird.shared.resource.OperationBudget.Kind.READ, Math.max(100, timeoutMs));
                 var alarm = new com.jsd.aird.shared.resource.DeadlineInterrupt(
                    com.jsd.aird.shared.resource.OperationBudget.remainingMillis())) {
                var result = dispatch(ticket, command);
                com.jsd.aird.shared.resource.OperationBudget.check();
                return result;
            }
        }
        return dispatch(ticket, command);
        } finally {
            var values = com.jsd.aird.platform.web.RequestTimingHolder.snapshot();
            double elapsed = (System.nanoTime() - started) / 1_000_000.0;
            double database = values.getOrDefault("db_query_ns", 0L) / 1_000_000.0;
            org.slf4j.LoggerFactory.getLogger(AgentToolsController.class).info(
                "AGENT_TOOL_TIMING action={} elapsed_ms={} db_query_ms={} db_query_count={}",
                command.action(), elapsed, database, values.getOrDefault("db_query_count", 0L));
            var attributes = org.springframework.web.context.request.RequestContextHolder.getRequestAttributes();
            if (attributes instanceof org.springframework.web.context.request.ServletRequestAttributes servlet
                    && servlet.getResponse() != null)
                servlet.getResponse().setHeader("Server-Timing", "db_query;dur=" + database + ", agent_tool;dur=" + elapsed);
            com.jsd.aird.platform.web.RequestTimingHolder.set(previousTiming);
        }
    }

    private Object dispatch(String ticket, ToolRequest command) {
        if (!enabled) throw new ApiException(ApiErrorCode.AI_NOT_CONFIGURED, "Agent 尚未启用");
        var previous = ActorContext.current();
        try {
            ActorContext.set(delegation.verify(ticket));
            artifacts.requireUse();
            delegation.requireAction(ticket, command.action(), command.arguments());
            var args = command.arguments();
            if (args == null || args.toString().length() > 16000000) throw new ApiException(ApiErrorCode.BAD_REQUEST);
            return switch (command.action()) {
                case "normalize_conversion_office" -> normalizeConversionOffice(args);
                case "experiment_conversion" -> conversions.invoke(args);
                case "experiment_conversion_status" -> conversions.updateLaunchStatus(args);
                case "topic" -> topic(UUID.fromString(args.path("id").asText()));
                case "runtime_context" -> host.context(args);
                case "expert_catalog" -> experts.invoke(args);
                case "context_choices" -> host.contextChoices(args);
                case "context_resource" -> host.contextResource(args);
                case "research_report_get" -> research.get("report", UUID.fromString(args.path("id").asText()));
                case "authorize_sources" -> host.authorizeSources(args);
                case "validate_cached_evidence" -> host.validateEvidence(args);
                case "research_topic_ensure" -> host.ensureTopic(args);
                case "retrieval_context" -> retrieval.retrieve(args);
                case "query_structured_data" -> retrieval.structured(args);
                case "private_source_upload" -> privateSources.upload(args);
                case "private_source_original" -> privateSources.uploadOriginal(args);
                case "file_translation_submit", "file_translation_status", "file_translation_read" ->
                    fileTranslations.invoke(command.action(), args);
                case "private_source_get" -> privateSources.metadata(UUID.fromString(args.path("document_id").asText()));
                case "private_source_read" -> privateSources.read(args);
                case "private_source_search" -> retrieval.privateDocuments(host.context(args), args);
                case "private_source_outline" -> privateSources.outline(args);
                case "private_source_context" -> privateSources.context(args);
                case "source_context" -> "parent".equals(args.path("relation").asText("neighbors"))
                    ? knowledge.parentContext(mapper.convertValue(args.path("source"), ResearchKnowledgeFacade.SourceRef.class),args.path("cursor").asInt(),2000)
                    : knowledge.context(mapper.convertValue(args.path("source"), ResearchKnowledgeFacade.SourceRef.class),args.path("before").asInt(1),args.path("after").asInt(1),args.path("cursor").asInt());
                case "get_research_briefing_context" -> briefings.context(args);
                case "business_search", "business_read", "business_links", "business_query" -> businessData.getObject().invoke(command.action(), args);
                case "get_compute_context", "get_compute_result", "run_prediction", "run_formula_design", "run_experiment_optimization", "run_model_training", "activate_trained_model", "continue_experiment_optimization" -> businessCompute.getObject().invoke(command.action(), args);
                case "get_experiment_loop" -> loops.context(args);
                case "list_optimization_tasks" -> optimizationTasks.list(args);
                case "get_optimization_task" -> optimizationTasks.get(args);
                case "bind_optimization_task_research_basis" -> optimizationTasks.bindResearchBasis(args);
                case "save_experiment_measurements" -> measurements.saveMeasurements(args);
                case "operation_receipt" -> "save_experiment_measurements".equals(args.path("tool").asText())?measurements.measurementReceipt(args.path("operation_key").asText()):Set.of("run_prediction", "run_formula_design", "run_experiment_optimization", "run_model_training", "activate_trained_model", "continue_experiment_optimization").contains(args.path("tool").asText())
                    ? businessCompute.getObject().receipt(args) : "create_experiment_draft".equals(args.path("tool").asText())
                    ? (args.path("arguments").has("recommendation")?loops.draftReceipt(args):args.path("close_uncommitted").asBoolean(false)
                        ? experiments.reconcileReceipt(args.path("operation_key").asText(), args.path("arguments") instanceof ObjectNode request ? request : null)
                        : experiments.receipt(args.path("operation_key").asText(), args.path("arguments") instanceof ObjectNode request ? request : null)) : research.receipt(args);
                case "search_experiments", "get_experiment_record" -> experiments.read(command.action(), args);
                case "create_experiment_draft" -> args.has("recommendation")?loops.createDraft(args):experiments.createDraft(args);
                case "search_projects", "get_project_snapshot", "list_project_stages", "list_project_tasks", "get_task_detail", "get_project_records" -> projects.read(command.action(), args);
                case "authorize" -> { knowledge.authorize(refs(args.path("documents"))); yield Map.of("allowed", true); }
                case "source_image" -> {
                    var source = mapper.convertValue(args.path("source"), ResearchKnowledgeFacade.SourceRef.class);
                    var scope = args.hasNonNull("topic_id") ? topic(UUID.fromString(args.path("topic_id").asText())) : host.context(args);
                    var ref = new ResearchKnowledgeFacade.DocumentRef(UUID.fromString(source.document_id()), UUID.fromString(source.publication_id()));
                    if (!"AUTOMATIC".equals(scope.path("scope_mode").asText()) && !research.documents(scope).contains(ref))
                        throw new ApiException(ApiErrorCode.DATA_SCOPE_DENIED);
                    yield knowledge.image(source, args.path("view").asText("auto"));
                }
                case "knowledge_search" -> {
                    var scope = args.hasNonNull("topic_id") ? topic(UUID.fromString(args.path("topic_id").asText())) : host.context(args);
                    yield retrieval.documents(scope, args);
                }
                case "document_read", "document_outline", "table_read" -> {
                    var topic = args.hasNonNull("topic_id") ? topic(UUID.fromString(args.path("topic_id").asText())) : host.context(args);
                    var ref = new ResearchKnowledgeFacade.DocumentRef(UUID.fromString(args.path("document_id").asText()), UUID.fromString(args.path("publication_id").asText()));
                    if (!"AUTOMATIC".equals(topic.path("scope_mode").asText()) && !research.documents(topic).contains(ref))
                        throw new ApiException(ApiErrorCode.DATA_SCOPE_DENIED);
                    yield "document_outline".equals(command.action()) ? knowledge.outline(ref,args.path("offset").asInt()) : "document_read".equals(command.action())
                        ? knowledge.read(ref, args.path("offset").asInt(), args.path("limit").asInt(12))
                        : knowledge.table(ref, UUID.fromString(args.path("table_id").asText()), args.path("offset").asInt());
                }
                case "note_save" -> research.note(UUID.fromString(args.path("topic_id").asText()), args.path("text").asText(), args.path("key").asText());
                case "evidence_save" -> research.create("card", args.deepCopy(), args.path("key").asText());
                case "report_save" -> research.create("report", args.deepCopy(), args.path("key").asText());
                case "artifact_save" -> artifacts.save(args);
                case "external_search" -> web.search(new WebSearchProvider.SearchQuery(args.path("query").asText(), "general", null));
                case "web_search_status" -> Map.of("available", web.isAvailable());
                case "bibliography_lookup" -> scholarly.lookup(args);
                case "literature_search" -> scholarly.search(args);
                case "literature_expand" -> scholarly.expand(args);
                case "literature_acquire" -> privateSources.acquire(args, scholarly);
                case "literature_acquire_status" -> privateSources.acquisitionStatus(args);
                default -> throw new ApiException(ApiErrorCode.BAD_REQUEST, "未知 Agent 工具");
            };
        } finally {
            if (previous == null) ActorContext.clear(); else ActorContext.set(previous);
        }
    }

    private ObjectNode topic(UUID id) {
        var topic = research.get("topic", id);
        knowledge.authorize(research.documents(topic));
        topic.set("notes", mapper.valueToTree(research.list("annotation", id)));
        return topic;
    }

    private List<ResearchKnowledgeFacade.DocumentRef> refs(JsonNode nodes) {
        var result = new ArrayList<ResearchKnowledgeFacade.DocumentRef>();
        for (var node : nodes) result.add(mapper.convertValue(node, ResearchKnowledgeFacade.DocumentRef.class));
        return result;
    }
}
