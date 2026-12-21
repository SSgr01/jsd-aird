package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.awt.Color;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

import com.jsd.aird.kb.adapter.in.web.KnowledgeFileTranslationController;
import com.jsd.aird.kb.adapter.in.web.KnowledgePdfTranslationController;
import com.jsd.aird.kb.application.KnowledgeFileTranslationService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationBatchService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.kb.application.KnowledgeService;
import com.jsd.aird.ops.api.FileStorageFacade.StoredFile;
import com.jsd.aird.ops.application.port.ObjectStorage;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockHttpServletResponse;

class KnowledgeTranslationComparisonTest {
    @TempDir Path directory;

    @Test
    void downloadsOnlyTheTranslatedPageWhenTheObjectSizeIsUnknown() throws Exception {
        var translations = mock(KnowledgePdfTranslationService.class);
        var knowledge = mock(KnowledgeService.class);
        var documentId = UUID.randomUUID();
        var versionId = UUID.randomUUID();
        byte[] source;
        byte[] translation;
        try (var original = new PDDocument(); var translated = new PDDocument()) {
            for (int page = 1; page <= 8; page++) addPage(original, page == 5 ? Color.RED : Color.GRAY, false);
            addPage(translated, Color.BLUE, false);
            source = bytes(original);
            translation = bytes(translated);
        }
        when(knowledge.openVersionContent(documentId, versionId)).thenReturn(
                new StoredFile(versionId, "paper.pdf", "application/pdf", source.length, null, new ByteArrayInputStream(source)));
        when(translations.open(documentId, versionId, 5, Languages.DEFAULT)).thenReturn(
                new ObjectStorage.StoredObject(new ByteArrayInputStream(translation), -1, "application/pdf"));
        var response = new MockHttpServletResponse();
        new KnowledgePdfTranslationController(translations, null, knowledge)
                .pageComparison(documentId, versionId, 5, null, null, response);

        assertThat(response.getHeader("Content-Disposition")).startsWith("attachment");
        try (var comparison = Loader.loadPDF(response.getContentAsByteArray())) {
            assertThat(comparison.getNumberOfPages()).isEqualTo(1);
            var image = new PDFRenderer(comparison).renderImage(0);
            assertThat(image.getRGB(12, 12)).isEqualTo(Color.RED.getRGB());
            assertThat(image.getRGB(128, 60)).isEqualTo(Color.BLUE.getRGB());
        }
        org.mockito.Mockito.verify(translations).open(documentId, versionId, 5, Languages.DEFAULT);
        org.mockito.Mockito.verifyNoMoreInteractions(translations);
    }

    @Test
    void pairsBatchPagesStartingAtPageTwoAndPreservesRotatedCrop() throws Exception {
        var translations = mock(KnowledgePdfTranslationService.class);
        var batches = mock(KnowledgePdfTranslationBatchService.class);
        var knowledge = mock(KnowledgeService.class);
        var documentId = UUID.randomUUID();
        var versionId = UUID.randomUUID();
        var batchId = UUID.randomUUID();
        byte[] source;
        byte[] translation2;
        byte[] translation3;
        try (var original = new PDDocument(); var translated2 = new PDDocument(); var translated3 = new PDDocument()) {
            addPage(original, Color.MAGENTA, false);
            addPage(original, Color.RED, true);
            addPage(original, Color.GREEN, false);
            addPage(translated2, Color.BLUE, false);
            addPage(translated3, Color.ORANGE, false);
            source = bytes(original);
            translation2 = bytes(translated2);
            translation3 = bytes(translated3);
        }
        when(knowledge.openVersionContent(documentId, versionId)).thenReturn(
                new StoredFile(versionId, "paper.pdf", "application/pdf", source.length, null, new ByteArrayInputStream(source)));
        when(batches.latest(documentId, versionId, Languages.DEFAULT))
                .thenReturn(new KnowledgePdfTranslationBatchService.View(batchId, 2, 3, 2, 0, false));
        when(translations.open(documentId, versionId, 2, Languages.DEFAULT)).thenReturn(stored(translation2));
        when(translations.open(documentId, versionId, 3, Languages.DEFAULT)).thenReturn(stored(translation3));
        var response = new MockHttpServletResponse();
        new KnowledgePdfTranslationController(translations, batches, knowledge)
                .batchComparison(documentId, versionId, batchId, null, null, response);
        assertThat(response.getHeader("Content-Disposition")).startsWith("attachment").contains("2-3");
        try (var comparison = Loader.loadPDF(response.getContentAsByteArray())) {
            assertThat(comparison.getNumberOfPages()).isEqualTo(2);
            var renderer = new PDFRenderer(comparison);
            var first = renderer.renderImage(0);
            var second = renderer.renderImage(1);
            assertThat(first.getRGB(21, 6)).isEqualTo(Color.RED.getRGB());
            assertThat(first.getRGB(128, 60)).isEqualTo(Color.BLUE.getRGB());
            assertThat(second.getRGB(12, 12)).isEqualTo(Color.GREEN.getRGB());
            assertThat(second.getRGB(128, 60)).isEqualTo(Color.ORANGE.getRGB());
        }
    }

    @Test
    void textComparisonEscapesBothColumns() throws Exception {
        var exporter = new KnowledgeTranslationComparison(null, null, "soffice");
        var original = Files.writeString(directory.resolve("source.md"), "</pre><script>alert(1)</script>");
        var translated = Files.writeString(directory.resolve("translated.md"), "译文 <图>");
        var export = exporter.export(directory, "report.md");
        exporter.write(export, original, translated, "Report & notes");
        assertThat(Files.readString(export.path())).contains("Report &amp; notes", "&lt;script&gt;", "译文 &lt;图&gt;")
                .doesNotContain("<script>");
    }

    @Test
    void audioComparisonUsesTheStoredTranscriptAndTranslatedText() throws Exception {
        var translations = mock(KnowledgeFileTranslationService.class);
        var knowledge = mock(KnowledgeService.class);
        var documentId = UUID.randomUUID();
        var versionId = UUID.randomUUID();
        var original = mock(java.io.InputStream.class);
        when(knowledge.openVersionContent(documentId, versionId)).thenReturn(
                new StoredFile(versionId, "meeting.mp3", "audio/mpeg", 20, null, original));
        when(translations.transcript(documentId, versionId)).thenReturn("Original speech");
        byte[] text = "翻译内容".getBytes(StandardCharsets.UTF_8);
        when(translations.open(documentId, versionId, Languages.DEFAULT)).thenReturn(
                new KnowledgeFileTranslationService.Download(
                        new ObjectStorage.StoredObject(new ByteArrayInputStream(text), text.length, "text/plain"),
                        "meeting-zh-CN.txt"));
        var response = new MockHttpServletResponse();
        new KnowledgeFileTranslationController(translations, knowledge, new KnowledgeTranslationComparison(null, null, "soffice"))
                .comparison(documentId, versionId, null, null, response);
        assertThat(response.getContentType()).startsWith("text/html");
        assertThat(response.getContentAsString()).contains("原文转写", "Original speech", "翻译内容");
        org.mockito.Mockito.verify(original).close();
        org.mockito.Mockito.verifyNoMoreInteractions(original);
    }

    private static void addPage(PDDocument document, Color color, boolean rotated) throws Exception {
        var page = new PDPage(new PDRectangle(100, 80));
        if (rotated) {
            page.setCropBox(new PDRectangle(20, 10, 60, 70));
            page.setRotation(90);
        }
        document.addPage(page);
        try (var canvas = new PDPageContentStream(document, page)) {
            canvas.setNonStrokingColor(color);
            if (rotated) canvas.addRect(20, 10, 15, 15);
            else canvas.addRect(0, 0, 100, 80);
            canvas.fill();
        }
    }

    private static byte[] bytes(PDDocument document) throws Exception {
        var output = new ByteArrayOutputStream();
        document.save(output);
        return output.toByteArray();
    }

    private static ObjectStorage.StoredObject stored(byte[] pdf) {
        return new ObjectStorage.StoredObject(new ByteArrayInputStream(pdf), pdf.length, "application/pdf");
    }
}
