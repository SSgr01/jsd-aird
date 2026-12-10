package com.jsd.aird.ai.infrastructure;

import com.jsd.aird.shared.resource.OperationBudget;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
@Profile("worker")
@ConditionalOnProperty(name = "app.worker.enabled", havingValue = "true")
public class FileSearchIndexWorker {
    private static final org.slf4j.Logger log = LoggerFactory.getLogger(FileSearchIndexWorker.class);
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;
    private final Duration pollDelay;
    private final java.util.concurrent.ScheduledExecutorService executor =
            Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon().name("file-search-index").factory());

    public FileSearchIndexWorker(JdbcTemplate jdbc, PlatformTransactionManager transactions,
                                 @Value("${app.ai.file-search.index-poll-delay:2s}") Duration pollDelay) {
        this.jdbc = jdbc;
        this.transaction = new TransactionTemplate(transactions);
        this.pollDelay = pollDelay;
    }

    @PostConstruct
    void start() {
        executor.scheduleWithFixedDelay(() -> {
            try { poll(); }
            catch (RuntimeException error) { log.warn("File search index poll will retry",error); }
        },pollDelay.toMillis(),pollDelay.toMillis(),TimeUnit.MILLISECONDS);
    }

    @PreDestroy
    void stop() { executor.shutdownNow(); }

    void poll() {
        for (int batch = 0; batch < 24 && !Thread.currentThread().isInterrupted(); batch++) {
            var token = UUID.randomUUID();
            var files = jdbc.queryForList("""
                WITH due AS (
                    SELECT file_id FROM ops.search_file_refresh WHERE available_at <= now()
                    ORDER BY available_at, file_id LIMIT 1 FOR UPDATE SKIP LOCKED
                )
                UPDATE ops.search_file_refresh q SET lease_token=?, available_at=now()+interval '5 minutes'
                FROM due WHERE q.file_id=due.file_id RETURNING q.file_id
                """, UUID.class, token);
            if (files.isEmpty()) return;
            var file = files.getFirst();
            try (var budget = OperationBudget.heavyDatabaseWork(90_000, 100_000)) {
                transaction.executeWithoutResult(ignored -> {
                    if (!Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM ops.search_file_refresh WHERE file_id=? AND lease_token=?)", Boolean.class, file, token))) return;
                    refresh(file);
                    if (jdbc.update("DELETE FROM ops.search_file_refresh WHERE file_id=? AND lease_token=?", file, token) == 0) {
                        ignored.setRollbackOnly();
                    }
                });
            } catch (RuntimeException failure) {
                jdbc.update("""
                        UPDATE ops.search_file_refresh SET attempts=attempts+1, lease_token=NULL,
                              available_at=now()+make_interval(secs => least(300, 5 * power(2, least(attempts,6))))
                        WHERE file_id=? AND lease_token=?
                        """, file, token);
                log.warn("File search indexing will retry fileId={}, failure={}", file, failure.getClass().getSimpleName());
            }
        }
    }

    private void refresh(UUID fileId) {
        jdbc.update("DELETE FROM ops.search_file WHERE file_id=?", fileId);
        jdbc.update("""
                INSERT INTO ops.search_file(organization_id,file_id,module,kind,resource_id,version_id,title,business_no,
                    original_name,content_type,size_bytes,category_id,project_id,updated_at)
                SELECT DISTINCT ON (s.module,s.kind,s.resource_id) s.organization_id,f.id,s.module,s.kind,s.resource_id,
                    s.version_id,coalesce(nullif(s.title,''),f.original_name),coalesce(s.business_no,''),
                    f.original_name,f.content_type,f.size_bytes,s.category_id,s.project_id,s.updated_at
                FROM ops.search_file_source s JOIN ops.file_object f ON f.id=s.file_id AND f.organization_id=s.organization_id
                WHERE s.file_id=? AND f.status<>'DELETED'
                ORDER BY s.module,s.kind,s.resource_id,s.updated_at DESC
                """, fileId);
        jdbc.update("DELETE FROM ops.search_file_data_fragment WHERE file_id=?", fileId);
        jdbc.update("""
                INSERT INTO ops.search_file_data_fragment(organization_id,file_id,import_job_id,record_id,value_id,
                    sheet_name,cell_address,content,value_fingerprint)
                SELECT p.organization_id,p.file_object_id,p.import_job_id,p.record_id,p.value_id,p.sheet_name,p.cell_address,
                       left(concat_ws(' · ',p.record_key,coalesce(p.source_label,p.field_name,p.field_code),p.field_value),1000),
                       md5(p.field_value)
                FROM ops.search_file f JOIN ai.structured_retrieval_projection p ON p.organization_id=f.organization_id
                    AND p.import_job_id=f.resource_id AND p.file_object_id=f.file_id
                WHERE f.file_id=? AND f.kind='DATA_IMPORT_JOB'
                ON CONFLICT DO NOTHING
                """, fileId);
    }
}
