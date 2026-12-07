package com.jsd.aird.kb.infrastructure;

import java.awt.Color;
import java.awt.Font;
import java.awt.RenderingHints;
import java.awt.font.LineBreakMeasurer;
import java.awt.font.TextAttribute;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.text.AttributedString;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.function.IntConsumer;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;
import javax.imageio.ImageIO;

import org.apache.pdfbox.io.IOUtils;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory;

import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.kb.api.DocumentParser.ParseContext;
import com.jsd.aird.kb.api.OcrMode;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.kb.application.port.KnowledgeGovernanceRepository.SourceNodeView;
import com.jsd.aird.kb.application.port.KnowledgeRepository.VersionRow;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.resource.IsolatedProcessRunner;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class KnowledgeMediaTranslation {
    private static final long MAX_FRAME_PIXELS = 40_000_000;
    private final KnowledgeTranslationModel model;
    private final MineruPdfOcrLayer archive;
    private final MineruImageDocumentParser mineru;
    private final IsolatedProcessRunner processes;
    private final String ffmpeg;

    public KnowledgeMediaTranslation(KnowledgeTranslationModel model, MineruPdfOcrLayer archive,
            MineruImageDocumentParser mineru, IsolatedProcessRunner processes,
            @Value("${JSD_DOCUMENT_TRANSLATION_FFMPEG:ffmpeg}") String ffmpeg) {
        this.model = model;
        this.archive = archive;
        this.mineru = mineru;
        this.processes = processes;
        this.ffmpeg = ffmpeg;
    }

    public ImageResult image(Path source, UUID organization, UUID actor, VersionRow version, String fingerprint,
            List<SourceNodeView> storedNodes, Languages languages, IntConsumer progress) throws IOException {
        var directory = source.getParent();
        try (var stream = ImageIO.createImageInputStream(source.toFile())) {
            var readers = ImageIO.getImageReaders(stream);
            if (readers.hasNext()) {
                var reader = readers.next();
                try {
                    reader.setInput(stream);
                    int count = reader.getNumImages(true);
                    if (count < 1) throw unprocessable("图片没有可读取的画面");
                    if (count == 1) {
                        var raster = readSingleFrame(source, reader);
                        return singleImage(directory, raster, organization, actor, version, fingerprint, storedNodes, languages, progress);
                    }
                    var output = directory.resolve("translated.zip");
                    int reused = 0;
                    int recognized = 0;
                    try (var zip = new ZipOutputStream(Files.newOutputStream(output))) {
                        for (int i = 0; i < count; i++) {
                            var raster = readFrame(reader, i);
                            var regions = i == 0 && !"gif".equalsIgnoreCase(reader.getFormatName())
                                    ? cachedRegions(organization, version, fingerprint, storedNodes, directory) : List.<Region>of();
                            if (regions.isEmpty()) {
                                regions = recognize(raster, directory, organization, actor);
                                recognized++;
                            } else {
                                reused++;
                            }
                            if (!regions.isEmpty()) raster = overlay(raster, regions, languages, ignored -> {});
                            zip.putNextEntry(new ZipEntry(String.format(Locale.ROOT, "%06d.png", i + 1)));
                            var frame = directory.resolve("frame.png");
                            ImageIO.write(raster, "png", frame.toFile());
                            Files.copy(frame, zip);
                            zip.closeEntry();
                            progress.accept(10 + (int) (80L * (i + 1) / count));
                        }
                    }
                    return new ImageResult(output, reused, recognized);
                } finally {
                    reader.dispose();
                }
            }
        }
        var png = decodeImage(source);
        try (var stream = ImageIO.createImageInputStream(png.toFile())) {
            var readers = ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) throw unprocessable("图片格式无法解码");
            var reader = readers.next();
            try {
                reader.setInput(stream);
                return singleImage(directory, readFrame(reader, 0), organization, actor, version, fingerprint,
                        storedNodes, languages, progress);
            } finally {
                reader.dispose();
            }
        }
    }

    private Path decodeImage(Path source) {
        var directory = source.getParent();
        var png = directory.resolve("decoded.png");
        processes.run(List.of(ffmpeg, "-nostdin", "-loglevel", "error", "-i", source.toString(),
                "-frames:v", "1", png.toString()), directory, 120_000, Map.of());
        return png;
    }

    private static BufferedImage readSingleFrame(Path source, javax.imageio.ImageReader reader) throws IOException {
        var image = readFrame(reader, 0);
        if (!source.getFileName().toString().matches(".*\\.jpe?g$")) return image;
        try (var header = Files.newInputStream(source)) {
            return MineruImagePdfConverter.orient(image, MineruImagePdfConverter.exifOrientation(header.readNBytes(65536)));
        }
    }

    void writeImageComparison(Path source, Path translated, Path result) throws IOException {
        Path original = source;
        try (var stream = ImageIO.createImageInputStream(source.toFile())) {
            if (!ImageIO.getImageReaders(stream).hasNext()) original = decodeImage(source);
        }
        boolean archive = "zip".equals(KnowledgeTranslationComparison.extension(translated.toString()));
        try (var output = new PDDocument(IOUtils.createTempFileOnlyStreamCache());
                var stream = ImageIO.createImageInputStream(original.toFile());
                var frames = archive ? new ZipFile(translated.toFile()) : null) {
            var readers = ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) throw unprocessable("图片格式无法解码");
            var reader = readers.next();
            try {
                reader.setInput(stream);
                int count = reader.getNumImages(true);
                if (count < 1 || count != (archive ? frames.size() : 1)) {
                    throw unprocessable("原图与译图的画面数不一致");
                }
                for (int i = 0; i < count; i++) {
                    var left = count == 1 ? readSingleFrame(original, reader) : readFrame(reader, i);
                    if (archive) {
                        var entry = frames.getEntry(String.format(Locale.ROOT, "%06d.png", i + 1));
                        if (entry == null) throw unprocessable("译图缺少对应画面");
                        try (var input = frames.getInputStream(entry); var image = ImageIO.createImageInputStream(input)) {
                            addImageComparison(output, left, readComparisonFrame(image));
                        }
                    } else {
                        try (var image = ImageIO.createImageInputStream(translated.toFile())) {
                            addImageComparison(output, left, readComparisonFrame(image));
                        }
                    }
                }
            } finally {
                reader.dispose();
            }
            output.save(result.toFile());
        }
    }

    private static BufferedImage readComparisonFrame(javax.imageio.stream.ImageInputStream input) throws IOException {
        var readers = ImageIO.getImageReaders(input);
        if (!readers.hasNext()) throw unprocessable("译图无法解码");
        var reader = readers.next();
        try {
            reader.setInput(input);
            return readFrame(reader, 0);
        } finally {
            reader.dispose();
        }
    }

    private static void addImageComparison(PDDocument output, BufferedImage left, BufferedImage right) throws IOException {
        int maxWidth = Math.max(left.getWidth(), right.getWidth());
        int maxHeight = Math.max(left.getHeight(), right.getHeight());
        float scale = Math.min(1, 1440f / Math.max(maxWidth, maxHeight));
        float width = maxWidth * scale;
        float height = maxHeight * scale;
        var page = KnowledgeTranslationComparison.addPage(output, width, height);
        try (var canvas = new PDPageContentStream(output, page)) {
            canvas.drawImage(LosslessFactory.createFromImage(output, left), (width - left.getWidth() * scale) / 2,
                    height - left.getHeight() * scale, left.getWidth() * scale, left.getHeight() * scale);
            canvas.drawImage(LosslessFactory.createFromImage(output, right),
                    KnowledgeTranslationComparison.rightColumn(width) + (width - right.getWidth() * scale) / 2,
                    height - right.getHeight() * scale, right.getWidth() * scale, right.getHeight() * scale);
        }
    }

    private ImageResult singleImage(Path directory, BufferedImage source, UUID organization, UUID actor, VersionRow version,
            String fingerprint, List<SourceNodeView> storedNodes, Languages languages, IntConsumer progress) throws IOException {
        var regions = cachedRegions(organization, version, fingerprint, storedNodes, directory);
        boolean reused = !regions.isEmpty();
        if (!reused) regions = recognize(source, directory, organization, actor);
        if (regions.isEmpty()) throw unprocessable("图片未识别到可定位的文字");
        var output = directory.resolve("translated.png");
        ImageIO.write(overlay(source, regions, languages, progress), "png", output.toFile());
        return new ImageResult(output, reused ? 1 : 0, reused ? 0 : 1);
    }

    private List<Region> cachedRegions(UUID organization, VersionRow version, String fingerprint,
            List<SourceNodeView> nodes, Path directory) {
        var page = archive.cachedPage(organization, version, fingerprint, 1, directory);
        if (page != null) {
            var text = MineruPdfOcrLayer.readPage(page.root(), page.index());
            if (text != null) {
                var spans = text.spans();
                // Some VLM exports assign an entire paragraph box to every span.
                if (spans.stream().map(s -> List.of(s.left(), s.top(), s.right(), s.bottom())).distinct().count() == spans.size()) {
                    return spans.stream().map(span -> new Region(span.text(), span.left(), span.top(), span.right(), span.bottom())).toList();
                }
            }
        }
        return nodes.stream().filter(node -> node.sourceAnchor().path("page").asInt(1) == 1)
                .map(node -> region(node.rawText(), node.sourceAnchor().path("polygon").isArray()
                        ? numbers(node.sourceAnchor().path("polygon")) : List.of()))
                .filter(java.util.Objects::nonNull).toList();
    }

    private List<Region> recognize(BufferedImage raster, Path directory, UUID organization, UUID actor) throws IOException {
        if (!mineru.isConfigured()) throw new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "MinerU 图片识别尚未配置");
        var png = directory.resolve("ocr-input.png");
        ImageIO.write(raster, "png", png.toFile());
        try (var input = Files.newInputStream(png)) {
            var parsed = mineru.parse(input, "image.png", new ParseContext(organization, actor, null, "image/png",
                    Files.size(png), OcrMode.ON, false));
            return parsed.blocks().stream().map(block -> region(block.content(), block.bbox()))
                    .filter(java.util.Objects::nonNull).toList();
        }
    }

    private static List<Double> numbers(JsonNode polygon) {
        var values = new ArrayList<Double>();
        for (var coordinate : polygon) {
            if (!coordinate.isNumber()) return List.of();
            values.add(coordinate.asDouble());
        }
        return values;
    }

    private static Region region(String text, List<Double> polygon) {
        if (text == null || text.isBlank() || polygon.size() < 4 || polygon.size() % 2 != 0
                || polygon.stream().anyMatch(n -> !Double.isFinite(n) || n < 0 || n > 1)) return null;
        double left = 1;
        double top = 1;
        double right = 0;
        double bottom = 0;
        for (int i = 0; i < polygon.size(); i += 2) {
            left = Math.min(left, polygon.get(i));
            right = Math.max(right, polygon.get(i));
            top = Math.min(top, polygon.get(i + 1));
            bottom = Math.max(bottom, polygon.get(i + 1));
        }
        return right > left && bottom > top ? new Region(text, left, top, right, bottom) : null;
    }

    private static BufferedImage readFrame(javax.imageio.ImageReader reader, int index) throws IOException {
        if ((long) reader.getWidth(index) * reader.getHeight(index) > MAX_FRAME_PIXELS) {
            throw unprocessable("单张图片像素过大");
        }
        return reader.read(index);
    }

    private BufferedImage overlay(BufferedImage source, List<Region> regions, Languages languages, IntConsumer progress) {
        var result = new BufferedImage(source.getWidth(), source.getHeight(), BufferedImage.TYPE_INT_ARGB);
        var graphics = result.createGraphics();
        try {
            graphics.drawImage(source, 0, 0, null);
            graphics.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
            var segments = new TranslationSegments();
            for (var region : regions) segments.add(region.text(), translated -> {
                int x = (int) Math.floor(region.left() * source.getWidth());
                int y = (int) Math.floor(region.top() * source.getHeight());
                int width = (int) Math.ceil(region.right() * source.getWidth()) - x;
                int height = (int) Math.ceil(region.bottom() * source.getHeight()) - y;
                if (width < 2 || height < 2) return;
                var text = new AttributedString(translated.strip().replaceAll("\\s+", " "));
                for (int size = Math.min(height, 96); size >= 4; size--) {
                    text.addAttribute(TextAttribute.FONT, new Font(Font.SANS_SERIF, Font.PLAIN, size));
                    var line = new LineBreakMeasurer(text.getIterator(), graphics.getFontRenderContext());
                    var lines = new ArrayList<java.awt.font.TextLayout>();
                    float used = 0;
                    while (line.getPosition() < text.getIterator().getEndIndex()) {
                        var layout = line.nextLayout(width);
                        used += layout.getAscent() + layout.getDescent() + layout.getLeading();
                        if (used > height) break;
                        lines.add(layout);
                    }
                    if (used > height) continue;
                    graphics.setColor(Color.WHITE);
                    graphics.fillRect(x, y, width, height);
                    graphics.setColor(Color.BLACK);
                    float baseline = y;
                    for (var layout : lines) {
                        baseline += layout.getAscent();
                        layout.draw(graphics, x, baseline);
                        baseline += layout.getDescent() + layout.getLeading();
                    }
                    return;
                }
                throw unprocessable("部分图片文字框过小，译文无法放入");
            });
            segments.apply(model, languages, progress);
        } finally {
            graphics.dispose();
        }
        return result;
    }

    public Path audio(Path directory, List<String> paragraphs, Languages languages, IntConsumer progress) throws IOException {
        var translated = new ArrayList<>(paragraphs);
        var segments = new TranslationSegments();
        for (int i = 0; i < paragraphs.size(); i++) {
            int index = i;
            segments.add(paragraphs.get(i), text -> translated.set(index, text));
        }
        segments.apply(model, languages, progress);
        var output = directory.resolve("translated.txt");
        Files.writeString(output, String.join("\n\n", translated) + "\n");
        return output;
    }

    private static ApiException unprocessable(String message) {
        return new ApiException(ApiErrorCode.BAD_REQUEST, message);
    }

    private record Region(String text, double left, double top, double right, double bottom) {}
    public record ImageResult(Path output, int cachedFrames, int recognizedFrames) {}
}
