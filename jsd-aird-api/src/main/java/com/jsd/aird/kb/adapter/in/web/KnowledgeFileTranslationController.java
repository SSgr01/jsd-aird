package com.jsd.aird.kb.adapter.in.web;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.UUID;

import com.jsd.aird.kb.application.KnowledgeFileTranslationService;
import com.jsd.aird.kb.application.KnowledgeFileTranslationService.View;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.kb.application.KnowledgeService;
import com.jsd.aird.kb.infrastructure.KnowledgeTranslationComparison;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import com.jsd.aird.shared.resource.BoundedStreams;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.util.FileSystemUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/knowledge/documents/{documentId}/versions/{versionId}/file-translation")
public class KnowledgeFileTranslationController {
    private final KnowledgeFileTranslationService translations;
    private final KnowledgeService knowledge;
    private final KnowledgeTranslationComparison comparisons;

    public KnowledgeFileTranslationController(KnowledgeFileTranslationService translations, KnowledgeService knowledge,
            KnowledgeTranslationComparison comparisons) {
        this.translations = translations;
        this.knowledge = knowledge;
        this.comparisons = comparisons;
    }

    @GetMapping("/status")
    public ApiResponse<View> status(@PathVariable UUID documentId, @PathVariable UUID versionId,
            @RequestParam(required = false) String sourceLanguage, @RequestParam(required = false) String targetLanguage,
            HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
        return ResponseFactory.success(translations.status(documentId, versionId, new Languages(sourceLanguage, targetLanguage)),
                RequestIdHolder.currentOrUnknown());
    }

    @PostMapping("/status")
    public ApiResponse<View> request(@PathVariable UUID documentId, @PathVariable UUID versionId,
            @RequestParam(required = false) String sourceLanguage, @RequestParam(required = false) String targetLanguage) {
        return ResponseFactory.success(translations.request(documentId, versionId, new Languages(sourceLanguage, targetLanguage)),
                RequestIdHolder.currentOrUnknown());
    }

    @GetMapping("/transcript")
    public ApiResponse<String> transcript(@PathVariable UUID documentId, @PathVariable UUID versionId,
            HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
        return ResponseFactory.success(translations.transcript(documentId, versionId), RequestIdHolder.currentOrUnknown());
    }

    @GetMapping("/content")
    public void content(@PathVariable UUID documentId, @PathVariable UUID versionId,
            @RequestParam(required = false) String sourceLanguage, @RequestParam(required = false) String targetLanguage,
            HttpServletResponse response) throws Exception {
        var result = translations.open(documentId, versionId, new Languages(sourceLanguage, targetLanguage));
        try (var file = result.object()) {
            response.setContentType(file.contentType());
            response.setContentLengthLong(file.size());
            response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
            response.setHeader(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                    .filename(result.fileName(), StandardCharsets.UTF_8).build().toString());
            file.stream().transferTo(response.getOutputStream());
        }
    }

    @GetMapping("/comparison")
    public void comparison(@PathVariable UUID documentId, @PathVariable UUID versionId,
            @RequestParam(required = false) String sourceLanguage, @RequestParam(required = false) String targetLanguage,
            HttpServletResponse response) throws Exception {
        var result = translations.open(documentId, versionId, new Languages(sourceLanguage, targetLanguage));
        try (var translated = result.object(); var original = knowledge.openVersionContent(documentId, versionId)) {
            var directory = Files.createTempDirectory("aird-comparison-");
            try {
                var export = comparisons.export(directory, original.originalName());
                var sourceExtension = export.transcript() ? "txt" : KnowledgeTranslationComparison.extension(original.originalName());
                var source = directory.resolve("source." + sourceExtension);
                var translation = directory.resolve("translated." + KnowledgeTranslationComparison.extension(result.fileName()));
                if (export.transcript()) {
                    Files.writeString(source, translations.transcript(documentId, versionId));
                } else {
                    try (var left = Files.newOutputStream(source)) {
                        BoundedStreams.copy(original.stream(), left, original.size(), null);
                    }
                }
                try (var right = Files.newOutputStream(translation)) {
                    BoundedStreams.copy(translated.stream(), right, translated.size(), null);
                }
                var title = KnowledgeTranslationComparison.stem(original.originalName()) + "-对照";
                comparisons.write(export, source, translation, title);
                var name = title + "." + KnowledgeTranslationComparison.extension(export.path().toString());
                response.setContentType(export.contentType());
                response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
                response.setHeader(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment().filename(name, StandardCharsets.UTF_8).build().toString());
                response.setContentLengthLong(Files.size(export.path()));
                Files.copy(export.path(), response.getOutputStream());
            } finally {
                FileSystemUtils.deleteRecursively(directory.toFile());
            }
        }
    }

}
