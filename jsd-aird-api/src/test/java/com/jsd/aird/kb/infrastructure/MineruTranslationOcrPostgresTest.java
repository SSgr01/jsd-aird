package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.kb.api.DocumentParser;
import com.jsd.aird.kb.api.OcrMode;
import com.jsd.aird.platform.web.IsolatedPostgres;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

@EnabledIfEnvironmentVariable(named = "JSD_AIRD_CONSISTENCY_PG_TEST", matches = "true")
class MineruTranslationOcrPostgresTest {
    @TempDir Path directory;

    @Test
    void claimsOneOcrPerSourcePageAndReusesTheResult() throws Exception {
        var tables = Map.of("kb.pdf_translation_ocr", "pdf_translation_ocr", "kb.document_version", "document_version");
        try (var db = new IsolatedPostgres(tables); var first = new PDDocument(); var second = new PDDocument()) {
            db.table("document_version", "id uuid PRIMARY KEY");
            new ResourceDatabasePopulator(new ClassPathResource(
                    "db/migration/V140__knowledge_pdf_translation_ocr.sql")).execute(db.source);
            first.addPage(new PDPage());
            second.addPage(new PDPage());
            var organization = UUID.randomUUID();
            var actor = UUID.randomUUID();
            var version = UUID.randomUUID();
            var archiveId = UUID.randomUUID();
            String sha = "a".repeat(64);
            db.jdbc.update("INSERT INTO kb.document_version (id) VALUES (?)", version);
            var parser = mock(MineruDocumentParser.class);
            var layer = mock(MineruPdfOcrLayer.class);
            when(parser.isPreciselyConfigured()).thenReturn(true);
            when(layer.configured()).thenReturn(true);
            var ocr = new MineruTranslationOcr(parser, layer, db.jdbc, new ObjectMapper(), true, "1");
            var pageText = new MineruPdfOcrLayer.PageText(612, 792,
                    List.of(new MineruPdfOcrLayer.TextSpan("Example OCR text", .1, .2, .7, .3)));
            when(layer.archivedPage(eq(organization), eq(new MineruPdfOcrLayer.ArchivePage(archiveId, 0)), eq(directory)))
                    .thenReturn(pageText);
            when(layer.apply(any(), eq(pageText), any(), eq(false))).thenReturn(false, true);
            when(parser.parse(any(), eq("translation-page.pdf"), any())).thenAnswer(call -> {
                DocumentParser.ParseContext context = call.getArgument(2);
                assertThat(context.ocrMode()).isEqualTo(OcrMode.ON);
                assertThat(context.allowAgentFallback()).isFalse();
                assertThatThrownBy(() -> ocr.prepare(organization, actor, version, sha, 2, second, directory))
                        .isInstanceOfSatisfying(ApiException.class, error ->
                                assertThat(error.errorCode()).isEqualTo(ApiErrorCode.SERVER_BUSY));
                return new DocumentParser.ParsedDocument(List.of(), "mineru-test", null,
                        Map.of("resultFileId", archiveId.toString()));
            });
            assertThat(ocr.prepare(organization, actor, version, sha, 2, first, directory)).isFalse();
            assertThat(ocr.prepare(organization, actor, version, sha, 2, second, directory)).isTrue();
            verify(parser).parse(any(), eq("translation-page.pdf"), any());
        }
    }
}
