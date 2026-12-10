package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class KnowledgeDocumentFormatsTest {
    @TempDir Path directory;
    private KnowledgeDocumentFormats formats;

    @BeforeEach
    void configure() {
        var model = mock(KnowledgeTranslationModel.class);
        when(model.translate(anyList(), eq(Languages.DEFAULT))).thenAnswer(call ->
                call.<List<String>>getArgument(0).stream().map(text -> "译" + text).toList());
        formats = new KnowledgeDocumentFormats(model, null, null, "soffice");
    }

    @Test
    void preservesWorkbookFormulasAndNumericValues() throws Exception {
        var input = directory.resolve("source.xlsx");
        try (var workbook = new XSSFWorkbook(); var out = Files.newOutputStream(input)) {
            var row = workbook.createSheet("Results").createRow(0);
            row.createCell(0).setCellValue("Sample");
            row.createCell(1).setCellValue(25.0);
            row.createCell(2).setCellFormula("B1*2");
            var inline = row.createCell(3);
            inline.getCTCell().setT(org.openxmlformats.schemas.spreadsheetml.x2006.main.STCellType.INLINE_STR);
            inline.getCTCell().addNewIs().setT("Inline sample");
            var style = workbook.createCellStyle();
            style.setWrapText(true);
            inline.setCellStyle(style);
            workbook.write(out);
        }
        var result = formats.translate(input, "source.xlsx", "", "xlsx", "xlsx", Languages.DEFAULT, ignored -> {});
        try (var workbook = new XSSFWorkbook(result.toFile())) {
            var row = workbook.getSheet("Results").getRow(0);
            assertThat(row.getCell(0).getStringCellValue()).isEqualTo("译Sample");
            assertThat(row.getCell(1).getNumericCellValue()).isEqualTo(25.0);
            assertThat(row.getCell(2).getCellType()).isEqualTo(CellType.FORMULA);
            assertThat(row.getCell(2).getCellFormula()).isEqualTo("B1*2");
            assertThat(row.getCell(3).getStringCellValue()).isEqualTo("译Inline sample");
            assertThat(row.getCell(3).getCellStyle().getWrapText()).isTrue();
        }
    }

    @Test
    void preservesWordRunStyle() throws Exception {
        var input = directory.resolve("source.docx");
        try (var document = new XWPFDocument(); var out = Files.newOutputStream(input)) {
            var run = document.createParagraph().createRun();
            run.setBold(true);
            run.setText("Heading");
            document.write(out);
        }
        var result = formats.translate(input, "source.docx", "", "docx", "docx", Languages.DEFAULT, ignored -> {});
        try (var in = Files.newInputStream(result); var document = new XWPFDocument(in)) {
            var run = document.getParagraphs().getFirst().getRuns().getFirst();
            assertThat(run.isBold()).isTrue();
            assertThat(run.text()).isEqualTo("译Heading");
        }
    }

    @Test
    void preservesMarkdownLinksCodeAndTables() throws Exception {
        var input = directory.resolve("source.md");
        Files.writeString(input, """
                # Title

                [Report](https://example.com) and `code`.

                | Name | Value |
                | --- | --- |
                | Polymer | 25 |

                ```text
                unchanged
                ```
                """);
        var result = formats.translate(input, "source.md", "", "md", "md", Languages.DEFAULT, ignored -> {});
        assertThat(Files.readString(result)).contains("# 译Title", "[译Report](https://example.com)", "`code`",
                "| 译Name | 译Value |", "| 译Polymer | 25 |", "```text\nunchanged\n```");
    }
}
