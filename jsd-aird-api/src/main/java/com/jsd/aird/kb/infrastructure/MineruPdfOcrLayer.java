package com.jsd.aird.kb.infrastructure;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.kb.application.port.KnowledgeRepository.VersionRow;
import com.jsd.aird.ops.api.FileStorageFacade;
import com.jsd.aird.shared.resource.BoundedStreams;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class MineruPdfOcrLayer {
    private static final long MAX_ARCHIVE_BYTES = 256L * 1024 * 1024;
    private static final Set<String> TEXT_BLOCKS = Set.of("text", "title", "doc_title", "paragraph_title",
            "ref_text", "image_caption", "image_footnote", "table_caption", "table_footnote",
            "chart_caption", "chart_footnote");
    private static final Set<String> CONTAINERS = Set.of("list", "index", "image", "table", "chart");
    private final FileStorageFacade files;
    private final ObjectMapper mapper;
    private final MineruDocumentAdapter adapter;
    private final List<Path> fonts;

    public MineruPdfOcrLayer(FileStorageFacade files, ObjectMapper mapper,
            @Value("${JSD_PDF_TRANSLATION_OCR_FONT:}") String fontPath) {
        this.files = files;
        this.mapper = mapper;
        this.adapter = new MineruDocumentAdapter(mapper);
        var paths = new java.util.LinkedHashSet<Path>();
        for (var path : fontPath.split("[;,]")) if (!path.isBlank()) paths.add(Path.of(path.strip()));
        if (!paths.isEmpty()) for (var path : List.of("/usr/share/fonts/google-droid/DroidSansFallback.ttf",
                "/usr/share/fonts/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")) {
            if (Files.isReadable(Path.of(path))) paths.add(Path.of(path));
        }
        this.fonts = List.copyOf(paths);
    }

    // Searchable scans already have OCR. Keep the text but mask the scanned original in the translator.
    public static boolean hasHiddenOcr(PDDocument single) throws IOException {
        var resources = single.getPage(0).getResources();
        if (resources == null) return false;
        for (var name : resources.getXObjectNames()) {
            if (!resources.isImageXObject(name)) continue;
            class Visibility extends PDFTextStripper {
                int hidden, visible;
                @Override
                protected void processTextPosition(org.apache.pdfbox.text.TextPosition position) {
                    var mode = getGraphicsState().getTextState().getRenderingMode();
                    if (mode.isFill() || mode.isStroke()) visible++;
                    else hidden++;
                }
            }
            var visibility = new Visibility();
            visibility.getText(single);
            return visibility.hidden > 0 && visibility.hidden > 4L * visibility.visible;
        }
        return false;
    }

    public static boolean needsOcr(PDDocument single) throws IOException {
        String text = new PDFTextStripper().getText(single);
        long letters = text.codePoints().filter(Character::isLetter).limit(32).count();
        if (letters == 32) return false;
        if (letters == 0) return true;
        var resources = single.getPage(0).getResources();
        if (resources != null) {
            for (var name : resources.getXObjectNames()) {
                if (resources.isImageXObject(name)) return true;
            }
        }
        return false;
    }

    public boolean reuse(UUID organizationId, VersionRow version, String pdfSha256, int pageNumber,
            PDDocument single, Path directory) throws IOException {
        return configured() && reuse(cachedPage(organizationId, version, pdfSha256, pageNumber, directory), single);
    }

    public boolean reuse(CachedPage cached, PDDocument single) throws IOException {
        if (!configured() || cached == null) return false;
        PageText text = cached.text();
        return text != null && append(single, text);
    }

    public CachedPage cachedPage(UUID organizationId, VersionRow version, String pdfSha256, int pageNumber,
            Path directory) {
        if (!pdfSha256.equalsIgnoreCase(version.sha256()) || version.parserMetadataJson() == null
                || version.parserVersion() == null || !version.parserVersion().startsWith("mineru-")) return null;
        try {
            var archive = archiveFor(mapper.readTree(version.parserMetadataJson()), pageNumber);
            return archive == null ? null : readArchive(organizationId, archive, directory);
        } catch (Exception error) {
            LoggerFactory.getLogger(getClass()).warn("MinerU cache unreadable: versionId={} page={} reason={}",
                    version.id(), pageNumber, error.getClass().getSimpleName());
            return null;
        }
    }

    boolean configured() {
        return fonts.stream().anyMatch(Files::isReadable);
    }

    boolean append(PDDocument single, PageText pageText) throws IOException {
        return new OcrPageWriter(single, fonts).write(pageText, false) == null;
    }

    public static final class Attempt {
        public String archive = "NOT_TRIED";
        public String demand = "NOT_TRIED";
        public boolean reflow;
        public boolean normalized;
    }

    public boolean restore(CachedPage cached, PDDocument single, Attempt attempt) throws IOException {
        if (cached == null) {
            attempt.archive = "ARCHIVE_UNAVAILABLE";
            return false;
        }
        return apply(single, cached.text(), attempt, true);
    }

    boolean apply(PDDocument single, PageText text, Attempt attempt, boolean archive) throws IOException {
        var writer = text == null ? null : new OcrPageWriter(single, fonts);
        String reason = writer == null ? "NO_PAGE_TEXT" : text.width() == 0 ? "PARSED_TEXT_ONLY" : writer.write(text, false);
        if (reason == null) return true;
        if (archive) attempt.archive = reason;
        else attempt.demand = reason;
        if (!Set.of("DUPLICATE_BOX", "INVALID_TEXT_SCALE", "PAGE_GEOMETRY", "MISSING_BOX", "PARSED_TEXT_ONLY").contains(reason)) return false;
        String failure = writer.write(text, true);
        if (failure != null) {
            if (archive) attempt.archive = failure;
            else attempt.demand = failure;
            return false;
        }
        attempt.reflow = true;
        return true;
    }

    PageText archivedPage(UUID organizationId, ArchivePage archive, Path directory) throws Exception {
        var cached = readArchive(organizationId, archive, directory);
        return cached == null ? null : cached.text();
    }

    private CachedPage readArchive(UUID organizationId, ArchivePage archive, Path directory) throws Exception {
        var zip = Files.createTempFile(directory, "mineru-ocr-", ".zip");
        try {
            try (var file = files.open(organizationId, archive.fileId());
                    var output = Files.newOutputStream(zip)) {
                if (file.size() <= 0 || file.size() > MAX_ARCHIVE_BYTES
                        || !"application/zip".equalsIgnoreCase(file.contentType())) return null;
                if (BoundedStreams.copy(file.stream(), output, MAX_ARCHIVE_BYTES, null) != file.size()) return null;
            }
            var root = adapter.ocrMiddleJson(zip);
            int index = archive.pageIndex();
            var text = readPage(root, index);
            if (text == null) {
                // Use the ingestion adapter for content-list-only archives. Page numbers are local to the part.
                try {
                    var parsed = adapter.parsePrecise(zip, "translation.pdf", archive.fileId());
                    text = parsedText(parsed.blocks(), index + 1);
                } catch (MineruException error) {
                    LoggerFactory.getLogger(getClass()).warn("MinerU text extraction failed for archive={} page={}",
                            archive.fileId(), index + 1);
                }
            }
            return root == null && text == null ? null : new CachedPage(root, index, text);
        } finally {
            Files.deleteIfExists(zip);
        }
    }

    static ArchivePage archiveFor(JsonNode metadata, int pageNumber) {
        if (metadata == null || pageNumber < 1) return null;
        if (!metadata.path("split").asBoolean() && !metadata.path("parts").isArray()) {
            return archivePage(metadata, pageNumber - 1);
        }
        ArchivePage match = null;
        for (var part : metadata.path("parts")) {
            int logicalFirst = part.path("logicalStartPage").asInt(-1);
            if (logicalFirst < 1 || pageNumber < logicalFirst || pageNumber > part.path("logicalEndPage").asInt(-1)) continue;
            int sourceFirst = part.path("sourceStartPage").asInt(-1);
            if (match != null || sourceFirst < 1 || sourceFirst > logicalFirst
                    || pageNumber > part.path("sourceEndPage").asInt(-1)) return null;
            match = archivePage(part, pageNumber - sourceFirst);
            if (match == null) return null;
        }
        return match;
    }

    private static ArchivePage archivePage(JsonNode metadata, int index) {
        try {
            return new ArchivePage(UUID.fromString(metadata.path("resultFileId").asText()), index);
        } catch (IllegalArgumentException error) {
            return null;
        }
    }

    static PageText readPage(JsonNode root, int index) {
        var page = pageData(root, index);
        if (page == null) return null;
        var spans = new ArrayList<TextSpan>();
        readBlocks(page.blocks(), page.normalized() ? 1 : page.width(), page.normalized() ? 1 : page.height(), spans, 0);
        return spans.isEmpty() ? null : new PageText(page.width(), page.height(), List.copyOf(spans));
    }

    public PageLayout layout(CachedPage cached, PDDocument single) {
        if (cached == null || !supportedGeometry(single)) return null;
        var page = pageData(cached.root(), cached.index());
        var crop = single.getPage(0).getCropBox();
        if (page == null || Math.abs(crop.getWidth() - page.width()) > 1
                || Math.abs(crop.getHeight() - page.height()) > 1) return null;
        var boxes = new ArrayList<LayoutBox>();
        if (!readLayout(page.blocks(), page.normalized() ? 1 : page.width(),
                page.normalized() ? 1 : page.height(), boxes, 0)
                || boxes.isEmpty() || boxes.size() > 4096) return null;
        return new PageLayout(crop.getWidth(), crop.getHeight(), List.copyOf(boxes));
    }

    private static boolean readLayout(JsonNode blocks, double width, double height, List<LayoutBox> boxes, int depth) {
        if (depth > 8 || !blocks.isArray()) return false;
        for (var block : blocks) {
            String kind = block.path("type").asText();
            if (Set.of("list", "index", "image", "table", "chart").contains(kind)) {
                var children = block.path("blocks");
                if (!children.isArray() || children.isEmpty()) children = block.path("content");
                if (children.isArray() && !children.isEmpty()) {
                    if (!readLayout(children, width, height, boxes, depth + 1)) return false;
                    continue;
                }
            }
            String type = switch (kind) {
                case "text", "ref_text", "list", "index" -> "plain text";
                case "title", "doc_title", "paragraph_title" -> "title";
                case "image", "image_body", "chart", "chart_body" -> "figure";
                case "image_caption", "image_footnote", "chart_caption", "chart_footnote" -> "figure_caption";
                case "table", "table_body" -> "table";
                case "table_caption", "table_footnote" -> kind;
                case "interline_equation", "equation", "isolated_formula", "display_formula" -> "isolate_formula";
                case "equation_caption", "formula_caption" -> "formula_caption";
                case "header", "footer", "page_number", "page_footnote", "discarded" -> "abandon";
                default -> null;
            };
            var box = block.path("bbox");
            if (type == null || !box.isArray() || box.size() != 4) return false;
            for (var coordinate : box) if (!coordinate.isNumber()) return false;
            double left = box.path(0).asDouble() / width;
            double top = box.path(1).asDouble() / height;
            double right = box.path(2).asDouble() / width;
            double bottom = box.path(3).asDouble() / height;
            if (!(left >= 0 && top >= 0 && right <= 1 && bottom <= 1 && right > left && bottom > top)) return false;
            boxes.add(new LayoutBox(type, List.of(left, top, right, bottom)));
        }
        return true;
    }

    private static PageData pageData(JsonNode root, int index) {
        if (root == null) return null;
        boolean modern = "docvortex.middle".equals(root.path("schema").asText())
                && "2.0".equals(root.path("schema_version").asText());
        var page = uniquePage(root.path(modern ? "pages" : "pdf_info"), index);
        if (page == null) return null;
        var size = modern ? uniquePage(root.path("extensions").path("docvortex_layout").path("pages"), index)
                : page.path("page_size");
        if (size == null) return null;
        double width = (modern ? size.path("width_pt") : size.path(0)).asDouble(0);
        double height = (modern ? size.path("height_pt") : size.path(1)).asDouble(0);
        if (!Double.isFinite(width) || !Double.isFinite(height) || width <= 0 || height <= 0) return null;
        // Legacy para_blocks can merge continuation lines from the next physical page.
        var blocks = modern ? page.path("blocks") : page.path("preproc_blocks");
        if (!modern && (!blocks.isArray() || blocks.isEmpty())) blocks = page.path("para_blocks");
        return new PageData(width, height, modern, blocks);
    }

    private static JsonNode uniquePage(JsonNode pages, int index) {
        JsonNode match = null;
        for (var page : pages) {
            if (!page.path("page_idx").isIntegralNumber() || page.path("page_idx").asInt() != index) continue;
            if (match != null) return null;
            match = page;
        }
        return match;
    }

    private static void readBlocks(JsonNode blocks, double width, double height, List<TextSpan> spans, int depth) {
        if (depth > 8 || !blocks.isArray()) return;
        for (var block : blocks) {
            String type = block.path("type").asText();
            if (CONTAINERS.contains(type)) {
                readBlocks(block.path("blocks"), width, height, spans, depth + 1);
                readBlocks(block.path("content"), width, height, spans, depth + 1);
            } else if (TEXT_BLOCKS.contains(type)) {
                if (block.path("lines").isEmpty()) {
                    var value = block.path("text").isTextual() ? block.path("text") : block.path("content");
                    if (value.isTextual()) {
                        String raw = value.asText().replaceAll("[\\p{Cc}\\p{Cf}]+", " ").strip();
                        if (!raw.isBlank()) spans.add(new TextSpan(raw, 0, 0, 0, 0));
                    }
                }
                for (var line : block.path("lines")) {
                    for (var span : line.path("spans")) {
                        if (!"text".equals(span.path("type").asText()) || !span.path("content").isTextual()) continue;
                        String text = span.path("content").asText().replaceAll("[\\p{Cc}\\p{Cf}]+", " ").strip();
                        var box = span.path("bbox");
                        if (text.isBlank()) continue;
                        if (text.length() > 4000 || box.size() != 4 || !box.isArray()) {
                            spans.add(new TextSpan(text, 0, 0, 0, 0));
                            continue;
                        }
                        double left = box.path(0).asDouble(-1) / width;
                        double top = box.path(1).asDouble(-1) / height;
                        double right = box.path(2).asDouble(-1) / width;
                        double bottom = box.path(3).asDouble(-1) / height;
                        if (left >= 0 && top >= 0 && right <= 1 && bottom <= 1 && right > left && bottom > top) {
                            spans.add(new TextSpan(text, left, top, right, bottom));
                        } else {
                            spans.add(new TextSpan(text, 0, 0, 0, 0));
                        }
                    }
                }
            }
        }
    }

    public static boolean supportedGeometry(PDDocument single) {
        var page = single.getPage(0);
        var crop = page.getCropBox();
        var media = page.getMediaBox();
        // Historical results do not record which PDF box the provider rendered.
        return page.getRotation() == 0 && crop.getLowerLeftX() == media.getLowerLeftX()
                && crop.getLowerLeftY() == media.getLowerLeftY()
                && crop.getWidth() == media.getWidth() && crop.getHeight() == media.getHeight()
                && page.getUserUnit() == 1;
    }

    static boolean append(PDDocument single, PageText text, Path fontPath) throws IOException {
        return new OcrPageWriter(single, List.of(fontPath)).write(text, false) == null;
    }

    record ArchivePage(UUID fileId, int pageIndex) { }
    static PageText parsedText(List<com.jsd.aird.kb.api.DocumentParser.TextBlock> blocks, int page) {
        var spans = new ArrayList<TextSpan>();
        for (var block : blocks) {
            if (block.pageNo() == null || block.pageNo() != page || block.content() == null) continue;
            for (var line : block.content().split("\\R")) {
                String value = line.replaceAll("[\\p{Cc}\\p{Cf}]+", " ").strip();
                if (!value.isEmpty()) spans.add(new TextSpan(value, 0, 0, 0, 0));
            }
        }
        return spans.isEmpty() ? null : new PageText(0, 0, List.copyOf(spans));
    }

    public record CachedPage(JsonNode root, int index, PageText text) {
        public CachedPage(JsonNode root, int index) {
            this(root, index, readPage(root, index));
        }
    }
    public record PageLayout(double width, double height, List<LayoutBox> boxes) { }
    public record LayoutBox(String type, List<Double> xyxy) { }
    private record PageData(double width, double height, boolean normalized, JsonNode blocks) { }
    record PageText(double width, double height, List<TextSpan> spans) { }
    record TextSpan(String text, double left, double top, double right, double bottom) { }
    public static void normalize(PDDocument pdf, Attempt attempt) throws IOException {
        if (supportedGeometry(pdf)) return;
        var page = pdf.getPage(0);
        var crop = page.getCropBox();
        boolean sideways = page.getRotation() % 180 != 0;
        float width = (sideways ? crop.getHeight() : crop.getWidth()) * page.getUserUnit();
        float height = (sideways ? crop.getWidth() : crop.getHeight()) * page.getUserUnit();
        if (!(width > 0 && height > 0 && width <= 14400 && height <= 14400)) {
            throw new com.jsd.aird.shared.error.ApiException(com.jsd.aird.shared.error.ApiErrorCode.BAD_REQUEST,
                    "OCR 页面尺寸超出范围");
        }
        float scale = Math.min(2 * page.getUserUnit(), 4096f / Math.max(crop.getWidth(),crop.getHeight()));
        var image = new org.apache.pdfbox.rendering.PDFRenderer(pdf).renderImage(0, scale);
        var flat = new org.apache.pdfbox.pdmodel.PDPage(new org.apache.pdfbox.pdmodel.common.PDRectangle(width,height));
        pdf.addPage(flat);
        try (var content = new org.apache.pdfbox.pdmodel.PDPageContentStream(pdf, flat)) {
            content.drawImage(org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory.createFromImage(pdf,image),
                    0, 0, width, height);
        }
        pdf.removePage(0);
        attempt.normalized = true;
    }

}
