package com.jsd.aird.kb.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionDecision;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.kb.application.port.KnowledgeRepository;
import com.jsd.aird.kb.infrastructure.MineruPdfOcrLayer;
import com.jsd.aird.kb.infrastructure.MineruTranslationOcr;
import com.jsd.aird.kb.infrastructure.PdfMathTranslate;
import com.jsd.aird.ops.api.FileStorageFacade;
import com.jsd.aird.ops.application.port.AsyncJobHandler.ExecutionContext;
import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class KnowledgePdfTranslationServiceTest {
    private final UUID organization = UUID.randomUUID();
    private final UUID user = UUID.randomUUID();
    private final UUID document = UUID.randomUUID();
    private final UUID version = UUID.randomUUID();
    private final UUID fileId = UUID.randomUUID();
    private final UUID job = UUID.randomUUID();
    private final KnowledgeRepository knowledge = mock(KnowledgeRepository.class);
    private final AuthorizationService authorization = mock(AuthorizationService.class);
    private final FileStorageFacade files = mock(FileStorageFacade.class);
    private final ObjectStorage objects = mock(ObjectStorage.class);
    private final OpsAsyncFacade jobs = mock(OpsAsyncFacade.class);
    private final PdfMathTranslate engine = mock(PdfMathTranslate.class);
    private final ObjectMapper mapper = new ObjectMapper();
    private final KnowledgeRepository.DocumentRow documentRow = mock(KnowledgeRepository.DocumentRow.class);
    private final KnowledgePdfTranslationService service =
            new KnowledgePdfTranslationService(knowledge, authorization, files, objects, jobs, mapper, engine,
                    mock(MineruPdfOcrLayer.class), mock(MineruTranslationOcr.class), "1");

    @BeforeEach
    void fixture() {
        ActorContext.set(new Actor(organization, user, "reader"));
        when(authorization.check(any())).thenReturn(new PermissionDecision(true, "knowledge.view", "ALLOW", null, null));
        when(knowledge.findDocument(organization, document)).thenReturn(Optional.of(documentRow));
        when(documentRow.lifecycleStatus()).thenReturn("ACTIVE");
        when(documentRow.aiStatus()).thenReturn("APPROVED");
        var versionRow = mock(KnowledgeRepository.VersionRow.class);
        when(knowledge.findVersion(organization, version)).thenReturn(Optional.of(versionRow));
        when(versionRow.documentId()).thenReturn(document);
        when(versionRow.contentType()).thenReturn("application/pdf");
        when(versionRow.fileObjectId()).thenReturn(fileId);
    }

    @AfterEach
    void clearActor() {
        ActorContext.clear();
    }

    @Test
    void statusIsReadOnlyAndCachedPageIsReused() throws Exception {
        when(engine.enabled()).thenReturn(true);
        assertThat(service.status(document, version, 2, Languages.DEFAULT).status()).isEqualTo("AVAILABLE");
        var ready = new OpsAsyncFacade.AsyncJobView(job, "KB_TRANSLATE_PDF_PAGE", "SUCCEEDED", 100,
                null, 1, 1, null, null, null);
        var prefix = "kb-pdf-translation:" + service.revision() + ":";
        when(jobs.findLatestJob(organization, prefix + document + ":" + version + ":2:"))
                .thenReturn(Optional.of(ready));
        assertThat(service.request(document, version, 2, Languages.DEFAULT).status()).isEqualTo("TRANSLATED");
        assertThat(service.status(document, version, 2, new Languages("ja", "zh-CN")).status()).isEqualTo("AVAILABLE");
        assertThat(service.status(document, version, 2, new Languages("en", "ja")).status()).isEqualTo("AVAILABLE");
        verify(jobs).findLatestJob(organization, prefix + "ja:zh-CN:" + document + ":" + version + ":2:");
        verify(jobs).findLatestJob(organization, prefix + "en:ja:" + document + ":" + version + ":2:");
        when(jobs.countSucceededJobs(organization, "KB_TRANSLATE_PDF_PAGE",
                prefix + "ja:zh-CN:" + document + ":" + version + ":")).thenReturn(7);
        assertThat(service.countCachedPages(new KnowledgePdfTranslationService.Source(
                organization, user, document, version, 1, new Languages("ja", "zh-CN")))).isEqualTo(7);
        verify(jobs, org.mockito.Mockito.never()).enqueue(any(), any(), any(), any(), eq(20), eq(3));
        verify(engine, org.mockito.Mockito.never()).translate(any(), any(), any(), any());
        verifyNoInteractions(objects, files);
    }

    @Test
    void revokedGrantPreventsReadingExistingTranslation() {
        when(documentRow.aiStatus()).thenReturn("REVOKED");
        assertThat(service.status(document, version, 2, Languages.DEFAULT).status()).isEqualTo("UNAVAILABLE");
        assertThatThrownBy(() -> service.open(document, version, 2, Languages.DEFAULT)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> service.request(document, version, 2, Languages.DEFAULT)).isInstanceOf(ApiException.class);
        verifyNoInteractions(jobs, objects, files);
    }

    @Test
    void workerPassesOnlyTheRequestedPageAndStoresOnePdf() throws Exception {
        byte[] source = pdf("Unrequested page one", "Requested page two");
        when(files.open(organization, fileId)).thenAnswer(call -> new FileStorageFacade.StoredFile(fileId,
                "paper.pdf", "application/pdf", source.length, "", new ByteArrayInputStream(source)));
        when(engine.translateWithLayout(any(), any(), any(), any(), anyBoolean(), isNull())).thenAnswer(call -> {
            Path input = call.getArgument(1);
            try (var document = Loader.loadPDF(input.toFile())) {
                assertThat(document.getNumberOfPages()).isEqualTo(1);
                assertThat(new PDFTextStripper().getText(document)).contains("Requested page two")
                        .doesNotContain("Unrequested page one");
            }
            return new PdfMathTranslate.Result(
                    Files.write(call.<Path>getArgument(0).resolve("translated.pdf"), pdf("Translated page")), 0, null, 0);
        });
        var payload = mapper.createObjectNode().put("organization", organization.toString())
                .put("user", user.toString()).put("document", document.toString())
                .put("version", version.toString()).put("page", 2);
        var execution = new ExecutionContext(job, organization, 1, UUID.randomUUID(), 1, () -> false);
        assertThat(service.handle(payload, execution).path("sourcePage").asInt()).isEqualTo(2);
        verify(engine).translateWithLayout(any(), any(), eq("en"), eq("zh-CN"), eq(false), isNull());
        payload.put("sourceLanguage", "ko").put("targetLanguage", "ja");
        assertThat(service.handle(payload, execution).path("sourcePage").asInt()).isEqualTo(2);
        verify(engine).translateWithLayout(any(), any(), eq("ko"), eq("ja"), eq(false), isNull());
        verify(objects, org.mockito.Mockito.times(2)).put(eq("knowledge-translations/" + organization + "/" + version + "/" + job + "-1.pdf"),
                any(InputStream.class), anyLong(), eq("application/pdf"));
    }

    @Test
    @org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable(named = "JSD_AIRD_CONSISTENCY_PG_TEST", matches = "true")
    void retriesLargePdfThroughHttpPostgresAndWorker(@org.junit.jupiter.api.io.TempDir Path directory) throws Exception {
        var input = directory.resolve("large.pdf");
        int lastPage = 4631;
        try (var pdf = new PDDocument(org.apache.pdfbox.io.IOUtils.createTempFileOnlyStreamCache())) {
            for (int page = 1; page <= lastPage; page++) pdf.addPage(new PDPage());
            var padding = new org.apache.pdfbox.pdmodel.common.PDStream(pdf);
            try (var output = padding.createOutputStream()) {
                byte[] block = new byte[1024 * 1024];
                for (int i = 0; i < 125; i++) output.write(block);
            }
            pdf.getDocumentCatalog().getCOSObject().setItem(org.apache.pdfbox.cos.COSName.getPDFName("TestPadding"), padding);
            try (var content = new PDPageContentStream(pdf, pdf.getPage(lastPage - 1))) {
                content.beginText();
                content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                content.newLineAtOffset(60, 700);
                content.showText("This is the requested last page of the large source document.");
                content.endText();
            }
            pdf.save(input.toFile());
        }
        long bytes = Files.size(input);
        assertThat(bytes).isBetween(125L * 1024 * 1024, 128L * 1024 * 1024);
        var versionRow = knowledge.findVersion(organization, version).orElseThrow();
        when(versionRow.size()).thenReturn(bytes);
        when(files.open(organization, fileId)).thenAnswer(call -> new FileStorageFacade.StoredFile(fileId,
                "large.pdf", "application/pdf", bytes, "", Files.newInputStream(input)));
        when(engine.enabled()).thenReturn(true);
        var output = pdf("Stored translated page");
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        when(engine.translateWithLayout(any(), any(), any(), any(), anyBoolean(), isNull())).thenAnswer(call -> {
            try (var single = Loader.loadPDF(call.<Path>getArgument(1).toFile())) {
                assertThat(single.getNumberOfPages()).isEqualTo(1);
                assertThat(new PDFTextStripper().getText(single)).contains("requested last page");
            }
            if (calls.incrementAndGet() == 1) throw new ApiException(
                    com.jsd.aird.shared.error.ApiErrorCode.BAD_REQUEST, "Test engine failure");
            return new PdfMathTranslate.Result(Files.write(call.<Path>getArgument(0).resolve("translated.pdf"), output),
                    0, null, 1);
        });

        try (var db = new com.jsd.aird.platform.web.IsolatedPostgres(java.util.Map.of("ops.async_job", "job"))) {
            db.table("job", """
                id uuid PRIMARY KEY, organization_id uuid, job_type varchar(80), status varchar(20), priority smallint,
                payload_jsonb jsonb, result_jsonb jsonb, progress smallint DEFAULT 0, current_stage varchar(120),
                attempt_count int DEFAULT 0, max_attempts int, lease_owner text, lease_expires_at timestamptz,
                lease_token uuid, lease_generation bigint DEFAULT 0, next_attempt_at timestamptz DEFAULT now(),
                last_error text, idempotency_key varchar(160), created_at timestamptz DEFAULT now(), started_at timestamptz,
                finished_at timestamptz, updated_at timestamptz DEFAULT now(), UNIQUE (organization_id, idempotency_key)
                """);
            var storage = new com.jsd.aird.ops.infrastructure.LocalFileObjectStorage(directory.resolve("objects").toString());
            var async = new com.jsd.aird.ops.infrastructure.JdbcOpsAsyncFacade(db.jdbc);
            var repository = org.mockito.Mockito.spy(new com.jsd.aird.ops.infrastructure.PostgresWorkRepository(db.jdbc, mapper));
            org.mockito.Mockito.doReturn(Optional.empty()).when(repository).claimOutbox(any(), any());
            var translation = new KnowledgePdfTranslationService(knowledge, authorization, files, storage, async, mapper,
                    engine, mock(MineruPdfOcrLayer.class), mock(MineruTranslationOcr.class), "1");
            var worker = new com.jsd.aird.ops.application.PostgresWorker(repository, null, mapper,
                    java.util.List.of(translation), "pdf-test", java.time.Duration.ofSeconds(30));
            var controller = new com.jsd.aird.kb.adapter.in.web.KnowledgePdfTranslationController(translation, null, null);
            var mvc = org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(controller)
                    .setControllerAdvice(new com.jsd.aird.platform.web.GlobalExceptionHandler()).build();
            var url = "/api/v1/knowledge/documents/" + document + "/versions/" + version + "/pdf-translation/" + lastPage;
            var post = org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(url);
            var ok = org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk();
            try {
                var first = mapper.readTree(mvc.perform(post).andExpect(ok).andReturn().getResponse().getContentAsString())
                        .path("data").path("jobId").asText();
                worker.poll();
                assertThat(db.jdbc.queryForObject("SELECT status FROM ops.async_job WHERE id=?", String.class,
                        UUID.fromString(first))).isEqualTo("FAILED");
                mvc.perform(post).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isInternalServerError());
                new org.springframework.jdbc.datasource.init.ResourceDatabasePopulator(new org.springframework.core.io.ClassPathResource(
                        "db/migration/V151__extend_async_job_idempotency_key.sql")).execute(db.source);
                var retry = mapper.readTree(mvc.perform(post).andExpect(ok).andReturn().getResponse().getContentAsString())
                        .path("data").path("jobId").asText();
                assertThat(retry).isNotEqualTo(first);
                worker.poll();
                assertThat(db.jdbc.queryForObject("SELECT status FROM ops.async_job WHERE id=?", String.class,
                        UUID.fromString(retry))).isEqualTo("SUCCEEDED");
                var reused = mapper.readTree(mvc.perform(post).andExpect(ok).andReturn().getResponse().getContentAsString()).path("data");
                assertThat(reused.path("jobId").asText()).isEqualTo(retry);
                assertThat(reused.path("status").asText()).isEqualTo("TRANSLATED");
                assertThat(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(url + "/content"))
                        .andExpect(ok).andReturn().getResponse().getContentAsByteArray()).isEqualTo(output);
                assertThat(calls.get()).isEqualTo(2);
                verify(files, org.mockito.Mockito.times(2)).open(organization, fileId);

                when(versionRow.size()).thenReturn(128L * 1024 * 1024 + 1);
                assertThatThrownBy(() -> translation.request(document, version, 1, Languages.DEFAULT))
                        .isInstanceOf(ApiException.class);
                verify(files, org.mockito.Mockito.times(2)).open(organization, fileId);
            } finally {
                org.springframework.test.util.ReflectionTestUtils.invokeMethod(worker, "shutdownExecutors");
            }
        }
    }

    @Test
    void mergesThousandsOfTranslatedPagesInPageOrder() throws Exception {
        int pageCount = 4631;
        var batches = mock(KnowledgePdfTranslationBatchService.class);
        when(batches.latest(document, version, Languages.DEFAULT)).thenReturn(
                new KnowledgePdfTranslationBatchService.View(UUID.randomUUID(), 1, pageCount, pageCount, 0, false));
        var translations = mock(KnowledgePdfTranslationService.class);
        byte[] first = pdf("First translation"), middle = pdf("Middle translation"), last = pdf("Last translation");
        when(translations.open(eq(document), eq(version), org.mockito.ArgumentMatchers.anyInt(), eq(Languages.DEFAULT)))
                .thenAnswer(call -> {
                    int number = call.getArgument(2);
                    byte[] data = number == 1 ? first : number == pageCount ? last : middle;
                    return new ObjectStorage.StoredObject(new ByteArrayInputStream(data), data.length, "application/pdf");
                });
        var controller = new com.jsd.aird.kb.adapter.in.web.KnowledgePdfTranslationController(translations, batches, null);
        var response = new org.springframework.mock.web.MockHttpServletResponse();
        controller.batchContent(document, version, "en", "zh-CN", response);
        assertThat(response.getContentType()).isEqualTo("application/pdf");
        try (var pdf = Loader.loadPDF(response.getContentAsByteArray())) {
            assertThat(pdf.getNumberOfPages()).isEqualTo(pageCount);
            var stripper = new PDFTextStripper();
            stripper.setEndPage(1);
            assertThat(stripper.getText(pdf)).contains("First translation");
            stripper.setStartPage(pageCount);
            stripper.setEndPage(pageCount);
            assertThat(stripper.getText(pdf)).contains("Last translation");
        }
    }

    private static byte[] pdf(String... pages) throws Exception {
        try (var doc = new PDDocument(); var buffer = new ByteArrayOutputStream()) {
            for (String text : pages) {
                var page = new PDPage();
                doc.addPage(page);
                try (var content = new PDPageContentStream(doc, page)) {
                    content.beginText();
                    content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                    content.newLineAtOffset(60, 700);
                    content.showText(text);
                    content.endText();
                }
            }
            doc.save(buffer);
            return buffer.toByteArray();
        }
    }
}
