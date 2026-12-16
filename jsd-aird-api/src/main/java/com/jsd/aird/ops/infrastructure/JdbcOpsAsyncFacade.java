package com.jsd.aird.ops.infrastructure;

import java.util.UUID;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.shared.resource.CapacityProperties;
import org.springframework.beans.factory.annotation.Autowired;
import org.postgresql.util.PGobject;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class JdbcOpsAsyncFacade implements OpsAsyncFacade {

    private final JdbcTemplate jdbc;
    private final CapacityProperties limits;

    public JdbcOpsAsyncFacade(JdbcTemplate jdbc) {
        this(jdbc, CapacityProperties.defaults());
    }

    @Autowired
    public JdbcOpsAsyncFacade(JdbcTemplate jdbc, CapacityProperties limits) {
        this.jdbc = jdbc;
        this.limits = limits;
    }
    @Override @Transactional
    public void requireExecution(com.jsd.aird.ops.application.port.AsyncJobHandler.ExecutionContext context,boolean terminal){
        validateExecution(context, terminal, true);
    }

    @Override
    public void checkExecution(com.jsd.aird.ops.application.port.AsyncJobHandler.ExecutionContext context, boolean terminal) {
        validateExecution(context, terminal, false);
    }

    private void validateExecution(com.jsd.aird.ops.application.port.AsyncJobHandler.ExecutionContext context, boolean terminal, boolean lock) {
        if(context==null)return;
        boolean valid=!jdbc.query("""
            SELECT id FROM ops.async_job WHERE id=? AND organization_id=? AND lease_generation=?
                AND ((?=false AND status='RUNNING' AND lease_token=? AND lease_expires_at>clock_timestamp())
                  OR (?=true AND status='FAILED'))
            """ + (lock ? " FOR UPDATE" : ""),(rs,n)->rs.getObject(1),context.jobId(),context.organizationId(),context.leaseGeneration(),terminal,context.leaseToken(),terminal).isEmpty();
        if(!valid)throw new com.jsd.aird.shared.error.ApiException(com.jsd.aird.shared.error.ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT,"旧任务租期已失效");
    }

    @Override
    @Transactional
    public UUID enqueue(UUID organizationId, String jobType, JsonNode payload, String idempotencyKey, int priority) {
        return enqueue(organizationId, jobType, payload, idempotencyKey, priority, 5);
    }

    @Override
    @Transactional
    public UUID enqueue(UUID organizationId, String jobType, JsonNode payload, String idempotencyKey,
                        int priority, int maxAttempts) {
        if (maxAttempts < 1) throw new IllegalArgumentException("maxAttempts must be positive");
        var id = UUID.randomUUID();
        try {
            return jdbc.queryForObject("""
                    INSERT INTO ops.async_job (id, organization_id, job_type, status, payload_jsonb, priority, idempotency_key, max_attempts)
                    VALUES (?, ?, ?, 'READY', ?, ?, ?, ?)
                    ON CONFLICT (organization_id, idempotency_key) DO NOTHING
                    RETURNING id
                    """, UUID.class, id, organizationId, jobType, json(payload), priority, idempotencyKey, maxAttempts);
        } catch (EmptyResultDataAccessException conflict) {
            // A concurrent caller won the idempotency race. Return its real job id;
            // never leak the unused UUID generated above into a business run record.
            return jdbc.queryForObject("""
                    SELECT id FROM ops.async_job
                    WHERE organization_id=? AND idempotency_key=?
                    """, UUID.class, organizationId, idempotencyKey);
        }
    }

    @Override
    @Transactional
    public int cancel(UUID organizationId, UUID jobId) {
        if (jobId == null) return 0;
        return jdbc.update("""
                UPDATE ops.async_job
                SET status = 'CANCELLED', last_error = '用户取消解析',
                    lease_owner = NULL, lease_expires_at = NULL,
                    finished_at = now(), updated_at = now()
                WHERE organization_id = ? AND id = ? AND status IN ('READY', 'RUNNING')
                """, organizationId, jobId);
    }

    @Override @Transactional
    public UUID enqueueAt(UUID org, String type, JsonNode payload, String key, int priority, Instant notBefore) {
        UUID id=enqueue(org,type,payload,key,priority);
        jdbc.update("UPDATE ops.async_job SET next_attempt_at=greatest(next_attempt_at,?) WHERE id=? AND status='READY'",
            Timestamp.from(notBefore),id);
        return id;
    }

    /**
     * Progress is deliberately committed independently from the business
     * transaction executed by a worker.  Image/OCR parsing can take minutes;
     * keeping these writes in that outer transaction leaves the UI stuck at
     * the claim-time 5% value until parsing finishes (or rolls back).
     */
    @Override
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void updateProgress(UUID organizationId, String idempotencyKey, int progress, String stage) {
        if (idempotencyKey == null || idempotencyKey.isBlank()) return;
        jdbc.update("""
                UPDATE ops.async_job
                SET progress = GREATEST(progress, ?), current_stage = ?, updated_at = now()
                WHERE organization_id = ? AND idempotency_key = ?
                  AND status IN ('READY', 'RUNNING')
                """, Math.max(0, Math.min(100, progress)), stage, organizationId, idempotencyKey);
    }

    @Override
    public void appendOutbox(String aggregateType, UUID aggregateId, String eventType, JsonNode payload) {
        jdbc.update("""
                INSERT INTO ops.outbox_event (id, aggregate_type, aggregate_id, event_type, payload_jsonb)
                VALUES (?, ?, ?, ?, ?)
                """, UUID.randomUUID(), aggregateType, aggregateId, eventType, json(payload));
    }

    @Override
    public void appendOutbox(UUID organizationId, String aggregateType, UUID aggregateId,
                             String eventType, String idempotencyKey, JsonNode payload) {
        jdbc.update("""
                INSERT INTO ops.outbox_event
                    (id, organization_id, aggregate_type, aggregate_id, event_type, idempotency_key, payload_jsonb)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (organization_id, idempotency_key)
                    WHERE organization_id IS NOT NULL AND idempotency_key IS NOT NULL
                DO NOTHING
                """, UUID.randomUUID(), organizationId, aggregateType, aggregateId,
                eventType, idempotencyKey, json(payload));
    }

    @Override
    public Optional<AsyncJobView> findJob(UUID organizationId, String idempotencyKey) {
        return jdbc.query("""
                SELECT id, job_type, status, progress, current_stage, attempt_count, max_attempts,
                       next_attempt_at, last_error, finished_at
                FROM ops.async_job
                WHERE organization_id = ? AND idempotency_key = ?
                """, (rs, ignored) -> new AsyncJobView(
                rs.getObject("id", UUID.class), rs.getString("job_type"), rs.getString("status"),
                rs.getInt("progress"), rs.getString("current_stage"), rs.getInt("attempt_count"),
                rs.getInt("max_attempts"), instant(rs.getTimestamp("next_attempt_at")),
                rs.getString("last_error"), instant(rs.getTimestamp("finished_at"))), organizationId, idempotencyKey)
                .stream().findFirst();
    }

    @Override
    public Optional<AsyncJobView> findLatestJob(UUID organizationId, String idempotencyKeyPrefix) {
        return jdbc.query("""
                SELECT id, job_type, status, progress, current_stage, attempt_count, max_attempts,
                       next_attempt_at, last_error, finished_at
                FROM ops.async_job
                WHERE organization_id = ? AND idempotency_key LIKE ?
                ORDER BY created_at DESC
                LIMIT 1
                """, (rs, ignored) -> new AsyncJobView(
                rs.getObject("id", UUID.class), rs.getString("job_type"), rs.getString("status"),
                rs.getInt("progress"), rs.getString("current_stage"), rs.getInt("attempt_count"),
                rs.getInt("max_attempts"), instant(rs.getTimestamp("next_attempt_at")),
                rs.getString("last_error"), instant(rs.getTimestamp("finished_at"))),
                organizationId, idempotencyKeyPrefix + "%").stream().findFirst();
    }

    @Override
    public int countSucceededJobs(UUID organizationId, String jobType, String idempotencyKeyPrefix) {
        return jdbc.queryForObject("""
                SELECT count(*) FROM ops.async_job
                WHERE organization_id = ? AND job_type = ? AND status = 'SUCCEEDED'
                  AND idempotency_key LIKE ?
                """, Integer.class, organizationId, jobType, idempotencyKeyPrefix + "%");
    }

    @Override
    public List<Integer> findSucceededJobPages(UUID organizationId, String jobType, String idempotencyKeyPrefix) {
        return jdbc.queryForList("""
                SELECT page FROM (
                    SELECT DISTINCT ON (page) (payload_jsonb->>'page')::integer AS page, status
                    FROM ops.async_job
                    WHERE organization_id = ? AND job_type = ? AND idempotency_key LIKE ?
                    ORDER BY page, created_at DESC, id DESC
                ) latest
                WHERE status = 'SUCCEEDED' AND page > 0
                ORDER BY page
                """, Integer.class, organizationId, jobType, idempotencyKeyPrefix + "%");
    }

    @Override
    public QueueCapacityView queueCapacity(UUID organizationId) {
        var counts = jdbc.queryForObject("""
                SELECT count(*) FILTER (WHERE status IN ('READY', 'RUNNING')) AS total_active,
                       count(*) FILTER (WHERE organization_id = ? AND status IN ('READY', 'RUNNING')) AS organization_active
                FROM ops.async_job
                """, (rs, ignored) -> new int[]{rs.getInt("total_active"), rs.getInt("organization_active")},
                organizationId);
        var totalActive = counts == null ? 0 : counts[0];
        var organizationActive = counts == null ? 0 : counts[1];
        var available = Math.max(0, Math.min(limits.pendingJobs() - totalActive,
                limits.organizationPendingJobs() - organizationActive));
        return new QueueCapacityView(organizationActive, limits.organizationPendingJobs(), totalActive,
                limits.pendingJobs(), available, 2);
    }

    @Override
    @Transactional
    public int cancelByIdempotencyKeyPrefix(UUID organizationId, String idempotencyKeyPrefix) {
        if (organizationId == null || idempotencyKeyPrefix == null || idempotencyKeyPrefix.isBlank()) {
            return 0;
        }
        return jdbc.update("""
                UPDATE ops.async_job
                SET status = 'CANCELLED',
                    last_error = '用户取消解析',
                    lease_owner = NULL,
                    lease_expires_at = NULL,
                    finished_at = COALESCE(finished_at, now()),
                    updated_at = now()
                WHERE organization_id = ?
                  AND idempotency_key LIKE ?
                  AND status IN ('READY', 'RUNNING')
                """, organizationId, idempotencyKeyPrefix + "%");
    }

    private Instant instant(Timestamp value) { return value == null ? null : value.toInstant(); }

    private PGobject json(JsonNode value) {
        try {
            var json = new PGobject();
            json.setType("jsonb");
            json.setValue(value == null ? "{}" : value.toString());
            return json;
        } catch (Exception exception) {
            throw new IllegalArgumentException("无法序列化异步任务数据", exception);
        }
    }
}
