package com.jsd.aird.rnd.infrastructure;

import com.jsd.aird.iam.api.RecordDataScope;
import com.jsd.aird.rnd.application.port.ExperimentUploadHistory;
import com.jsd.aird.shared.api.PageResponse;
import com.jsd.aird.shared.json.RevisionToken;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class JdbcExperimentUploadHistory implements ExperimentUploadHistory {
    private final JdbcTemplate jdbc;

    public JdbcExperimentUploadHistory(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public PageResponse<Row> list(UUID organization, UUID actor, RecordDataScope freeScope,
                                 RecordDataScope templateScope, boolean canViewConversions,
                                 String status, String keyword, int page, int size) {
        var args = new ArrayList<Object>();
        args.add(organization);
        var freeFilter = scope(freeScope, "f", args);
        args.add(organization);
        args.add(actor);
        args.add(canViewConversions);
        args.add(organization);
        var templateFilter = scope(templateScope, "t", args);
        var candidates = """
                WITH free AS (
                    SELECT f.id, f.source_file_name, f.created_at, f.source_format,
                           f.experiment_id, f.error_message, f.organization_id, f.created_by,
                           CASE WHEN f.status='PARSING' AND w.status='FAILED' THEN 'FAILED' ELSE f.status END status,
                           CASE WHEN f.status='PARSING' AND w.status='FAILED'
                                THEN COALESCE(NULLIF(w.last_error,''), '后台解析任务失败') END worker_error,
                           CASE WHEN f.status='COMPLETED' THEN 100
                                WHEN w.status='FAILED' THEN 0 ELSE COALESCE(w.progress,0) END progress,
                           CASE WHEN w.status='FAILED' THEN 'FAILED' ELSE w.current_stage END current_stage
                    FROM rnd.experiment_import_job f
                    LEFT JOIN LATERAL (
                        SELECT status, last_error, progress, current_stage
                        FROM ops.async_job a
                        WHERE f.status='PARSING' AND a.organization_id=f.organization_id
                          AND split_part(a.idempotency_key, ':', 2)=f.id::text
                          AND split_part(a.idempotency_key, ':', 1) IN ('experiment-import', 'experiment-import-retry')
                        ORDER BY (split_part(a.idempotency_key, ':', 1)='experiment-import-retry') DESC,
                                 a.created_at DESC, a.id DESC LIMIT 1
                    ) w ON true
                    WHERE f.organization_id=? AND f.status <> 'CANCELLED'
                """ + freeFilter + "\n" + """
                ), conversions AS (
                    SELECT c.id, c.source_name, c.status, c.error_message, c.created_at, c.owner_id,
                           c.batch_id, c.import_job_id
                    FROM data.experiment_conversion c
                    WHERE c.organization_id=? AND c.owner_id=? AND ?
                ), templates AS (
                    SELECT t.id, t.source_file_name, t.status, t.error_message, t.created_at,
                           t.progress, t.current_stage, t.updated_at, t.category_id, t.created_by
                    FROM data.import_job t
                    WHERE t.organization_id=? AND t.source_owner='EXPERIMENT' AND t.hidden_at IS NULL
                      AND t.import_purpose='EXPERIMENT_DRAFT'
                """ + templateFilter + "\n" + """
                ), history AS (
                    SELECT 'FREEFORM' kind, f.id, f.source_file_name, f.created_at, f.status,
                           COALESCE(f.worker_error, f.error_message) error_message, f.progress, f.current_stage,
                           f.source_format, f.experiment_id, NULL::timestamptz updated_at, NULL::uuid category_id,
                           NULL::uuid batch_id, NULL::uuid import_job_id, NULL::text linked_status, NULL::text linked_error,
                           f.created_by
                    FROM free f
                    UNION ALL
                    SELECT 'TEMPLATE', t.id, t.source_file_name, t.created_at, t.status,
                           t.error_message, t.progress, t.current_stage, NULL, NULL, t.updated_at, t.category_id,
                           NULL, NULL, NULL, NULL, t.created_by
                    FROM templates t
                    WHERE NOT EXISTS (SELECT 1 FROM conversions c WHERE c.import_job_id=t.id)
                    UNION ALL
                    SELECT 'CONVERSION', c.id, c.source_name, c.created_at, c.status,
                           c.error_message, 0, NULL, NULL, NULL, NULL, NULL,
                           c.batch_id, c.import_job_id, t.status, t.error_message, c.owner_id
                    FROM conversions c LEFT JOIN templates t ON t.id=c.import_job_id
                )
                """;
        var conditions = new ArrayList<String>();
        if (keyword != null && !keyword.isBlank()) {
            conditions.add("strpos(lower(source_file_name), lower(?)) > 0");
            args.add(keyword.trim());
        }
        if (status != null && !status.equals("ALL")) {
            conditions.add("""
                    CASE WHEN kind='CONVERSION' THEN
                        CASE WHEN linked_status='COMPLETED' THEN 'COMPLETED'
                             WHEN status IN ('FAILED','START_FAILED') OR linked_status='FAILED' THEN 'FAILED'
                             WHEN status='WAITING_REVIEW' THEN 'WAITING_MAPPING' ELSE 'PARSING' END
                    WHEN status IN ('CREATED','QUEUED','PARSING','VALIDATING','COMMITTING') THEN 'PARSING'
                    WHEN status='WAITING_CONFIRM' THEN 'WAITING_MAPPING' ELSE status END = ?
                    """);
            args.add(status);
        }
        var where = conditions.isEmpty() ? "" : " WHERE " + String.join(" AND ", conditions);
        long total = jdbc.queryForObject(candidates + "SELECT count(*) FROM history" + where, Long.class, args.toArray());
        long totalPages = (total + size - 1) / size;
        long current = Math.min(page, Math.max(1, totalPages));
        if (total == 0) return new PageResponse<>(List.of(), current, size, 0, 0);
        args.add(size);
        args.add((current - 1) * size);
        var items = jdbc.query(candidates + "SELECT * FROM history" + where
                        + " ORDER BY created_at DESC, kind, id DESC LIMIT ? OFFSET ?", this::row, args.toArray());
        return new PageResponse<>(items, current, size, total, totalPages);
    }

    private static String scope(RecordDataScope scope, String alias, List<Object> args) {
        return scope == null ? " AND false" : scope.sqlCondition(alias, args);
    }

    private Row row(ResultSet rs, int index) throws SQLException {
        var id = rs.getObject("id", UUID.class);
        var status = rs.getString("status");
        var updatedAt = rs.getTimestamp("updated_at");
        var revision = updatedAt == null ? null : RevisionToken.of(id, updatedAt.toInstant(),
                rs.getObject("category_id", UUID.class), status);
        return new Row(rs.getString("kind"), id, rs.getString("source_file_name"),
                rs.getTimestamp("created_at").toInstant(), status, rs.getString("error_message"),
                rs.getInt("progress"), rs.getString("current_stage"), rs.getString("source_format"),
                rs.getObject("experiment_id", UUID.class), revision, rs.getObject("batch_id", UUID.class),
                rs.getObject("import_job_id", UUID.class), rs.getString("linked_status"), rs.getString("linked_error"),
                rs.getObject("created_by", UUID.class));
    }
}
