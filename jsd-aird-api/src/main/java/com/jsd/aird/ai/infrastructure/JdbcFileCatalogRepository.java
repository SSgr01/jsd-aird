package com.jsd.aird.ai.infrastructure;

import com.jsd.aird.ai.application.port.FileCatalogRepository;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class JdbcFileCatalogRepository implements FileCatalogRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public JdbcFileCatalogRepository(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @Override
    public List<Match> search(Scope scope) {
        var input = new MapSqlParameterSource("org", scope.organizationId())
                .addValue("user", scope.userId()).addValue("role", scope.role())
                .addValue("query", scope.query()).addValue("pattern", "%" + escape(scope.query()) + "%")
                .addValue("modules", scope.modules()).addValue("project", scope.projectId())
                .addValue("limit", scope.candidateLimit());
        var filters = new StringBuilder("c.organization_id=:org AND c.module IN (:modules)");
        filters.append(" AND (c.module <> 'KNOWLEDGE' OR EXISTS (SELECT 1 FROM kb.document audience"
                + " WHERE audience.organization_id = c.organization_id AND audience.id = c.resource_id AND "
                + com.jsd.aird.iam.api.KnowledgeVisibilitySql.visible("audience", scope.userId()) + "))");
        if (scope.projectId() != null) filters.append("""
                 AND (c.project_id=:project OR EXISTS (
                    SELECT 1 FROM core.project_resource_link l WHERE l.organization_id=c.organization_id
                      AND l.project_id=:project AND l.resource_id=c.resource_id
                      AND l.resource_type=CASE c.kind WHEN 'SPECTRUM' THEN 'SPECTRUM_CHART' ELSE c.kind END))
                """);
        if (!scope.knowledgeCategories().isEmpty()) {
            input.addValue("knowledgeCategories", scope.knowledgeCategories());
            filters.append(" AND (c.module<>'KNOWLEDGE' OR c.category_id IN (:knowledgeCategories))");
        }
        if (!scope.dataCategories().isEmpty()) {
            input.addValue("dataCategories", scope.dataCategories());
            filters.append(" AND (c.module<>'DATA_CENTER' OR c.category_id IN (:dataCategories))");
        }
        switch (scope.fileType()) {
            case "PDF" -> filters.append(" AND (c.content_type='application/pdf' OR c.original_name ILIKE '%.pdf')");
            case "SPREADSHEET" -> filters.append(" AND c.original_name ~* '\\.(xlsx?|xlsm|csv|ods)$'");
            case "DOCUMENT" -> filters.append(" AND c.original_name ~* '\\.(docx?|odt|md|txt|rtf)$'");
            case "IMAGE" -> filters.append(" AND c.content_type LIKE 'image/%'");
            default -> { }
        }
        var channels = new java.util.ArrayList<String>();
        channels.add("""
                SELECT c.file_id,c.module,c.kind,c.resource_id,NULL::uuid AS hit_id,NULL::text AS snippet,
                       NULL::integer AS page,NULL::text AS sheet,NULL::text AS cell,
                       CASE WHEN lower(c.original_name)=lower(:query) THEN 10
                            WHEN lower(c.business_no)=lower(:query) THEN 8 ELSE 2 END AS score
                FROM ops.search_file c WHERE %s AND c.search_text ILIKE :pattern
                ORDER BY score DESC,c.updated_at DESC,c.file_id LIMIT :limit
                """.formatted(filters));
        if (scope.query().length() >= 2 && scope.modules().contains("KNOWLEDGE")) channels.add("""
                SELECT c.file_id,c.module,c.kind,c.resource_id,k.id AS hit_id,
                       substring(k.content from greatest(1,strpos(lower(k.content),lower(:query))-100) for 420) AS snippet,
                       k.page_no AS page,k.sheet_name::text AS sheet,k.cell_range::text AS cell,3 AS score
                FROM kb.document_chunk k JOIN ops.search_file c ON c.version_id=k.document_version_id
                JOIN kb.document d ON d.id=c.resource_id AND d.organization_id=c.organization_id
                JOIN kb.publication p ON p.id=d.current_publication_id AND p.review_revision_id=k.review_revision_id
                    AND p.document_version_id=k.document_version_id AND p.status='CURRENT'
                WHERE %s AND c.module='KNOWLEDGE' AND k.chunk_role='CHILD'
                  AND (k.content ILIKE :pattern OR k.search_vector @@ plainto_tsquery('simple',:query))
                ORDER BY c.updated_at DESC,k.id LIMIT :limit
                """.formatted(filters));
        if (scope.query().length() >= 2 && scope.modules().contains("EXPERIMENT")) channels.add("""
                SELECT c.file_id,c.module,c.kind,c.resource_id,NULL::uuid AS hit_id,
                       substring(f.search_text from greatest(1,strpos(lower(f.search_text),lower(:query))-100) for 420) AS snippet,
                       NULL::integer AS page,f.sheet::text AS sheet,NULL::text AS cell,3 AS score
                FROM rnd.experiment_document_fragment f JOIN ops.search_file c ON c.version_id=f.version_id
                  AND c.organization_id=f.organization_id
                WHERE %s AND c.kind='EXPERIMENT' AND f.search_text ILIKE :pattern
                  AND NOT EXISTS(SELECT 1 FROM rnd.experiment_document_queue q WHERE q.version_id=f.version_id)
                ORDER BY c.updated_at DESC,f.ordinal LIMIT :limit
                """.formatted(filters));
        if (scope.query().length() >= 2 && scope.modules().contains("DATA_CENTER")) channels.add("""
                SELECT c.file_id,c.module,c.kind,c.resource_id,f.value_id AS hit_id,
                       substring(f.content from greatest(1,strpos(lower(f.content),lower(:query))-100) for 420) AS snippet,
                       NULL::integer AS page,f.sheet_name AS sheet,f.cell_address AS cell,3 AS score
                FROM ops.search_file_data_fragment f JOIN ops.search_file c ON c.file_id=f.file_id AND c.resource_id=f.import_job_id
                  AND c.organization_id=f.organization_id
                JOIN data.data_record r ON r.id=f.record_id AND r.organization_id=f.organization_id
                JOIN data.data_value v ON v.id=f.value_id AND v.record_id=r.id AND v.organization_id=f.organization_id
                WHERE %s AND c.module='DATA_CENTER' AND f.content ILIKE :pattern
                  AND r.quality_status<>'BLOCKED' AND v.rag_eligible
                  AND (v.value_source<>'FORMULA' OR v.calculation_status='VALID')
                  AND md5(v.value_text)=f.value_fingerprint
                  AND NOT EXISTS(SELECT 1 FROM data.record_governance g WHERE g.organization_id=f.organization_id
                      AND g.record_id=f.record_id AND g.status<>'ACTIVE')
                ORDER BY c.updated_at DESC,f.value_id LIMIT :limit
                """.formatted(filters));
        var candidates = String.join(") UNION ALL (", channels);
        return jdbc.query("""
                WITH candidates AS MATERIALIZED ((%s))
                SELECT DISTINCT s.file_id,s.module,s.kind,s.resource_id,s.version_id,s.title,
                       f.original_name,f.content_type,f.size_bytes,s.business_no,s.project_id,s.updated_at,
                       m.hit_id,m.snippet,m.page,m.sheet,m.cell,m.score
                FROM candidates m JOIN ops.search_file_source s ON s.file_id=m.file_id AND s.module=m.module
                    AND s.kind=m.kind AND s.resource_id=m.resource_id AND s.organization_id=:org
                JOIN ops.search_file c ON c.file_id=m.file_id AND c.module=m.module AND c.kind=m.kind AND c.resource_id=m.resource_id
                    AND s.version_id IS NOT DISTINCT FROM c.version_id
                JOIN ops.file_object f ON f.id=s.file_id AND f.organization_id=s.organization_id AND f.status<>'DELETED'
                WHERE s.module<>'QUALITY' OR EXISTS (
                    SELECT 1 FROM (
                        SELECT r.organization_id,r.id,r.visibility,r.created_by FROM quality.data_record r
                          WHERE s.kind<>'QUALITY_UPLOAD' AND r.id=s.resource_id AND NOT r.deleted
                        UNION ALL
                        SELECT u.organization_id,u.id,u.visibility,u.created_by FROM quality.upload_file u
                          WHERE s.kind='QUALITY_UPLOAD' AND u.id=s.resource_id AND NOT u.deleted
                    ) v WHERE v.organization_id=:org AND
                      (v.visibility='ALL' OR v.created_by=:user OR :role IN ('ADMIN','SYSTEM_ADMIN')
                       OR (:role='QUALITY_MANAGER' AND v.visibility IN ('QUALITY','PROJECT'))
                       OR (:role LIKE 'RND%%' AND v.visibility='RND'))
                )
                ORDER BY m.score DESC,s.updated_at DESC,s.file_id
                """.formatted(candidates), input, (rs, row) -> new Match(rs.getObject("file_id", UUID.class),
                rs.getString("module"), rs.getString("kind"), rs.getObject("resource_id", UUID.class),
                rs.getObject("version_id", UUID.class), rs.getString("title"), rs.getString("original_name"),
                rs.getString("content_type"), rs.getLong("size_bytes"), rs.getString("business_no"),
                rs.getObject("project_id", UUID.class), rs.getTimestamp("updated_at").toInstant(),
                rs.getObject("hit_id", UUID.class), rs.getString("snippet"), rs.getObject("page", Integer.class),
                rs.getString("sheet"), rs.getString("cell")));
    }

    private String escape(String value) {
        return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }
}
