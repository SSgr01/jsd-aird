package com.jsd.aird.ai.application;

import java.util.Locale;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.kb.api.PrivateDocumentParsingFacade;
import com.jsd.aird.kb.application.KnowledgeFileTranslationService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationBatchService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.kb.application.TranslationUploads;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.stereotype.Service;
import org.springframework.web.util.UriComponentsBuilder;

@Service
public class AgentFileTranslationService {
    private final PrivateResearchSourceService sources;
    private final TranslationUploads uploads;
    private final KnowledgeFileTranslationService files;
    private final KnowledgePdfTranslationService pdf;
    private final KnowledgePdfTranslationBatchService batches;
    private final PrivateDocumentParsingFacade parsing;
    private final ObjectMapper mapper;

    public AgentFileTranslationService(PrivateResearchSourceService sources, TranslationUploads uploads,
            KnowledgeFileTranslationService files, KnowledgePdfTranslationService pdf,
            KnowledgePdfTranslationBatchService batches, PrivateDocumentParsingFacade parsing, ObjectMapper mapper) {
        this.sources = sources;
        this.uploads = uploads;
        this.files = files;
        this.pdf = pdf;
        this.batches = batches;
        this.parsing = parsing;
        this.mapper = mapper;
    }

    public ObjectNode invoke(String action, ObjectNode args) {
        try {
            return execute(action, args);
        } catch (ApiException error) {
            throw error;
        } catch (IllegalArgumentException error) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST);
        } catch (Exception error) {
            throw new IllegalStateException("Unable to read translation data", error);
        }
    }

    private ObjectNode execute(String action, ObjectNode args) throws Exception {
        var sourceId = UUID.fromString(args.path("source_id").asText());
        var version = UUID.fromString(args.path("version_id").asText());
        var source = sources.metadata(sourceId);
        if (!source.path("conversation_id").asText().equals(args.path("conversation_id").asText())
                || !source.path("version_id").asText().equals(version.toString())
                || !"RUN_UPLOAD".equals(source.path("kind").asText())) {
            throw new ApiException(ApiErrorCode.NOT_FOUND);
        }
        var name = source.path("name").asText();
        var languages = new Languages(args.path("source_language").asText(), args.path("target_language").asText());
        boolean submit = "file_translation_submit".equals(action);
        boolean read = "file_translation_read".equals(action);
        boolean isPdf = name.toLowerCase(Locale.ROOT).endsWith(".pdf");
        UUID uploadId;
        if (submit) {
            if (isPdf && !pdf.enabled()) throw new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "PDF 翻译服务暂不可用");
            try (var original = sources.open(sourceId, version)) {
                uploadId = uploads.stageOnce(original);
            }
        } else {
            uploadId = uploads.find(name, source.path("sha256").asText())
                    .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "翻译任务不存在"));
        }

        var result = mapper.createObjectNode().put("name", name).put("source_language", languages.sourceLanguage())
                .put("target_language", languages.targetLanguage());
        var query = UriComponentsBuilder.fromPath("/render/translation")
                .queryParam("uploadId", uploadId).queryParam("name", "{name}").queryParam("pdf", isPdf)
                .queryParam("sourceLanguage", languages.sourceLanguage()).queryParam("targetLanguage", languages.targetLanguage())
                .queryParam("watch", "1");
        if (isPdf) {
            var batch = submit ? batches.request(null, uploadId, languages, null, null, true).batch()
                    : batches.find(null, uploadId, languages, UUID.fromString(args.path("batch_id").asText()));
            result.put("batch_id", batch.id().toString()).put("first_page", batch.firstPage()).put("last_page", batch.lastPage())
                    .put("status", batch.processing() ? "RUNNING" : batch.failedPages() > 0 ? "FAILED" : "SUCCEEDED")
                    .put("progress", 100L * batch.translatedPages() / (batch.lastPage() - batch.firstPage() + 1));
            query.queryParam("batchId", batch.id()).queryParam("firstPage", batch.firstPage()).queryParam("lastPage", batch.lastPage());
            if (read && "SUCCEEDED".equals(result.path("status").asText())) {
                int page = args.path("page").asInt(batch.firstPage());
                if (page < batch.firstPage() || page > batch.lastPage()) throw new ApiException(ApiErrorCode.BAD_REQUEST);
                try (var translated = pdf.open(null, uploadId, page, languages)) {
                    var data = translated.stream().readNBytes(16 * 1024 * 1024 + 1);
                    if (data.length > 16 * 1024 * 1024) throw new ApiException(ApiErrorCode.BAD_REQUEST, "译文页面超过阅读上限");
                    try (var document = Loader.loadPDF(data)) {
                        putText(result, new PDFTextStripper().getText(document), args.path("offset").asInt());
                    }
                }
                result.put("page", page);
                if (!result.has("next_offset") && page < batch.lastPage()) result.put("next_page", page + 1);
            }
        } else {
            var job = submit ? files.request(null, uploadId, languages) : files.status(null, uploadId, languages);
            result.put("status", job.status()).put("progress", job.progress());
            if (read && "SUCCEEDED".equals(job.status())) readFile(result, uploadId, languages, args.path("offset").asInt());
        }
        if (java.util.Set.of("READY", "QUEUED", "RUNNING", "RETRY_WAIT", "SUCCEEDED").contains(result.path("status").asText())) {
            result.put("reader_url", query.encode().buildAndExpand(name).toUriString());
        }
        return result;
    }

    private void readFile(ObjectNode result, UUID uploadId, Languages languages, int offset) throws Exception {
        var actor = ActorContext.required();
        var translated = files.open(null, uploadId, languages);
        try (var content = translated.object()) {
            var parsed = parsing.parse(actor.organizationId(), actor.userId(), null, translated.fileName(),
                    content.contentType(), content.size(), content.stream());
            var text = new StringBuilder();
            for (var node : parsed.path("nodes")) {
                if (!text.isEmpty()) text.append('\n');
                text.append(node.path("text").asText());
            }
            putText(result, text.toString(), offset);
        }
    }

    private static void putText(ObjectNode result, String text, int offset) {
        if (offset < 0 || offset > text.length()) throw new ApiException(ApiErrorCode.BAD_REQUEST);
        int end = Math.min(text.length(), offset + 3500);
        if (end < text.length() && Character.isHighSurrogate(text.charAt(end - 1))) end--;
        result.put("text", text.substring(offset, end));
        if (end < text.length()) result.put("next_offset", end);
    }
}
