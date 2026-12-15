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
