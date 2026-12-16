package com.jsd.aird.kb.infrastructure;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.kb.application.port.KnowledgeUploadTaskRepository;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class JdbcKnowledgeUploadTaskRepository implements KnowledgeUploadTaskRepository {
    private static final String INTERRUPTIBLE = """
            hidden_at IS NULL AND document_version_id IS NULL
            AND status IN ('STAGING', 'CHECKING', 'SUBMITTING')
            """;

    private static final String READY_MESSAGE = """
            CASE
                WHEN v.review_status = 'REJECTED' THEN
                    CASE WHEN p.id IS NULL THEN '已驳回' ELSE '已发布，修订已驳回' END
                WHEN v.review_status = 'SUPERSEDED' AND p.id IS NULL THEN '已被新版本替代'
                ELSE CASE (
                    SELECT r.status FROM kb.document_review_revision r
                     WHERE r.organization_id = d.organization_id AND r.document_version_id = v.id
                     ORDER BY r.revision_no DESC LIMIT 1
                )
                    WHEN 'BUILDING' THEN CASE WHEN p.id IS NULL THEN '发布中' ELSE '已发布，修订发布中' END
                    WHEN 'FAILED' THEN CASE WHEN p.id IS NULL THEN '发布失败' ELSE '已发布，修订发布失败' END
                    WHEN 'DRAFT' THEN CASE WHEN p.id IS NULL THEN '解析完成，等待人工校对' ELSE '已发布，有修订草稿' END
                    ELSE CASE WHEN p.id IS NULL THEN '解析完成，等待人工校对' ELSE '已发布' END
                END
            END
            """;

    private static final String CURRENT_PUBLICATION = """
              LEFT JOIN kb.publication p ON p.id = d.current_publication_id
                  AND p.organization_id = d.organization_id AND p.document_id = d.id
                  AND p.document_version_id = v.id AND p.status = 'CURRENT'
            """;

    private static final String SELECT_TASKS = """
            SELECT t.id, t.actor_id, t.file_name, t.size_bytes,
                   CASE
                       WHEN v.status = 'READY' THEN 'COMPLETED'
                       WHEN v.status IN ('FAILED', 'REJECTED', 'PENDING_PROVIDER') THEN 'FAILED'
                       WHEN v.status IN ('QUEUED', 'PROCESSING') THEN 'QUEUED'
                       ELSE t.status
                   END AS display_status,
                   CASE WHEN v.status = 'READY' THEN 100 ELSE t.progress END AS display_progress,
                   t.document_id, t.document_version_id,
                   CASE
                       WHEN v.status = 'READY' THEN %s
                       WHEN v.status IN ('FAILED', 'REJECTED', 'PENDING_PROVIDER')
                           THEN coalesce(v.error_message, d.parse_error, t.message)
                       ELSE coalesce(d.parse_error, t.message)
                   END AS display_message,
                   coalesce(t.source_file_id, v.file_object_id) AS source_file_id,
                   t.upload_context_jsonb::text AS upload_context_json,
                   t.created_at, t.updated_at
              FROM kb.upload_task t
              LEFT JOIN kb.document_version v ON v.id = t.document_version_id
              LEFT JOIN kb.document d ON d.id = t.document_id AND d.organization_id = t.organization_id
              %s
             WHERE t.organization_id = ? AND t.hidden_at IS NULL
            """.formatted(READY_MESSAGE, CURRENT_PUBLICATION);

    private static final String SELECT_UNTRACKED_VERSIONS = """
            SELECT v.id, NULL::uuid AS actor_id, v.original_name AS file_name, v.size_bytes,
                   CASE WHEN v.status = 'READY' THEN 'COMPLETED'
                        WHEN v.status IN ('FAILED', 'REJECTED', 'PENDING_PROVIDER') THEN 'FAILED'
                        ELSE 'QUEUED' END AS display_status,
                   CASE WHEN v.status = 'READY' THEN 100 ELSE 0 END AS display_progress,
                   d.id AS document_id, v.id AS document_version_id,
                   CASE WHEN v.status = 'READY' THEN %s
                        ELSE coalesce(v.error_message, d.parse_error) END AS display_message,
                   v.file_object_id AS source_file_id, '{}' AS upload_context_json,
                   v.created_at, v.updated_at
              FROM kb.document_version v
              JOIN kb.document d ON d.id = v.document_id
              %s
             WHERE d.organization_id = ?
               AND NOT EXISTS (SELECT 1 FROM kb.upload_task t
                                WHERE t.organization_id = d.organization_id
                                  AND t.document_version_id = v.id)
            """.formatted(READY_MESSAGE, CURRENT_PUBLICATION);

    private static final String HISTORY = "(" + SELECT_TASKS + " UNION ALL " + SELECT_UNTRACKED_VERSIONS + ") history";

    private static final String FILTERED_HISTORY = """
            SELECT history.*,
                   CASE
                       WHEN display_status IN ('STAGING', 'CHECKING', 'SUBMITTING', 'QUEUED') THEN 'PROCESSING'
                       WHEN display_status IN ('FAILED', 'DUPLICATE') THEN 'FAILED'
                       ELSE display_status
                   END AS status_group
              FROM
            """ + HISTORY;

    private static final String PAGE_HISTORY = "WITH task_history AS NOT MATERIALIZED (" + FILTERED_HISTORY + ") " + """
            SELECT counts.*, page.*
              FROM (
                SELECT count(*) AS total,
                       count(*) FILTER (WHERE status_group = 'PROCESSING') AS processing,
                       count(*) FILTER (WHERE status_group = 'COMPLETED') AS completed,
                       count(*) FILTER (WHERE status_group = 'FAILED') AS failed
                  FROM task_history
              ) counts
              LEFT JOIN (
                SELECT * FROM task_history
                 WHERE ? = 'ALL' OR status_group = ?
                 ORDER BY created_at DESC, id DESC
                 LIMIT ? OFFSET ?
              ) page ON true
             ORDER BY page.created_at DESC, page.id DESC
            """;

    private String tasksSql() {
        var condition = com.jsd.aird.iam.api.KnowledgeVisibilitySql.currentCondition("d");
        return SELECT_TASKS + (condition.isEmpty() ? "" : " AND (d.id IS NULL OR " + condition.substring(5) + ")");
    }
    private String untrackedSql() {
        return SELECT_UNTRACKED_VERSIONS + com.jsd.aird.iam.api.KnowledgeVisibilitySql.currentCondition("d");
    }
    private String history() { return "(" + tasksSql() + " UNION ALL " + untrackedSql() + ") history"; }
    private String pageHistory() { return PAGE_HISTORY.replace(HISTORY, history()); }

    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;

    public JdbcKnowledgeUploadTaskRepository(JdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    @Override
    public UploadTaskRow create(UUID id, UUID organizationId, UUID actorId, String fileName, long size, JsonNode uploadContext) {
        jdbc.update("""
                INSERT INTO kb.upload_task (
                    id, organization_id, actor_id, file_name, size_bytes, status, progress, upload_context_jsonb
                ) VALUES (?, ?, ?, ?, ?, 'STAGING', 8, ?::jsonb)
                """, id, organizationId, actorId, fileName, size,
                uploadContext == null ? "{}" : uploadContext.toString());
        return find(organizationId, actorId, id).orElseThrow();
    }

    @Override
    public List<UploadTaskRow> list(UUID organizationId, int limit) {
        return jdbc.query("SELECT * FROM " + history() + " ORDER BY created_at DESC, id DESC LIMIT ?",
                this::map, organizationId, organizationId, limit);
    }

    @Override
    public UploadTaskPage page(UUID organizationId, UploadTaskFilter filter, int page, int size) {
        return jdbc.query(pageHistory(), rs -> {
            rs.next();
            var counts = new UploadTaskCounts(rs.getLong("total"), rs.getLong("processing"),
                    rs.getLong("completed"), rs.getLong("failed"));
            var items = new ArrayList<UploadTaskRow>();
            do {
                if (rs.getObject("id") != null) items.add(map(rs, items.size()));
            } while (rs.next());
            return new UploadTaskPage(items, counts);
        }, organizationId, organizationId, filter.name(), filter.name(), size, (page - 1L) * size);
    }

    @Override
    public List<UploadTaskState> states(UUID organizationId, List<UUID> ids) {
        var placeholders = String.join(", ", Collections.nCopies(ids.size(), "?"));
        var args = new ArrayList<Object>();
        args.add(organizationId);
        args.addAll(ids);
        args.add(organizationId);
        args.addAll(ids);
        var selected = "(" + tasksSql() + " AND t.id IN (" + placeholders + ") UNION ALL "
                + untrackedSql() + " AND v.id IN (" + placeholders + ")) selected";
        return jdbc.query("""
                SELECT id, display_status, display_progress, source_file_id, document_id, document_version_id,
                       display_message, updated_at FROM
                """ + selected, (rs, row) -> new UploadTaskState(rs.getObject("id", UUID.class),
                rs.getString("display_status"), rs.getInt("display_progress"), rs.getObject("source_file_id", UUID.class),
                rs.getObject("document_id", UUID.class), rs.getObject("document_version_id", UUID.class),
                rs.getString("display_message"), rs.getTimestamp("updated_at").toInstant()), args.toArray());
    }

    @Override
    public void heartbeat(UUID organizationId, UUID actorId, List<UUID> ids) {
        var args = new ArrayList<Object>(List.of(organizationId, actorId));
        args.addAll(ids);
        var placeholders = String.join(", ", Collections.nCopies(ids.size(), "?"));
        jdbc.update("UPDATE kb.upload_task SET updated_at = GREATEST(updated_at, now()) WHERE organization_id = ? AND actor_id = ? AND "
                + INTERRUPTIBLE + " AND id IN (" + placeholders + ")", args.toArray());
    }

    @Override
    public int expireInterrupted(int limit) {
        return jdbc.update("""
                WITH expired AS (
                    SELECT id FROM kb.upload_task WHERE
                """ + INTERRUPTIBLE + """
                      AND updated_at < now() - interval '30 minutes'
                    ORDER BY updated_at, id LIMIT ? FOR UPDATE SKIP LOCKED
                )
                UPDATE kb.upload_task t
                   SET status = 'FAILED', progress = 100, updated_at = now(),
                       message = CASE WHEN source_file_id IS NULL THEN '上传流程中断，请重新上传'
                                      ELSE '上传流程中断，可重试提交' END
                  FROM expired WHERE t.id = expired.id
                """, limit);
    }

    @Override
    public Optional<UploadTaskRow> lockForSubmission(UUID organizationId, UUID actorId, UUID id, UUID fileId) {
        var locked = jdbc.queryForList("""
                SELECT id FROM kb.upload_task
                 WHERE organization_id = ? AND actor_id = ? AND id = ? AND source_file_id = ?
                   AND hidden_at IS NULL FOR UPDATE
                """, UUID.class, organizationId, actorId, id, fileId);
        return locked.isEmpty() ? Optional.empty() : find(organizationId, actorId, id);
    }

    @Override
    public Optional<UploadTaskRow> update(UUID organizationId, UUID actorId, UUID id, String status, int progress,
                                          UUID sourceFileId, JsonNode uploadContext, UUID documentId,
                                          UUID documentVersionId, String message) {
        var updated = jdbc.update("""
                UPDATE kb.upload_task
                   SET status = ?, progress = ?,
                       source_file_id = coalesce(?, source_file_id),
                       upload_context_jsonb = coalesce(?::jsonb, upload_context_jsonb),
                       document_id = coalesce(?, document_id),
                       document_version_id = coalesce(?, document_version_id),
                       message = coalesce(?, message), updated_at = now()
                 WHERE id = ? AND organization_id = ? AND actor_id = ? AND hidden_at IS NULL
                   AND (document_version_id IS NULL OR ? <> 'FAILED')
                """, status, progress, sourceFileId, uploadContext == null ? null : uploadContext.toString(),
                documentId, documentVersionId, message, id, organizationId, actorId, status);
        return updated == 0 ? Optional.empty() : find(organizationId, actorId, id);
    }

    @Override
    public boolean delete(UUID organizationId, UUID actorId, UUID id) {
        return jdbc.update("""
                UPDATE kb.upload_task t SET hidden_at = now(), updated_at = now()
                 WHERE t.id = ? AND t.organization_id = ? AND t.actor_id = ? AND t.hidden_at IS NULL
                   AND (t.status NOT IN ('STAGING', 'CHECKING', 'SUBMITTING', 'QUEUED')
                        OR (t.status = 'QUEUED' AND t.document_version_id IS NOT NULL))
                   AND NOT EXISTS (
                       SELECT 1 FROM kb.document_version v
                        WHERE v.id = t.document_version_id AND v.status IN ('QUEUED', 'PROCESSING')
                   )
                """, id, organizationId, actorId) > 0;
    }

    private Optional<UploadTaskRow> find(UUID organizationId, UUID actorId, UUID id) {
        var query = tasksSql() + " AND t.id = ? AND t.actor_id = ? LIMIT 1";
        return jdbc.query(query, this::map, organizationId, id, actorId).stream().findFirst();
    }

    private UploadTaskRow map(ResultSet rs, int rowNum) throws SQLException {
        JsonNode uploadContext;
        try {
            var raw = rs.getString("upload_context_json");
            uploadContext = raw == null ? objectMapper.createObjectNode() : objectMapper.readTree(raw);
        } catch (java.io.IOException exception) {
            throw new SQLException("Invalid knowledge upload context JSON", exception);
        }
        return new UploadTaskRow(rs.getObject("id", UUID.class), rs.getObject("actor_id", UUID.class), rs.getString("file_name"),
                rs.getLong("size_bytes"), rs.getString("display_status"), rs.getInt("display_progress"),
                rs.getObject("source_file_id", UUID.class), uploadContext,
                rs.getObject("document_id", UUID.class), rs.getObject("document_version_id", UUID.class),
                rs.getString("display_message"), rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant());
    }
}
