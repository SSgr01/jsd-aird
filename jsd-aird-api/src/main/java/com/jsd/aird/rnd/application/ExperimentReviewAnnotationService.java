package com.jsd.aird.rnd.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.rnd.domain.ExperimentStatus;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.postgresql.util.PGobject;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

@Service
public class ExperimentReviewAnnotationService {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public ExperimentReviewAnnotationService(JdbcTemplate jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public record Annotation(UUID id, UUID submissionReviewId, UUID submitterId, Instant submittedAt,
                             UUID versionId, JsonNode anchor,
                             String note, boolean handled, long revision, String authorName,
                             Instant createdAt, Instant updatedAt) {}

    public List<Annotation> list(UUID experimentId) {
        var actor = ActorContext.required();
        return jdbc.query("""
                SELECT a.*, r.operator_id AS submitter_id, r.created_at AS submitted_at
                FROM rnd.experiment_review_annotation a
                JOIN rnd.experiment_review r ON r.id=a.submission_review_id
                JOIN rnd.experiment e ON e.id=a.experiment_id AND e.organization_id=a.organization_id
                WHERE a.organization_id=? AND a.experiment_id=? AND e.deleted=false
                ORDER BY a.created_at DESC
                """, this::map, actor.organizationId(), experimentId);
    }

    @Transactional
    public Annotation create(UUID experimentId, JsonNode anchor, String note) {
        var actor = ActorContext.required();
        requireNote(note);
        requireAnchor(anchor);
        var versionId = pendingVersion(experimentId);
        var submissionId = jdbc.query("""
                SELECT id FROM rnd.experiment_review
                WHERE organization_id=? AND experiment_id=? AND experiment_version_id=? AND action='PENDING_REVIEW'
                ORDER BY created_at DESC LIMIT 1
                """, (rs, row) -> rs.getObject(1, UUID.class), actor.organizationId(), experimentId, versionId)
                .stream().findFirst().orElseThrow(() -> conflict("找不到本轮提交审核记录"));
        var id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO rnd.experiment_review_annotation
                (id,organization_id,experiment_id,experiment_version_id,submission_review_id,
                 author_id,author_name,anchor_jsonb,note)
                VALUES (?,?,?,?,?,?,?,?,?)
                """, id, actor.organizationId(), experimentId, versionId, submissionId,
                actor.userId(), actor.username(), json(anchor), note.trim());
        return required(experimentId, id);
    }

    @Transactional
    public Annotation update(UUID experimentId, UUID annotationId, long revision, String note) {
        var actor = ActorContext.required();
        requireNote(note);
        var versionId = pendingVersion(experimentId);
        var changed = jdbc.update("""
                UPDATE rnd.experiment_review_annotation SET note=?,revision=revision+1,updated_at=now()
                WHERE organization_id=? AND experiment_id=? AND id=? AND experiment_version_id=? AND revision=?
                """, note.trim(), actor.organizationId(), experimentId, annotationId, versionId, revision);
        if (changed == 0) throw conflict("标注已变化，请刷新后重试");
        return required(experimentId, annotationId);
    }

    @Transactional
    public void delete(UUID experimentId, UUID annotationId, long revision) {
        var actor = ActorContext.required();
        var versionId = pendingVersion(experimentId);
        var changed = jdbc.update("""
                DELETE FROM rnd.experiment_review_annotation
                WHERE organization_id=? AND experiment_id=? AND id=? AND experiment_version_id=? AND revision=?
                """, actor.organizationId(), experimentId, annotationId, versionId, revision);
        if (changed == 0) throw conflict("标注已变化，请刷新后重试");
    }

    @Transactional
    public Annotation markHandled(UUID experimentId, UUID annotationId, long revision) {
        var actor = ActorContext.required();
        var changed = jdbc.update("""
                UPDATE rnd.experiment_review_annotation a
                SET handled=true,revision=a.revision+1,updated_at=now()
                FROM rnd.experiment e
                WHERE a.organization_id=? AND a.experiment_id=? AND a.id=? AND a.revision=?
                  AND e.organization_id=a.organization_id AND e.id=a.experiment_id
                  AND e.status='RETURNED' AND e.current_version_id=a.experiment_version_id AND e.deleted=false
                  AND EXISTS (SELECT 1 FROM rnd.experiment_review r
                              WHERE r.id=a.submission_review_id AND r.operator_id=?)
                """, actor.organizationId(), experimentId, annotationId, revision, actor.userId());
        if (changed == 0) throw conflict("只有本轮提交人可在驳回后标记处理，或标注已变化");
        return required(experimentId, annotationId);
    }

    @Transactional
    public Annotation reopen(UUID experimentId, UUID annotationId, long revision) {
        var actor = ActorContext.required();
        var versionId = pendingVersion(experimentId);
        var changed = jdbc.update("""
                UPDATE rnd.experiment_review_annotation SET handled=false,revision=revision+1,updated_at=now()
                WHERE organization_id=? AND experiment_id=? AND id=? AND experiment_version_id=? AND revision=?
                """, actor.organizationId(), experimentId, annotationId, versionId, revision);
        if (changed == 0) throw conflict("标注已变化，请刷新后重试");
        return required(experimentId, annotationId);
    }

    private UUID pendingVersion(UUID experimentId) {
        var actor = ActorContext.required();
        return jdbc.query("""
                SELECT current_version_id FROM rnd.experiment
                WHERE organization_id=? AND id=? AND status=? AND deleted=false
                FOR UPDATE
                """, (rs, row) -> rs.getObject(1, UUID.class), actor.organizationId(), experimentId,
                ExperimentStatus.PENDING_REVIEW.name()).stream().findFirst()
                .orElseThrow(() -> conflict("只有待审核实验可以编辑标注"));
    }

    private Annotation required(UUID experimentId, UUID annotationId) {
        var actor = ActorContext.required();
        return jdbc.query("""
                SELECT a.*, r.operator_id AS submitter_id, r.created_at AS submitted_at
                FROM rnd.experiment_review_annotation a
                JOIN rnd.experiment_review r ON r.id=a.submission_review_id
                WHERE a.organization_id=? AND a.experiment_id=? AND a.id=?
                """, this::map, actor.organizationId(), experimentId, annotationId)
                .stream().findFirst().orElseThrow(() -> conflict("标注不存在"));
    }

    private Annotation map(ResultSet rs, int row) throws SQLException {
        try {
            return new Annotation(rs.getObject("id", UUID.class), rs.getObject("submission_review_id", UUID.class),
                    rs.getObject("submitter_id", UUID.class), rs.getTimestamp("submitted_at").toInstant(),
                    rs.getObject("experiment_version_id", UUID.class),
                    json.readTree(rs.getString("anchor_jsonb")),
                    rs.getString("note"), rs.getBoolean("handled"), rs.getLong("revision"),
                    rs.getString("author_name"), rs.getTimestamp("created_at").toInstant(),
                    rs.getTimestamp("updated_at").toInstant());
        } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
            throw new SQLException("Invalid experiment annotation anchor", error);
        }
    }

    private static void requireNote(String note) {
        if (note == null || note.isBlank() || note.length() > 2000)
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "标注内容必须为 1 至 2000 个字符");
    }

    private static void requireAnchor(JsonNode anchor) {
        var type = anchor == null ? "" : anchor.path("type").asText();
        if ("SHEET".equals(type) && anchor.path("sheetId").asText().length() <= 100
                && !anchor.path("sheetId").asText().isBlank()
                && anchor.path("address").asText().matches("(?i)\\$?[A-Z]{1,3}\\$?[1-9][0-9]{0,6}(?::\\$?[A-Z]{1,3}\\$?[1-9][0-9]{0,6})?")) return;
        if ("DOC".equals(type) && anchor.path("start").canConvertToInt()
                && anchor.path("end").canConvertToInt() && anchor.path("start").asInt() >= 0
                && anchor.path("end").asInt() > anchor.path("start").asInt()
                && anchor.path("quote").asText().length() == anchor.path("end").asInt() - anchor.path("start").asInt()
                && anchor.path("quote").asText().length() <= 1000) return;
        throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "请选择有效的表格区域或文档正文");
    }

    private PGobject json(JsonNode node) {
        var value = new PGobject();
        try {
            value.setType("jsonb");
            value.setValue(json.writeValueAsString(node));
        } catch (SQLException | com.fasterxml.jackson.core.JsonProcessingException error) {
            throw new IllegalArgumentException(error);
        }
        return value;
    }

    private static ApiException conflict(String message) {
        return new ApiException(ApiErrorCode.RESOURCE_CONFLICT, message);
    }
}
