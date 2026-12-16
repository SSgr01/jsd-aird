package com.jsd.aird.ops.application.port;

import java.util.List;
import java.util.UUID;
import java.util.Optional;
import java.time.Instant;

import com.fasterxml.jackson.databind.JsonNode;

/** Public submission boundary for the Postgres-backed worker. */
public interface OpsAsyncFacade {
    default void requireExecution(AsyncJobHandler.ExecutionContext context,boolean terminal){
        if(context!=null && context.cancelled())throw new com.jsd.aird.shared.error.ApiException(com.jsd.aird.shared.error.ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT);
    }

    /** Cheap preflight only; callers must fence business writes with requireExecution before commit. */
    default void checkExecution(AsyncJobHandler.ExecutionContext context, boolean terminal) {
        if (context != null && context.cancelled()) throw new com.jsd.aird.shared.error.ApiException(
                com.jsd.aird.shared.error.ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT);
    }

    UUID enqueue(UUID organizationId, String jobType, JsonNode payload, String idempotencyKey, int priority);

    default UUID enqueueAt(UUID organizationId, String jobType, JsonNode payload, String idempotencyKey,
                           int priority, Instant notBefore) {
        return enqueue(organizationId, jobType, payload, idempotencyKey, priority);
    }

    default UUID enqueue(UUID organizationId, String jobType, JsonNode payload, String idempotencyKey,
                         int priority, int maxAttempts) {
        return enqueue(organizationId, jobType, payload, idempotencyKey, priority);
    }

    /**
     * Cancels a queued or running job. Running handlers may finish their current
     * step, but terminal completion/failure must not overwrite CANCELLED.
     */
    default int cancel(UUID organizationId, UUID jobId) {
        return 0;
    }

    default void updateProgress(UUID organizationId, String idempotencyKey, int progress, String stage) {
        // Optional for non-persistent implementations used by focused tests.
    }

    void appendOutbox(String aggregateType, UUID aggregateId, String eventType, JsonNode payload);

    default void appendOutbox(UUID organizationId, String aggregateType, UUID aggregateId,
                              String eventType, String idempotencyKey, JsonNode payload) {
        appendOutbox(aggregateType, aggregateId, eventType, payload);
    }

    default Optional<AsyncJobView> findJob(UUID organizationId, String idempotencyKey) {
        return Optional.empty();
    }

    default Optional<AsyncJobView> findLatestJob(UUID organizationId, String idempotencyKeyPrefix) {
        return Optional.empty();
    }

    default int countSucceededJobs(UUID organizationId, String jobType, String idempotencyKeyPrefix) {
        return 0;
    }

    default List<Integer> findSucceededJobPages(UUID organizationId, String jobType, String idempotencyKeyPrefix) {
        return List.of();
    }

    default QueueCapacityView queueCapacity(UUID organizationId) {
        return new QueueCapacityView(0, 20, 0, 100, 20, 2);
    }

    /**
     * Cancels queued/running jobs whose idempotency key belongs to the supplied
     * aggregate. Implementations that do not persist async jobs may no-op.
     */
    default int cancelByIdempotencyKeyPrefix(UUID organizationId, String idempotencyKeyPrefix) {
        return 0;
    }

    record AsyncJobView(UUID id, String jobType, String status, int progress, String currentStage,
                        int attemptCount, int maxAttempts, Instant nextAttemptAt, String lastError,
                        Instant finishedAt) {
        public boolean terminal() { return "FAILED".equals(status) || "SUCCEEDED".equals(status) || "CANCELLED".equals(status); }
    }

    record QueueCapacityView(int organizationActiveJobs, int organizationJobLimit,
                             int totalActiveJobs, int totalJobLimit,
                             int availableSlots, int retryAfterSeconds) { }
}
