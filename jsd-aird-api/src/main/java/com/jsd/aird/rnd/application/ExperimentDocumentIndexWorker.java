package com.jsd.aird.rnd.application;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@Profile("worker")
@ConditionalOnProperty(name = "app.worker.enabled", havingValue = "true")
class ExperimentDocumentIndexWorker {
    private final ExperimentDocumentSearch index;

    ExperimentDocumentIndexWorker(ExperimentDocumentSearch index) {
        this.index = index;
    }

    @Scheduled(fixedDelayString = "${app.worker.poll-delay}")
    void refresh() {
        for (int i = 0; i < 12; i++) {
            if (!index.refreshNext()) break;
        }
    }
}
