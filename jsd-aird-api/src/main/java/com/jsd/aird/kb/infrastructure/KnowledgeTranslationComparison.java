package com.jsd.aird.kb.infrastructure;

import java.io.IOException;
import java.io.Writer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.resource.IsolatedProcessRunner;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.IOUtils;
import org.apache.pdfbox.multipdf.LayerUtility;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.util.Matrix;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.util.HtmlUtils;

@Component
public class KnowledgeTranslationComparison {
    private static final float GUTTER = 16;
    private final IsolatedProcessRunner processes;
    private final KnowledgeMediaTranslation media;
    private final String libreOffice;

    public KnowledgeTranslationComparison(IsolatedProcessRunner processes, KnowledgeMediaTranslation media,
            @Value("${app.template-normalization.libreoffice.executable:soffice}") String libreOffice) {
        this.processes = processes;
        this.media = media;
        this.libreOffice = libreOffice;
    }

    public Export export(Path directory, String originalName) {
        return switch (extension(originalName)) {
            case "txt", "md", "markdown", "csv" -> new Export(
                    directory.resolve("comparison.html"), "text/html; charset=UTF-8", false);
            case "wav", "mp3", "m4a", "aac", "flac", "ogg", "opus" -> new Export(
                    directory.resolve("comparison.html"), "text/html; charset=UTF-8", true);
            case "doc", "docx", "xls", "xlsx", "ppt", "pptx", "png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff" ->
                    new Export(directory.resolve("comparison.pdf"), "application/pdf", false);
            default -> throw new ApiException(ApiErrorCode.BAD_REQUEST, "此文件类型没有左右对照视图");
        };
    }

    public void write(Export export, Path source, Path translated, String title) throws IOException {
        switch (extension(source.toString())) {
            case "txt", "md", "markdown", "csv" -> writeHtml(export.path(), source, translated, title, export.transcript());
            case "png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff" ->
                    media.writeImageComparison(source, translated, export.path());
            default -> {
                try (var original = Loader.loadPDF(renderOffice(source).toFile());
                        var translation = Loader.loadPDF(renderOffice(translated).toFile());
                        var output = new PDDocument(IOUtils.createTempFileOnlyStreamCache())) {
                    var layers = new LayerUtility(output);
                    for (int i = 0; i < Math.max(original.getNumberOfPages(), translation.getNumberOfPages()); i++) {
                        append(output, layers, original, i, translation, i);
                    }
                    output.save(export.path().toFile());
                }
            }
        }
    }

    private static void writeHtml(Path output, Path source, Path translated, String title, boolean transcript)
            throws IOException {
        try (var writer = Files.newBufferedWriter(output)) {
            writer.write("""
                    <!doctype html><html lang="zh-CN"><meta charset="utf-8">
                    <title>%s</title>
                    <style>
                    body{margin:24px;font:16px system-ui,sans-serif}
                    main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}
                    section+section{border-left:1px solid #ccc;padding-left:20px}
                    pre{white-space:pre-wrap;overflow-wrap:anywhere}
                    </style>
                    <main><section><h2>%s</h2><pre>
                    """.formatted(HtmlUtils.htmlEscape(title, "UTF-8"), transcript ? "原文转写" : "原文"));
            writeEscaped(writer, source);
            writer.write("</pre></section><section><h2>译文</h2><pre>\n");
            writeEscaped(writer, translated);
            writer.write("</pre></section></main></html>");
        }
    }

    private static void writeEscaped(Writer writer, Path input) throws IOException {
        try (var reader = Files.newBufferedReader(input)) {
            char[] buffer = new char[8192];
            int count;
            while ((count = reader.read(buffer)) != -1) {
                writer.write(HtmlUtils.htmlEscape(new String(buffer, 0, count), "UTF-8"));
            }
        }
    }

    private Path renderOffice(Path input) throws IOException {
        var directory = input.getParent();
        processes.run(List.of(libreOffice, "-env:UserInstallation=" + directory.resolve("office-profile").toUri(),
                "--headless", "--convert-to", "pdf", "--outdir", directory.toString(), input.toString()),
                directory, 180_000, Map.of());
        var output = directory.resolve(stem(input.getFileName().toString()) + ".pdf");
        if (!Files.isRegularFile(output)) throw new IOException("无法生成 Office 对照预览");
        return output;
    }

    public static void append(PDDocument output, LayerUtility layers, PDDocument original, int originalIndex,
            PDDocument translation, int translationIndex) throws IOException {
        var left = originalIndex < original.getNumberOfPages() ? original.getPage(originalIndex) : null;
        var right = translationIndex < translation.getNumberOfPages() ? translation.getPage(translationIndex) : null;
        float width = Math.max(width(left), width(right));
        float height = Math.max(height(left), height(right));
        var page = addPage(output, width, height);
        try (var canvas = new PDPageContentStream(output, page)) {
            draw(canvas, layers, original, left, 0, width, height);
            draw(canvas, layers, translation, right, rightColumn(width), width, height);
        }
    }

    static PDPage addPage(PDDocument document, float columnWidth, float height) {
        var page = new PDPage(new PDRectangle(2 * columnWidth + GUTTER, height));
        document.addPage(page);
        return page;
    }

    static float rightColumn(float columnWidth) {
        return columnWidth + GUTTER;
    }

    private static void draw(PDPageContentStream canvas, LayerUtility layers, PDDocument source, PDPage page,
            float columnStart, float columnWidth, float height) throws IOException {
        if (page == null) return;
        var form = layers.importPageAsForm(source, page);
        form.setMatrix(new java.awt.geom.AffineTransform());
        var crop = page.getCropBox();
        var rotation = switch (page.getRotation()) {
            case 90 -> new Matrix(0, -1, 1, 0, 0, crop.getWidth());
            case 180 -> new Matrix(-1, 0, 0, -1, crop.getWidth(), crop.getHeight());
            case 270 -> new Matrix(0, 1, -1, 0, crop.getHeight(), 0);
            default -> new Matrix();
        };
        canvas.saveGraphicsState();
        canvas.transform(Matrix.getTranslateInstance(columnStart + (columnWidth - width(page)) / 2, height - height(page)));
        canvas.transform(Matrix.getScaleInstance(page.getUserUnit(), page.getUserUnit()));
        canvas.transform(rotation);
        canvas.transform(Matrix.getTranslateInstance(-crop.getLowerLeftX(), -crop.getLowerLeftY()));
        canvas.drawForm(form);
        canvas.restoreGraphicsState();
    }

    private static float width(PDPage page) {
        if (page == null) return 0;
        var box = page.getCropBox();
        return (page.getRotation() % 180 == 0 ? box.getWidth() : box.getHeight()) * page.getUserUnit();
    }

    private static float height(PDPage page) {
        if (page == null) return 0;
        var box = page.getCropBox();
        return (page.getRotation() % 180 == 0 ? box.getHeight() : box.getWidth()) * page.getUserUnit();
    }

    public static String extension(String name) {
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    public static String stem(String name) {
        int dot = name.lastIndexOf('.');
        return dot > 0 ? name.substring(0, dot) : name;
    }

    public record Export(Path path, String contentType, boolean transcript) {}
}
