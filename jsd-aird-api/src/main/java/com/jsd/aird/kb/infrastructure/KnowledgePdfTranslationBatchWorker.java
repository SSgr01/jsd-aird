package com.jsd.aird.kb.infrastructure;

import java.sql.SQLException;

import com.jsd.aird.kb.application.KnowledgePdfTranslationBatchService;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@Profile("worker")
@ConditionalOnProperty(name = "app.worker.enabled", havingValue = "true")
public class KnowledgePdfTranslationBatchWorker {
    private final KnowledgePdfTranslationBatchService batches;

    public KnowledgePdfTranslationBatchWorker(KnowledgePdfTranslationBatchService batches) {
        this.batches = batches;
    }

    @Scheduled(fixedDelay = 2000)
    public void poll() {
        try {
            for (int step = 0; step < 16 && batches.advanceNext(); step++) {
                // Cap each poll so cached pages cannot monopolize the scheduler.
            }
        } catch (ApiException error) {
            if (error.errorCode() != ApiErrorCode.SERVER_BUSY) throw error;
        } catch (DataAccessException error) {
            if (!(error.getMostSpecificCause() instanceof SQLException sql)
                    || !"55P03".equals(sql.getSQLState()) || !sql.getMessage().contains("aird:queue-capacity")) throw error;
        }
    }
}
