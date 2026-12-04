package com.jsd.aird.kb.infrastructure;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.resource.IsolatedProcessRunner;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.core.io.ClassPathResource;

@Component
public class PdfMathTranslate {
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

    public PdfMathTranslate(IsolatedProcessRunner processes, ObjectMapper mapper,
            @Value("${JSD_PDF_TRANSLATION_EXECUTABLE:}") String executable,
            @Value("${JSD_PDF_TRANSLATION_BASE_URL:}") String baseUrl,
            @Value("${JSD_PDF_TRANSLATION_MODEL:}") String model,
            @Value("${JSD_PDF_TRANSLATION_API_KEY:}") String key,
            @Value("${JSD_PDF_TRANSLATION_CACHE_DIR:}") String cacheDirectory,
            @Value("${JSD_PDF_TRANSLATION_LAYOUT_PYTHON:}") String layoutPython,
            @Value("${JSD_PDF_TRANSLATION_LAYOUT_CACHE:false}") boolean layoutCache,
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
                "--ignore-cache", "--qps", "2", "--pool-max-workers", "2",
                "--output", output.toString()));
        if (scan) command.add("--ocr-workaround");
        command.add(input.toString());
        long started = System.nanoTime();
        processes.run(command, directory, timeout.toMillis(), environment);
        long engineMs = Duration.ofNanos(System.nanoTime() - started).toMillis();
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
        try (var files = Files.list(output)) {
            var pdfs = files.filter(path -> path.getFileName().toString().endsWith(".mono.pdf"))
                    .filter(path -> Files.isRegularFile(path, java.nio.file.LinkOption.NOFOLLOW_LINKS)).toList();
            if (pdfs.size() == 1) return new Result(pdfs.getFirst(), hits, layoutMs, engineMs);
        }
        throw new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "翻译引擎未生成译文 PDF");
    }

    public record Result(Path pdf, int rpcHits, Long layoutMs, long engineMs) {}
}
