package com.jsd.aird.kb.adapter.in.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.zip.ZipInputStream;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.kb.application.KnowledgeFileTranslationService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationBatchService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.ops.application.port.ObjectStorage;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class MultiFileTranslationControllerTest {
    @Test
    void opensTheRequestedPdfPageWithoutRequiringABatch() throws Exception {
        var document = UUID.randomUUID();
        var version = UUID.randomUUID();
        var pdf = mock(KnowledgePdfTranslationService.class);
        byte[] outline = "translated page 4".getBytes(StandardCharsets.UTF_8);
        when(pdf.open(document, version, 4, Languages.DEFAULT)).thenReturn(
                new ObjectStorage.StoredObject(new ByteArrayInputStream(outline), outline.length, "application/pdf"));
        var client = MockMvcBuilders.standaloneSetup(new MultiFileTranslationController(null, pdf, null,
                null, null, null, null, null, null, null)).build();

        var response = client.perform(get("/api/v1/translations/content").param("documentId", document.toString())
                .param("versionId", version.toString()).param("pdf", "true").param("name", "paper.pdf")
                .param("firstPage", "4").param("lastPage", "4"))
                .andExpect(status().isOk()).andReturn().getResponse();

        assertThat(response.getContentAsByteArray()).isEqualTo(outline);
    }

    @Test
    void downloadsExactPdfBatchAndFollowingFileInOneArchive() throws Exception {
        var document = UUID.randomUUID();
        var version = UUID.randomUUID();
        var batch = UUID.randomUUID();
        var upload = UUID.randomUUID();
        var pdf = mock(KnowledgePdfTranslationService.class);
        var batches = mock(KnowledgePdfTranslationBatchService.class);
        var files = mock(KnowledgeFileTranslationService.class);
        var languages = Languages.DEFAULT;
        var pdfBytes = new ByteArrayOutputStream();
        try (var source = new PDDocument()) {
            source.addPage(new PDPage());
            source.save(pdfBytes);
        }
        when(batches.find(document, version, languages, batch))
                .thenReturn(new KnowledgePdfTranslationBatchService.View(batch, 3, 3, 1, 0, false));
        when(pdf.open(document, version, 3, languages)).thenAnswer(invocation ->
                new ObjectStorage.StoredObject(new ByteArrayInputStream(pdfBytes.toByteArray()), pdfBytes.size(), "application/pdf"));
        when(files.status(null, upload, languages)).thenReturn(new KnowledgeFileTranslationService.View("SUCCEEDED", 100));
        byte[] result = "translated".getBytes(StandardCharsets.UTF_8);
        when(files.open(null, upload, languages)).thenReturn(new KnowledgeFileTranslationService.Download(
                new ObjectStorage.StoredObject(new ByteArrayInputStream(result), result.length, "text/plain"), "attachment.txt"));
        var client = MockMvcBuilders.standaloneSetup(new MultiFileTranslationController(files, pdf, batches,
                null, null, null, null, null, null, null)).build();

        client.perform(get("/api/v1/translations/jobs").param("documentId", document.toString())
                .param("versionId", version.toString()).param("pdf", "true").param("batchId", batch.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.batchId").value(batch.toString()));

        var items = List.of(new MultiFileTranslationController.Item(
                document, version, null, true, "paper.pdf", "en", "zh-CN", 3, 3, batch),
                new MultiFileTranslationController.Item(null, null, upload, false, "attachment.txt",
                        "en", "zh-CN", null, null, null));
        var response = client.perform(post("/api/v1/translations/archive").contentType(MediaType.APPLICATION_JSON)
                .content(new ObjectMapper().writeValueAsBytes(items))).andExpect(status().isOk()).andReturn().getResponse();
        try (var zip = new ZipInputStream(new ByteArrayInputStream(response.getContentAsByteArray()), StandardCharsets.UTF_8)) {
            assertThat(zip.getNextEntry().getName()).isEqualTo("paper-zh-CN.pdf");
            try (var translated = Loader.loadPDF(zip.readAllBytes())) {
                assertThat(translated.getNumberOfPages()).isEqualTo(1);
            }
            assertThat(zip.getNextEntry().getName()).isEqualTo("attachment.txt");
            assertThat(zip.readAllBytes()).isEqualTo(result);
            assertThat(zip.getNextEntry()).isNull();
        }
    }
}
