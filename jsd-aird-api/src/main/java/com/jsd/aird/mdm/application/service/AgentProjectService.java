package com.jsd.aird.mdm.application.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.mdm.api.AgentProjectFacade;
import com.jsd.aird.mdm.application.query.ProjectTaskQuery;
import com.jsd.aird.shared.business.SearchTerms;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class AgentProjectService implements AgentProjectFacade {
    private final ProjectService projects;
    private final ProjectStageService stages;
    private final ProjectWorkService work;
    private final AuthorizationService authorization;
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final CustomerRequirementService requirements;
    private final MaterialService materials;

    public AgentProjectService(ProjectService projects, ProjectStageService stages, ProjectWorkService work,
            AuthorizationService authorization, JdbcTemplate jdbc, ObjectMapper mapper,
            CustomerRequirementService requirements, MaterialService materials) {
        this.projects = projects; this.stages = stages; this.work = work;
        this.authorization = authorization; this.jdbc = jdbc; this.mapper = mapper;
        this.requirements = requirements; this.materials = materials;
    }

    @Override public boolean available() {
        return authorization.resolveScope(check(null)).allowed();
    }

    private PermissionCheck check(UUID id) {
        var actor = ActorContext.required();
        return new PermissionCheck(actor.organizationId(), actor.userId(), "project.view", "PROJECT", id, "READ");
    }

    private UUID project(ObjectNode args) {
        var identifier = args.path("project_id").asText().strip();
        if (identifier.isEmpty() || identifier.length() > 64)
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "请提供项目编号或项目 ID");
        UUID id;
        try {
            id = UUID.fromString(identifier);
        } catch (IllegalArgumentException invalidUuid) {
            var matches = jdbc.queryForList("""
                SELECT id FROM mdm.project WHERE organization_id=? AND project_code=? AND deleted=false
                """, UUID.class, ActorContext.required().organizationId(), identifier);
            id = matches.stream().filter(candidate -> authorization.check(check(candidate)).allowed()).findFirst()
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "未找到可查看的项目"));
        }
        authorization.require(check(id));
        projects.get(id); // Includes organization and soft-deletion checks.
        return id;
    }

    @Override public ObjectNode read(String action, ObjectNode args) {
        if (!available()) throw new ApiException(ApiErrorCode.PERMISSION_DENIED);
        int offset = args.path("offset").asInt();
        if (offset < 0 || offset > 100000) throw new ApiException(ApiErrorCode.BAD_REQUEST);
        var result = mapper.createObjectNode();
        var candidates = result.putArray("candidates");
        if ("briefing_records".equals(action)) return briefingRecords(args);
        if ("search_projects".equals(action)) {
            var query = args.path("query").asText("").strip();
            if (query.length() > 1000) throw new ApiException(ApiErrorCode.BAD_REQUEST);
            var actor = ActorContext.required();
            // Fetch identifiers only, then authorize before pagination or loading record contents.
            // No forbidden titles, total counts or pre-authorization ranking leave this boundary.
            var pattern = SearchTerms.contains(query);
            var keywords = SearchTerms.keywords(query);
            var parameters = new MapSqlParameterSource("org", actor.organizationId()).addValue("query", query)
                .addValue("pattern", pattern).addValue("keywords", keywords.isEmpty() ? List.of(pattern) : keywords);
            var sql = new StringBuilder("""
                SELECT id FROM mdm.project WHERE organization_id=:org AND deleted=false
                  AND (:query='' OR name ILIKE :pattern OR project_code ILIKE :pattern
                       OR name ILIKE ANY(ARRAY[:keywords])
                       OR coalesce(background,'') ILIKE ANY(ARRAY[:keywords]))
                """);
            if (args.hasNonNull("customer_id")) {
                sql.append(" AND partner_id=:customer");
                parameters.addValue("customer", UUID.fromString(args.path("customer_id").asText()));
            }
            projectFilters(args, parameters, sql);
            sql.append("""
                          (lower(project_code)=lower(:query) OR lower(name)=lower(:query)) DESC,
                          (name ILIKE :pattern OR project_code ILIKE :pattern) DESC,
                          (SELECT count(*) FROM unnest(ARRAY[:keywords]) word WHERE name ILIKE word) DESC,
                          updated_at DESC,id
                """);
            var ids = new NamedParameterJdbcTemplate(jdbc).queryForList(sql.toString(), parameters, UUID.class);
            var allowed = ids.stream()
                .filter(id -> authorization.check(check(id)).allowed()).skip(offset).limit(21).toList();
            for (var id : allowed.stream().limit(20).toList()) {
                var value = projects.get(id);
                candidates.add(candidate(id, "PROJECT", id, value.version(), value.name(), mapper.valueToTree(value)));
            }
            if (allowed.size() > 20) result.put("next_offset", offset + 20);
        } else {
            var pid = project(args);
            requireSection(pid,switch(action) {
                case "list_project_stages" -> "STAGE";
                case "list_project_tasks","get_task_detail" -> "TASK";
                case "get_project_records" -> args.path("record_type").asText();
                default -> "PROJECT";
            });
            switch (action) {
                case "get_project_snapshot" -> {
                    var value = projects.get(pid);
                    candidates.add(candidate(pid, "PROJECT", pid, value.version(), value.name(), mapper.valueToTree(value)));
                }
                case "list_project_stages" -> {
                    var values = stages.listByProject(pid);
                    for (var value : values.stream().skip(offset).limit(20).toList())
                        candidates.add(candidate(pid, "STAGE", value.id(), value.version(), value.name(), mapper.valueToTree(value)));
                    if (values.size() > offset + 20) result.put("next_offset", offset + 20);
                }
                case "list_project_tasks" -> {
                    if (offset % 20 != 0) throw new ApiException(ApiErrorCode.BAD_REQUEST);
                    var values = work.searchTasks(new ProjectTaskQuery(null, pid.toString(), null, null, null, null, offset / 20 + 1, 20));
                    // Search summaries contain joined display names; evidence must use
                    // the same authoritative task shape as its later validation read.
                    for (var value : values) {
                        var task = work.getTask(value.id());
                        if (!pid.equals(task.projectId())) throw new ApiException(ApiErrorCode.NOT_FOUND);
                        candidates.add(candidate(pid, "TASK", task.id(), task.version(), task.name(), mapper.valueToTree(task)));
                    }
                    if (values.size() == 20) result.put("next_offset", offset + 20);
                }
                case "get_task_detail" -> {
                    var value = work.getTask(UUID.fromString(args.path("task_id").asText()));
                    if (!pid.equals(value.projectId())) throw new ApiException(ApiErrorCode.NOT_FOUND);
                    candidates.add(candidate(pid, "TASK", value.id(), value.version(), value.name(), mapper.valueToTree(value)));
                }
                case "get_project_records" -> {
                    var type = args.path("record_type").asText();
                    var ids = relatedIds(pid, type);
                    if (args.hasNonNull("record_id")) {
                        var id = UUID.fromString(args.path("record_id").asText());
                        if (!ids.contains(id)) throw new ApiException(ApiErrorCode.NOT_FOUND);
                        candidates.add(relatedCandidate(pid, type, id));
                    } else {
                        for (var id : ids.stream().skip(offset).limit(20).toList())
                            candidates.add(relatedCandidate(pid, type, id));
                        if (ids.size() > offset + 20) result.put("next_offset", offset + 20);
                    }
                    result.put("relation", "EXPLICIT_PROJECT_LINK");
                }
                default -> throw new ApiException(ApiErrorCode.BAD_REQUEST, "项目能力只接受已声明的只读操作");
            }
        }
        result.putObject("trace").put("kind", "AUTHORIZED_PROJECT_RECORDS").put("read_at", Instant.now().toString());
        return result;
    }

    static void projectFilters(ObjectNode args, MapSqlParameterSource parameters, StringBuilder sql) {
        for (var key : List.of("status","owner","due_from","due_to","sort")) {
            if (!args.has(key)) continue;
            if (!args.path(key).isTextual() || args.path(key).asText().isBlank() || args.path(key).asText().length()>160)
                throw new ApiException(ApiErrorCode.BAD_REQUEST, "项目筛选条件无效：" + key);
            var value = args.path(key).asText().strip();
            if (key.equals("owner")) {
                sql.append(" AND owner=:owner");
                parameters.addValue(key, value);
            } else if (key.equals("status")) {
                sql.append(" AND status=:status");
                parameters.addValue(key, AgentProjectFacade.projectStatusCode(value).orElseThrow(
                    () -> new ApiException(ApiErrorCode.BAD_REQUEST, "无法识别该项目状态")));
            } else if (key.startsWith("due_")) {
                try {
                    parameters.addValue(key, java.time.LocalDate.parse(value));
                } catch (java.time.DateTimeException error) {
                    throw new ApiException(ApiErrorCode.BAD_REQUEST, "截止日期须为 YYYY-MM-DD");
                }
                sql.append(key.equals("due_from") ? " AND end_date>=:due_from" : " AND end_date<=:due_to");
            }
        }
        if (args.has("due_from") && args.has("due_to") &&
                ((java.time.LocalDate)parameters.getValue("due_from")).isAfter((java.time.LocalDate)parameters.getValue("due_to")))
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "截止日期范围倒置");
        sql.append(" ORDER BY ").append(switch (args.path("sort").asText("relevance")) {
            case "relevance" -> "";
            case "due_asc" -> "end_date ASC NULLS LAST,";
            case "due_desc" -> "end_date DESC NULLS LAST,";
            case "owner" -> "owner ASC NULLS LAST,";
            case "status" -> "status ASC,";
            case "updated_desc" -> "updated_at DESC,";
            default -> throw new ApiException(ApiErrorCode.BAD_REQUEST, "项目排序无效");
        });
    }

    private ObjectNode briefingRecords(ObjectNode args) {
        String type = args.path("record_type").asText();
        String table = switch (type) {
            case "PROJECT" -> "mdm.project";
            case "STAGE" -> "mdm.project_stage";
            case "TASK" -> "mdm.project_task";
            default -> throw new ApiException(ApiErrorCode.BAD_REQUEST);
        };
        int offset = args.path("offset").asInt();
        if (offset < 0 || offset > 100000) throw new ApiException(ApiErrorCode.BAD_REQUEST);
        String pid = "PROJECT".equals(type) ? "r.id" : "r.project_id";
        var sql = new StringBuilder("SELECT r.id,r.updated_at,r.version," + pid + " AS project_id FROM " + table
            + " r JOIN mdm.project p ON p.id=" + pid + " WHERE p.organization_id=? AND p.deleted=false AND r.deleted=false");
        var values = new ArrayList<Object>(); values.add(ActorContext.required().organizationId());
        if ("project-morning".equals(args.path("task_type").asText())) sql.append(" AND p.status NOT IN ('COMPLETED','CANCELLED')");
        for (var field : List.of("updated_from", "updated_before")) if (args.hasNonNull(field)) {
            sql.append(" AND r.updated_at" + ("updated_from".equals(field) ? ">=?" : "<?"));
            values.add(java.sql.Timestamp.from(Instant.parse(args.path(field).asText())));
        }
        if (args.path("project_ids").isArray() && !args.path("project_ids").isEmpty()) {
            if (args.path("project_ids").size() > 20) throw new ApiException(ApiErrorCode.BAD_REQUEST);
            sql.append(" AND " + pid + " IN (" + String.join(",", Collections.nCopies(args.path("project_ids").size(), "?")) + ")");
            args.path("project_ids").forEach(id -> values.add(UUID.fromString(id.asText())));
        }
        sql.append(" ORDER BY r.updated_at,r.id");
        var authorized = jdbc.queryForList(sql.toString(), values.toArray()).stream()
            .filter(row -> authorization.check(check((UUID)row.get("project_id"))).allowed()
                && authorization.check(sectionCheck((UUID)row.get("project_id"),type)).allowed()).toList();
        var rows = authorized.stream().skip(offset).limit(21).toList();
        var result = mapper.createObjectNode().put("index_revision", sha(authorized.toString()));
        var candidates = result.putArray("candidates");
        for (var row : rows.stream().limit(20).toList()) {
            UUID id = (UUID)row.get("id"), project = (UUID)row.get("project_id");
            if ("PROJECT".equals(type)) {
                var value = projects.get(id);
                candidates.add(candidate(project, type, id, value.version(), value.name(), mapper.valueToTree(value)));
            } else if ("STAGE".equals(type)) {
                var value = stages.listByProject(project).stream().filter(stage -> id.equals(stage.id())).findFirst()
                    .orElseThrow(() -> new ApiException(ApiErrorCode.VERSION_CONFLICT));
                candidates.add(candidate(project, type, id, value.version(), value.name(), mapper.valueToTree(value)));
            } else {
                var value = work.getTask(id);
                candidates.add(candidate(project, type, id, value.version(), value.name(), mapper.valueToTree(value)));
            }
        }
        for (int i = 0; i < candidates.size(); i++) {
            if (!candidates.get(i).path("source").path("version_id").asText().equals(rows.get(i).get("version").toString()))
                throw new ApiException(ApiErrorCode.VERSION_CONFLICT, "活动记录已更新，请重新读取本期索引");
        }
        if (rows.size() > 20) result.put("next_offset", offset + 20);
        return result;
    }

    private List<UUID> relatedIds(UUID pid, String type) {
        return switch (type) {
            case "REQUIREMENT" -> jdbc.queryForList("SELECT id FROM mdm.customer_requirement WHERE deleted=false "
                + "AND (project_id=? OR assigned_project_ids @> jsonb_build_array(CAST(? AS text))) ORDER BY updated_at DESC,id",
                UUID.class, pid, pid.toString());
            case "MATERIAL" -> jdbc.queryForList("SELECT m.id FROM mdm.project_material pm JOIN mdm.material m ON m.id=pm.material_id "
                + "WHERE pm.project_id=? ORDER BY pm.created_at DESC,pm.id", UUID.class, pid);
            default -> throw new ApiException(ApiErrorCode.BAD_REQUEST, "record_type 只能是 REQUIREMENT 或 MATERIAL");
        };
    }

    private ObjectNode relatedCandidate(UUID pid, String type, UUID id) {
        if ("REQUIREMENT".equals(type)) {
            var value = requirements.requirement(id);
            return candidate(pid, type, id, value.version(), value.title(), mapper.valueToTree(value));
        }
        var value = materials.get(id); // Real stored material; never the UI's demonstration list.
        return candidate(pid, type, id, value.version(), value.name(), mapper.valueToTree(value));
    }

    private ObjectNode candidate(UUID pid, String type, UUID id, long version, String title, JsonNode value) {
        // Keep business counts and progress; only editor/action protocol is removed.
        var facts = (ObjectNode)com.jsd.aird.shared.business.BusinessViews.clean(value);
        String text = com.jsd.aird.shared.business.BusinessViews.markdown(title, facts);
        var source = mapper.createObjectNode().put("kind", "BUSINESS_RECORD").put("resource_type", type)
            .put("resource_id", id.toString()).put("project_id", pid.toString()).put("document_id", pid.toString())
            .put("version_id", Long.toString(version)).put("source_node_key", type + ":" + id)
            .put("title", title).put("content_sha256", sha(text));
        source.putObject("anchor").put("projectId", pid.toString()).put("recordId", id.toString()).put("recordType", type).put("recordVersion", version);
        var result = mapper.createObjectNode().put("text", text)
            .put("model_text", com.jsd.aird.shared.business.BusinessViews.modelMarkdown(title, facts));
        result.set("source", source);
        var summary = result.putObject("query_fields");
        for (String field : List.of("name", "status", "progress", "createdAt", "updatedAt", "startDate", "endDate", "partnerId")) {
            if (facts.has(field)) summary.set(field, facts.path(field));
        }
        return result;
    }

    private void requireSection(UUID project,String type) {
        authorization.require(sectionCheck(project,type));
    }
    private PermissionCheck sectionCheck(UUID project,String type) {
        String code=switch(type) {
            case "STAGE" -> "project.stage.view";
            case "TASK" -> "project.task.view";
            case "REQUIREMENT" -> "project.customer-needs.view";
            case "MATERIAL" -> "project.materials.view";
            default -> "project.view";
        };
        var actor=ActorContext.required();
        return new PermissionCheck(actor.organizationId(),actor.userId(),code,"PROJECT",project,"READ");
    }

    @Override public void authorizeSource(JsonNode source) {
        var pid = UUID.fromString(source.path("project_id").asText());
        authorization.require(check(pid));
        projects.get(pid);
        var id = UUID.fromString(source.path("resource_id").asText());
        var type = source.path("resource_type").asText();
        requireSection(pid,type);
        long version = switch (type) {
            case "PROJECT" -> { if (!pid.equals(id)) throw new ApiException(ApiErrorCode.NOT_FOUND); yield projects.get(id).version(); }
            case "STAGE" -> { var value = stages.get(id); if (!pid.equals(value.projectId())) throw new ApiException(ApiErrorCode.NOT_FOUND); yield value.version(); }
            case "TASK" -> { var value = work.getTask(id); if (!pid.equals(value.projectId())) throw new ApiException(ApiErrorCode.NOT_FOUND); yield value.version(); }
            case "REQUIREMENT", "MATERIAL" -> {
                if (!relatedIds(pid, type).contains(id)) throw new ApiException(ApiErrorCode.NOT_FOUND);
                yield "REQUIREMENT".equals(type) ? requirements.requirement(id).version() : materials.get(id).version();
            }
            default -> throw new ApiException(ApiErrorCode.BAD_REQUEST);
        };
        // Related experiment counts and available UI actions can change without
        // changing this record's version. Citation validation still checks the
        // complete body hash and excerpt against a fresh authoritative read.
        if (!Long.toString(version).equals(source.path("version_id").asText())
                || !pid.toString().equals(source.path("document_id").asText())
                || !(type + ":" + id).equals(source.path("source_node_key").asText()))
            throw new ApiException(ApiErrorCode.VERSION_CONFLICT);
    }

    @Override public void validateSource(JsonNode source, String excerpt) {
        authorizeSource(source);
        var args = mapper.createObjectNode().put("project_id", source.path("project_id").asText());
        String action;
        switch (source.path("resource_type").asText()) {
            case "PROJECT" -> action = "get_project_snapshot";
            case "TASK" -> { action = "get_task_detail"; args.put("task_id", source.path("resource_id").asText()); }
            case "REQUIREMENT", "MATERIAL" -> {
                action = "get_project_records";
                args.put("record_type", source.path("resource_type").asText()).put("record_id", source.path("resource_id").asText());
            }
            case "STAGE" -> {
                var stage = stages.get(UUID.fromString(source.path("resource_id").asText()));
                var authoritative = candidate(UUID.fromString(source.path("project_id").asText()), "STAGE", stage.id(), stage.version(), stage.name(), mapper.valueToTree(stage));
                validateSnapshot(source, excerpt, authoritative); return;
            }
            default -> throw new ApiException(ApiErrorCode.BAD_REQUEST);
        }
        validateSnapshot(source, excerpt, read(action, args).path("candidates").path(0));
    }

    private void validateSnapshot(JsonNode source, String excerpt, JsonNode candidate) {
        for (var field : List.of("version_id", "source_node_key", "content_sha256", "anchor"))
            // JSON and JSONB preserve the value, not Jackson's IntNode/LongNode
            // representation. Keep every identity field strict while comparing
            // integral version values across the transport boundary.
            if (!source.path(field).equals((left, right) -> left.isIntegralNumber() && right.isIntegralNumber()
                    ? left.bigIntegerValue().compareTo(right.bigIntegerValue()) : left.equals(right) ? 0 : 1,
                    candidate.path("source").path(field))) throw new ApiException(ApiErrorCode.VERSION_CONFLICT);
        if (excerpt != null && !candidate.path("text").asText().contains(excerpt)) throw new ApiException(ApiErrorCode.VERSION_CONFLICT);
    }

    private String sha(String text) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))); }
        catch (Exception error) { throw new IllegalStateException(error); }
    }
}
