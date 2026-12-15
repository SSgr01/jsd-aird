package com.jsd.aird.iam.infrastructure;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.iam.api.KnowledgeVisibilityPolicy;
import com.jsd.aird.iam.api.KnowledgeVisibilitySql;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class JdbcKnowledgeVisibilityPolicy implements KnowledgeVisibilityPolicy {
    private final JdbcTemplate jdbc;

    public JdbcKnowledgeVisibilityPolicy(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Override
    public JsonNode normalizeSourceInfo(Actor actor, JsonNode sourceInfo) {
        if (sourceInfo != null && !sourceInfo.isObject()) invalid("来源信息格式无效");
        ObjectNode source = sourceInfo == null ? JsonNodeFactory.instance.objectNode() : sourceInfo.deepCopy();
        var input = source.get("accessScope");
        // Older upload clients must also create an effective audience, never an unprotected label.
        String mode = input == null ? switch (source.path("visibility").asText("研发部可见")) {
            case "全员可见", "ALL" -> "ALL";
            case "研发部可见", "指定部门可见", "DEPARTMENT" -> "DEPARTMENT";
            case "项目组可见", "项目成员可见", "PROJECT" -> "PROJECT";
            default -> throw new ApiException(ApiErrorCode.BAD_REQUEST, "可见范围无效");
        } : input.path("mode").asText();
        if (input != null && !input.isObject()) invalid("可见范围格式无效");
        if (!Set.of("ALL", "DEPARTMENT", "PROJECT").contains(mode)) invalid("可见范围无效");
        var normalized = JsonNodeFactory.instance.objectNode().put("mode", mode);
        if ("DEPARTMENT".equals(mode)) {
            var ids = input == null || !input.has("departmentIds") ? defaultDepartment(actor)
                    : ids(input.get("departmentIds"));
            if (ids.isEmpty()) invalid("请选择可见部门；当前账号未设置部门时需手动选择");
            requireTargets(actor, ids, "iam.department", false);
            normalized.set("departmentIds", JsonNodeFactory.instance.arrayNode().addAll(
                    ids.stream().map(id -> JsonNodeFactory.instance.textNode(id.toString())).toList()));
            if (input != null && input.has("includeSubdepartments") && !input.get("includeSubdepartments").isBoolean())
                invalid("包含下级部门设置无效");
            normalized.put("includeSubdepartments", input != null && input.path("includeSubdepartments").asBoolean());
        }
        if ("PROJECT".equals(mode)) {
            var ids = ids(input == null ? null : input.get("projectIds"));
            if (ids.isEmpty()) invalid("项目成员可见时必须选择项目");
            requireTargets(actor, ids, "mdm.project", true);
            normalized.set("projectIds", JsonNodeFactory.instance.arrayNode().addAll(
                    ids.stream().map(id -> JsonNodeFactory.instance.textNode(id.toString())).toList()));
        }
        source.set("accessScope", normalized);
        source.put("visibility", switch (mode) {
            case "ALL" -> "全员可见";
            case "DEPARTMENT" -> "指定部门可见";
            default -> "项目成员可见";
        });
        return source;
    }

    private Set<UUID> ids(JsonNode node) {
        if (node == null || !node.isArray() || node.size() > 100) invalid("最多选择100个可见范围目标");
        var result = new LinkedHashSet<UUID>();
        for (var value : node) {
            try { result.add(UUID.fromString(value.asText())); }
            catch (IllegalArgumentException error) { invalid("可见范围目标无效"); }
        }
        return result;
    }

    private Set<UUID> defaultDepartment(Actor actor) {
        return new LinkedHashSet<>(jdbc.query("""
                SELECT department_id FROM iam.app_user
                WHERE organization_id = ? AND id = ? AND department_id IS NOT NULL
                """, (rs, row) -> rs.getObject(1, UUID.class), actor.organizationId(), actor.userId()));
    }

    private void requireTargets(Actor actor, Set<UUID> ids, String table, boolean project) {
        var count = jdbc.queryForObject("SELECT count(*) FROM " + table
                        + " WHERE organization_id = ? AND id = ANY(?::uuid[])" + (project ? " AND deleted = false" : ""),
                Long.class, actor.organizationId(), ids.toArray(UUID[]::new));
        if (count == null || count != ids.size()) invalid("所选部门或项目不存在或不属于本组织");
    }

    @Override
    public void requireVisible(Actor actor, UUID documentId) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM kb.document d"
                        + " WHERE d.organization_id = ? AND d.id = ? AND "
                        + KnowledgeVisibilitySql.visible("d", actor.userId()) + ")", Boolean.class,
                actor.organizationId(), documentId))) {
            throw new ApiException(ApiErrorCode.DATA_SCOPE_DENIED, "该知识文档不在当前账号的可见范围内");
        }
    }

    @Override
    public Options options(Actor actor) {
        var departments = jdbc.query("SELECT id, name, parent_id FROM iam.department WHERE organization_id = ? ORDER BY sort_order, name",
                (rs, row) -> new Department(rs.getObject(1, UUID.class), rs.getString(2), rs.getObject(3, UUID.class)),
                actor.organizationId());
        // Only expose project names to their current members, independently of the upload permission.
        var projects = jdbc.query("""
                SELECT p.id, p.name, p.project_code FROM mdm.project p
                WHERE p.organization_id = ? AND p.deleted = false AND EXISTS (
                  SELECT 1 FROM iam.project_member m WHERE m.organization_id = p.organization_id
                    AND m.project_id = p.id AND m.user_id = ?)
                ORDER BY p.project_code, p.name
                """, (rs, row) -> new Project(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3)),
                actor.organizationId(), actor.userId());
        return new Options(defaultDepartment(actor).stream().findFirst().orElse(null), departments, projects);
    }

    private static void invalid(String message) { throw new ApiException(ApiErrorCode.BAD_REQUEST, message); }
}
