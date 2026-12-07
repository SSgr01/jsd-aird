package com.jsd.aird.ops.application;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.ops.application.port.FileObjectRepository;
import com.jsd.aird.ops.application.port.AsyncJobHandler;
import com.jsd.aird.ops.application.port.OutboxEventHandler;
import com.jsd.aird.ops.application.port.WorkRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.beans.factory.annotation.Autowired;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;

@Component
@Profile("worker")
@ConditionalOnProperty(name = "app.worker.enabled", havingValue = "true")
public class PostgresWorker {

    private static final Logger log = LoggerFactory.getLogger(PostgresWorker.class);

    private final WorkRepository workRepository;
    private final FileObjectRepository fileRepository;
    private final ObjectMapper objectMapper;
    private final List<AsyncJobHandler> jobHandlers;
    private final List<OutboxEventHandler> outboxHandlers;
    private final String workerId;
    private final Duration leaseDuration;
    private final Duration jobTimeout;
    private final Duration formulaModelBuildTimeout;
    @Value("${app.worker.knowledge-job-timeout:2h}")
    private Duration knowledgeJobTimeout = Duration.ofHours(2);
    private final java.util.concurrent.ThreadPoolExecutor jobExecutor = new java.util.concurrent.ThreadPoolExecutor(
            0,2,30,TimeUnit.SECONDS,new java.util.concurrent.SynchronousQueue<>(),Thread.ofVirtual().name("aird-job-",0).factory(),new java.util.concurrent.ThreadPoolExecutor.AbortPolicy());
    private com.jsd.aird.shared.resource.BoundedGate executionGate=new com.jsd.aird.shared.resource.BoundedGate(2,0);
    private com.jsd.aird.shared.resource.BoundedGate workerGate = new com.jsd.aird.shared.resource.BoundedGate(2, 0);
    private com.jsd.aird.shared.resource.IsolatedProcessRunner documentProcesses;
    private java.util.concurrent.ExecutorService dispatchExecutor;
    private int claimsPerPoll = 5;
    @Autowired
    void configureDispatch(@Value("${app.worker.claims-per-poll:16}") int claims) {
        if (claims < 1 || claims > 128) throw new IllegalArgumentException("Worker claims-per-poll must be 1..128");
        claimsPerPoll = claims;
        dispatchExecutor = Executors.newVirtualThreadPerTaskExecutor();
    }
    @Autowired(required=false)
    public void setDocumentProcesses(com.jsd.aird.shared.resource.IsolatedProcessRunner documentProcesses) { this.documentProcesses = documentProcesses; }
    @Autowired void configureCapacity(com.jsd.aird.shared.resource.CapacityProperties limits,
            com.jsd.aird.shared.resource.ResourceAdmission admission,
            @Value("${app.worker.max-concurrent-jobs:2}") int maxConcurrentJobs) {
        if (maxConcurrentJobs < 1) throw new IllegalArgumentException("Worker concurrency must be positive");
        int concurrency = Math.min(limits.heavy(), maxConcurrentJobs);
        jobExecutor.setMaximumPoolSize(concurrency);
        workerGate = new com.jsd.aird.shared.resource.BoundedGate(concurrency, 0);
        executionGate = admission.heavy;
    }
    private final ScheduledExecutorService heartbeatExecutor =
            Executors.newScheduledThreadPool(4,
                    Thread.ofPlatform().name("jsd-aird-worker-heartbeat-", 0).factory());

    @Autowired
    public PostgresWorker(
            WorkRepository workRepository,
            FileObjectRepository fileRepository,
            ObjectMapper objectMapper,
            List<AsyncJobHandler> jobHandlers,
            List<OutboxEventHandler> outboxHandlers,
            @Value("${app.worker.id}") String workerId,
            @Value("${app.worker.lease-duration}") Duration leaseDuration,
            @Value("${app.worker.job-timeout:15m}") Duration jobTimeout,
            @Value("${app.worker.formula-model-build-timeout:4h}") Duration formulaModelBuildTimeout
    ) {
        this.workRepository = workRepository;
        this.fileRepository = fileRepository;
        this.objectMapper = objectMapper;
        this.jobHandlers = List.copyOf(jobHandlers);
        this.outboxHandlers = List.copyOf(outboxHandlers);
        this.workerId = workerId;
        this.leaseDuration = leaseDuration;
        this.jobTimeout = jobTimeout;
        this.formulaModelBuildTimeout = formulaModelBuildTimeout;
    }

    /** Kept for focused unit tests and small embedded callers. */
    public PostgresWorker(
            WorkRepository workRepository,
            FileObjectRepository fileRepository,
            ObjectMapper objectMapper,
            List<AsyncJobHandler> jobHandlers,
            String workerId,
            Duration leaseDuration,
            Duration jobTimeout
    ) {
        this(workRepository, fileRepository, objectMapper, jobHandlers, List.of(), workerId, leaseDuration,
                jobTimeout, Duration.ofHours(4));
    }

    /** Kept for focused unit tests and small embedded callers. */
    public PostgresWorker(
            WorkRepository workRepository,
            FileObjectRepository fileRepository,
            ObjectMapper objectMapper,
            List<AsyncJobHandler> jobHandlers,
            String workerId,
            Duration leaseDuration
    ) {
        this(workRepository, fileRepository, objectMapper, jobHandlers, List.of(), workerId, leaseDuration,
                Duration.ofMinutes(15), Duration.ofHours(4));
    }

    @PostConstruct
    void announceOnline() {
        var handlerNames = jobHandlers.stream()
                .map(handler -> handler.getClass().getSimpleName())
                .sorted()
                .toList();
        log.info("worker_online workerId={} leaseDuration={} jobTimeout={} handlers={} handlerNames={}",
                workerId, leaseDuration, jobTimeout, jobHandlers.size(), handlerNames);
    }

    @PreDestroy
    void shutdownExecutors() {
        heartbeatExecutor.shutdownNow();
        jobExecutor.shutdownNow();
        if (dispatchExecutor != null) dispatchExecutor.shutdownNow();
        log.info("worker_offline workerId={}", workerId);
    }

    @Scheduled(fixedDelayString = "${app.worker.poll-delay}")
    public void poll() {
        int expired = workRepository.expireExhaustedJobs();
        if (expired > 0) log.warn("Marked {} exhausted expired jobs FAILED", expired);
        for (int index = 0; index < 10; index++) {
            var event = workRepository.claimOutbox(workerId, leaseDuration);
            if (event.isEmpty()) {
                break;
            }
            process(event.get());
        }
        for (int index = 0; index < claimsPerPoll; index++) {
            com.jsd.aird.shared.resource.BoundedGate.Lease workerSlot;
            try { workerSlot = workerGate.enter(0); }
            catch (com.jsd.aird.shared.error.ApiException busy) { break; }
            com.jsd.aird.shared.resource.BoundedGate.Lease slot;
            try { slot = executionGate.enter(0); }
            catch (com.jsd.aird.shared.error.ApiException busy) { workerSlot.close(); break; }
            java.util.Optional<WorkRepository.AsyncJob> job;
            try{job=workRepository.claimJob(workerId,leaseDuration);}catch(RuntimeException failure){slot.close();workerSlot.close();throw failure;}
            if (job.isEmpty()) {
                workerSlot.close();
                slot.close();
                break;
            }
            if (dispatchExecutor == null) {
                process(job.get(), slot, workerSlot);
            }
            else {
                var claimed = job.get();
                try { dispatchExecutor.submit(() -> process(claimed, slot, workerSlot)); }
                catch (java.util.concurrent.RejectedExecutionException shuttingDown) {
                    workerSlot.close();
                    slot.close();
                    workRepository.deferClaimedJob(claimed);
                    break;
                }
            }
        }
    }

    private void process(WorkRepository.OutboxEvent event) {
        try {
            if ("FILE_ACTIVATION_REQUESTED".equals(event.eventType())) {
                fileRepository.activate(event.aggregateId());
            } else {
                var handler = outboxHandlers.stream()
                        .filter(candidate -> candidate.supports(event.eventType()))
                        .findFirst().orElse(null);
                if (handler != null) handler.handle(event.aggregateId(), event.payload());
            }
            workRepository.completeOutbox(event.id());
        } catch (Exception exception) {
            log.warn("Outbox event {} failed", event.id(), exception);
            workRepository.failOutbox(event, exception);
        }
    }

    private void process(WorkRepository.AsyncJob job, com.jsd.aird.shared.resource.BoundedGate.Lease slot,
                         com.jsd.aird.shared.resource.BoundedGate.Lease workerSlot) {
        var submitted=new java.util.concurrent.atomic.AtomicBoolean();
        var heartbeat = scheduleHeartbeat(job);
        try {
            var result = executeWithTimeout(job,slot,workerSlot,submitted);
            var next = jobHandlers.stream()
                    .filter(handler -> handler instanceof com.jsd.aird.ops.application.port.StagedAsyncJobHandler
                            && handler.supports(job.jobType()))
                    .map(handler -> ((com.jsd.aird.ops.application.port.StagedAsyncJobHandler) handler).nextJobType(job.jobType()))
                    .filter(java.util.Objects::nonNull).findFirst().orElse(null);
            boolean completed = next == null ? workRepository.completeClaimedJob(job, result)
                    : workRepository.advanceClaimedJob(job, next);
            if (!completed) {
                log.warn("Async job {} completion ignored because its lease is stale", job.id());
            }
        } catch (JobCancelledException exception) {
            // The owning request already marked this row CANCELLED. Do not
            // convert cancellation into a retry or terminal failure.
            log.info("Async job {} cancelled", job.id());
        } catch (Exception exception) {
            log.warn("Async job {} failed", job.id(), exception);
            var resource=com.jsd.aird.shared.resource.ResourceFailures.code(exception);
            if(resource==com.jsd.aird.shared.error.ApiErrorCode.SERVER_BUSY || resource==com.jsd.aird.shared.error.ApiErrorCode.DATABASE_BUSY){workRepository.deferClaimedJob(job);return;}
            var handler = jobHandlers.stream().filter(candidate -> candidate.supports(job.jobType()))
                    .findFirst().orElse(null);
            var terminal = exception instanceof JobTimeoutException
                    || (handler != null && !handler.isRetryable(exception))
                    || job.attemptCount() >= job.maxAttempts();
            if (terminal) {
                workRepository.failJobTerminal(job, exception);
                if (handler != null) {
                    try {
                        handler.handleTerminalFailure(job.payload(), exception, new AsyncJobHandler.ExecutionContext(
                                job.id(),job.organizationId(),job.attemptCount(),job.leaseToken(),job.leaseGeneration(),()->workRepository.isCancelled(job.id())));
                    } catch (Exception terminalFailure) {
                        log.error("Async job {} terminal handler failed", job.id(), terminalFailure);
                    }
                }
            } else workRepository.failJob(job, exception);
        } finally {
            heartbeat.cancel(false);
            if(!submitted.get()) { slot.close(); workerSlot.close(); }
        }
    }

    private com.fasterxml.jackson.databind.JsonNode executeWithTimeout(WorkRepository.AsyncJob job,com.jsd.aird.shared.resource.BoundedGate.Lease slot,com.jsd.aird.shared.resource.BoundedGate.Lease workerSlot,java.util.concurrent.atomic.AtomicBoolean submitted)
            throws Exception {
        if (workRepository.isCancelled(job.id())) {
            throw new JobCancelledException();
        }
        var future = new java.util.concurrent.FutureTask<com.fasterxml.jackson.databind.JsonNode>(() -> {
            var timeout = timeoutFor(job);
            try (var ignored = JobDeadline.start(timeout);var budget=com.jsd.aird.shared.resource.OperationBudget.open(com.jsd.aird.shared.resource.OperationBudget.Kind.HEAVY,timeout.toMillis())) {
                return execute(job);
            }
        }){@Override public void run(){try{super.run();}finally{slot.close();workerSlot.close();}}};
        jobExecutor.execute(future);submitted.set(true);
        try {
            var timeout = timeoutFor(job);
            var deadline = System.nanoTime()
                    + TimeUnit.MILLISECONDS.toNanos(Math.max(1, timeout.toMillis()));
            while (true) {
                if (workRepository.isCancelled(job.id())) {
                    future.cancel(true);
                    throw new JobCancelledException();
                }
                var remainingNanos = deadline - System.nanoTime();
                if (remainingNanos <= 0) {
                    future.cancel(true);
                    throw new JobTimeoutException(job, timeout, liveStage(job));
                }
                try {
                    var waitMillis = Math.max(1L,
                            Math.min(TimeUnit.NANOSECONDS.toMillis(remainingNanos), 1000L));
                    return future.get(waitMillis, TimeUnit.MILLISECONDS);
                } catch (TimeoutException ignored) {
                    // Re-check cancellation while a long OCR/Office parse is running.
                }
            }
        } catch (InterruptedException exception) {
            future.cancel(true);
            Thread.currentThread().interrupt();
            throw new JobTimeoutException(job, timeoutFor(job), liveStage(job) + "，Worker 线程被中断");
        } catch (ExecutionException exception) {
            var cause = exception.getCause();
            if (cause instanceof Exception nested) throw nested;
            throw new IllegalStateException("异步任务执行失败", cause);
        }
    }

    private Duration timeoutFor(WorkRepository.AsyncJob job) {
        if (Set.of("KB_INGEST_DOCUMENT", "KB_BUILD_KNOWLEDGE_INDEX", "KB_BUILD_KNOWLEDGE_VECTOR",
                "KB_REBUILD_PUBLISHED_INDEX", "KB_REPAIR_PARSE").contains(job.jobType())) return knowledgeJobTimeout;
        return Set.of("AI_MODEL_TRAIN_V2", "AI_FORMULA_DESIGN_V2", "AI_EXPERIMENT_OPTIMIZATION_V2")
                .contains(job.jobType())
                ? formulaModelBuildTimeout : jobTimeout;
    }

    private String liveStage(WorkRepository.AsyncJob job) {
        try {
            var stage = workRepository.currentStage(job.id());
            if (stage != null && !stage.isBlank()) return stage;
        } catch (Exception exception) {
            log.debug("Unable to read live stage for timed out job {}", job.id(), exception);
        }
        return job.currentStage() == null || job.currentStage().isBlank() ? "未知" : job.currentStage();
    }

    private com.fasterxml.jackson.databind.JsonNode execute(WorkRepository.AsyncJob job) {
        var defaultResult = objectMapper.createObjectNode()
                .put("jobType", job.jobType())
                .put("processedAt", Instant.now().toString());
        com.fasterxml.jackson.databind.JsonNode result = defaultResult;
        switch (job.jobType()) {
            case "STAGED_OBJECT_CLEANUP" -> defaultResult.put(
                    "markedDeleted",
                    fileRepository.markExpiredStagedDeleted(Instant.now().minus(Duration.ofHours(24)))
            );
            default -> {
                var handler = jobHandlers.stream()
                        .filter(candidate -> candidate.supports(job.jobType()))
                        .findFirst()
                        .orElseThrow(() -> new IllegalArgumentException(
                                "Unsupported job type: " + job.jobType()
                        ));
                var context = new AsyncJobHandler.ExecutionContext(
                        job.id(), job.organizationId(), job.attemptCount(), job.leaseToken(),
                        job.leaseGeneration(), () -> workRepository.isCancelled(job.id()));
                result = handler instanceof com.jsd.aird.ops.application.port.StagedAsyncJobHandler staged
                        ? staged.handleStage(job.jobType(), job.payload(), context)
                        : handler.handle(job.payload(), context);
            }
        }
        return result;
    }

    private ScheduledFuture<?> scheduleHeartbeat(WorkRepository.AsyncJob job) {
        var seconds = Math.max(1L, Math.min(15L, Math.max(1L, leaseDuration.toSeconds() / 3)));
        return heartbeatExecutor.scheduleAtFixedRate(() -> {
            try {
                if (!workRepository.heartbeatClaimedJob(job, workerId, leaseDuration)) {
                    log.warn("Async job {} heartbeat rejected because its lease is stale", job.id());
                }
            } catch (org.springframework.dao.QueryTimeoutException | org.springframework.dao.CannotAcquireLockException contention) {
                // The final write fence may briefly own the row. Do not revoke a valid lease.
                log.debug("Async job {} heartbeat deferred by short database contention", job.id());
            } catch (Exception exception) {
                log.warn("Async job {} heartbeat failed", job.id(), exception);
            }
        }, seconds, seconds, TimeUnit.SECONDS);
    }

    private static final class JobTimeoutException extends Exception {
        private JobTimeoutException(WorkRepository.AsyncJob job, Duration timeout, String stage) {
            super("异步任务超时：" + timeout + "，当前阶段："
                    + (stage == null || stage.isBlank() ? "未知" : stage));
        }
    }

    private static final class JobCancelledException extends Exception {
    }
}
