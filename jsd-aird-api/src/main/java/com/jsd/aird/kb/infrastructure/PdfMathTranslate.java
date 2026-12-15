package com.jsd.aird.kb.infrastructure;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.resource.IsolatedProcessRunner;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.core.io.ClassPathResource;

@Component
public class PdfMathTranslate {
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(PdfMathTranslate.class);
    private final IsolatedProcessRunner processes;
    private final String executable;
    private final String baseUrl;
    private final String model;
    private final String key;
    private final String cacheDirectory;
    private final Duration timeout;
    private final ObjectMapper mapper;
    private final String layoutPython;
    private final boolean layoutCache;
    private final boolean disableThinking;
    private final int modelWorkers;

    public PdfMathTranslate(IsolatedProcessRunner processes, ObjectMapper mapper,
            @Value("${JSD_PDF_TRANSLATION_EXECUTABLE:}") String executable,
            @Value("${JSD_PDF_TRANSLATION_BASE_URL:}") String baseUrl,
            @Value("${JSD_PDF_TRANSLATION_MODEL:}") String model,
            @Value("${JSD_PDF_TRANSLATION_API_KEY:}") String key,
            @Value("${JSD_PDF_TRANSLATION_CACHE_DIR:}") String cacheDirectory,
            @Value("${JSD_PDF_TRANSLATION_LAYOUT_PYTHON:}") String layoutPython,
            @Value("${JSD_PDF_TRANSLATION_LAYOUT_CACHE:false}") boolean layoutCache,
            @Value("${JSD_PDF_TRANSLATION_DISABLE_THINKING:false}") boolean disableThinking,
            @Value("${JSD_PDF_TRANSLATION_MODEL_WORKERS:2}") int modelWorkers,
            @Value("${app.knowledge.pdf-translation.timeout:10m}") Duration timeout) {
        this.processes = processes;
        this.executable = executable;
        this.baseUrl = baseUrl;
        this.model = model;
        this.key = key;
        this.cacheDirectory = cacheDirectory;
        this.timeout = timeout;
        this.mapper = mapper;
        this.layoutPython = layoutPython;
        this.layoutCache = layoutCache;
        if (modelWorkers < 1 || modelWorkers > 4) throw new IllegalArgumentException("PDF translation workers must be 1..4");
        if (disableThinking && layoutPython.isBlank()) throw new IllegalArgumentException("Disabling PDF translation thinking requires the Python launcher");
        this.disableThinking = disableThinking;
        this.modelWorkers = modelWorkers;
    }

    public String cacheIdentity() {
        return model + "\n" + baseUrl + "\n" + disableThinking;
    }

    public boolean enabled() {
        return !executable.isBlank() && !baseUrl.isBlank() && !model.isBlank()
                && !key.isBlank() && !cacheDirectory.isBlank();
    }

    public Path translate(Path directory, Path input, String sourceLanguage, String targetLanguage) throws IOException {
        return translate(directory, input, sourceLanguage, targetLanguage, false);
    }

    public Path translate(Path directory, Path input, String sourceLanguage, String targetLanguage, boolean scan) throws IOException {
        return translateWithLayout(directory, input, sourceLanguage, targetLanguage, scan, null).pdf();
    }

    public boolean measuresLayout() {
        return !layoutPython.isBlank();
    }

    public boolean reuseLayout() {
        return measuresLayout() && layoutCache;
    }

    public Result translateWithLayout(Path directory, Path input, String sourceLanguage, String targetLanguage,
            boolean scan, MineruPdfOcrLayer.PageLayout layout) throws IOException {
        if (!enabled()) throw new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "PDF 翻译服务尚未配置");
        Path cache = Files.createDirectories(Path.of(cacheDirectory).toAbsolutePath());
        Path output = Files.createDirectory(directory.resolve("output"));
        // BabelDOC selects its Korean output fonts from the KR region subtag.
        String outputLanguage = "ko".equals(targetLanguage) ? "ko-KR" : targetLanguage;
        var environment = new HashMap<>(Map.of("PDF2ZH_OPENAI_API_KEY", key, "HOME", cache.toString(),
                "USERPROFILE", cache.toString(), "XDG_CACHE_HOME", cache.toString(), "PYTHONDONTWRITEBYTECODE", "1"));
        var command = new ArrayList<String>();
        if (measuresLayout()) {
            environment.put("AIRD_PDF_PROBE_CACHE", cache.resolve("provider-probes").toString());
            if (disableThinking) environment.put("AIRD_PDF_ENABLE_THINKING", "false");
            var launcher = directory.resolve("mineru_layout.py");
            try (var resource = new ClassPathResource("pdf-translation/mineru_layout.py").getInputStream()) {
                Files.copy(resource, launcher);
            }
            command.addAll(List.of(layoutPython, launcher.toString()));
            if (layout != null) {
                var layoutJson = directory.resolve("layout.json");
                mapper.writeValue(layoutJson.toFile(), layout);
                environment.put("AIRD_PDF_LAYOUT_JSON", layoutJson.toString());
            }
        } else {
            command.add(executable);
        }
        command.addAll(List.of("--openai", "--openai-base-url", baseUrl,
                "--openai-model", model, "--lang-in", sourceLanguage, "--lang-out", outputLanguage,
                "--pages", "1", "--only-include-translated-page", "--no-dual",
                "--watermark-output-mode", "no_watermark", "--no-auto-extract-glossary",
                "--ignore-cache", "--qps", "2", "--pool-max-workers", Integer.toString(modelWorkers),
                "--output", output.toString()));
        if (scan) command.add("--ocr-workaround");
        command.add(input.toString());
        long started = System.nanoTime();
        var process = processes.runWithDiagnostics(command, directory, timeout.toMillis(), environment);
        long engineMs = Duration.ofNanos(System.nanoTime() - started).toMillis();
        var usage = modelUsage(directory);
        var phases = engineTiming(directory, engineMs, usage);
        List<Path> files;
        try (var entries = Files.list(output)) {
            files = entries.filter(path -> Files.isRegularFile(path, java.nio.file.LinkOption.NOFOLLOW_LINKS)).toList();
        }
        var pdfs = files.stream().filter(path -> path.getFileName().toString().endsWith(".mono.pdf")).toList();
        if (process.exitCode() != 0 || pdfs.size() != 1) {
            var names = files.stream().limit(10)
                    .map(path -> path.getFileName().toString())
                    .map(name -> name.matches("source[.a-zA-Z0-9_-]{0,100}") ? name : "<unexpected-name>")
                    .toList();
            log.warn("PDF translation artifact failure: exitCode={} elapsedMs={} files={} monoMatches={} names={} engineDiagnostic={} modelUsage={}",
                    process.exitCode(), engineMs, files.size(), pdfs.size(), names, diagnostic(process.outputTail()), usage);
            process.requireSuccess();
            throw new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "翻译引擎未生成译文 PDF");
        }
        int hits = 0;
        if (layout != null) {
            hits = Integer.parseInt(Files.readString(directory.resolve("layout-rpc-hits.txt")).strip());
            if (hits != 1) throw new IOException("Expected one cached layout RPC hit");
        }
        Long layoutMs = null;
        if (measuresLayout()) {
            double seconds = 0;
            int pages = 0;
            for (var line : Files.readAllLines(directory.resolve("layout-timings.jsonl"))) {
                var timing = mapper.readTree(line);
                seconds += timing.path("seconds").asDouble();
                pages += timing.path("pages").asInt();
            }
            if (pages != 1) throw new IOException("Expected one layout result");
            layoutMs = Math.round(seconds * 1000);
        }
        return new Result(pdfs.getFirst(), hits, layoutMs, engineMs, usage, phases);
    }

    private com.fasterxml.jackson.databind.node.ObjectNode engineTiming(Path directory, long engineMs, JsonNode usage) {
        Path path = directory.resolve("engine-phases.jsonl");
        if (!Files.isRegularFile(path)) return null;
        var summary = mapper.createObjectNode();
        var phases = summary.putArray("phases");
        int probeHits = 0;
        int probes = 0;
        try (var reader = Files.newBufferedReader(path)) {
            for (String line; (line = reader.readLine()) != null;) {
                var row = (com.fasterxml.jackson.databind.node.ObjectNode) mapper.readTree(line);
                row.put("ms", row.path("endMs").asLong() - row.path("startMs").asLong());
                phases.add(row);
                if ("providerProbe".equals(row.path("phase").asText())) {
                    probes++;
                    if (row.path("cacheHit").asBoolean()) probeHits++;
                }
            }
        } catch (IOException error) {
            log.warn("PDF translation phase metrics could not be read");
            return null;
        }
        summary.put("probes", probes).put("probeCacheHits", probeHits);
        if (usage != null && usage.has("requestUnionMs")) {
            summary.put("outsideModelRequestsMs", Math.max(0, engineMs - usage.path("requestUnionMs").asLong()));
        }
        return summary;
    }

    private com.fasterxml.jackson.databind.node.ObjectNode modelUsage(Path directory) {
        Path path = directory.resolve("model-requests.jsonl");
        if (!Files.isRegularFile(path)) return null;
        var summary = mapper.createObjectNode();
        int requests = 0, failures = 0, reported = 0, reasoningReported = 0;
        long millis = 0, nonReasoning = 0;
        var intervals = new ArrayList<JsonNode>();
        try (var rows = Files.newBufferedReader(path)) {
            for (String line; (line = rows.readLine()) != null;) {
                var row = mapper.readTree(line);
                requests++;
                millis += row.path("ms").asLong();
                int status = row.path("status").asInt();
                if (status < 200 || status >= 300) failures++;
                if (row.has("total_tokens")) reported++;
                if (row.has("reasoning_tokens") && row.has("completion_tokens")
                        && row.path("completion_tokens").asLong() >= row.path("reasoning_tokens").asLong()) {
                    reasoningReported++;
                    nonReasoning += row.path("completion_tokens").asLong() - row.path("reasoning_tokens").asLong();
                }
                if (row.has("startMs") && row.has("endMs")) intervals.add(row);
                for (String field : List.of("prompt_tokens", "completion_tokens", "total_tokens", "cached_tokens", "reasoning_tokens")) {
                    if (row.has(field)) summary.put(field, summary.path(field).asLong() + row.path(field).asLong());
                }
            }
        } catch (IOException error) {
            log.warn("PDF translation model metrics could not be read");
            return null;
        }
        summary.put("requests", requests).put("failedRequests", failures)
                .put("requestsWithTotalTokens", reported).put("requestMsSum", millis)
                .put("requestsWithReasoningBreakdown", reasoningReported);
        if (reasoningReported > 0) summary.put("nonReasoningCompletionTokens", nonReasoning);
        if (!intervals.isEmpty()) {
            intervals.sort(Comparator.comparingLong(row -> row.path("startMs").asLong()));
            long covered = 0;
            long end = 0;
            var timeline = summary.putArray("requestTimeline");
            for (var row : intervals) {
                long start = row.path("startMs").asLong();
                long finished = row.path("endMs").asLong();
                covered += Math.max(0, finished - Math.max(start, end));
                end = Math.max(end, finished);
                timeline.add(row);
            }
            summary.put("requestUnionMs", covered);
        }
        return summary;
    }

    static List<String> diagnostic(String tail) {
        String output = tail.toLowerCase(java.util.Locale.ROOT);
        var categories = new ArrayList<String>();
        if (output.contains("authenticationerror") || output.contains("invalid_api_key")) categories.add("AUTHENTICATION");
        if (output.contains("ratelimiterror") || output.contains("insufficient_quota")) categories.add("RATE_LIMIT_OR_QUOTA");
        if (output.contains("model_not_found")) categories.add("MODEL_NOT_FOUND");
        if (output.contains("badrequesterror")) categories.add("PROVIDER_BAD_REQUEST");
        if (output.contains("apiconnectionerror") || output.contains("apitimeouterror")) categories.add("PROVIDER_CONNECTION");
        if (output.contains("no translatable") || output.contains("no paragraphs")) categories.add("NO_TRANSLATABLE_TEXT");
        if (output.contains("scannedpdferror") || output.contains("scanned pdf")) categories.add("SCANNED_PDF");
        if (output.contains("permissionerror")) categories.add("PERMISSION_ERROR");
        if (output.contains("filenotfounderror")) categories.add("FILE_NOT_FOUND");
        if (output.contains("traceback") && categories.isEmpty()) categories.add("UNCLASSIFIED_EXCEPTION");
        if (categories.isEmpty()) categories.add(tail.isBlank() ? "EMPTY_OUTPUT" : "UNCLASSIFIED_OUTPUT");
        return categories;
    }

    public record Result(Path pdf, int rpcHits, Long layoutMs, long engineMs,
                         com.fasterxml.jackson.databind.node.ObjectNode modelUsage,
                         com.fasterxml.jackson.databind.node.ObjectNode timing) {
        public Result(Path pdf, int rpcHits, Long layoutMs, long engineMs) {
            this(pdf, rpcHits, layoutMs, engineMs, null, null);
        }
    }
}
