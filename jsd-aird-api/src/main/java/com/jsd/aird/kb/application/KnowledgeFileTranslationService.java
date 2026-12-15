package com.jsd.aird.kb.application;

import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.io.IOException;
import java.io.PushbackInputStream;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.function.IntConsumer;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.kb.application.port.KnowledgeGovernanceRepository;
import com.jsd.aird.kb.application.port.KnowledgeGovernanceRepository.SourceNodeView;
import com.jsd.aird.kb.application.port.KnowledgeRepository;
import com.jsd.aird.kb.infrastructure.KnowledgeDocumentFormats;
import com.jsd.aird.kb.infrastructure.KnowledgeMediaTranslation;
import com.jsd.aird.kb.infrastructure.KnowledgeTranslationModel;
import com.jsd.aird.ops.api.FileStorageFacade;
import com.jsd.aird.ops.application.port.AsyncJobHandler;
import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.ops.application.port.OpsAsyncFacade.AsyncJobView;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.resource.BoundedStreams;
import com.jsd.aird.shared.security.ActorContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.FileSystemUtils;

@Service
public class KnowledgeFileTranslationService implements AsyncJobHandler {
    private static final String JOB = "KB_TRANSLATE_FILE";
    private static final long MAX_FILE = 512L * 1024 * 1024;
    private final KnowledgeRepository knowledge;
    private final KnowledgeGovernanceRepository governance;
    private final AuthorizationService authorization;
    private final FileStorageFacade files;
    private final ObjectStorage storage;
    private final OpsAsyncFacade jobs;
    private final ObjectMapper mapper;
    private final KnowledgeTranslationModel model;
    private final KnowledgeDocumentFormats documents;
    private final KnowledgeMediaTranslation media;
    private final String revision;
    private TranslationUploads uploads;

    @org.springframework.beans.factory.annotation.Autowired
    void configureUploads(TranslationUploads uploads) {
        this.uploads = uploads;
    }

    public KnowledgeFileTranslationService(KnowledgeRepository knowledge, KnowledgeGovernanceRepository governance,
            AuthorizationService authorization, FileStorageFacade files, ObjectStorage storage, OpsAsyncFacade jobs,
            ObjectMapper mapper, KnowledgeTranslationModel model, KnowledgeDocumentFormats documents, KnowledgeMediaTranslation media,
            @Value("${JSD_DOCUMENT_TRANSLATION_REVISION:1}") String revision) {
        this.knowledge = knowledge;
        this.governance = governance;
        this.authorization = authorization;
        this.files = files;
        this.storage = storage;
        this.jobs = jobs;
        this.mapper = mapper;
        this.model = model;
        this.documents = documents;
        this.media = media;
        if (!revision.matches("[A-Za-z0-9-]{1,32}")) throw new IllegalArgumentException("Invalid document translation revision");
        this.revision = revision;
    }

    public View status(UUID document, UUID version, Languages languages) {
        var source = fromActor(document, version, languages);
        var input = input(source);
        return jobs.findLatestJob(source.organization(), prefix(source, input)).map(KnowledgeFileTranslationService::view)
                .orElseGet(() -> new View(model.enabled() ? "AVAILABLE" : "UNAVAILABLE", 0));
    }

    public View request(UUID document, UUID version, Languages languages) {
        var source = fromActor(document, version, languages);
        var input = input(source);
        var prefix = prefix(source, input);
        var latest = jobs.findLatestJob(source.organization(), prefix);
        if (latest.isPresent() && (!latest.get().terminal() || "SUCCEEDED".equals(latest.get().status()))) {
            return view(latest.get());
        }
        if (!model.enabled()) throw new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "文件翻译服务尚未配置");
        var key = prefix + latest.map(job -> job.id().toString()).orElse("initial");
        var payload = mapper.createObjectNode().put("organization", source.organization().toString())
                .put("user", source.user().toString()).put("version", version.toString())
                .put("sourceLanguage", languages.sourceLanguage()).put("targetLanguage", languages.targetLanguage())
                .put("publication", input.publicationId().toString()).put("key", key);
        if (document != null) payload.put("document", document.toString());
        jobs.enqueue(source.organization(), JOB, payload, key, 20, 3);
        return jobs.findJob(source.organization(), key).map(KnowledgeFileTranslationService::view).orElse(new View("READY", 0));
    }

    public String transcript(UUID document, UUID version) {
        var source = fromActor(document, version, Languages.DEFAULT);
        var input = input(source);
        if (!"audio".equals(input.format().kind())) throw new ApiException(ApiErrorCode.BAD_REQUEST);
        return String.join("\n\n", audioParagraphs(sourceNodes(source, input)));
    }

    public Download open(UUID document, UUID version, Languages languages) {
        var source = fromActor(document, version, languages);
        var input = input(source);
        var job = jobs.findLatestJob(source.organization(), prefix(source, input)).filter(j -> "SUCCEEDED".equals(j.status()))
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "译文尚未就绪"));
        var stored = storage.get(objectKey(source, job.id(), job.attemptCount()));
        var stream = new PushbackInputStream(stored.stream(), 4);
        String contentType = input.format().contentType();
        String extension = input.format().output();
        if ("image".equals(input.format().kind())) {
            try {
                byte[] header = stream.readNBytes(4);
                stream.unread(header);
                if (header.length == 4 && header[0] == 'P' && header[1] == 'K' && header[2] == 3 && header[3] == 4) {
                    contentType = "application/zip";
                    extension = "zip";
                }
            } catch (IOException error) {
                try { stream.close(); } catch (IOException ignored) { }
                throw new ApiException(ApiErrorCode.SERVER_BUSY, "译文文件暂时无法读取");
            }
        }
        var name = input.version().originalName().replaceFirst("\\.[^.]+$", "") + "-" + languages.targetLanguage() + "." + extension;
        return new Download(new ObjectStorage.StoredObject(stream, stored.size(), contentType), name,
                job.id() + "-" + job.attemptCount());
    }

    @Override public boolean supports(String kind) { return JOB.equals(kind); }

    @Override public JsonNode handle(JsonNode payload) { throw new IllegalStateException("Worker execution identity required"); }

    @Override public boolean isRetryable(Exception error) {
        return error instanceof ApiException api && (api.errorCode() == ApiErrorCode.SERVER_BUSY
                || api.errorCode() == ApiErrorCode.AI_PROVIDER_UNAVAILABLE);
    }

    @Override public JsonNode handle(JsonNode payload, ExecutionContext execution) {
        var source = new Source(id(payload, "organization"), id(payload, "user"),
                payload.hasNonNull("document") ? id(payload, "document") : null, id(payload, "version"),
                new Languages(payload.path("sourceLanguage").asText(), payload.path("targetLanguage").asText()));
        if (!source.organization().equals(execution.organizationId())) throw new IllegalArgumentException("Organization mismatch");
        var input = input(source);
        var key = payload.path("key").asText();
        if (!key.startsWith(prefix(source, input)) || !input.publicationId().equals(id(payload, "publication"))) {
            throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT, "文件发布版本已变更");
        }
        if (!model.enabled()) throw new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "文件翻译服务尚未配置");
        java.nio.file.Path directory = null;
        try {
            jobs.checkExecution(execution, false);
            directory = Files.createTempDirectory("aird-document-translation-");
            var version = input.version();
            var format = input.format();
            IntConsumer progress = value -> {
                jobs.checkExecution(execution, false);
                jobs.updateProgress(source.organization(), key, value, "TRANSLATING");
            };
            var nodes = format.media() ? sourceNodes(source, input) : List.<SourceNodeView>of();
            java.nio.file.Path output;
            var summary = mapper.createObjectNode();
            if (format.kind().equals("audio")) {
                output = media.audio(directory, audioParagraphs(nodes), source.languages(), progress);
            } else {
                var original = directory.resolve("source." + format.extension());
                var digest = MessageDigest.getInstance("SHA-256");
                try (var file = files.open(source.organization(), version.fileObjectId()); var target = Files.newOutputStream(original)) {
                    BoundedStreams.copy(file.stream(), target, MAX_FILE, digest);
                }
                var fingerprint = HexFormat.of().formatHex(digest.digest());
                if (!fingerprint.equalsIgnoreCase(version.sha256())) throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "原文件校验失败");
                if (format.kind().equals("image")) {
                    var image = media.image(original, source.organization(), source.user(), version, fingerprint, nodes,
                            source.languages(), progress);
                    output = image.output();
                    summary.put("cachedOcrFrames", image.cachedFrames()).put("newOcrFrames", image.recognizedFrames());
                } else {
                    output = documents.translate(original, version.originalName(), version.contentType(),
                            format.extension(), format.output(), source.languages(), progress);
                }
            }
            long size = Files.size(output);
            if (size <= 0 || size > MAX_FILE) throw new ApiException(ApiErrorCode.PAYLOAD_TOO_LARGE);
            if (!input(source).publicationId().equals(input.publicationId())) {
                throw new ApiException(ApiErrorCode.OPTIMISTIC_LOCK_CONFLICT, "文件发布版本已变更");
            }
            jobs.checkExecution(execution, false);
            String contentType = output.getFileName().toString().endsWith(".zip") ? "application/zip" : format.contentType();
            try (var data = Files.newInputStream(output)) {
                storage.put(objectKey(source, execution.jobId(), execution.attempt()), data, size, contentType);
            }
            return summary.put("contentType", contentType).put("bytes", size);
        } catch (ApiException error) {
            throw error;
        } catch (Exception error) {
            org.slf4j.LoggerFactory.getLogger(getClass()).warn("File translation failed for version {}: {}",
                    source.version(), error.getClass().getSimpleName());
            throw new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "译文生成失败，请检查文件格式或翻译服务");
        } finally {
            if (directory != null) FileSystemUtils.deleteRecursively(directory.toFile());
        }
    }

    private Input input(Source source) {
        if (source.document() == null) {
            var version = uploads.version(source.organization(), source.user(), source.version());
            var format = Format.from(version.originalName());
            if (format == null) throw new ApiException(ApiErrorCode.BAD_REQUEST, "此文件格式暂不支持翻译");
            if ("audio".equals(format.kind())) {
                throw new ApiException(ApiErrorCode.BAD_REQUEST, "音频需要先在知识库生成转写");
            }
            if (version.size() > MAX_FILE) throw new ApiException(ApiErrorCode.PAYLOAD_TOO_LARGE);
            return new Input(version, version.id(), format);
        }
        var document = knowledge.findDocument(source.organization(), source.document())
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND));
        authorization.require(new PermissionCheck(source.organization(), source.user(), "knowledge.view",
                "KNOWLEDGE", source.document(), "READ"));
        var version = knowledge.findVersion(source.organization(), source.version())
                .filter(item -> source.document().equals(item.documentId()))
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND));
        var format = Format.from(version.originalName());
        if (!"ACTIVE".equals(document.lifecycleStatus()) || !"APPROVED".equals(document.aiStatus())) {
            throw new ApiException(ApiErrorCode.OPERATION_FORBIDDEN, "此文献尚未授权翻译");
        }
        var publication = governance.publications(source.organization(), source.document()).stream()
                .filter(item -> item.versionId().equals(version.id()))
                .filter(item -> "APPROVED".equals(item.aiStatus()))
                .findFirst().orElseThrow(() -> new ApiException(ApiErrorCode.OPERATION_FORBIDDEN, "此文件版本尚未发布并授权"));
        if (format == null) throw new ApiException(ApiErrorCode.BAD_REQUEST, "此文件格式暂不支持翻译");
        if (version.size() > MAX_FILE) throw new ApiException(ApiErrorCode.PAYLOAD_TOO_LARGE);
        var input = new Input(version, publication.id(), format);
        if ("audio".equals(format.kind())) audioParagraphs(sourceNodes(source, input));
        return input;
    }

    private String prefix(Source source, Input input) {
        return prefix(source.version(), input.publicationId(), source.languages(), input.format(),
                source.document() == null ? source.user() : null);
    }

    boolean isCurrentJob(String jobKey, UUID version, UUID publication, String originalName, Languages languages) {
        var format = Format.from(originalName);
        return format != null && jobKey.startsWith(prefix(version, publication, languages, format, null));
    }

    private String prefix(UUID version, UUID publication, Languages languages, Format format, UUID privateOwner) {
        var key = String.join(":", revision, version.toString(), publication.toString(),
                languages.sourceLanguage(), languages.targetLanguage());
        if (privateOwner != null) key += ":private:" + privateOwner;
        if ("audio".equals(format.kind())) key += ":transcript-text";
        if ("xlsx".equals(format.extension())) key += ":inline-cell-write";
        try {
            return "kb-file-translation:" + HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8))) + ":";
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private List<SourceNodeView> sourceNodes(Source source, Input input) {
        if (source.document() == null) return List.of();
        return governance.publishedContent(source.organization(), source.document(), input.publicationId())
                .map(KnowledgeGovernanceRepository.PublishedContentView::sourceNodes).orElse(List.of());
    }

    private static List<String> audioParagraphs(List<SourceNodeView> nodes) {
        var paragraphs = nodes.stream().map(SourceNodeView::rawText)
                .filter(text -> text != null && !text.isBlank()).map(String::strip).toList();
        if (paragraphs.isEmpty()) throw new ApiException(ApiErrorCode.BAD_REQUEST, "此音频暂无可翻译的转写文字");
        return paragraphs;
    }

    private static String objectKey(Source source, UUID job, int attempt) {
        return "knowledge-file-translation/" + source.organization() + "/" + source.version() + "/" + job + "-" + attempt;
    }

    private static Source fromActor(UUID document, UUID version, Languages languages) {
        var actor = ActorContext.required();
        return new Source(actor.organizationId(), actor.userId(), document, version, languages);
    }

    private static UUID id(JsonNode payload, String name) { return UUID.fromString(payload.path(name).asText()); }
    private static View view(AsyncJobView job) { return new View(job.status(), job.progress()); }

    public record View(String status, int progress) {}
    public record Download(ObjectStorage.StoredObject object, String fileName, String version) {
        public Download(ObjectStorage.StoredObject object, String fileName) {
            this(object, fileName, null);
        }
    }
    private record Source(UUID organization, UUID user, UUID document, UUID version, Languages languages) {}
    private record Input(KnowledgeRepository.VersionRow version, UUID publicationId, Format format) {}

    private record Format(String extension, String output, String contentType, String kind) {
        boolean media() { return !"document".equals(kind); }

        static Format from(String name) {
            int dot = name.lastIndexOf('.');
            if (dot < 0) return null;
            var suffix = name.substring(dot + 1).toLowerCase(Locale.ROOT);
            return switch (suffix) {
                case "doc", "docx" -> new Format(suffix, "docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "document");
                case "xls" -> new Format(suffix, suffix, "application/vnd.ms-excel", "document");
                case "xlsx" -> new Format(suffix, suffix, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "document");
                case "ppt", "pptx" -> new Format(suffix, "pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", "document");
                case "md", "markdown" -> new Format(suffix, suffix, "text/markdown", "document");
                case "txt" -> new Format(suffix, suffix, "text/plain", "document");
                case "csv" -> new Format(suffix, suffix, "text/csv", "document");
                case "png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff" -> new Format(suffix, "png", "image/png", "image");
                case "wav", "mp3", "m4a", "aac", "flac", "ogg", "opus" -> new Format(suffix, "txt", "text/plain; charset=UTF-8", "audio");
                default -> null;
            };
        }
    }
}
