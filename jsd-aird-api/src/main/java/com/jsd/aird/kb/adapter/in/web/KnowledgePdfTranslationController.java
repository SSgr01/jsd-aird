package com.jsd.aird.kb.adapter.in.web;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.UUID;

import com.jsd.aird.kb.application.KnowledgePdfTranslationBatchService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.kb.application.KnowledgeService;
import com.jsd.aird.kb.infrastructure.KnowledgeTranslationComparison;
import com.jsd.aird.kb.infrastructure.OpenAccessReadingPdf;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.resource.BoundedStreams;
import jakarta.servlet.http.HttpServletResponse;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.IOUtils;
import org.apache.pdfbox.multipdf.LayerUtility;
import org.apache.pdfbox.multipdf.PDFMergerUtility;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/knowledge/documents/{documentId}/versions/{versionId}/pdf-translation")
public class KnowledgePdfTranslationController {
    private final KnowledgePdfTranslationService translations;
    private final KnowledgePdfTranslationBatchService batches;
    private final KnowledgeService knowledge;

    public KnowledgePdfTranslationController(KnowledgePdfTranslationService translations,
            KnowledgePdfTranslationBatchService batches, KnowledgeService knowledge) {
        this.translations = translations;
        this.batches = batches;
        this.knowledge = knowledge;
    }

    @GetMapping("/batch")
    public ApiResponse<KnowledgePdfTranslationBatchService.View> batchStatus(@PathVariable UUID documentId,
            @PathVariable UUID versionId, @RequestParam(required = false) String sourceLanguage,
            @RequestParam(required = false) String targetLanguage, HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
        return success(batches.latest(documentId, versionId, new Languages(sourceLanguage, targetLanguage)));
    }

    @PostMapping("/batch")
    public ApiResponse<KnowledgePdfTranslationBatchService.Submission> requestBatch(@PathVariable UUID documentId,
            @PathVariable UUID versionId, @RequestParam(required = false) String sourceLanguage,
            @RequestParam(required = false) String targetLanguage, @RequestParam(required = false) Integer firstPage,
            @RequestParam(required = false) Integer lastPage, @RequestParam(defaultValue = "false") boolean confirmed,
            @RequestParam(defaultValue = "false") boolean regenerate) {
        return success(batches.request(documentId, versionId, new Languages(sourceLanguage, targetLanguage), firstPage, lastPage,
                confirmed, regenerate));
    }

    @GetMapping("/pages")
    public ApiResponse<List<Integer>> completedPages(@PathVariable UUID documentId, @PathVariable UUID versionId,
            @RequestParam(required = false) String sourceLanguage, @RequestParam(required = false) String targetLanguage,
            HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
        return success(translations.completedPages(documentId, versionId, new Languages(sourceLanguage, targetLanguage)));
    }

    @GetMapping("/batch/content")
    public void batchContent(@PathVariable UUID documentId, @PathVariable UUID versionId,
            @RequestParam(required = false) String sourceLanguage,
            @RequestParam(required = false) String targetLanguage, HttpServletResponse response) throws Exception {
        var languages = new Languages(sourceLanguage, targetLanguage);
        var batch = completedBatch(documentId, versionId, languages);
        var merger = new PDFMergerUtility();
        try (var merged = new PDDocument(IOUtils.createTempFileOnlyStreamCache())) {
            for (long page = batch.firstPage(); page <= batch.lastPage(); page++) {
                try (var file = translations.open(documentId, versionId, (int) page, languages);
                        var pdf = Loader.loadPDF(file.stream().readAllBytes())) {
                    merger.appendDocument(merged, pdf);
                }
            }
            response.setContentType(MediaType.APPLICATION_PDF_VALUE);
            response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
            merged.save(response.getOutputStream());
        }
    }

    @GetMapping("/batch/comparison")
    public void batchComparison(@PathVariable UUID documentId, @PathVariable UUID versionId, @RequestParam UUID batchId,
            @RequestParam(required = false) String sourceLanguage, @RequestParam(required = false) String targetLanguage,
            HttpServletResponse response) throws Exception {
        var languages = new Languages(sourceLanguage, targetLanguage);
        var batch = completedBatch(documentId, versionId, languages);
        if (!batch.id().equals(batchId)) throw new ApiException(ApiErrorCode.NOT_FOUND, "当前对照批次已变更");
        writeComparison(documentId, versionId, batch.firstPage(), batch.lastPage(), languages, response);
    }

    @GetMapping("/{page}/comparison")
    public void pageComparison(@PathVariable UUID documentId, @PathVariable UUID versionId, @PathVariable int page,
            @RequestParam(required = false) String sourceLanguage, @RequestParam(required = false) String targetLanguage,
            HttpServletResponse response) throws Exception {
        writeComparison(documentId, versionId, page, page, new Languages(sourceLanguage, targetLanguage), response);
    }

    private KnowledgePdfTranslationBatchService.View completedBatch(UUID documentId, UUID versionId, Languages languages) {
        var batch = batches.latest(documentId, versionId, languages);
        if (batch == null || batch.processing() || batch.failedPages() > 0
                || batch.translatedPages() != batch.lastPage() - batch.firstPage() + 1) {
            throw new ApiException(ApiErrorCode.NOT_FOUND, "批次译文尚未就绪");
        }
        return batch;
    }

    void writeComparison(UUID documentId, UUID versionId, int first, int last, Languages languages,
            HttpServletResponse response) throws Exception {
        try (var firstTranslation = translations.open(documentId, versionId, first, languages);
                var source = knowledge.openVersionContent(documentId, versionId);
                var output = new PDDocument(IOUtils.createTempFileOnlyStreamCache())) {
            var input = Files.createTempFile("aird-comparison-", ".pdf");
            try {
                try (var stream = Files.newOutputStream(input)) {
                    BoundedStreams.copy(source.stream(), stream, KnowledgePdfTranslationService.MAX_SOURCE_BYTES, null);
                }
                try (var original = Loader.loadPDF(input.toFile())) {
                    if (first < 1 || last > original.getNumberOfPages()) {
                        throw new ApiException(ApiErrorCode.BAD_REQUEST, "原文页码超出范围");
                    }
                    if (first == 1 && source.originalName().matches("(?i)PMC[0-9]+.*")
                            && source.size() <= 16L * 1024 * 1024) {
                        OpenAccessReadingPdf.removeNotice(original);
                    }
                    var layers = new LayerUtility(output);
                    appendComparison(output, layers, original, first, firstTranslation.stream());
                    for (int page = first + 1; page <= last; page++) {
                        try (var translation = translations.open(documentId, versionId, page, languages)) {
                            appendComparison(output, layers, original, page, translation.stream());
                        }
                    }
                }
                var range = first == last ? Integer.toString(first) : first + "-" + last;
                String name = KnowledgeTranslationComparison.stem(source.originalName()) + "-第" + range + "页-对照.pdf";
                response.setContentType(MediaType.APPLICATION_PDF_VALUE);
                response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
                response.setHeader(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment().filename(name, StandardCharsets.UTF_8).build().toString());
                output.save(response.getOutputStream());
            } finally {
                Files.deleteIfExists(input);
            }
        }
    }

    private static void appendComparison(PDDocument output, LayerUtility layers, PDDocument original, int page,
            java.io.InputStream input) throws IOException {
        try (var translated = Loader.loadPDF(BoundedStreams.readBytes(input, KnowledgePdfTranslationService.MAX_OUTPUT_BYTES))) {
            if (translated.getNumberOfPages() != 1) throw new IOException("译文页数异常");
            KnowledgeTranslationComparison.append(output, layers, original, page - 1, translated, 0);
        }
    }

    @GetMapping("/{page}")
    public ApiResponse<KnowledgePdfTranslationService.View> status(@PathVariable UUID documentId,
            @PathVariable UUID versionId, @PathVariable int page, @RequestParam(required = false) String sourceLanguage,
            @RequestParam(required = false) String targetLanguage, HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
        return success(translations.status(documentId, versionId, page, new Languages(sourceLanguage, targetLanguage)));
    }

    @PostMapping("/{page}")
    public ApiResponse<KnowledgePdfTranslationService.View> request(@PathVariable UUID documentId,
            @PathVariable UUID versionId, @PathVariable int page, @RequestParam(required = false) String sourceLanguage,
            @RequestParam(required = false) String targetLanguage) {
        return success(translations.request(documentId, versionId, page, new Languages(sourceLanguage, targetLanguage)));
    }

    @GetMapping("/{page}/content")
    public void content(@PathVariable UUID documentId, @PathVariable UUID versionId,
            @PathVariable int page, @RequestParam(required = false) String sourceLanguage,
            @RequestParam(required = false) String targetLanguage, HttpServletResponse response) throws IOException {
        try (var file = translations.open(documentId, versionId, page, new Languages(sourceLanguage, targetLanguage))) {
            response.setContentType(MediaType.APPLICATION_PDF_VALUE);
            response.setContentLengthLong(file.size());
            response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
            file.stream().transferTo(response.getOutputStream());
        } catch (RuntimeException | IOException error) {
            throw error;
        } catch (Exception error) {
            throw new IOException("无法读取此页译文", error);
        }
    }

    private <T> ApiResponse<T> success(T view) {
        return ResponseFactory.success(view, RequestIdHolder.currentOrUnknown());
    }
}
