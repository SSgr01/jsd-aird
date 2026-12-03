package com.jsd.aird.tpl.infrastructure;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.shared.office.WorkbookRowArtifacts;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ExperimentWorkbookCheckpointTest {
    @TempDir Path temporary;

    @Test void resumesExistingBatchAndRebuildsTheSameOrderedCoordinatesAndStyles() throws Exception {
        var workbookPath = temporary.resolve("source.xlsx");
        try (var book = new XSSFWorkbook(); var output = Files.newOutputStream(workbookPath)) {
            var first = book.createSheet("First");
            var style = book.createCellStyle();
            style.setWrapText(true);
            var title = first.createRow(0).createCell(0);
            title.setCellStyle(style);
            title.setCellValue("Experiment title");
            var formula = first.createRow(512).createCell(3);
            formula.setCellStyle(style);
            formula.setCellFormula("1+2");
            first.addMergedRegion(new org.apache.poi.ss.util.CellRangeAddress(0, 0, 0, 1));
            book.createSheet("Second").createRow(1024).createCell(1).setCellValue("sample");
            book.write(output);
        }
        var mapper = new ObjectMapper();
        var parser = new XlsxStructureParser(mapper);
        var first = parser.parseExperimentFile(workbookPath, temporary.resolve("media-1"), false);
        var saved = temporary.resolve(WorkbookRowArtifacts.DIRECTORY).resolve("sheet-1-0.json");
        var stamp = FileTime.fromMillis(1_700_000_000_000L);
        Files.setLastModifiedTime(saved, stamp);
        var deleted = temporary.resolve(WorkbookRowArtifacts.DIRECTORY).resolve("sheet-1-1.json");
        Files.delete(deleted);

        // The next Worker receives a fresh process directory containing only the saved checkpoint.
        var retry = Files.createDirectory(temporary.resolve("retry"));
        var rows = Files.createDirectory(retry.resolve(WorkbookRowArtifacts.DIRECTORY));
        var restored = Files.copy(saved, rows.resolve(saved.getFileName()), java.nio.file.StandardCopyOption.COPY_ATTRIBUTES);
        var result = parser.parseExperimentFile(workbookPath, retry.resolve("media-2"), false);
        assertThat(Files.getLastModifiedTime(restored)).isEqualTo(stamp);
        assertThat(result.structureSummary().path("formulaCount").asInt()).isEqualTo(1);
        WorkbookRowArtifacts.read(mapper, result.initialEditorSnapshot(), retry, 0);
        var snapshot = result.initialEditorSnapshot();
        assertThat(snapshot.path("sheetOrder")).isEqualTo(first.initialEditorSnapshot().path("sheetOrder"));
        assertThat(snapshot.at("/sheets/sheet-1/cellData/0/0/v").asText()).isEqualTo("Experiment title");
        assertThat(snapshot.at("/sheets/sheet-1/cellData/512/3/f").asText()).isEqualTo("=1+2");
        assertThat(snapshot.at("/sheets/sheet-1/cellData/512/3/s"))
                .isEqualTo(snapshot.at("/sheets/sheet-1/cellData/0/0/s"));
        assertThat(snapshot.at("/sheets/sheet-1/mergeData").size()).isEqualTo(1);
        assertThat(snapshot.at("/sheets/sheet-2/cellData/1024/1/v").asText()).isEqualTo("sample");

        var incomplete = first.initialEditorSnapshot().deepCopy();
        assertThatThrownBy(() -> WorkbookRowArtifacts.read(mapper, incomplete, temporary, 0))
                .isInstanceOf(java.nio.file.NoSuchFileException.class);
    }
}
