package com.jsd.aird.kb.infrastructure;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.function.IntConsumer;
import java.util.regex.Pattern;

import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.ops.application.port.TemplateOfficeNormalizationFacade;
import com.jsd.aird.shared.resource.IsolatedProcessRunner;
import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVParser;
import org.apache.commons.csv.CSVPrinter;
import org.apache.poi.sl.usermodel.TextShape;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.apache.poi.xslf.usermodel.XMLSlideShow;
import org.apache.poi.xslf.usermodel.XSLFGroupShape;
import org.apache.poi.xslf.usermodel.XSLFShape;
import org.apache.poi.xslf.usermodel.XSLFTable;
import org.apache.poi.xslf.usermodel.XSLFTextShape;
import org.apache.poi.xwpf.usermodel.IBody;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.apache.poi.xwpf.usermodel.XWPFTable;
import org.commonmark.ext.gfm.tables.TablesExtension;
import org.commonmark.node.AbstractVisitor;
import org.commonmark.node.Text;
import org.commonmark.parser.IncludeSourceSpans;
import org.commonmark.parser.Parser;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class KnowledgeDocumentFormats {
    private static final Pattern TEXT_LINES = Pattern.compile("[^\\r\\n]{1,5000}");
    private static final Pattern CSV_FORMULA = Pattern.compile("^[\\s\\p{Cf}]*[=+@-].*");
    private static final Parser MARKDOWN = Parser.builder().extensions(List.of(TablesExtension.create()))
            .includeSourceSpans(IncludeSourceSpans.BLOCKS_AND_INLINES).build();
    private final KnowledgeTranslationModel model;
    private final TemplateOfficeNormalizationFacade normalization;
    private final IsolatedProcessRunner processes;
    private final String libreOffice;

    public KnowledgeDocumentFormats(KnowledgeTranslationModel model, TemplateOfficeNormalizationFacade normalization,
            IsolatedProcessRunner processes,
            @Value("${app.template-normalization.libreoffice.executable:soffice}") String libreOffice) {
        this.model = model;
        this.normalization = normalization;
        this.processes = processes;
        this.libreOffice = libreOffice;
    }

    public Path translate(Path source, String originalName, String contentType, String extension, String outputExtension,
            Languages languages, IntConsumer progress) throws IOException {
        Path output = source.resolveSibling("translated." + outputExtension);
        var segments = new TranslationSegments();
        switch (extension) {
            case "txt", "md", "markdown" -> translateText(source, output, !"txt".equals(extension), segments, languages, progress);
            case "csv" -> translateCsv(source, output, segments, languages, progress);
            case "doc", "docx" -> {
                Path input = source;
                if ("doc".equals(extension)) {
                    input = source.resolveSibling("normalized.docx");
                    var normalized = normalization.normalizeOfficeFile(originalName, contentType, Files.readAllBytes(source));
                    Files.write(input, normalized.content());
                }
                try (var stream = Files.newInputStream(input); var document = new XWPFDocument(stream)) {
                    collectWord(document, segments);
                    document.getHeaderList().forEach(header -> collectWord(header, segments));
                    document.getFooterList().forEach(footer -> collectWord(footer, segments));
                    document.getFootnotes().forEach(footnote -> collectWord(footnote, segments));
                    document.getEndnotes().forEach(endnote -> collectWord(endnote, segments));
                    segments.apply(model, languages, progress);
                    try (var target = Files.newOutputStream(output)) { document.write(target); }
                }
            }
            case "xls", "xlsx" -> {
                var richTexts = new ArrayList<WorkbookRichText>();
                try (var workbook = WorkbookFactory.create(source.toFile())) {
                    for (var sheet : workbook) {
                        for (var row : sheet) {
                            for (var cell : row) {
                                if (cell.getCellType() != CellType.STRING) continue;
                                var value = cell.getRichStringCellValue();
                                if (value.numFormattingRuns() == 0) {
                                    segments.add(value.getString(), text -> {
                                        clearInlineValue(cell);
                                        cell.setCellValue(text);
                                    });
                                } else {
                                    String original = value.getString();
                                    var replacements = new String[value.numFormattingRuns() + 1];
                                    for (int i = 0; i < replacements.length; i++) {
                                        int index = i;
                                        int start = i == 0 ? 0 : value.getIndexOfFormattingRun(i - 1);
                                        int end = i == value.numFormattingRuns() ? original.length() : value.getIndexOfFormattingRun(i);
                                        replacements[i] = original.substring(start, end);
                                        segments.add(replacements[i], text -> replacements[index] = text);
                                    }
                                    richTexts.add(new WorkbookRichText(cell, value, replacements, workbook.getCreationHelper()));
                                }
                            }
                        }
                    }
                    segments.apply(model, languages, progress);
                    richTexts.forEach(WorkbookRichText::write);
                    try (var target = Files.newOutputStream(output)) { workbook.write(target); }
                }
            }
            case "ppt", "pptx" -> {
                var input = "ppt".equals(extension) ? convertPpt(source) : source;
                try (var stream = Files.newInputStream(input); var presentation = new XMLSlideShow(stream)) {
                    presentation.getSlides().forEach(slide -> {
                        collectSlide(slide.getShapes(), segments);
                        if (slide.getNotes() != null) collectSlide(slide.getNotes().getShapes(), segments);
                    });
                    segments.apply(model, languages, progress);
                    try (var target = Files.newOutputStream(output)) { presentation.write(target); }
                }
            }
            default -> throw new IllegalArgumentException("Unsupported document type");
        }
        return output;
    }

    private static void clearInlineValue(org.apache.poi.ss.usermodel.Cell cell) {
        // POI keeps the old inline string when replacing a cell value.
        if (cell instanceof org.apache.poi.xssf.usermodel.XSSFCell xssf && xssf.getCTCell().isSetIs()) {
            cell.setBlank();
        }
    }

    private record WorkbookRichText(org.apache.poi.ss.usermodel.Cell cell, org.apache.poi.ss.usermodel.RichTextString original,
                                    String[] parts, org.apache.poi.ss.usermodel.CreationHelper factory) {
        void write() {
            var text = factory.createRichTextString(String.join("", parts));
            int start = parts[0].length();
            for (int i = 1; i < parts.length; i++) {
                int end = start + parts[i].length();
                if (end > start) {
                    if (original instanceof org.apache.poi.xssf.usermodel.XSSFRichTextString xssf) {
                        var font = xssf.getFontOfFormattingRun(i - 1);
                        if (font != null) text.applyFont(start, end, font);
                    } else if (original instanceof org.apache.poi.hssf.usermodel.HSSFRichTextString hssf) {
                        short font = hssf.getFontOfFormattingRun(i - 1);
                        if (font != org.apache.poi.hssf.usermodel.HSSFRichTextString.NO_FONT) text.applyFont(start, end, font);
                    }
                }
                start = end;
            }
            clearInlineValue(cell);
            cell.setCellValue(text);
        }
    }

    private static void collectWord(IBody body, TranslationSegments segments) {
        for (var element : body.getBodyElements()) {
            if (element instanceof XWPFParagraph paragraph) {
                for (var run : paragraph.getRuns()) {
                    var xml = run.getCTR();
                    for (int i = 0; i < xml.sizeOfTArray(); i++) {
                        int index = i;
                        segments.add(run.getText(index), text -> run.setText(text, index));
                    }
                }
            } else if (element instanceof XWPFTable table) {
                table.getRows().forEach(row -> row.getTableCells().forEach(cell -> collectWord(cell, segments)));
            }
        }
    }

    private static void collectSlide(List<XSLFShape> shapes, TranslationSegments segments) {
        for (var shape : shapes) {
            if (shape instanceof XSLFGroupShape group) collectSlide(group.getShapes(), segments);
            else if (shape instanceof XSLFTable table) table.getRows()
                    .forEach(row -> row.getCells().forEach(cell -> collectSlideText(cell, segments)));
            else if (shape instanceof XSLFTextShape text) collectSlideText(text, segments);
        }
    }

    private static void collectSlideText(XSLFTextShape shape, TranslationSegments segments) {
        shape.getTextParagraphs().forEach(paragraph -> paragraph.getTextRuns()
                .forEach(run -> segments.add(run.getRawText(), run::setText)));
        shape.setTextAutofit(TextShape.TextAutofit.NORMAL);
    }

    private Path convertPpt(Path source) {
        var directory = source.getParent();
        processes.run(List.of(libreOffice, "-env:UserInstallation=" + directory.resolve("office-profile").toUri(),
                "--headless", "--convert-to", "pptx", "--outdir", directory.toString(), source.toString()),
                directory, 180_000, Map.of());
        return directory.resolve("source.pptx");
    }

    private record Replacement(int start, int length, String value) {}

    private void translateText(Path source, Path output, boolean markdown, TranslationSegments segments,
            Languages languages, IntConsumer progress) throws IOException {
        String original = Files.readString(source);
        var replacements = new ArrayList<Replacement>();
        if (markdown) {
            var offsets = new ArrayList<Integer>();
            offsets.add(0);
            var breaks = Pattern.compile("\\r\\n|\\r|\\n").matcher(original);
            while (breaks.find()) offsets.add(breaks.end());
            MARKDOWN.parse(original).accept(new AbstractVisitor() {
                @Override public void visit(Text node) {
                    var spans = node.getSourceSpans();
                    if (spans.size() != 1) return;
                    var span = spans.getFirst();
                    int start = offsets.get(span.getLineIndex()) + span.getColumnIndex();
                    segments.add(node.getLiteral(), text -> {
                        // Quotes and markup provided by the model must stay plain inline text.
                        String escaped = text.replaceAll("[\\r\\n]+", " ").replaceAll("([\\\\\\\\\u0060*_{}\\[\\]()#+.!|<>~&-])", "\\\\$1");
                        replacements.add(new Replacement(start, span.getLength(), escaped));
                    });
                }
            });
        } else {
            var matcher = TEXT_LINES.matcher(original);
            while (matcher.find()) {
                int start = matcher.start();
                int length = matcher.end() - start;
                segments.add(matcher.group(), text -> replacements.add(new Replacement(start, length, text)));
            }
        }
        segments.apply(model, languages, progress);
        var translated = new StringBuilder(original);
        replacements.sort(Comparator.comparingInt(Replacement::start).reversed());
        for (var change : replacements) translated.replace(change.start(), change.start() + change.length(), change.value());
        Files.writeString(output, translated);
    }

    private void translateCsv(Path source, Path output, TranslationSegments segments, Languages languages,
            IntConsumer progress) throws IOException {
        var rows = new ArrayList<List<String>>();
        try (var reader = Files.newBufferedReader(source); var parser = CSVParser.parse(reader, CSVFormat.RFC4180)) {
            for (var record : parser) {
                var row = new ArrayList<>(record.toList());
                rows.add(row);
                for (int i = 0; i < row.size(); i++) {
                    int index = i;
                    String value = row.get(i);
                    if (!CSV_FORMULA.matcher(value).matches() && !value.strip().matches("[-+]?[0-9.,eE%]+")) {
                        segments.add(value, text -> row.set(index, CSV_FORMULA.matcher(text).matches() ? "'" + text : text));
                    }
                }
            }
        }
        segments.apply(model, languages, progress);
        try (var writer = Files.newBufferedWriter(output); var printer = new CSVPrinter(writer, CSVFormat.RFC4180)) {
            for (var row : rows) printer.printRecord(row);
        }
    }
}
