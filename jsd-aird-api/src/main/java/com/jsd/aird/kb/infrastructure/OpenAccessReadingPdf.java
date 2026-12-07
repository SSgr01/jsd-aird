package com.jsd.aird.kb.infrastructure;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSString;
import org.apache.pdfbox.pdfparser.PDFStreamParser;
import org.apache.pdfbox.pdfwriter.ContentStreamWriter;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.common.PDStream;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.text.PDFTextStripper;

/** Removes obsolete wording from the generated open-access reading edition's first-page notice. */
public final class OpenAccessReadingPdf {
    private static final String HEADER = "PDF全文阅读版（由开放XML正文排版，非出版社原版）；";
    private static final String NOTICE = "非杰事达自身成果。";

    private OpenAccessReadingPdf() { }

    public static byte[] readingCopy(byte[] original) {
        try (var document = Loader.loadPDF(original)) {
            if (!removeNotice(document)) return original;
            try (var output = new ByteArrayOutputStream(original.length)) {
                document.save(output);
                return output.toByteArray();
            }
        } catch (IOException unreadable) {
            return original;
        }
    }

    public static boolean removeNotice(PDDocument document) throws IOException {
        if (document.getNumberOfPages() == 0) return false;
        var reader = new PDFTextStripper();
        reader.setEndPage(1);
        if (!reader.getText(document).stripLeading().startsWith(HEADER + NOTICE)) return false;

        var page = document.getPage(0);
        if (page.getResources() == null) return false;
        List<Object> tokens = new PDFStreamParser(page).parse();
        PDFont font = null;
        for (int index = 2; index < tokens.size(); index++) {
            if (!(tokens.get(index) instanceof Operator operator)) continue;
            if ("Tf".equals(operator.getName()) && tokens.get(index - 2) instanceof COSName name) {
                font = page.getResources().getFont(name);
            } else if ("Tj".equals(operator.getName()) && font != null
                    && tokens.get(index - 1) instanceof COSString string) {
                var replacement = removeInlineNotice(font, string);
                if (replacement == null) continue;
                tokens.set(index - 1, replacement);
                var content = new PDStream(document);
                try (var output = content.createOutputStream(COSName.FLATE_DECODE)) {
                    new ContentStreamWriter(output).writeTokens(tokens);
                }
                page.setContents(content);
                return true;
            }
        }
        return false;
    }

    private static COSString removeInlineNotice(PDFont font, COSString text) throws IOException {
        byte[] bytes = text.getBytes();
        var characters = new StringBuilder();
        var offsets = new ArrayList<Integer>();
        try (var input = new ByteArrayInputStream(bytes)) {
            while (input.available() > 0) {
                int offset = bytes.length - input.available();
                String unicode = font.toUnicode(font.readCode(input));
                if (unicode == null || unicode.length() != 1) return null;
                offsets.add(offset);
                characters.append(unicode);
            }
        }
        offsets.add(bytes.length);
        int start = characters.indexOf(NOTICE);
        if (start < 0) return null;
        int end = offsets.get(start + NOTICE.length());
        var updated = new ByteArrayOutputStream(bytes.length);
        updated.write(bytes, 0, offsets.get(start));
        updated.write(bytes, end, bytes.length - end);
        return new COSString(updated.toByteArray());
    }
}
