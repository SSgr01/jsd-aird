package com.jsd.aird.kb.infrastructure;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.pdfbox.pdmodel.graphics.state.RenderingMode;
import org.apache.pdfbox.util.Matrix;
import org.slf4j.LoggerFactory;

/** Fonts belong to one temporary document. Validate all runs before emitting any operators. */
final class OcrPageWriter {
    private final PDDocument pdf;
    private final List<PDType0Font> fonts = new ArrayList<>();
    private final HashMap<Integer, Glyph> glyphs = new HashMap<>();
    private record Glyph(PDType0Font font, String value, float width) {}
    private record Line(List<Glyph> glyphs, float x, float y, float size, float scale) {}

    OcrPageWriter(PDDocument pdf, List<Path> paths) {
        this.pdf = pdf;
        for (var path : paths) {
            if (!Files.isReadable(path)) continue;
            try {
                fonts.add(PDType0Font.load(pdf, path.toFile()));
            } catch (IOException | IllegalArgumentException invalid) {
                LoggerFactory.getLogger(getClass()).warn("OCR font unavailable: {} ({})",
                        path.getFileName(), invalid.getClass().getSimpleName());
            }
        }
    }

    private Glyph glyph(int cp) {
        String value = Character.toString(cp);
        for (var font : fonts) {
            try {
                return new Glyph(font, value, font.getStringWidth(value) / 1000f);
            } catch (IllegalArgumentException missing) {
                // Try the next font for this code point only.
            } catch (IOException error) {
                continue;
            }
        }
        return null;
    }

    String write(MineruPdfOcrLayer.PageText text, boolean reflow) throws IOException {
        if (fonts.isEmpty()) return "OCR_FONT_UNAVAILABLE";
        var crop = pdf.getPage(0).getCropBox();
        if (!reflow && (!MineruPdfOcrLayer.supportedGeometry(pdf)
                || Math.abs(crop.getWidth() - text.width()) > 1 || Math.abs(crop.getHeight() - text.height()) > 1))
            return "PAGE_GEOMETRY";
        var lines = new ArrayList<Line>();
        var boxes = new HashSet<List<Double>>();
        int characters = 0;
        for (var span : text.spans()) {
            if (!reflow && (span.right() <= span.left() || span.bottom() <= span.top())) return "MISSING_BOX";
            if ((characters += span.text().length()) > 50000) return "OCR_PAGE_TOO_LONG";
            if (!reflow && !boxes.add(List.of(span.left(), span.top(), span.right(), span.bottom())))
                return "DUPLICATE_BOX";
            var run = new ArrayList<Glyph>();
            float width = 0;
            for (int i = 0; i < span.text().length();) {
                int cp = span.text().codePointAt(i);
                i += Character.charCount(cp);
                var g = glyphs.computeIfAbsent(cp, this::glyph);
                if (g == null) return "MISSING_GLYPH_U+" + Integer.toHexString(cp);
                if (reflow && width + g.width() > 52) {
                    lines.add(new Line(run, 36, 0, 10, 100));
                    run = new ArrayList<>();
                    width = 0;
                }
                run.add(g);
                width += g.width();
            }
            if (width <= 0) return "ZERO_WIDTH";
            if (reflow) {
                lines.add(new Line(run, 36, 0, 10, 100));
                continue;
            }
            float height = (float)((span.bottom() - span.top()) * crop.getHeight());
            float scale = (float)((span.right() - span.left()) * crop.getWidth() / (width * height) * 100);
            if (!Float.isFinite(scale) || scale < 40 || scale > 250) return "INVALID_TEXT_SCALE";
            float x = crop.getLowerLeftX() + (float)(span.left() * crop.getWidth());
            float y = crop.getUpperRightY() - (float)(span.bottom() * crop.getHeight()) + height * .18f;
            lines.add(new Line(run, x, y, height, scale));
        }
        if (lines.isEmpty()) return "NO_TEXT";
        if (reflow) {
            if (lines.size() > 240) return "REFLOW_TOO_LONG";
            pdf.addPage(new PDPage(new PDRectangle(595, Math.max(842, 72 + lines.size() * 15))));
            pdf.removePage(0);
        }
        var page = pdf.getPage(0);
        float y = page.getCropBox().getHeight() - 46;
        try (var out = new PDPageContentStream(pdf, page, PDPageContentStream.AppendMode.APPEND, true, true)) {
            out.beginText();
            out.setRenderingMode(reflow ? RenderingMode.FILL : RenderingMode.NEITHER);
            for (var line : lines) {
                out.setHorizontalScaling(line.scale());
                out.setTextMatrix(Matrix.getTranslateInstance(line.x(), reflow ? y : line.y()));
                y -= 15;
                var value = new StringBuilder();
                PDType0Font current = null;
                for (var g : line.glyphs()) {
                    if (g.font() != current) {
                        if (!value.isEmpty()) out.showText(value.toString());
                        value.setLength(0);
                        current = g.font();
                        out.setFont(current, line.size());
                    }
                    value.append(g.value());
                }
                out.showText(value.toString());
            }
            out.endText();
        }
        return null;
    }
}
