package com.jsd.aird.kb.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Map;
import java.util.UUID;

import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Source;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.View;
import com.jsd.aird.platform.web.IsolatedPostgres;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

@EnabledIfEnvironmentVariable(named = "JSD_AIRD_CONSISTENCY_PG_TEST", matches = "true")
class KnowledgePdfTranslationBatchPostgresTest {
    @Test
    void advancesRangeAcrossQueuePressureReusesReadyPagesAndRetriesOnlyFailures() {
        try (var db = new IsolatedPostgres(Map.of("kb.pdf_translation_batch", "pdf_translation_batch",
                "kb.document_version", "document_version", "kb.document", "document",
                "kb.translation_upload", "translation_upload", "ops.file_object", "file_object"))) {
            db.table("document", "id uuid PRIMARY KEY");
            db.table("document_version", "id uuid PRIMARY KEY");
            db.table("file_object", "id uuid PRIMARY KEY");
            new ResourceDatabasePopulator(
                    new ClassPathResource("db/migration/V139__knowledge_pdf_translation_batches.sql"),
                    new ClassPathResource("db/migration/V142__workbench_translation_uploads.sql"),
                    new ClassPathResource("db/migration/V156__pdf_translation_regenerate.sql")).execute(db.source);
            UUID organization = UUID.randomUUID();
            UUID user = UUID.randomUUID();
            UUID document = UUID.randomUUID();
            UUID version = UUID.randomUUID();
            db.jdbc.update("INSERT INTO kb.document (id) VALUES (?)", document);
            db.jdbc.update("INSERT INTO kb.document_version (id) VALUES (?)", version);
            var translations = mock(KnowledgePdfTranslationService.class);
            when(translations.revision()).thenReturn("1");
            when(translations.pageCount(any())).thenReturn(5);
            var service = new KnowledgePdfTranslationBatchService(translations, db.jdbc, db.tx);
            ActorContext.set(new Actor(organization, user, "reader"));
            try {
                var languages = new Languages("ja", "zh-CN");
                var page3 = new Source(organization, user, document, version, 3, languages);
                var page4 = new Source(organization, user, document, version, 4, languages);
                var page5 = new Source(organization, user, document, version, 5, languages);
                when(translations.status(page3)).thenReturn(new View("TRANSLATED", UUID.randomUUID()));
                when(translations.status(page4)).thenReturn(new View("AVAILABLE", null),
                        new View("AVAILABLE", null), new View("FAILED", UUID.randomUUID()),
                        new View("FAILED", UUID.randomUUID()), new View("TRANSLATED", UUID.randomUUID()));
                when(translations.status(page5)).thenReturn(new View("TRANSLATED", UUID.randomUUID()));
                when(translations.request(page4, 30)).thenThrow(new ApiException(ApiErrorCode.SERVER_BUSY))
                        .thenReturn(new View("QUEUED", UUID.randomUUID()), new View("QUEUED", UUID.randomUUID()));

                assertThatThrownBy(() -> service.request(document, version, languages, 3, 6, false))
                        .isInstanceOf(ApiException.class);
                var range = service.request(document, version, languages, 3, 5, false).batch();
                assertThat(service.request(document, version, languages, 3, 5, false).batch().id()).isEqualTo(range.id());
                assertThat(service.advanceNext()).isTrue();
                assertThat(service.latest(document, version, languages).translatedPages()).isEqualTo(1);
                assertThatThrownBy(service::advanceNext).isInstanceOf(ApiException.class);
                assertThat(service.advanceNext()).isTrue();
                makeDue(db);
                assertThat(service.advanceNext()).isTrue();
                assertThat(service.advanceNext()).isTrue();
                assertThat(service.latest(document, version, languages))
                        .isEqualTo(new KnowledgePdfTranslationBatchService.View(range.id(), 3, 5, 2, 1, false));

                assertThat(service.request(document, version, languages, 3, 5, false).batch().id()).isEqualTo(range.id());
                assertThat(service.advanceNext()).isTrue();
                assertThat(service.advanceNext()).isTrue();
                makeDue(db);
                assertThat(service.advanceNext()).isTrue();
                assertThat(service.advanceNext()).isTrue();
                assertThat(service.latest(document, version, languages))
                        .isEqualTo(new KnowledgePdfTranslationBatchService.View(range.id(), 3, 5, 3, 0, false));
                verify(translations, times(3)).request(any(Source.class), anyInt());
                verify(translations, times(3)).request(page4, 30);
                when(translations.request(page3, 30, true)).thenReturn(new View("QUEUED", UUID.randomUUID()));
                for (int round = 1; round <= 2; round++) {
                    var rerun = service.request(document, version, languages, 3, 3, true, true).batch();
                    assertThat(rerun.processing()).isTrue();
                    assertThat(service.advanceNext()).isTrue();
                    service.request(document, version, languages, 3, 3, true, true);
                    makeDue(db);
                    assertThat(service.advanceNext()).isTrue();
                    assertThat(service.find(document, version, languages, rerun.id()).translatedPages()).isOne();
                    verify(translations, times(round)).request(page3, 30, true);
                }

                var whole = service.request(document, version, languages, null, null, false).batch();
                assertThat(whole.firstPage()).isEqualTo(1);
                assertThat(whole.lastPage()).isEqualTo(5);
                assertThat(service.find(document, version, languages, range.id()).firstPage()).isEqualTo(3);

                var upload = UUID.randomUUID();
                db.jdbc.update("INSERT INTO ops.file_object (id) VALUES (?)", upload);
                db.jdbc.update("""
                        INSERT INTO kb.translation_upload
                        (id, organization_id, user_id, original_name, content_type, size_bytes, sha256)
                        VALUES (?, ?, ?, 'attachment.pdf', 'application/pdf', 100, 'test')
                        """, upload, organization, user);
                var privateBatch = service.request(null, upload, languages, 2, 3, true).batch();
                assertThat(service.request(null, upload, languages, 2, 3, true).batch().id()).isEqualTo(privateBatch.id());
                assertThat(service.find(null, upload, languages, privateBatch.id()).firstPage()).isEqualTo(2);
                ActorContext.set(new Actor(organization, UUID.randomUUID(), "other-reader"));
                assertThatThrownBy(() -> service.find(null, upload, languages, privateBatch.id())).isInstanceOf(ApiException.class);
                ActorContext.set(new Actor(organization, user, "reader"));

                when(translations.pageCount(any())).thenReturn(320);
                when(translations.countCachedPages(any())).thenReturn(80);
                var estimate = service.request(document, version, languages, null, null, false);
                assertThat(estimate.batch()).isNull();
                assertThat(estimate.confirmation())
                        .isEqualTo(new KnowledgePdfTranslationBatchService.Confirmation(320, 80));
                assertThat(service.latest(document, version, languages).id()).isEqualTo(whole.id());

                var selectedRange = service.request(document, version, languages, 7, 12, false);
                assertThat(selectedRange.batch().lastPage()).isEqualTo(12);
                var confirmed = service.request(document, version, languages, null, null, true);
                assertThat(confirmed.confirmation()).isNull();
                assertThat(confirmed.batch().lastPage()).isEqualTo(320);

                when(translations.countCachedPages(any())).thenReturn(221);
                var mostlyCached = service.request(document, version, languages, null, null, false);
                assertThat(mostlyCached.confirmation()).isNull();
                assertThat(mostlyCached.batch().id()).isEqualTo(confirmed.batch().id());
            } finally {
                ActorContext.clear();
            }
        }
    }

    private static void makeDue(IsolatedPostgres db) {
        db.jdbc.update("UPDATE kb.pdf_translation_batch SET next_check_at = now()");
    }
}
