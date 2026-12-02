package com.jsd.aird.rnd.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.kb.api.DocumentParser;
import com.jsd.aird.kb.api.MediaExtractionProvider;
import com.jsd.aird.kb.api.OcrMode;
import com.jsd.aird.ops.application.port.*;
import com.jsd.aird.rnd.application.port.ExperimentImportRepository;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.office.ExperimentImagePdfConverter;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.tpl.api.TemplateFormat;
import com.jsd.aird.tpl.api.TemplateOfficeFacade;
import com.jsd.aird.tpl.infrastructure.DocxStructureParser;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class ExperimentImportOcrFailureTest {
    private final DocumentParser mineru = mock(DocumentParser.class);
    private final FileStorageFacade files = mock(FileStorageFacade.class);
    private final Actor actor = new Actor(UUID.randomUUID(), UUID.randomUUID(), "ocr-test");
    private final ExperimentImportService.Command command = new ExperimentImportService.Command(
            UUID.randomUUID(), "image.png", "hash", TemplateFormat.IMAGE,
            null, null, null, null, null, LocalDate.now(), "ALL", false,
            "CONTENT_ONLY", "图片实验", "测试人");

    private ExperimentImportService service(MediaExtractionProvider... providers) {
        var mapper = new ObjectMapper();
        return new ExperimentImportService(mock(ExperimentImportRepository.class), mock(ExperimentService.class),
                files, List.of(new DocxStructureParser(mapper)), List.of(providers), mineru, mapper,
                mock(OpsAsyncFacade.class), mock(TemplateOfficeNormalizationFacade.class), mock(TemplateOfficeFacade.class));
    }

    private byte[] image() throws Exception {
        var output = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(2, 2, BufferedImage.TYPE_INT_RGB), "png", output);
        return output.toByteArray();
    }

    @Test void configuredMineruFailureStillProducesAnImageDraft() throws Exception {
        when(mineru.isConfigured()).thenReturn(true);
        var failure = new IllegalStateException("MinerU 精准接口提交失败：HTTP 401");
        when(mineru.parse(any(), anyString(), any(DocumentParser.ParseContext.class))).thenThrow(failure);
        var result = service().parseSource(command, image(), actor);
        assertThat(result.structureSummary().path("outputFormat").asText()).isEqualTo("XLSX");
        assertThat(result.initialEditorSnapshot().path("sheets").isObject()).isTrue();
    }

    @Test void unreadableImageIsReportedAsAnImageFailure() {
        when(mineru.isConfigured()).thenReturn(true);
        assertThatThrownBy(() -> service().parseSource(command, new byte[]{1, 2, 3}, actor))
                .isInstanceOf(ApiException.class).hasMessageContaining("无法读取实验图片")
                .hasMessageNotContaining("服务未配置");
    }

    @Test void absentProvidersStillProduceAnImageDraft() throws Exception {
        var result = service().parseSource(command, image(), actor);
        assertThat(result.initialEditorSnapshot().path("sheets").isObject()).isTrue();
    }

    @Test void imageOnlyPdfProducesADraftWhenOcrReturnsNoText() throws Exception {
        var pdf = new ExperimentImportService.Command(UUID.randomUUID(), "photo.pdf", "hash", TemplateFormat.PDF,
                null, null, null, null, null, LocalDate.now(), "ALL", false, "CONTENT_ONLY", "纯图片 PDF", "测试人");
        when(mineru.isConfigured()).thenReturn(true);
        when(mineru.parse(any(), anyString(), any(DocumentParser.ParseContext.class)))
                .thenReturn(new DocumentParser.ParsedDocument(List.of(), "mineru"));

        var result = service().parseSource(pdf, ExperimentImagePdfConverter.convert(image()), actor);
        assertThat(result.initialEditorSnapshot().path("body").path("dataStream").asText()).isEqualTo("\r\n");
        verify(mineru).parse(any(), eq("photo.pdf"), any(DocumentParser.ParseContext.class));
    }

    @Test void pdfWithTextLayerUsesMineruAndInsertsItsPictureIntoTheWordBody() throws Exception {
        var pdf = new ExperimentImportService.Command(UUID.randomUUID(), "report.pdf", "hash", TemplateFormat.PDF,
                null, null, null, null, null, LocalDate.now(), "ALL", false, "CONTENT_ONLY", "PDF 实验", "测试人");
        var assetId = UUID.randomUUID();
        var picture = image();
        when(files.open(actor.organizationId(), assetId)).thenReturn(new FileStorageFacade.StoredFile(assetId,
                "figure.png", "image/png", picture.length, "hash", new ByteArrayInputStream(picture)));
        when(mineru.isConfigured()).thenReturn(true);
        when(mineru.parse(any(), eq("report.pdf"), any(DocumentParser.ParseContext.class)))
                .thenReturn(new DocumentParser.ParsedDocument(List.of(
                        new DocumentParser.TextBlock(1, "paragraph", "MinerU before"),
                        new DocumentParser.TextBlock(1, "image", "[图片]", null, null, null, List.of(),
                                null, null, null, Map.of("assetFileId", assetId.toString())),
                        new DocumentParser.TextBlock(1, "paragraph", "MinerU after")
                ), "mineru-structured-v3"));

        var result = service().parseSource(pdf, pdfWithText(), actor);
        var snapshot = result.initialEditorSnapshot();
        var body = snapshot.path("body");
        var stream = body.path("dataStream").asText();
        var anchor = body.path("customBlocks").get(0);
        assertThat(result.structureSummary().path("parserVersion").asText()).isEqualTo("mineru-structured-v3");
        assertThat(stream).contains("MinerU before", "MinerU after").doesNotContain("PDF text layer", "[图片]");
        assertThat(anchor.path("startIndex").asInt()).isBetween(stream.indexOf("MinerU before"), stream.indexOf("MinerU after"));
        assertThat(snapshot.path("drawings").path(anchor.path("blockId").asText()).path("source").asText())
                .startsWith("data:image/png;base64,");
        verify(mineru).parse(any(), eq("report.pdf"), argThat(context -> context.ocrMode() == OcrMode.ON
                && context.sourceFileId().equals(pdf.fileId())));
    }

    private byte[] pdfWithText() throws Exception {
        try (var document = new PDDocument(); var output = new ByteArrayOutputStream()) {
            var page = new PDPage();
            document.addPage(page);
            try (var content = new PDPageContentStream(document, page)) {
                content.beginText();
                content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                content.newLineAtOffset(40, 700);
                content.showText("PDF text layer");
                content.endText();
            }
            document.save(output);
            return output.toByteArray();
        }
    }

    @Test void configuredFallbackCanStillReadTheImageAfterMineruFails() throws Exception {
        when(mineru.isConfigured()).thenReturn(true);
        when(mineru.parse(any(), anyString(), any(DocumentParser.ParseContext.class)))
                .thenThrow(new IllegalStateException("MinerU 精准接口提交失败：HTTP 503"));
        var fallback = mock(MediaExtractionProvider.class);
        when(fallback.isConfigured()).thenReturn(true);
        when(fallback.supports(anyString(), anyString())).thenReturn(true);
        when(fallback.extract(any(), anyString(), any()))
                .thenReturn(new DocumentParser.ParsedDocument(
                        List.of(new DocumentParser.TextBlock(1, "paragraph", "实验内容")), "fallback"));
        assertThat(service(fallback).parseSource(command, image(), actor).initialEditorSnapshot()).isNotNull();
        verify(fallback).extract(any(), anyString(), any());
    }
}
