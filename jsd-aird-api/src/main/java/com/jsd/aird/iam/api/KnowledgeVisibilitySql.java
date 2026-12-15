package com.jsd.aird.iam.api;

import com.jsd.aird.shared.security.ActorContext;
import com.jsd.aird.shared.security.Actor;
import java.util.UUID;

/** The document's current audience also applies to old versions and publications. */
public final class KnowledgeVisibilitySql {
    private KnowledgeVisibilitySql() { }

    public static String currentCondition(String alias) {
        var actor = ActorContext.current();
        return actor == null ? "" : " AND " + alias + ".organization_id = '" + actor.organizationId()
                + "'::uuid AND " + visible(alias, actor.userId());
    }

    public static String readable(String alias, Actor actor, AuthorizationService authorization) {
        var scope = authorization.resolveScope(new PermissionCheck(actor.organizationId(), actor.userId(),
                "knowledge.view", "KNOWLEDGE", null, "READ"));
        if (scope == null || !scope.allowed()) return "false";
        var values = new java.util.ArrayList<Object>();
        var condition = new RecordDataScope(scope.scopeType(), actor.userId(), scope.targetIds()).sqlCondition(alias, values);
        for (var value : values) {
            if (!(value instanceof UUID id)) throw new IllegalStateException("Unexpected record scope parameter");
            condition = condition.replaceFirst("\\?", "'" + id + "'::uuid");
        }
        return "(" + alias + ".organization_id = '" + actor.organizationId() + "'::uuid AND "
                + visible(alias, actor.userId()) + condition + ")";
    }

    public static String referenceCondition(String alias, Actor actor, AuthorizationService authorization) {
        if (actor == null) return "";
        var source = authorization == null ? visible("knowledge_source", actor.userId())
                : readable("knowledge_source", actor, authorization);
        return " AND (" + alias + ".resource_type <> 'KNOWLEDGE_DOCUMENT' OR EXISTS ("
                + "SELECT 1 FROM kb.document knowledge_source WHERE knowledge_source.organization_id = " + alias + ".organization_id"
                + " AND knowledge_source.id = " + alias + ".resource_id AND " + source + "))\n";
    }

    public static String visible(String alias, UUID userId) {
        // Only server-owned aliases and a typed UUID are interpolated. No extra bind parameters:
        // retrieval queries assemble their parameter lists independently of their SQL fragments.
        var scope = alias + ".source_info_jsonb->'accessScope'";
        return """
                (CASE WHEN %1$s IS NULL THEN true
                  WHEN %1$s->>'mode' = 'ALL' THEN true
                  WHEN %1$s->>'mode' = 'DEPARTMENT' THEN EXISTS (
                    WITH RECURSIVE ancestors AS (
                      SELECT scope_department.id, scope_department.parent_id FROM iam.department scope_department
                      JOIN iam.app_user viewer ON viewer.department_id = scope_department.id
                        AND viewer.organization_id = scope_department.organization_id
                      WHERE viewer.id = '%2$s'::uuid AND scope_department.organization_id = %3$s.organization_id
                      UNION
                      SELECT parent.id, parent.parent_id FROM iam.department parent
                      JOIN ancestors child ON child.parent_id = parent.id
                      WHERE parent.organization_id = %3$s.organization_id
                        AND %1$s->>'includeSubdepartments' = 'true'
                    ) SELECT 1 FROM ancestors
                      WHERE ancestors.id::text IN (SELECT jsonb_array_elements_text(
                        CASE WHEN jsonb_typeof(%1$s->'departmentIds') = 'array'
                             THEN %1$s->'departmentIds' ELSE '[]'::jsonb END))
                  )
                  WHEN %1$s->>'mode' = 'PROJECT' THEN EXISTS (
                    SELECT 1 FROM iam.project_member member
                    JOIN mdm.project project ON project.id = member.project_id
                      AND project.organization_id = member.organization_id AND project.deleted = false
                    WHERE member.organization_id = %3$s.organization_id AND member.user_id = '%2$s'::uuid
                      AND member.project_id::text IN (SELECT jsonb_array_elements_text(
                        CASE WHEN jsonb_typeof(%1$s->'projectIds') = 'array'
                             THEN %1$s->'projectIds' ELSE '[]'::jsonb END))
                  ) ELSE false END)
                """.formatted(scope, userId, alias);
    }
}
