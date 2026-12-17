package com.jsd.aird.kb.infrastructure;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;

import com.jsd.aird.kb.api.DocumentParser;
import com.jsd.aird.kb.api.OcrMode;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Component;

/** Routes raster images through MinerU, preserving all TIFF pages in the intermediate PDF. */
@Component
public final class MineruImageDocumentParser implements com.jsd.aird.kb.api.ImageDocumentParser {
    private final DocumentParser pdfParser;

    public MineruImageDocumentParser(@Qualifier("mineruDocumentParser") DocumentParser pdfParser) {
        this.pdfParser = pdfParser;
    }

    @Override
    public boolean supports(String fileName, String contentType) {
        return isImageSource(fileName, contentType);
    }

    public static boolean isImageSource(String fileName, String contentType) {
        return com.jsd.aird.kb.api.ImageDocumentParser.isImageSource(fileName, contentType);
    }

    @Override
    public boolean isConfigured() {
        return pdfParser instanceof MineruDocumentParser mineru
                ? mineru.isPreciselyConfigured() : pdfParser.isConfigured();
    }

    @Override
    public String unavailableReason() {
        return pdfParser instanceof MineruDocumentParser mineru
                ? mineru.preciseUnavailableReason() : pdfParser.unavailableReason();
    }

    @Override
    public ParsedDocument parse(InputStream source, String fileName) {
        return parse(source, fileName, null);
    }

    @Override
    public ParsedDocument parse(InputStream source, String fileName, ParseContext context) {
        Path pdf = null;
        try {
            pdf = Files.createTempFile("mineru-image-", ".pdf");
            var conversion = MineruImagePdfConverter.convert(source, pdf);
            var pdfSize = Files.size(pdf);
            var pdfContext = context == null
                    ? new ParseContext(null, null, null, "application/pdf", pdfSize, OcrMode.ON, false)
                    : new ParseContext(context.organizationId(), context.actorId(), context.sourceFileId(),
                            "application/pdf", pdfSize, OcrMode.ON, false,
                            context.documentId(), context.documentVersionId(), context.tier());
            final ParsedDocument parsed;
            try (var input = Files.newInputStream(pdf)) {
                parsed = pdfParser.parse(input, pdfName(fileName), pdfContext);
            }
            var reportedPages = parsed.metadata().get("pageCount");
            if (reportedPages != null || conversion.sourcePageCount() > 1) {
                final int parsedPages;
                try {
                    parsedPages = Integer.parseInt(String.valueOf(reportedPages));
                } catch (NumberFormatException error) {
                    throw MineruException.contract("MinerU 未返回有效页数，无法核验图片全部页面", parsed.providerTaskId());
                }
                if (parsedPages != conversion.pdfPageCount()) {
                    throw MineruException.contract("MinerU 结果页数不一致：原件 " + conversion.sourcePageCount()
                            + " 页，PDF " + conversion.pdfPageCount() + " 页，结果 " + parsedPages + " 页",
                            parsed.providerTaskId());
                }
            }
            var metadata = new LinkedHashMap<>(parsed.metadata());
            metadata.put("sourceFormat", "IMAGE");
            metadata.put("imagePdfConversion", conversion.sourcePageCount() > 1
                    ? "MINERU_MULTI_PAGE_PDF" : "MINERU_SINGLE_PAGE_PDF");
            metadata.put("sourcePageCount", conversion.sourcePageCount());
            metadata.put("convertedPdfPageCount", conversion.pdfPageCount());
            metadata.put("sourceFileName", fileName == null ? "" : fileName);
            return new ParsedDocument(parsed.blocks(), parsed.parserVersion(), parsed.providerTaskId(),
                    metadata, parsed.sourceTables());
        } catch (IOException exception) {
            throw new IllegalArgumentException("图片无法转换为 MinerU 可识别的 PDF：" + exception.getMessage(), exception);
        } finally {
            if (pdf != null) {
                try { Files.deleteIfExists(pdf); }
                catch (IOException error) { pdf.toFile().deleteOnExit(); }
            }
        }
    }

    private String pdfName(String fileName) {
        var name = fileName == null || fileName.isBlank() ? "image" : fileName;
        return name.replaceFirst("(?i)\\.[^.]+$", "") + ".pdf";
    }
}
