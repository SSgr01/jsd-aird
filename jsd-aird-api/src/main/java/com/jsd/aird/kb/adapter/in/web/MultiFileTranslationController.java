package com.jsd.aird.kb.adapter.in.web;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import com.jsd.aird.kb.application.KnowledgeFileTranslationService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationBatchService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.kb.application.TranslationUploads;
import com.jsd.aird.kb.infrastructure.KnowledgeTranslationComparison;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.ops.api.FileStorageFacade;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.office.ArchiveFileNames;
import com.jsd.aird.shared.security.ActorContext;
import jakarta.servlet.http.HttpServletResponse;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.IOUtils;
import org.apache.pdfbox.multipdf.LayerUtility;
import org.apache.pdfbox.multipdf.PDFMergerUtility;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.util.FileSystemUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/translations")
public class MultiFileTranslationController {
    private final KnowledgeFileTranslationService files;
    private final KnowledgePdfTranslationService pdf;
    private final KnowledgePdfTranslationBatchService batches;
    private final TranslationUploads uploads;
    private final FileStorageFacade storage;
    private final KnowledgeTranslationComparison comparisons;
    private final KnowledgePdfTranslationController pdfController;
    private final KnowledgeFileTranslationController fileController;
    private final com.jsd.aird.kb.application.KnowledgeService knowledge;
    private final AuthorizationService authorization;

    public MultiFileTranslationController(KnowledgeFileTranslationService files, KnowledgePdfTranslationService pdf,
            KnowledgePdfTranslationBatchService batches, TranslationUploads uploads, FileStorageFacade storage,
            KnowledgeTranslationComparison comparisons, KnowledgePdfTranslationController pdfController,
            KnowledgeFileTranslationController fileController, com.jsd.aird.kb.application.KnowledgeService knowledge,
            AuthorizationService authorization) {
        this.files = files;
        this.pdf = pdf;
        this.batches = batches;
        this.uploads = uploads;
        this.storage = storage;
        this.comparisons = comparisons;
        this.pdfController = pdfController;
        this.fileController = fileController;
        this.knowledge = knowledge;
        this.authorization = authorization;
    }

    @PostMapping("/uploads")
    public ApiResponse<UUID> upload(@RequestPart MultipartFile file) throws IOException {
        try (var stream = file.getInputStream()) {
            return success(uploads.stage(file.getOriginalFilename(), file.getContentType(), stream));
        }
    }

    @GetMapping("/check")
    public ApiResponse<Check> check(@ModelAttribute Item item, HttpServletResponse response) {
        noCache(response);
        var languages = item.languages();
        if (item.pdf()) {
            if (!pdf.enabled()) throw unavailable();
            return success(new Check(pdf.pageCount(item.documentId(), item.version(), languages)));
        }
        if ("UNAVAILABLE".equals(files.status(item.documentId(), item.version(), languages).status())) throw unavailable();
        return success(new Check(null));
    }

    @PostMapping("/jobs")
    public ApiResponse<Status> submit(@RequestBody Item item) {
        var languages = item.languages();
        if (!item.pdf()) return success(status(files.request(item.documentId(), item.version(), languages)));
        if (!pdf.enabled()) throw unavailable();
        var batch = batches.request(item.documentId(), item.version(), languages, item.firstPage(), item.lastPage(), true).batch();
        return success(status(batch));
    }

    @GetMapping("/jobs")
    public ApiResponse<Status> status(@ModelAttribute Item item, HttpServletResponse response) {
        noCache(response);
        if (item.pdf()) return success(status(batch(item)));
        return success(status(files.status(item.documentId(), item.version(), item.languages())));
    }

    @GetMapping("/original")
    public void original(@ModelAttribute Item item, HttpServletResponse response) throws Exception {
        var version = item.version();
        if (item.documentId() != null) {
            var actor = ActorContext.required();
            authorization.require(new PermissionCheck(actor.organizationId(), actor.userId(), "knowledge.view",
                    "KNOWLEDGE", item.documentId(), "READ"));
        }
        try (var source = item.documentId() == null ? original(item) : knowledge.openVersionContent(item.documentId(), version)) {
            noCache(response);
            if (com.jsd.aird.shared.web.FileRevalidation.unchanged(response, "translation-source-v1", source.sha256())) return;
            response.setContentType(source.contentType());
            response.setContentLengthLong(source.size());
            // Served to authenticated viewers as bytes, and as an attachment on direct navigation.
            attachment(response, source.originalName());
            source.stream().transferTo(response.getOutputStream());
        }
    }

    @GetMapping("/content")
    public void content(@ModelAttribute Item item, HttpServletResponse response) throws Exception {
        noCache(response);
        if (item.pdf()) {
            if (item.singleKnowledgePage()) {
                try (var file = pdf.open(item.documentId(), item.version(), item.firstPage(), item.languages())) {
                    response.setContentType("application/pdf");
                    response.setContentLengthLong(file.size());
                    attachment(response, pdfName(item));
                    file.stream().transferTo(response.getOutputStream());
                }
                return;
            }
            var batch = completed(item);
            response.setContentType("application/pdf");
            attachment(response, pdfName(item));
            merge(item, batch, response.getOutputStream(), null);
        } else {
            var result = files.open(item.documentId(), item.version(), item.languages());
            try (var file = result.object()) {
                if (com.jsd.aird.shared.web.FileRevalidation.unchanged(response, "translation-result-v1", result.version())) return;
                response.setContentType(file.contentType());
                response.setContentLengthLong(file.size());
                attachment(response, result.fileName());
                file.stream().transferTo(response.getOutputStream());
            }
        }
    }

    @GetMapping("/comparison")
    public void comparison(@ModelAttribute Item item, HttpServletResponse response) throws Exception {
        if (item.documentId() != null && !item.pdf()) {
            fileController.comparison(item.documentId(), item.version(), item.sourceLanguage(), item.targetLanguage(), response);
            return;
        }
        if (item.pdf()) {
            if (item.singleKnowledgePage()) {
                pdfController.writeComparison(item.documentId(), item.version(), item.firstPage(), item.lastPage(),
                        item.languages(), response);
                return;
            }
            var batch = completed(item);
            if (item.documentId() != null) {
                pdfController.writeComparison(item.documentId(), item.version(), batch.firstPage(), batch.lastPage(),
                        item.languages(), response);
                return;
            }
            var directory = Files.createTempDirectory("aird-translation-comparison-");
            try (var source = original(item)) {
                var original = directory.resolve("original.pdf");
                Files.copy(source.stream(), original);
                noCache(response);
                response.setContentType("application/pdf");
                attachment(response, KnowledgeTranslationComparison.stem(source.originalName()) + "-对照.pdf");
                try (var input = Loader.loadPDF(original.toFile())) {
                    merge(item, batch, response.getOutputStream(), input);
                }
            } finally {
                FileSystemUtils.deleteRecursively(directory);
            }
            return;
        }
        var result = files.open(null, item.version(), item.languages());
        var directory = Files.createTempDirectory("aird-translation-comparison-");
        try (var translated = result.object(); var source = original(item)) {
            var export = comparisons.export(directory, source.originalName());
            var left = directory.resolve("source." + KnowledgeTranslationComparison.extension(source.originalName()));
            var right = directory.resolve("translated." + KnowledgeTranslationComparison.extension(result.fileName()));
            Files.copy(source.stream(), left);
            Files.copy(translated.stream(), right);
            var title = KnowledgeTranslationComparison.stem(source.originalName()) + "-对照";
            comparisons.write(export, left, right, title);
            noCache(response);
            response.setContentType(export.contentType());
            response.setContentLengthLong(Files.size(export.path()));
            attachment(response, title + "." + KnowledgeTranslationComparison.extension(export.path().toString()));
            Files.copy(export.path(), response.getOutputStream());
        } finally {
            FileSystemUtils.deleteRecursively(directory);
        }
    }

    @PostMapping("/archive")
    public void archive(@RequestBody List<Item> items, HttpServletResponse response) throws Exception {
        if (items.isEmpty() || items.size() > 200) throw new ApiException(ApiErrorCode.BAD_REQUEST, "请选择 1 至 200 份译文");
        // Check permissions and readiness before sending any ZIP bytes.
        for (var item : items) {
            if (item.pdf()) completed(item);
            else if (!"SUCCEEDED".equals(files.status(item.documentId(), item.version(), item.languages()).status()))
                throw new ApiException(ApiErrorCode.NOT_FOUND, "译文尚未就绪");
        }
        noCache(response);
        response.setContentType("application/zip");
        attachment(response, "译文.zip");
        var names = new HashSet<String>();
        try (var zip = new ZipOutputStream(response.getOutputStream(), StandardCharsets.UTF_8)) {
            for (var item : items) {
                if (item.pdf()) {
                    zip.putNextEntry(new ZipEntry(ArchiveFileNames.unique(pdfName(item), names)));
                    merge(item, completed(item), new java.io.FilterOutputStream(zip) {
                        @Override public void close() throws IOException { flush(); }
                        @Override public void write(byte[] data, int start, int length) throws IOException {
                            out.write(data, start, length);
                        }
                    }, null);
                } else {
                    var result = files.open(item.documentId(), item.version(), item.languages());
                    try (var file = result.object()) {
                        zip.putNextEntry(new ZipEntry(ArchiveFileNames.unique(result.fileName(), names)));
                        file.stream().transferTo(zip);
                    }
                }
                zip.closeEntry();
            }
        }
    }

    private FileStorageFacade.StoredFile original(Item item) {
        var actor = ActorContext.required();
        return storage.open(actor.organizationId(), uploads.requireOwned(item.version()));
    }

    private KnowledgePdfTranslationBatchService.View batch(Item item) {
        if (item.batchId() == null) throw new ApiException(ApiErrorCode.BAD_REQUEST, "缺少翻译任务");
        return batches.find(item.documentId(), item.version(), item.languages(), item.batchId());
    }

    private KnowledgePdfTranslationBatchService.View completed(Item item) {
        var view = batch(item);
        if (!"SUCCEEDED".equals(status(view).status())) throw new ApiException(ApiErrorCode.NOT_FOUND, "译文尚未就绪");
        return view;
    }

    private void merge(Item item, KnowledgePdfTranslationBatchService.View batch, OutputStream stream,
            PDDocument original) throws Exception {
        var languages = item.languages();
        var merger = new PDFMergerUtility();
        try (var output = new PDDocument(IOUtils.createTempFileOnlyStreamCache())) {
            var layers = original != null ? new LayerUtility(output) : null;
            for (long page = batch.firstPage(); page <= batch.lastPage(); page++) {
                try (var file = pdf.open(item.documentId(), item.version(), (int) page, languages);
                        var input = Loader.loadPDF(file.stream().readAllBytes())) {
                    if (original == null) merger.appendDocument(output, input);
                    else KnowledgeTranslationComparison.append(output, layers, original, (int) page - 1, input, 0);
                }
            }
            output.save(stream);
        }
    }

    private static String pdfName(Item item) {
        var name = item.name() == null ? "译文.pdf" : item.name();
        return KnowledgeTranslationComparison.stem(name) + "-" + item.languages().targetLanguage() + ".pdf";
    }

    private static String safeName(String name) {
        return name.replaceAll("[\\\\/\\p{Cntrl}:]", "_").strip();
    }

    private static Status status(KnowledgePdfTranslationBatchService.View batch) {
        int total = batch.lastPage() - batch.firstPage() + 1;
        return new Status(batch.processing() ? "RUNNING" : batch.failedPages() > 0 ? "FAILED" : "SUCCEEDED",
                (int) (100L * batch.translatedPages() / total), batch.id(), batch.failedPages());
    }

    private static Status status(KnowledgeFileTranslationService.View view) {
        return new Status(view.status(), view.progress(), null, null);
    }

    private static ApiException unavailable() {
        return new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "翻译服务暂不可用");
    }

    private static void noCache(HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
    }

    private static void attachment(HttpServletResponse response, String name) {
        response.setHeader(HttpHeaders.CONTENT_DISPOSITION,
                ContentDisposition.attachment().filename(safeName(name), StandardCharsets.UTF_8).build().toString());
    }

    private static <T> ApiResponse<T> success(T data) {
        return ResponseFactory.success(data, RequestIdHolder.currentOrUnknown());
    }

    public record Item(UUID documentId, UUID versionId, UUID uploadId, boolean pdf, String name,
            String sourceLanguage, String targetLanguage, Integer firstPage, Integer lastPage, UUID batchId) {
        boolean singleKnowledgePage() {
            return documentId != null && batchId == null && firstPage != null && firstPage > 0 && firstPage.equals(lastPage);
        }

        UUID version() {
            boolean knowledge = documentId != null && versionId != null && uploadId == null;
            boolean local = documentId == null && versionId == null && uploadId != null;
            if (!knowledge && !local) throw new ApiException(ApiErrorCode.BAD_REQUEST, "请指定要翻译的文件");
            return knowledge ? versionId : uploadId;
        }

        Languages languages() {
            return new Languages(sourceLanguage, targetLanguage);
        }
    }

    public record Status(String status, int progress, UUID batchId, Integer failedPages) {}
    public record Check(Integer pageCount) {}
}
