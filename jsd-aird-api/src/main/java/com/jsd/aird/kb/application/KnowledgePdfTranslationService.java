package com.jsd.aird.kb.application;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.kb.application.port.KnowledgeRepository;
import com.jsd.aird.kb.infrastructure.MineruPdfOcrLayer;
import com.jsd.aird.kb.infrastructure.MineruTranslationOcr;
import com.jsd.aird.kb.infrastructure.PdfMathTranslate;
import com.jsd.aird.ops.api.FileStorageFacade;
import com.jsd.aird.ops.application.port.AsyncJobHandler;
import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.ops.application.port.OpsAsyncFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.resource.BoundedStreams;
import com.jsd.aird.shared.security.ActorContext;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.FileSystemUtils;

@Service
public class KnowledgePdfTranslationService implements AsyncJobHandler {
    private static final String JOB = "KB_TRANSLATE_PDF_PAGE";
    public static final long MAX_SOURCE_BYTES = 128L * 1024 * 1024;
    public static final long MAX_OUTPUT_BYTES = 32L * 1024 * 1024;
    private static final String PDF = "application/pdf";
    private static final int MAX_ATTEMPTS = 3;

    private final KnowledgeRepository knowledge;
    private final AuthorizationService authorization;
    private final FileStorageFacade files;
    private final ObjectStorage objects;
    private final OpsAsyncFacade jobs;
    private final ObjectMapper mapper;
    private final PdfMathTranslate engine;
    private final MineruPdfOcrLayer ocr;
    private final MineruTranslationOcr onDemandOcr;
    private final String revision;
    private TranslationUploads uploads;

    @org.springframework.beans.factory.annotation.Autowired
    void configureUploads(TranslationUploads uploads) {
        this.uploads = uploads;
    }

    public KnowledgePdfTranslationService(KnowledgeRepository knowledge, AuthorizationService authorization,
            FileStorageFacade files, ObjectStorage objects, OpsAsyncFacade jobs, ObjectMapper mapper,
            PdfMathTranslate engine, MineruPdfOcrLayer ocr, MineruTranslationOcr onDemandOcr,
            @Value("${JSD_PDF_TRANSLATION_REVISION:1}") String revision) {
        this.knowledge = knowledge;
        this.authorization = authorization;
        this.files = files;
        this.objects = objects;
        this.jobs = jobs;
        this.mapper = mapper;
        this.engine = engine;
        this.ocr = ocr;
        this.onDemandOcr = onDemandOcr;
        if (!revision.matches("[a-zA-Z0-9-]{1,32}")) throw new IllegalArgumentException("Invalid PDF translation revision");
        this.revision = java.util.UUID.nameUUIDFromBytes(
                (revision + "\n" + engine.cacheIdentity()).getBytes(java.nio.charset.StandardCharsets.UTF_8))
                .toString().replace("-", "");
    }

    public View status(UUID document, UUID version, int page, Languages languages) {
        var actor = ActorContext.required();
        return status(new Source(actor.organizationId(), actor.userId(), document, version, page, languages));
    }

    public List<Integer> completedPages(UUID document, UUID version, Languages languages) {
        var actor = ActorContext.required();
        var source = new Source(actor.organizationId(), actor.userId(), document, version, 1, languages);
        requireTranslatable(source);
        return jobs.findSucceededJobPages(source.organization(), JOB, documentPrefix(source));
    }

    View status(Source source) {
        if (!sourceVersion(source).translatable()) return new View("UNAVAILABLE", null);
        return jobs.findLatestJob(source.organization(), prefix(source)).map(this::view)
                .orElseGet(() -> new View(engine.enabled() ? "AVAILABLE" : "UNAVAILABLE", null));
    }

    public View request(UUID document, UUID version, int page, Languages languages) {
        var actor = ActorContext.required();
        return request(new Source(actor.organizationId(), actor.userId(), document, version, page, languages), 20);
    }

    View request(Source source, int priority) {
        return request(source, priority, false);
    }

    View request(Source source, int priority, boolean regenerate) {
        requireTranslatable(source);
        String prefix = prefix(source);
        var latest = jobs.findLatestJob(source.organization(), prefix);
        if (latest.isPresent() && !retryableStatus(latest.get().status())
                && !(regenerate && "SUCCEEDED".equals(latest.get().status()))) return view(latest.get());
        if (!engine.enabled()) throw new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "PDF 翻译服务尚未配置");
        String key = prefix + latest.map(job -> job.id().toString()).orElse("initial");
        if (jobs.queueCapacity(source.organization()).availableSlots() < 1) {
            return jobs.findJob(source.organization(), key).map(this::view)
                    .orElseThrow(() -> new ApiException(ApiErrorCode.SERVER_BUSY));
        }
        com.fasterxml.jackson.databind.node.ObjectNode payload = mapper.valueToTree(source);
        payload.put("translationRevision", revision);
        var job = jobs.enqueue(source.organization(), JOB, payload, key, priority, MAX_ATTEMPTS);
        return jobs.findJob(source.organization(), key).map(this::view).orElse(new View("QUEUED", job));
    }

    public ObjectStorage.StoredObject open(UUID document, UUID version, int page, Languages languages) {
        var actor = ActorContext.required();
        var source = new Source(actor.organizationId(), actor.userId(), document, version, page, languages);
        requireTranslatable(source);
        var job = jobs.findLatestJob(source.organization(), prefix(source)).filter(value -> "SUCCEEDED".equals(value.status()))
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "此页译文尚未就绪"));
        return objects.get(objectKey(source, job.id(), job.attemptCount()));
    }

    public boolean enabled() {
        return engine.enabled();
    }

    public int pageCount(UUID document, UUID version, Languages languages) {
        var actor = ActorContext.required();
        return pageCount(new Source(actor.organizationId(), actor.userId(), document, version, 1, languages));
    }

    String revision() {
        return revision;
    }

    int pageCount(Source source) {
        var version = requireTranslatable(source);
        Path input = null;
        try {
            input = Files.createTempFile("aird-pdf-page-count-", ".pdf");
            copySource(source, version, input);
            try (var pdf = Loader.loadPDF(input.toFile())) {
                return pdf.getNumberOfPages();
            }
        } catch (RuntimeException error) {
            throw error;
        } catch (Exception error) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "无法读取 PDF 页数");
        } finally {
            if (input != null) FileSystemUtils.deleteRecursively(input.toFile());
        }
    }

    @Override
    public boolean supports(String jobType) {
        return JOB.equals(jobType);
    }

    @Override
    public boolean isRetryable(Exception exception) {
        return exception instanceof ApiException error
                && error.errorCode() == ApiErrorCode.SERVER_BUSY;
    }

    @Override
    public JsonNode handle(JsonNode payload) {
        throw new IllegalStateException("PDF translation requires a worker execution identity");
    }

    @Override
    public JsonNode handle(JsonNode payload, ExecutionContext execution) {
        if (payload.has("translationRevision") && !revision.equals(payload.path("translationRevision").asText())) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "PDF 翻译配置已变更，请重新提交");
        }
        var languages = new Languages(payload.path("sourceLanguage").asText(null),
                payload.path("targetLanguage").asText(null));
        var source = new Source(UUID.fromString(payload.path("organization").asText()),
                UUID.fromString(payload.path("user").asText()),
                payload.path("document").isTextual() ? UUID.fromString(payload.path("document").asText()) : null,
                UUID.fromString(payload.path("version").asText()), payload.path("page").asInt(),
                languages);
        if (!source.organization().equals(execution.organizationId())) throw new IllegalArgumentException("Organization mismatch");
        var version = requireTranslatable(source);
        jobs.checkExecution(execution, false);
        try {
            return translate(source, version, execution);
        } catch (ApiException error) {
            throw error;
        } catch (Exception error) {
            throw new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "PDF 页面翻译失败");
        }
    }

    private JsonNode translate(Source source, KnowledgeRepository.VersionRow version, ExecutionContext execution) throws Exception {
        var directory = Files.createTempDirectory("aird-pdf-translation-");
        try {
            long readStarted = System.nanoTime();
            var original = directory.resolve("original.pdf");
            String fingerprint = copySource(source, version, original);
            long prepareStarted = System.nanoTime();
            var input = directory.resolve("source.pdf");
            String textSource = "PDF_TEXT";
            var attempt = new MineruPdfOcrLayer.Attempt();
            MineruPdfOcrLayer.PageLayout layout = null;
            long layoutCacheMs = 0;
            try (var pdf = Loader.loadPDF(original.toFile()); var single = new PDDocument()) {
                if (source.page() > pdf.getNumberOfPages()) throw new ApiException(ApiErrorCode.BAD_REQUEST, "原文页码超出范围");
                if (source.document() != null && source.page() == 1) com.jsd.aird.kb.infrastructure.OpenAccessReadingPdf.removeNotice(pdf);
                var sourcePage = pdf.getPage(source.page() - 1);
                var imported = single.importPage(sourcePage);
                imported.setResources(sourcePage.getResources());
                imported.setAnnotations(java.util.List.of());
                boolean needsOcr = MineruPdfOcrLayer.needsOcr(single);
                if (!needsOcr && MineruPdfOcrLayer.hasHiddenOcr(single)) textSource = "EMBEDDED_OCR";
                if (needsOcr) MineruPdfOcrLayer.normalize(single, attempt);
                boolean reuseLayout = !attempt.normalized && engine.reuseLayout() && MineruPdfOcrLayer.supportedGeometry(single);
                long cacheStarted = System.nanoTime();
                var cached = source.document() != null && !attempt.normalized && (needsOcr || reuseLayout)
                        ? ocr.cachedPage(source.organization(), version, fingerprint, source.page(), directory) : null;
                if (reuseLayout) {
                    layout = ocr.layout(cached, single);
                    layoutCacheMs = java.time.Duration.ofNanos(System.nanoTime() - cacheStarted).toMillis();
                }
                if (needsOcr) {
                    if (ocr.restore(cached, single, attempt)) {
                        textSource = "MINERU_ARCHIVE";
                    } else {
                        requireTranslatable(source);
                        jobs.checkExecution(execution, false);
                        boolean prepared = source.document() == null
                                ? onDemandOcr.prepareUpload(source.organization(), source.user(), single, directory, attempt)
                                : onDemandOcr.prepare(source.organization(), source.user(), version.id(), fingerprint,
                                        source.page(), single, directory, attempt);
                        if (!prepared) {
                            throw new ApiException(ApiErrorCode.BAD_REQUEST, "第 " + source.page()
                                    + " 页 OCR 文字层不可用，归档 " + attempt.archive + "，按需识别 " + attempt.demand);
                        }
                        textSource = "MINERU_ON_DEMAND";
                    }
                    if (attempt.reflow) {
                        textSource += "_REFLOW";
                        layout = null;
                    }
                }
                single.save(input.toFile());
            }
            Files.delete(original);
            boolean scan = !"PDF_TEXT".equals(textSource);
            if (scan) {
                try (var searchable = Loader.loadPDF(input.toFile())) {
                    if (searchable.getNumberOfPages() != 1 || new PDFTextStripper().getText(searchable).isBlank()) {
                        throw new ApiException(ApiErrorCode.BAD_REQUEST, "此页 OCR 文字层不可读取");
                    }
                }
            }
            requireTranslatable(source);
            jobs.checkExecution(execution, false);
            long engineStarted = System.nanoTime();
            var result = engine.translateWithLayout(directory, input, source.sourceLanguage(), source.targetLanguage(),
                    scan && !attempt.reflow, layout);
            long outputStarted = System.nanoTime();
            var output = result.pdf();
            long size = Files.size(output);
            if (size > MAX_OUTPUT_BYTES) throw new ApiException(ApiErrorCode.PAYLOAD_TOO_LARGE);
            try (var pdf = Loader.loadPDF(output.toFile())) {
                if (pdf.getNumberOfPages() != 1) throw new IOException("Expected one translated page");
            }
            requireTranslatable(source);
            jobs.checkExecution(execution, false);
            try (var data = Files.newInputStream(output)) {
                objects.put(objectKey(source, execution.jobId(), execution.attempt()), data, size, PDF);
            }
            var summary = mapper.createObjectNode().put("sourcePage", source.page()).put("textSource", textSource)
                    .put("ocrNormalized", attempt.normalized).put("ocrReflow", attempt.reflow)
                    .put("layoutSource", result.rpcHits() > 0 ? "MINERU_ARCHIVE" : "BABELDOC_LOCAL")
                    .put("layoutRpcHits", result.rpcHits()).put("layoutCacheMs", layoutCacheMs)
                    .put("engineMs", result.engineMs());
            if (result.layoutMs() != null) summary.put("layoutMs", result.layoutMs());
            if (result.modelUsage() != null) summary.set("modelUsage", result.modelUsage());
            if (result.timing() != null) summary.set("engineTiming", result.timing());
            summary.putObject("workerTiming")
                    .put("sourceReadMs", java.time.Duration.ofNanos(prepareStarted - readStarted).toMillis())
                    .put("pagePreparationMs", java.time.Duration.ofNanos(engineStarted - prepareStarted).toMillis())
                    .put("resultValidationAndStoreMs", java.time.Duration.ofNanos(System.nanoTime() - outputStarted).toMillis());
            if (attempt.reflow) summary.put("ocrReflowReason",
                    textSource.startsWith("MINERU_ARCHIVE") ? attempt.archive : attempt.demand);
            return summary;
        } finally {
            FileSystemUtils.deleteRecursively(directory.toFile());
        }
    }

    private String copySource(Source source, KnowledgeRepository.VersionRow version, Path destination) throws Exception {
        var digest = MessageDigest.getInstance("SHA-256");
        try (var file = files.open(source.organization(), version.fileObjectId());
             var target = Files.newOutputStream(destination)) {
            BoundedStreams.copy(file.stream(), target, MAX_SOURCE_BYTES, digest);
        }
        return HexFormat.of().formatHex(digest.digest());
    }

    KnowledgeRepository.VersionRow requireTranslatable(Source source) {
        var version = sourceVersion(source);
        if (!version.translatable()) {
            throw new ApiException(ApiErrorCode.OPERATION_FORBIDDEN, "此文件没有可用于 AI 翻译的 PDF 版本");
        }
        return version.version();
    }

    private TranslationSource sourceVersion(Source source) {
        if (source.page() < 1) throw new ApiException(ApiErrorCode.BAD_REQUEST, "原文页码无效");
        if (source.document() == null) {
            var version = uploads.version(source.organization(), source.user(), source.version());
            return new TranslationSource(version, PDF.equalsIgnoreCase(version.contentType()) && version.size() <= MAX_SOURCE_BYTES);
        }
        var document = knowledge.findDocument(source.organization(), source.document())
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件不存在"));
        if (!authorization.check(new PermissionCheck(source.organization(), source.user(), "knowledge.view",
                "KNOWLEDGE", source.document(), "READ")).allowed()) throw new ApiException(ApiErrorCode.OPERATION_FORBIDDEN);
        var version = knowledge.findVersion(source.organization(), source.version())
                .filter(candidate -> source.document().equals(candidate.documentId()))
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "知识文件版本不存在"));
        boolean allowed = PDF.equalsIgnoreCase(version.contentType()) && version.size() <= MAX_SOURCE_BYTES
                && "ACTIVE".equals(document.lifecycleStatus()) && "APPROVED".equals(document.aiStatus());
        return new TranslationSource(version, allowed);
    }

    private String prefix(Source source) {
        return documentPrefix(source) + source.page() + ":";
    }

    int countCachedPages(Source source) {
        return jobs.countSucceededJobs(source.organization(), JOB, documentPrefix(source));
    }

    private String documentPrefix(Source source) {
        if (source.document() == null) {
            return "upload-pdf-translation:" + revision + ":" + source.user() + ":" + source.version()
                    + ":" + source.sourceLanguage() + ":" + source.targetLanguage() + ":";
        }
        // Keep the original namespace for existing English-to-Chinese jobs and files.
        var pair = Languages.DEFAULT.sourceLanguage().equals(source.sourceLanguage())
                && Languages.DEFAULT.targetLanguage().equals(source.targetLanguage())
                ? "" : source.sourceLanguage() + ":" + source.targetLanguage() + ":";
        return "kb-pdf-translation:" + revision + ":" + pair + source.document() + ":" + source.version() + ":";
    }

    private static String objectKey(Source source, UUID job, int attempt) {
        return "knowledge-translations/" + source.organization() + "/" + source.version() + "/" + job + "-" + attempt + ".pdf";
    }

    private static boolean retryableStatus(String status) {
        return "FAILED".equals(status) || "CANCELLED".equals(status);
    }

    private View view(OpsAsyncFacade.AsyncJobView job) {
        return switch (job.status()) {
            case "SUCCEEDED" -> new View("TRANSLATED", job.id());
            case "FAILED", "CANCELLED" -> new View("FAILED", job.id());
            case "RUNNING" -> new View("TRANSLATING", job.id());
            default -> new View("QUEUED", job.id());
        };
    }

    public record View(String status, UUID jobId) { }
    public record Languages(String sourceLanguage, String targetLanguage) {
        // PDFMathTranslate-next 2.10.2 GUI language catalog.
        private static final Set<String> SUPPORTED = Set.of(
                "en", "zh-CN", "zh-HK", "zh-TW", "ja", "ko", "pl", "ru", "es", "pt", "pt-BR", "fr",
                "ms", "id", "tk", "tl", "vi", "kk", "de", "nl", "ga", "it", "el", "sv",
                "da", "no", "is", "fi", "uk", "cs", "ro", "hu", "sk", "hr", "et", "lv",
                "lt", "be", "mk", "sq", "sr", "sl", "ca", "bg", "mt", "sw", "am", "om",
                "ti", "ht", "la", "lo", "ml", "gu", "th", "my", "ta", "te", "or", "hy",
                "mn", "ka", "km", "bs", "lb", "rm", "tr", "si", "uz", "ky", "tg", "ab",
                "aa", "af", "ak", "an", "av", "ee", "ay", "oj", "oc", "os", "pi", "ba",
                "eu", "br", "ch", "ce", "cv", "tn", "nr", "ng", "fo", "fj", "fy", "lg",
                "kg", "kl", "cu", "gn", "ia", "hz", "ki", "rn", "rw", "gl", "kr", "kw",
                "kv", "xh", "co", "cr", "qu", "ku", "kj", "li", "ln", "gv", "mg", "mh",
                "mi", "nv", "na", "ny", "nn", "sc", "se", "sm", "sg", "sn", "eo", "gd",
                "so", "st", "tt", "ty", "to", "tw", "wa", "cy", "ve", "vo", "ie", "ho",
                "ig", "io", "iu", "ik", "ii", "yo", "za", "ts", "zu");
        public static final Languages DEFAULT = new Languages("en", "zh-CN");

        public Languages {
            if (sourceLanguage == null) sourceLanguage = "en";
            if (targetLanguage == null) targetLanguage = "zh-CN";
            if (!SUPPORTED.contains(sourceLanguage) || !SUPPORTED.contains(targetLanguage)) {
                throw new ApiException(ApiErrorCode.BAD_REQUEST, "不支持所选翻译语言");
            }
            if (sourceLanguage.equals(targetLanguage)) {
                throw new ApiException(ApiErrorCode.BAD_REQUEST, "源语言和目标语言必须不同");
            }
        }
    }
    record Source(UUID organization, UUID user, UUID document, UUID version, int page,
            String sourceLanguage, String targetLanguage) {
        Source(UUID organization, UUID user, UUID document, UUID version, int page, Languages languages) {
            this(organization, user, document, version, page, languages.sourceLanguage(), languages.targetLanguage());
        }
    }
    private record TranslationSource(KnowledgeRepository.VersionRow version, boolean translatable) { }
}
