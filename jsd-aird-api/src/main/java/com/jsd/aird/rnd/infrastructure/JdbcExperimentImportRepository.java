package com.jsd.aird.rnd.infrastructure;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.iam.api.RecordDataScope;
import com.jsd.aird.rnd.application.port.ExperimentImportRepository;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import org.postgresql.util.PGobject;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.UUID;
import java.util.List;
import java.util.Optional;

@Repository
public class JdbcExperimentImportRepository implements ExperimentImportRepository {
    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;

    public JdbcExperimentImportRepository(JdbcTemplate jdbc, ObjectMapper objectMapper) {
        this.jdbc = jdbc;
        this.objectMapper = objectMapper;
    }

    @Override
    public void create(UUID id, UUID organizationId, UUID fileId, String fileName, String sha256,
                       String format, String categoryName, UUID projectId, UUID stageId, UUID taskId,
                       String visibility, UUID actorId) {
        jdbc.update("""
                INSERT INTO rnd.experiment_import_job
                (id, organization_id, source_file_id, source_file_name, source_sha256, source_format,
                 category_name, project_id, stage_id, task_id, visibility, status, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PARSING', ?)
                """, id, organizationId, fileId, fileName, sha256, format, categoryName, projectId,
                stageId, taskId, visibility, actorId);
    }

    @Override
    public String lockSource(UUID organizationId, UUID fileId) {
        return jdbc.queryForList("""
                SELECT sha256 FROM ops.file_object
                WHERE organization_id = ? AND id = ? AND status <> 'DELETED'
                FOR UPDATE
                """, String.class, organizationId, fileId).stream().findFirst()
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "原文件不存在"));
    }

    @Override
    public void lockUploadContent(UUID organizationId, String sha256) {
        jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))",
                "experiment-content-upload:" + organizationId + ":" + sha256);
    }

    @Override
    public boolean hasUploadContent(UUID organizationId, String sha256) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (
                    SELECT 1 FROM rnd.experiment_import_job
                    WHERE organization_id = ? AND source_sha256 = ? AND status <> 'CANCELLED'
                )
                """, Boolean.class, organizationId, sha256));
    }
    @Override public Optional<Job> findContentImport(UUID org, UUID fileId) {
        return jdbc.queryForList("SELECT id FROM rnd.experiment_import_job WHERE organization_id=? AND source_file_id=? AND import_options_jsonb->>'processingMode'='CONTENT_ONLY' ORDER BY created_at DESC LIMIT 1", UUID.class,org,fileId).stream().findFirst().flatMap(id -> find(org,id));
    }
    @Override public void saveOptions(UUID org, UUID id, JsonNode options) {
        jdbc.update("UPDATE rnd.experiment_import_job SET import_options_jsonb=? WHERE organization_id=? AND id=?",json(options),org,id);
    }
    @Override public JsonNode options(UUID org, UUID id) {
        var values=jdbc.queryForList("SELECT import_options_jsonb::text FROM rnd.experiment_import_job WHERE organization_id=? AND id=?",String.class,org,id);
        try { return objectMapper.readTree(values.isEmpty()?"{}":values.getFirst()); }
        catch (JsonProcessingException e) { throw new IllegalStateException(e); }
    }
    @Override
    public void complete(UUID id, UUID experimentId, JsonNode parseResult) {
        jdbc.update("UPDATE rnd.experiment_import_job SET status='COMPLETED', experiment_id=?, parse_result_jsonb=?, updated_at=now() WHERE id=? AND status='PARSING'",
                experimentId, json(parseResult), id);
    }

    @Override
    public void fail(UUID id, String errorMessage) {
        jdbc.update("UPDATE rnd.experiment_import_job SET status='FAILED', error_message=?, updated_at=now() WHERE id=? AND status='PARSING'",
                errorMessage == null ? "文件解析失败" : errorMessage.substring(0, Math.min(2000, errorMessage.length())), id);
    }

    @Override
    public Optional<Job> find(UUID organizationId, UUID id) {
        return queryJobs(" AND j.id = ?", List.of(organizationId, id)).stream().findFirst();
    }

    @Override
    public Optional<UUID> findLatestIdByExperiment(UUID organizationId, UUID experimentId, RecordDataScope scope) {
        var args = new ArrayList<Object>(List.of(organizationId, experimentId));
        var scopeSql = scope.sqlCondition("j", args);
        return jdbc.queryForList("""
                SELECT j.id FROM rnd.experiment_import_job j
                WHERE j.organization_id = ? AND j.experiment_id = ? AND j.status <> 'CANCELLED'
                """ + scopeSql + " ORDER BY j.created_at DESC, j.id DESC LIMIT 1", UUID.class, args.toArray())
                .stream().findFirst();
    }

    @Override
    public Optional<Job> findCompletedBySourceHash(UUID organizationId, String sourceSha256) {
        return jdbc.query("""
                SELECT j.id, j.source_file_id, j.source_file_name, j.source_sha256, j.source_format, j.status,
                       j.experiment_id, j.error_message, j.category_name, j.project_id,
                       p.name project_name, j.stage_id, s.name stage_name,
                       j.task_id, t.name task_name, j.visibility, j.created_at
                FROM rnd.experiment_import_job j
                LEFT JOIN mdm.project p ON p.id=j.project_id
                LEFT JOIN mdm.project_stage s ON s.id=j.stage_id
                LEFT JOIN mdm.project_task t ON t.id=j.task_id
                WHERE j.organization_id=? AND j.source_sha256=? AND j.status='COMPLETED'
                ORDER BY j.created_at DESC LIMIT 1
                """, (result, row) -> new Job(
                result.getObject("id", UUID.class), result.getObject("source_file_id", UUID.class),
                result.getString("source_file_name"), result.getString("source_sha256"),
                result.getString("source_format"), result.getString("status"),
                result.getObject("experiment_id", UUID.class), result.getString("error_message"),
                result.getString("category_name"), result.getObject("project_id", UUID.class),
                result.getString("project_name"), result.getObject("stage_id", UUID.class),
                result.getString("stage_name"), result.getObject("task_id", UUID.class),
                result.getString("task_name"), result.getString("visibility"),
                result.getTimestamp("created_at").toInstant(), 0, null), organizationId, sourceSha256)
                .stream().findFirst();
    }

    @Override
    public int markRetrying(UUID organizationId, UUID id) {
        // Keep experiment_id only while it still points at a live, editable
        // draft. Deleted or published drafts must not make the next async
        // retry fail with "实验不存在" or "状态不可重试解析".
        return jdbc.update("""
                UPDATE rnd.experiment_import_job j
                SET status='PARSING', error_message=NULL,
                    experiment_id=(SELECT e.id FROM rnd.experiment e
                                   WHERE e.organization_id=j.organization_id
                                     AND e.id=j.experiment_id
                                     AND e.deleted=false
                                     AND e.status IN ('DRAFT','PENDING','IN_PROGRESS','RETURNED')),
                    parse_result_jsonb='{}'::jsonb, updated_at=now()
                WHERE j.organization_id=? AND j.id=? AND j.status IN ('FAILED', 'CANCELLED', 'COMPLETED')
                """, organizationId, id);
    }

    @Override
    public int cancel(UUID organizationId, UUID id) {
        return jdbc.update("""
                UPDATE rnd.experiment_import_job
                SET status='CANCELLED', error_message='用户取消解析', updated_at=now()
                WHERE organization_id=? AND id=? AND status='PARSING'
                """, organizationId, id);
    }

    @Override
    public boolean isParsing(UUID organizationId, UUID id) {
        // The final worker check locks the row until the surrounding
        // transaction commits. A concurrent delete therefore either cancels
        // before this point or waits until the experiment and import row are
        // completed, avoiding an orphan experiment.
        return !jdbc.query("""
                SELECT id FROM rnd.experiment_import_job
                WHERE organization_id=? AND id=? AND status='PARSING'
                FOR UPDATE
                """, (result, row) -> result.getObject("id", UUID.class), organizationId, id).isEmpty();
    }

    @Override
    public int delete(UUID organizationId, UUID id) {
        // A completed free upload may own an immutable source reference. Once
        // its experiment has been soft-deleted, hide the import row instead of
        // breaking the evidence chain; the list query intentionally excludes
        // CANCELLED rows. Keep imports for live experiments protected.
        var hidden = jdbc.update("""
                UPDATE rnd.experiment_import_job j
                SET status='CANCELLED', error_message='用户删除导入记录', updated_at=now()
                WHERE j.organization_id=? AND j.id=? AND j.status IN ('COMPLETED', 'FAILED', 'CANCELLED')
                  AND EXISTS (SELECT 1 FROM rnd.experiment_source_reference r
                              WHERE r.organization_id=j.organization_id
                                AND r.experiment_import_job_id=j.id)
                  AND NOT EXISTS (SELECT 1
                                  FROM rnd.experiment_source_reference r
                                  JOIN rnd.experiment e
                                    ON e.organization_id=r.organization_id
                                   AND e.id=r.experiment_id
                                  WHERE r.organization_id=j.organization_id
                                    AND r.experiment_import_job_id=j.id
                                    AND e.deleted=false)
                """, organizationId, id);
        if (hidden > 0) return hidden;
        return jdbc.update("""
                DELETE FROM rnd.experiment_import_job j
                WHERE j.organization_id=? AND j.id=? AND j.status IN ('COMPLETED', 'FAILED', 'CANCELLED')
                  AND NOT EXISTS (SELECT 1 FROM rnd.experiment_source_reference r
                                  WHERE r.organization_id=j.organization_id
                                    AND r.experiment_import_job_id=j.id)
                """, organizationId, id);
    }

    @Override
    public List<Job> list(UUID organizationId) {
        return list(organizationId, RecordDataScope.all());
    }

    @Override
    public List<Job> list(UUID organizationId, RecordDataScope scope) {
        var args = new ArrayList<Object>(List.of(organizationId));
        var scopeSql = scope.sqlCondition("j", args);
        return queryJobs(scopeSql + " ORDER BY j.created_at DESC, j.id DESC", args);
    }

    private List<Job> queryJobs(String conditions, List<Object> args) {
        return jdbc.query("""
                SELECT j.id, j.source_file_id, j.source_file_name, j.source_sha256, j.source_format, j.status,
                       j.experiment_id, j.error_message, j.category_name, j.project_id,
                       p.name project_name, j.stage_id, s.name stage_name,
                       j.task_id, t.name task_name, j.visibility, j.created_at,
                       ARRAY(SELECT item->>'sheet' FROM jsonb_array_elements(
                           COALESCE(j.parse_result_jsonb #> '{custom,missingWorkbookImages}', '[]'::jsonb)) item
                           WHERE NOT EXISTS (
                               SELECT 1 FROM ops.experiment_workbook_image i WHERE i.organization_id=j.organization_id
                                 AND i.source_file_id=j.source_file_id AND i.image_name=item->>'imageName'))
                           AS missing_image_sheets
                FROM rnd.experiment_import_job j
                LEFT JOIN mdm.project p ON p.id=j.project_id
                LEFT JOIN mdm.project_stage s ON s.id=j.stage_id
                LEFT JOIN mdm.project_task t ON t.id=j.task_id
                WHERE j.organization_id=? AND j.status <> 'CANCELLED'
                """ + conditions, (result, row) -> new Job(
                result.getObject("id", UUID.class),
                result.getObject("source_file_id", UUID.class),
                result.getString("source_file_name"),
                result.getString("source_sha256"),
                result.getString("source_format"),
                result.getString("status"),
                result.getObject("experiment_id", UUID.class),
                result.getString("error_message"),
                result.getString("category_name"),
                result.getObject("project_id", UUID.class),
                result.getString("project_name"),
                result.getObject("stage_id", UUID.class),
                result.getString("stage_name"),
                result.getObject("task_id", UUID.class),
                result.getString("task_name"),
                result.getString("visibility"),
                result.getTimestamp("created_at").toInstant(), 0, null,
                List.of((String[]) result.getArray("missing_image_sheets").getArray())), args.toArray());
    }

    @Override
    public void linkSourceReference(UUID organizationId, UUID importJobId, UUID experimentId,
                                    UUID experimentVersionId, String experimentBoundaryId,
                                    String sampleBoundaryId, String logicalSampleKey,
                                    List<String> sourceGroupKeys, JsonNode sourceCoordinates,
                                    JsonNode recognitionSnapshot, String contentHash, UUID actorId) {
        var job = jdbc.query("""
                SELECT source_file_id,source_sha256 FROM rnd.experiment_import_job
                WHERE organization_id=? AND id=?
                """, (rs, ignored) -> new Object[]{
                rs.getObject("source_file_id", UUID.class), rs.getString("source_sha256")
        }, organizationId, importJobId).stream().findFirst()
                .orElseThrow(() -> new IllegalArgumentException("实验上传任务不存在"));
        jdbc.update("""
                INSERT INTO rnd.experiment_source_reference(
                    id,organization_id,experiment_id,experiment_version_id,
                    recognition_job_id,experiment_import_job_id,confirmed_submission_id,
                    experiment_boundary_id,sample_boundary_id,logical_sample_key,
                    source_group_keys_jsonb,source_file_id,source_file_sha256,
                    source_coordinates_jsonb,recognition_snapshot_jsonb,content_hash,created_by)
                VALUES(gen_random_uuid(),?,?,?,NULL,?,NULL,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT DO NOTHING
                """, organizationId, experimentId, experimentVersionId, importJobId,
                experimentBoundaryId, sampleBoundaryId, logicalSampleKey,
                json(objectMapper.valueToTree(sourceGroupKeys)), job[0], job[1],
                json(sourceCoordinates), json(recognitionSnapshot), contentHash, actorId);
    }

    private PGobject json(JsonNode value) {
        try {
            var object = new PGobject();
            object.setType("jsonb");
            object.setValue(objectMapper.writeValueAsString(value));
            return object;
        } catch (SQLException | JsonProcessingException exception) {
            throw new IllegalArgumentException(exception);
        }
    }
}
