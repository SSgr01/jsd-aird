package com.jsd.aird.tpl.infrastructure;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.excel.WorkbookInstanceParser;
import com.jsd.aird.shared.office.WorkbookRowArtifacts;
import com.jsd.aird.shared.office.ExperimentWorkbookProgress;
import com.jsd.aird.tpl.api.OfficeStructureParser;
import com.jsd.aird.tpl.api.TemplateFormat;
import org.apache.poi.ss.usermodel.BorderStyle;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.HorizontalAlignment;
import org.apache.poi.ss.usermodel.VerticalAlignment;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFCellStyle;
import org.apache.poi.xssf.usermodel.XSSFColor;
import org.apache.poi.xssf.usermodel.XSSFFont;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xssf.usermodel.extensions.XSSFCellBorder;
import org.springframework.stereotype.Component;

/** Converts XLSX OOXML into a business-fidelity Univer workbook and recognition summary. */
@Component
public class XlsxStructureParser implements OfficeStructureParser, WorkbookInstanceParser {
    private com.jsd.aird.shared.office.WorkbookImageStore workbookImages;
    private com.jsd.aird.shared.office.WorkbookRowCheckpointStore rowCheckpoints;
    private io.micrometer.core.instrument.Counter missingImages;

    @org.springframework.beans.factory.annotation.Autowired
    void metrics(io.micrometer.core.instrument.MeterRegistry registry) {
        missingImages = registry.counter("aird.experiment.workbook.images.missing");
    }

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setRowCheckpoints(com.jsd.aird.shared.office.WorkbookRowCheckpointStore rowCheckpoints) {
        this.rowCheckpoints = rowCheckpoints;
    }

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setWorkbookImages(com.jsd.aird.shared.office.WorkbookImageStore workbookImages) {
        this.workbookImages = workbookImages;
    }
    private com.jsd.aird.shared.resource.IsolatedDocumentTasks isolated;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    public void setIsolated(com.jsd.aird.shared.resource.IsolatedDocumentTasks isolated) { this.isolated = isolated; }

    static final int STRUCTURE_VERSION = WorkbookPhysicalFactsBuilder.STRUCTURE_VERSION;
    private static final double POINT_TO_PIXEL = 96d / 72d;

    private final ObjectMapper objectMapper;

    public XlsxStructureParser(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @Override
    public TemplateFormat format() {
        return TemplateFormat.XLSX;
    }

    @Override
    public WorkbookInstanceParser.ParsedWorkbook parseInstance(InputStream input) {
        var parsed = parse(input);
        return new WorkbookInstanceParser.ParsedWorkbook(
                parsed.structureSummary(), parsed.initialEditorSnapshot(),
                parsed.issues().stream().map(issue -> new WorkbookInstanceParser.Issue(
                        issue.severity(), issue.code(), issue.message(), issue.location())).toList());
    }

    @Override
    public ParseResult parse(InputStream input) {
        if(isolated!=null)return isolated.execute("xlsx",input,null,ParseResult.class);
        return parseLocal(input,true);
    }

    @Override
    public com.fasterxml.jackson.databind.JsonNode parseSnapshot(InputStream input) {
        if(isolated!=null)return isolated.execute("xlsx-snapshot",input,null,com.fasterxml.jackson.databind.JsonNode.class);
        return parseLocal(input,false).initialEditorSnapshot();
    }

    @Override
    public ParseResult parseExperimentWorkbook(InputStream input, java.util.UUID organization, java.util.UUID original) {
        return parseExperiment(input, organization, original, false);
    }

    @Override
    public com.fasterxml.jackson.databind.JsonNode parseExperimentSnapshot(InputStream input,
            java.util.UUID organization, java.util.UUID original) {
        return parseExperiment(input, organization, original, false).initialEditorSnapshot();
    }

    private ParseResult parseExperiment(InputStream input, java.util.UUID organization, java.util.UUID original,
                                        boolean includeFacts) {
        ExperimentWorkbookProgress.report(ExperimentWorkbookProgress.Stage.READING_STRUCTURE);
        if (isolated == null || workbookImages == null) return parseLocal(input, includeFacts);
        var argument = objectMapper.createObjectNode().put("facts", includeFacts);
        var checkpoints = rowCheckpoints == null ? null : rowCheckpoints.forOriginal(organization, original);
        return isolated.executeArtifact("experiment-xlsx", input, argument, null, (directory, sha) -> {
            Runnable persist = checkpoints == null ? () -> {} : checkpoints.prepare(directory, sha);
            var reported = new java.util.concurrent.atomic.AtomicBoolean();
            return () -> {
                persist.run();
                if (java.nio.file.Files.exists(directory.resolve("tables-complete"))
                        && reported.compareAndSet(false, true)) {
                    ExperimentWorkbookProgress.report(ExperimentWorkbookProgress.Stage.PROCESSING_WORKBOOK_IMAGES);
                }
            };
        }, (output, directory) -> {
            long manifestBytes = java.nio.file.Files.size(output);
            if (manifestBytes > 64L * 1024 * 1024)
                throw new ApiException(ApiErrorCode.PAYLOAD_TOO_LARGE, "工作表数据超过当前解析容量");
            var result = objectMapper.readValue(output.toFile(), ParseResult.class);
            WorkbookRowArtifacts.read(objectMapper, result.initialEditorSnapshot(), directory, manifestBytes);
            restoreMetadata((ObjectNode) result.initialEditorSnapshot());
            storeExperimentImages(result, directory, organization, original);
            return result;
        });
    }

    public ParseResult parseExperimentFile(java.nio.file.Path input, java.nio.file.Path media, boolean includeFacts)
            throws Exception {
        java.nio.file.Files.createDirectory(media);
        java.nio.file.Files.createDirectories(media.resolveSibling(WorkbookRowArtifacts.DIRECTORY));
        return parseWorkbook(com.jsd.aird.shared.office.IsoDateXlsxReader.open(input), includeFacts, media);
    }

    private void storeExperimentImages(ParseResult result, java.nio.file.Path directory,
                                       java.util.UUID organization, java.util.UUID original) throws java.io.IOException {
        var snapshot = (ObjectNode) result.initialEditorSnapshot();
        var missing = objectMapper.createArrayNode();
        for (var resource : snapshot.path("resources")) {
            if (!"SHEET_DRAWING_PLUGIN".equals(resource.path("name").asText())) continue;
            var drawings = objectMapper.readTree(resource.path("data").asText());
            for (var sheet : drawings) {
                for (var node : sheet.path("data")) {
                    var drawing = (ObjectNode) node;
                    var mediaName = drawing.path("mediaName").asText();
                    drawing.remove("mediaName");
                    var sheetId = drawing.path("subUnitId").asText();
                    var file = directory.resolve("media").resolve(mediaName);
                    if (mediaName.matches("[a-f0-9]{64}\\.(png|jpg|jpeg|gif|bmp)")) {
                        drawing.put("source", com.jsd.aird.shared.office.WorkbookImageStore.URL_PREFIX
                                + original + "/" + mediaName).put("imageSourceType", "URL");
                        if (java.nio.file.Files.isRegularFile(file)) {
                            try {
                                workbookImages.save(organization, original, mediaName, file);
                                continue;
                            } catch (RuntimeException error) {
                                // The stored reference will resolve after a successful image-only retry.
                            }
                        }
                    }
                    drawing.put("imageMissing", true);
                    var warning = missing.addObject().put("drawingId", drawing.path("drawingId").asText())
                            .put("sheet", snapshot.path("sheets").path(sheetId).path("name").asText(sheetId));
                    if (!mediaName.isBlank()) warning.put("imageName", mediaName);
                }
            }
            ((ObjectNode) resource).put("data", objectMapper.writeValueAsString(drawings));
        }
        if (!missing.isEmpty()) {
            if (missingImages != null) missingImages.increment(missing.size());
            snapshot.withObject("/custom").set("missingWorkbookImages", missing);
        }
    }

    private ParseResult parseLocal(InputStream input,boolean includeFacts) {
        try {
            return parseWorkbook(com.jsd.aird.shared.office.IsoDateXlsxReader.open(input), includeFacts, null);
        } catch (ApiException error) {
            throw error;
        } catch (Exception exception) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "XLSX 解析失败：" + exception.getMessage());
        }
    }

    private ParseResult parseWorkbook(XSSFWorkbook sourceWorkbook, boolean includeFacts, java.nio.file.Path media) {
        try (var workbook = sourceWorkbook) {
            var summary = objectMapper.createObjectNode();
            var sheets = objectMapper.createArrayNode();
            var snapshot = objectMapper.createObjectNode();
            snapshot.put("id", UUID.randomUUID().toString());
            var drawings = objectMapper.createObjectNode();
            var sheetOrder = objectMapper.createArrayNode();
            var snapshotSheets = objectMapper.createObjectNode();
            var snapshotStyles = objectMapper.createObjectNode();
            var styleIds = new LinkedHashMap<String, String>();
            var issues = new ArrayList<ParseIssue>();
            var allCandidates = objectMapper.createArrayNode();
            var allMergedRanges = objectMapper.createArrayNode();
            var allDataValidations = objectMapper.createArrayNode();
            var formulaCount = 0;
            var mergedCount = 0;
            var fingerprintFormatter = new org.apache.poi.ss.usermodel.DataFormatter();

            for (int sheetIndex = 0; sheetIndex < workbook.getNumberOfSheets(); sheetIndex++) {
                var sheet = workbook.getSheetAt(sheetIndex);
                if (sheet.getSheetName().equals(com.jsd.aird.shared.office.SnapshotWorkbookExporter.MANIFEST_SHEET)
                        && sheet.getRow(0)!=null && sheet.getRow(0).getCell(0)!=null
                        && "JSD_EXPORT".equals(sheet.getRow(0).getCell(0).toString())) continue;
                var sheetId = "sheet-" + (sheetIndex + 1);
                if (media == null) readPictures(sheet, sheetId, snapshot.path("id").asText(), drawings, null);
                var dimensions = dimensions(sheet);
                var sheetCandidates = objectMapper.createArrayNode();
                var mergedRanges = objectMapper.createArrayNode();
                var mergeData = objectMapper.createArrayNode();
                var mergeAddresses = new ArrayList<CellRangeAddress>();
                var dataValidations = includeFacts ? validationSummaries(sheetId, sheet.getSheetName(), sheet) : objectMapper.createArrayNode();
                for (var validation : dataValidations) allDataValidations.add(validation.deepCopy());
                for (int index = 0; index < sheet.getNumMergedRegions(); index++) {
                    var region = sheet.getMergedRegion(index);
                    mergeAddresses.add(region);
                    mergedRanges.add(regionSummary(sheetId, sheet.getSheetName(), region));
                    allMergedRanges.add(regionSummary(sheetId, sheet.getSheetName(), region));
                    mergeData.add(univerRange(region));
                }
                mergedCount += mergeAddresses.size();

                var cellData = objectMapper.createObjectNode();
                var rowData = objectMapper.createObjectNode();
                var rowArtifacts = objectMapper.createArrayNode();
                var batches = media == null || includeFacts ? null
                        : new RowBatches(media.resolveSibling(WorkbookRowArtifacts.DIRECTORY), sheetId,
                                rowArtifacts, snapshotStyles, styleIds);
                for (var row : sheet) {
                    var univerRow = objectMapper.createObjectNode();
                    if (row.getZeroHeight()) univerRow.put("hd", 1);
                    if (row.getHeight() != sheet.getDefaultRowHeight()) {
                        univerRow.put("h", Math.max(1, Math.round(row.getHeightInPoints() * POINT_TO_PIXEL)));
                    }
                    if (!univerRow.isEmpty()) rowData.set(String.valueOf(row.getRowNum()), univerRow);
                    if (batches != null && !batches.accept(row.getRowNum())) continue;

                    var cells = objectMapper.createObjectNode();
                    for (var cell : row) {
                        var cellJson = cellData(workbook, cell);
                        var candidate = includeFacts ? candidateCell(workbook, cell, cellJson, sheetId, sheet.getSheetName(), mergeAddresses) : null;
                        if (candidate != null) {
                            sheetCandidates.add(candidate);
                            allCandidates.add(candidate.deepCopy());
                        }
                        canonicalizeCellStyle(cellJson, snapshotStyles, styleIds);
                        if (!cellJson.isEmpty()) cells.set(String.valueOf(cell.getColumnIndex()), cellJson);
                        if (cell.getCellType() == CellType.FORMULA) {
                            if (batches == null) formulaCount++;
                            else batches.formula();
                        }
                    }
                    if (!cells.isEmpty()) {
                        if (batches == null) cellData.set(String.valueOf(row.getRowNum()), cells);
                        else batches.row(row.getRowNum(), cells);
                    }
                }
                if (batches != null) formulaCount += batches.finish();

                var columnData = objectMapper.createObjectNode();
                for (int column = 0; column <= dimensions.lastColumn(); column++) {
                    var data = objectMapper.createObjectNode();
                    if (sheet.isColumnHidden(column)) data.put("hd", 1);
                    var width = Math.round(sheet.getColumnWidthInPixels(column));
                    if (width > 0) data.put("w", width);
                    columnData.set(String.valueOf(column), data);
                }

                if(includeFacts) {
                var sheetSummary = objectMapper.createObjectNode()
                        .put("id", sheetId)
                        .put("name", sheet.getSheetName())
                        .put("hidden", workbook.isSheetHidden(sheetIndex)
                                || workbook.isSheetVeryHidden(sheetIndex))
                        .put("firstRow", dimensions.firstRow() + 1)
                        .put("lastRow", dimensions.lastRow() + 1)
                        .put("mergedRegions", mergeAddresses.size())
                        .put("tables", sheet.getTables().size())
                        .put("dataValidations", sheet.getDataValidations().size())
                        .put("formulaCount", countFormulas(sheet))
                        .put("candidateCellCount", sheetCandidates.size())
                        .put("candidateCellsTruncated", false)
                        .put("usedRange", dimensions.a1());
                var nativeTables = objectMapper.createArrayNode();
                sheet.getTables().forEach(table -> nativeTables.add(objectMapper.createObjectNode()
                        .put("name", table.getName())
                        .put("displayName", table.getDisplayName())
                        .put("sheetId", sheetId)
                        .put("range", table.getArea() == null ? "" : table.getArea().formatAsString())
                        .put("geometryStatus", "CONFIRMED")
                        .put("semanticStatus", "PROVISIONAL")));
                sheetSummary.set("nativeTables", nativeTables);
                sheetSummary.set("candidateCells", sheetCandidates);
                sheetSummary.set("mergedRanges", mergedRanges);
                sheetSummary.set("rowData", rowData.deepCopy());
                sheetSummary.set("columnData", columnData.deepCopy());
                sheetSummary.set("dataValidationRules", dataValidations);
                sheetSummary.put("structureFingerprint", structureFingerprint(sheet, fingerprintFormatter));
                sheets.add(sheetSummary);
                }
                sheetOrder.add(sheetId);

                var snapshotSheet = objectMapper.createObjectNode();
                snapshotSheet.put("id", sheetId)
                        .put("name", sheet.getSheetName())
                        .put("hidden", workbook.isSheetHidden(sheetIndex)
                                || workbook.isSheetVeryHidden(sheetIndex) ? 1 : 0)
                        .put("rowCount", Math.max(200, dimensions.lastRow() + 20))
                        .put("columnCount", Math.max(50, dimensions.lastColumn() + 20))
                        .put("defaultColumnWidth", Math.round(sheet.getDefaultColumnWidth() * 7d))
                        // Some generated XLSX files report a zero default row height even though Excel
                        // renders them with the normal 15pt row. Univer treats zero literally and hides
                        // the whole grid, so keep a safe visual default while preserving explicit row heights.
                        .put("defaultRowHeight", Math.max(20,
                                Math.round(sheet.getDefaultRowHeightInPoints() * POINT_TO_PIXEL)))
                        .put("showGridlines", sheet.isDisplayGridlines() ? 1 : 0)
                        .put("rightToLeft", sheet.isRightToLeft() ? 1 : 0);
                if (batches == null) snapshotSheet.set("cellData", cellData);
                else snapshotSheet.set("_rowArtifacts", rowArtifacts);
                snapshotSheet.set("mergeData", mergeData);
                snapshotSheet.set("rowData", rowData);
                snapshotSheet.set("columnData", columnData);
                snapshotSheet.set("freeze", freezePane(sheet));
                snapshotSheet.set("rowHeader", objectMapper.createObjectNode().put("width", 46));
                snapshotSheet.set("columnHeader", objectMapper.createObjectNode().put("height", 20));
                snapshotSheet.withObject("/custom").set("print",com.jsd.aird.shared.office.WorkbookPrintSettings.read(objectMapper,sheet,dimensions.lastRow(),dimensions.lastColumn()));
                snapshotSheets.set(sheetId, snapshotSheet);
            }

            summary.put("format", "XLSX");
            summary.put("structureVersion", STRUCTURE_VERSION);
            summary.put("parserVersion", "xlsx-physical-facts-v7-topology-ready");
            summary.put("sheetCount", sheetOrder.size());
            summary.put("formulaCount", formulaCount);
            summary.put("mergedRegionCount", mergedCount);
            summary.set("sheets", sheets);
            summary.set("candidateCells", allCandidates);
            summary.set("mergedRanges", allMergedRanges);
            summary.set("dataValidations", allDataValidations);
            if(includeFacts) new WorkbookPhysicalFactsBuilder(objectMapper).enrich(summary);
            if (includeFacts && !workbook.getAllNames().isEmpty()) {
                var names = objectMapper.createArrayNode();
                workbook.getAllNames().forEach(name -> names.add(objectMapper.createObjectNode()
                        .put("name", name.getNameName())
                        .put("formula", name.getRefersToFormula())
                        // A named range proves that this address exists, but it
                        // does not prove ROW_TABLE semantics or record direction.
                        .put("geometryStatus", "CONFIRMED")
                        .put("semanticStatus", "PROVISIONAL")));
                summary.set("namedRanges", names);
            }

            if (media != null) {
                java.nio.file.Files.createFile(media.resolveSibling("tables-complete"));
                for (int index = 0; index < workbook.getNumberOfSheets(); index++) {
                    var id = "sheet-" + (index + 1);
                    if (snapshotSheets.has(id)) readPictures(workbook.getSheetAt(index), id,
                            snapshot.path("id").asText(), drawings, media);
                }
            }
            if(!drawings.isEmpty())snapshot.putArray("resources").addObject().put("name","SHEET_DRAWING_PLUGIN")
                    .put("data",objectMapper.writeValueAsString(drawings));
            snapshot.put("name", "导入的 Excel 模板");
            snapshot.put("appVersion", "univer-1.2.0");
            snapshot.put("snapshotFormatVersion", 3);
            snapshot.set("styles", snapshotStyles);
            snapshot.set("sheetOrder", sheetOrder);
            snapshot.set("sheets", snapshotSheets);
            if (media == null) restoreMetadata(snapshot);

            issues.add(new ParseIssue(
                    "INFO",
                    "XLSX_BUSINESS_FIDELITY",
                    "已保留合并、行列尺寸、核心单元格样式和嵌入图片，并提取数据验证用于识别；图表与数据验证往返不在本次转换范围。",
                    objectMapper.createObjectNode()
            ));
            return new ParseResult(summary, snapshot, List.copyOf(issues));
        } catch (ApiException error) {
            throw error;
        } catch (Exception exception) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "XLSX 解析失败：" + exception.getMessage());
        }
    }

    private void restoreMetadata(ObjectNode snapshot) {
        com.jsd.aird.shared.lab.LabWorkbook.restoreMetadata(objectMapper, snapshot);
        com.jsd.aird.shared.excel.WorkbookStructure.restoreMetadata(objectMapper, snapshot);
    }

    private final class RowBatches {
        private final java.nio.file.Path directory;
        private final String sheet;
        private final ArrayNode files;
        private final ObjectNode styles;
        private final Map<String, String> styleIds;
        private int group = -1;
        private int firstStyle;
        private int formulas;
        private int totalFormulas;
        private ObjectNode cells;
        private String file;

        private RowBatches(java.nio.file.Path directory, String sheet, ArrayNode files,
                           ObjectNode styles, Map<String, String> styleIds) {
            this.directory = directory;
            this.sheet = sheet;
            this.files = files;
            this.styles = styles;
            this.styleIds = styleIds;
        }

        private boolean accept(int row) throws java.io.IOException {
            int nextGroup = row / WorkbookRowArtifacts.ROWS_PER_ARTIFACT;
            if (group == nextGroup) return cells != null;
            flush();
            group = nextGroup;
            file = WorkbookRowArtifacts.name(sheet, group);
            files.add(file);
            var path = directory.resolve(file);
            if (java.nio.file.Files.isRegularFile(path)) {
                var saved = WorkbookRowArtifacts.batch(objectMapper, path);
                for (var style : saved.path("styles").properties()) {
                    styles.set(style.getKey(), style.getValue());
                    styleIds.put(style.getValue().toString(), style.getKey());
                }
                totalFormulas += saved.path("formulas").asInt();
                return false;
            }
            firstStyle = styleIds.size() + 1;
            cells = objectMapper.createObjectNode();
            return true;
        }

        private void formula() { formulas++; }

        private void row(int row, ObjectNode value) { cells.set(Integer.toString(row), value); }

        private int finish() throws java.io.IOException {
            flush();
            return totalFormulas;
        }

        private void flush() throws java.io.IOException {
            if (cells == null) return;
            var batch = objectMapper.createObjectNode().put("formulas", formulas);
            batch.set("cells", cells);
            var batchStyles = batch.putObject("styles");
            for (int index = firstStyle; index <= styleIds.size(); index++) {
                var id = "style-" + index;
                batchStyles.set(id, styles.get(id));
            }
            WorkbookRowArtifacts.write(objectMapper, directory, file, batch);
            totalFormulas += formulas;
            formulas = 0;
            cells = null;
        }
    }

    private void readPictures(org.apache.poi.xssf.usermodel.XSSFSheet sheet,String sheetId,String unitId,ObjectNode drawings,
                              java.nio.file.Path media) {
        var nativeDrawing=sheet.getDrawingPatriarch();if(nativeDrawing==null)return;
        var entry=objectMapper.createObjectNode();var order=entry.putArray("order");var data=entry.putObject("data");
        int index=0;
        for(var shape:nativeDrawing.getShapes())if(shape instanceof org.apache.poi.xssf.usermodel.XSSFPicture picture) {
            var anchor=picture.getClientAnchor();if(anchor==null)continue;
            var id="xlsx-image-"+sheetId+"-"+(index++);
            var fromX=columnPixels(sheet,anchor.getCol1())+anchor.getDx1()/9525d;
            var fromY=rowPixels(sheet,anchor.getRow1())+anchor.getDy1()/9525d;
            var toX=columnPixels(sheet,anchor.getCol2())+anchor.getDx2()/9525d;
            var toY=rowPixels(sheet,anchor.getRow2())+anchor.getDy2()/9525d;
            var drawing=data.putObject(id).put("drawingId",id).put("unitId",unitId).put("subUnitId",sheetId)
                    .put("drawingType",0).put("imageSourceType","BASE64").put("anchorType", switch (anchor.getAnchorType()) {
                        case MOVE_AND_RESIZE -> "1";
                        case DONT_MOVE_AND_RESIZE -> "2";
                        default -> "0";
                    });
            var size = media == null ? picture.getImageDimension() : new java.awt.Dimension(100, 100);
            if (media == null) {
                var image = picture.getPictureData();
                drawing.put("source","data:"+image.getMimeType()+";base64,"+java.util.Base64.getEncoder().encodeToString(image.getData()));
            } else {
                drawing.put("source", com.jsd.aird.shared.office.WorkbookImageStore.PLACEHOLDER_URL);
                stageExperimentPicture(picture, drawing, media);
            }
            drawing.putObject("transform").put("left",fromX).put("top",fromY)
                    .put("width",toX>fromX?toX-fromX:size.getWidth()).put("height",toY>fromY?toY-fromY:size.getHeight());
            var location=drawing.putObject("sheetTransform");
            location.putObject("from").put("row",anchor.getRow1()).put("column",anchor.getCol1()).put("rowOffset",anchor.getDy1()/9525d).put("columnOffset",anchor.getDx1()/9525d);
            location.putObject("to").put("row",anchor.getRow2()).put("column",anchor.getCol2()).put("rowOffset",anchor.getDy2()/9525d).put("columnOffset",anchor.getDx2()/9525d);
            order.add(id);
        }
        if(!order.isEmpty())drawings.set(sheetId,entry);
    }

    private void stageExperimentPicture(org.apache.poi.xssf.usermodel.XSSFPicture picture,
                                        ObjectNode drawing, java.nio.file.Path media) {
        java.nio.file.Path temp = null;
        try {
            var image = picture.getPictureData();
            var extension = image.suggestFileExtension().toLowerCase(java.util.Locale.ROOT);
            if (!extension.matches("png|jpg|jpeg|gif|bmp")) return;
            temp = java.nio.file.Files.createTempFile(media, "picture-", ".tmp");
            var digest = java.security.MessageDigest.getInstance("SHA-256");
            try (var input = image.getPackagePart().getInputStream(); var output = java.nio.file.Files.newOutputStream(temp)) {
                com.jsd.aird.shared.resource.BoundedStreams.copy(input, output, 128L * 1024 * 1024, digest);
            }
            var name = java.util.HexFormat.of().formatHex(digest.digest()) + "." + extension;
            drawing.put("mediaName", name);
            java.nio.file.Files.move(temp, media.resolve(name), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        } catch (Exception ignored) {
            // Keep the anchor and placeholder so image failures do not discard the worksheet.
        } finally {
            if (temp != null) try { java.nio.file.Files.deleteIfExists(temp); } catch (java.io.IOException ignored) { }
        }
    }
    private double columnPixels(org.apache.poi.xssf.usermodel.XSSFSheet sheet,int column) {
        double pixels=0;for(int c=0;c<column;c++)pixels+=sheet.getColumnWidthInPixels(c);return pixels;
    }
    private double rowPixels(org.apache.poi.xssf.usermodel.XSSFSheet sheet,int row) {
        double pixels=0;for(int r=0;r<row;r++)pixels+=(sheet.getRow(r)==null?sheet.getDefaultRowHeightInPoints():sheet.getRow(r).getHeightInPoints())*POINT_TO_PIXEL;return pixels;
    }

    private ObjectNode cellData(XSSFWorkbook workbook, Cell cell) {
        var result = objectMapper.createObjectNode();
        switch (cell.getCellType()) {
            case STRING -> {
                result.put("v", cell.getStringCellValue());
                result.put("t", 1);
                var text=cell.getStringCellValue();
                if(text.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}T.*Z")&&org.apache.poi.ss.usermodel.DateUtil.isADateFormat(cell.getCellStyle().getDataFormat(),cell.getCellStyle().getDataFormatString())) {
                    try {result.put("v",org.apache.poi.ss.usermodel.DateUtil.getExcelDate(java.time.OffsetDateTime.parse(text).toLocalDateTime())).put("t",2);}catch(java.time.DateTimeException ignored) { /* Original text remains authoritative. */ }
                }
            }
            case NUMERIC -> {
                result.put("v", snapshotNumber(workbook, cell, cell.getNumericCellValue()));
                result.put("t", 2);
            }
            case BOOLEAN -> {
                result.put("v", cell.getBooleanCellValue());
                result.put("t", 3);
            }
            case FORMULA -> {
                result.put("f", "=" + cell.getCellFormula());
                var cachedType = cell.getCachedFormulaResultType();
                switch (cachedType) {
                    case STRING -> {
                        result.put("v", cell.getStringCellValue());
                        result.put("t", 1);
                    }
                    case NUMERIC -> {
                        result.put("v", snapshotNumber(workbook, cell, cell.getNumericCellValue()));
                        result.put("t", 2);
                    }
                    case BOOLEAN -> {
                        result.put("v", cell.getBooleanCellValue());
                        result.put("t", 3);
                    }
                    case ERROR -> {
                        result.put("v", formulaError(cell));
                        result.put("t", 1);
                    }
                    default -> { }
                }
            }
            case ERROR -> {
                result.put("v", formulaError(cell));
                result.put("t", 1);
            }
            case BLANK, _NONE -> { }
        }
        var style = univerStyle(workbook, cell);
        if (!style.isEmpty()) result.set("s", style);
        return result;
    }

    private String formulaError(Cell cell) {
        try { return org.apache.poi.ss.usermodel.FormulaError.forInt(cell.getErrorCellValue()).getString(); }
        catch (RuntimeException unknown) { return "#ERROR"; }
    }

    private double snapshotNumber(XSSFWorkbook workbook, Cell cell, double value) {
        // Univer snapshots use the 1900 epoch even when the source uses 1904.
        // Time-only formats must keep their fractional day, including midnight.
        if (!workbook.isDate1904() || !org.apache.poi.ss.usermodel.DateUtil.isCellDateFormatted(cell)) return value;
        var format = cell.getCellStyle().getDataFormatString();
        var datePart = format == null ? "" : format.replaceAll("\"[^\"]*\"|\\\\.|\\[[^\\]]*\\]", "");
        return datePart.toLowerCase(Locale.ROOT).matches(".*[yd].*")
                ? value + 1462 : value;
    }

    private void canonicalizeCellStyle(
            ObjectNode cell, ObjectNode styles, Map<String, String> styleIds
    ) {
        var style = cell.path("s");
        if (!style.isObject() || style.isEmpty()) return;
        var serialized = style.toString();
        var styleId = styleIds.get(serialized);
        if (styleId == null) {
            styleId = "style-" + (styleIds.size() + 1);
            styleIds.put(serialized, styleId);
            styles.set(styleId, style.deepCopy());
        }
        cell.put("s", styleId);
    }

    private ObjectNode candidateCell(
            XSSFWorkbook workbook,
            Cell cell,
            ObjectNode cellJson,
            String sheetId,
            String sheetName,
            List<CellRangeAddress> mergedRanges
    ) {
        var hasValue = cellJson.has("v") || cellJson.has("f");
        var style = cellJson.path("s");
        var styled = style.isObject() && !style.isEmpty();
        if (!hasValue && !styled) return null;
        var candidate = objectMapper.createObjectNode()
                .put("sheetId", sheetId)
                .put("sheetName", sheetName)
                .put("address", cell.getAddress().formatAsString())
                .put("row", cell.getRowIndex() + 1)
                .put("column", cell.getColumnIndex() + 1)
                .put("empty", !hasValue)
                .put("valueType", cell.getCellType().name())
                .put("hasComment", cell.getCellComment() != null)
                .put("hasHyperlink", cell.getHyperlink() != null)
                .put("locked", cell.getCellStyle().getLocked())
                .put("sheetProtected", cell.getSheet().getProtect())
                .put("bold", cell.getSheet().getWorkbook().getFontAt(
                        cell.getCellStyle().getFontIndex()
                ).getBold())
                .put("hasBorder", hasBorder(workbook, cell));
        if (cellJson.has("v")) candidate.set("value", cellJson.get("v"));
        if (cellJson.has("f")) {
            candidate.set("value", cellJson.get("f"));
            candidate.put("formula", true);
        }
        if (styled) candidate.set("style", style.deepCopy());
        mergedRanges.stream()
                .filter(region -> region.isInRange(cell))
                .findFirst()
                .ifPresent(region -> candidate.put("mergedRange", region.formatAsString()));
        return candidate;
    }

    private ObjectNode univerStyle(XSSFWorkbook workbook, Cell cell) {
        var source = (XSSFCellStyle) cell.getCellStyle();
        var font = (XSSFFont) workbook.getFontAt(source.getFontIndex());
        var style = objectMapper.createObjectNode();
        if (font.getFontName() != null) style.put("ff", font.getFontName());
        if (font.getFontHeightInPoints() > 0) style.put("fs", font.getFontHeightInPoints());
        if (font.getBold()) style.put("bl", 1);
        if (font.getItalic()) style.put("it", 1);
        putColor(style, "cl", font.getXSSFColor());
        if (source.getFillPattern() != FillPatternType.NO_FILL) {
            putColor(style, "bg", source.getFillForegroundXSSFColor());
        }
        var borders = objectMapper.createObjectNode();
        putBorder(borders, "t", borderStyle(workbook, cell, XSSFCellBorder.BorderSide.TOP,
                source.getBorderTop()), borderColor(workbook, cell, XSSFCellBorder.BorderSide.TOP,
                source.getTopBorderXSSFColor()));
        putBorder(borders, "r", borderStyle(workbook, cell, XSSFCellBorder.BorderSide.RIGHT,
                source.getBorderRight()), borderColor(workbook, cell, XSSFCellBorder.BorderSide.RIGHT,
                source.getRightBorderXSSFColor()));
        putBorder(borders, "b", borderStyle(workbook, cell, XSSFCellBorder.BorderSide.BOTTOM,
                source.getBorderBottom()), borderColor(workbook, cell, XSSFCellBorder.BorderSide.BOTTOM,
                source.getBottomBorderXSSFColor()));
        putBorder(borders, "l", borderStyle(workbook, cell, XSSFCellBorder.BorderSide.LEFT,
                source.getBorderLeft()), borderColor(workbook, cell, XSSFCellBorder.BorderSide.LEFT,
                source.getLeftBorderXSSFColor()));
        if (!borders.isEmpty()) style.set("bd", borders);
        var horizontal = horizontal(source.getAlignment());
        if (horizontal > 0) style.put("ht", horizontal);
        var vertical = vertical(source.getVerticalAlignment());
        if (vertical > 0) style.put("vt", vertical);
        if (source.getWrapText()) style.put("tb", 3);
        if (source.getRotation() != 0) {
            style.set("tr", objectMapper.createObjectNode().put("a", source.getRotation()));
        }
        var numberFormat = source.getDataFormatString();
        if (numberFormat != null && !"General".equalsIgnoreCase(numberFormat)) {
            style.set("n", objectMapper.createObjectNode().put("pattern", numberFormat));
        }
        return style;
    }

    private void putColor(ObjectNode target, String property, XSSFColor color) {
        var rgb = color == null ? null : color.getRGBWithTint();
        if (rgb == null || rgb.length < 3) return;
        target.set(property, objectMapper.createObjectNode().put(
                "rgb", String.format(Locale.ROOT, "#%02X%02X%02X", rgb[0] & 255, rgb[1] & 255, rgb[2] & 255)
        ));
    }

    private void putBorder(ObjectNode target, String side, BorderStyle style, XSSFColor color) {
        var mapped = border(style);
        if (mapped == 0) return;
        var border = objectMapper.createObjectNode().put("s", mapped);
        var rgb = color == null ? null : color.getRGBWithTint();
        if (rgb != null && rgb.length >= 3) {
            border.set("cl", objectMapper.createObjectNode().put(
                    "rgb", String.format(Locale.ROOT, "#%02X%02X%02X", rgb[0] & 255, rgb[1] & 255, rgb[2] & 255)
            ));
        } else {
            border.set("cl", objectMapper.createObjectNode().put("rgb", "#000000"));
        }
        target.set(side, border);
    }

    private int border(BorderStyle style) {
        return switch (style) {
            case NONE -> 0;
            case THIN -> 1;
            case HAIR -> 2;
            case DOTTED -> 3;
            case DASHED -> 4;
            case DASH_DOT -> 5;
            case DASH_DOT_DOT -> 6;
            case DOUBLE -> 7;
            case MEDIUM -> 8;
            case MEDIUM_DASHED -> 9;
            case MEDIUM_DASH_DOT -> 10;
            case MEDIUM_DASH_DOT_DOT -> 11;
            case SLANTED_DASH_DOT -> 12;
            case THICK -> 13;
        };
    }

    private int horizontal(HorizontalAlignment alignment) {
        return switch (alignment) {
            case LEFT -> 1;
            case CENTER, CENTER_SELECTION -> 2;
            case RIGHT -> 3;
            case JUSTIFY -> 4;
            case FILL -> 5;
            case DISTRIBUTED -> 6;
            default -> 0;
        };
    }

    private int vertical(VerticalAlignment alignment) {
        return switch (alignment) {
            case TOP -> 1;
            case CENTER, JUSTIFY, DISTRIBUTED -> 2;
            case BOTTOM -> 3;
        };
    }

    private boolean hasBorder(XSSFWorkbook workbook, Cell cell) {
        return borderStyle(workbook, cell, XSSFCellBorder.BorderSide.TOP, cell.getCellStyle().getBorderTop())
                        != BorderStyle.NONE
                || borderStyle(workbook, cell, XSSFCellBorder.BorderSide.RIGHT, cell.getCellStyle().getBorderRight())
                        != BorderStyle.NONE
                || borderStyle(workbook, cell, XSSFCellBorder.BorderSide.BOTTOM, cell.getCellStyle().getBorderBottom())
                        != BorderStyle.NONE
                || borderStyle(workbook, cell, XSSFCellBorder.BorderSide.LEFT, cell.getCellStyle().getBorderLeft())
                        != BorderStyle.NONE;
    }

    private BorderStyle borderStyle(
            XSSFWorkbook workbook, Cell cell, XSSFCellBorder.BorderSide side, BorderStyle preferred
    ) {
        if (preferred != BorderStyle.NONE) return preferred;
        var border = rawBorder(workbook, cell);
        return border == null ? BorderStyle.NONE : border.getBorderStyle(side);
    }

    private XSSFColor borderColor(
            XSSFWorkbook workbook, Cell cell, XSSFCellBorder.BorderSide side, XSSFColor preferred
    ) {
        if (preferred != null) return preferred;
        var border = rawBorder(workbook, cell);
        return border == null ? null : border.getBorderColor(side);
    }

    private XSSFCellBorder rawBorder(XSSFWorkbook workbook, Cell cell) {
        if (!(cell.getCellStyle() instanceof XSSFCellStyle style)) return null;
        var borderId = style.getCoreXf().getBorderId();
        if (borderId < 0 || borderId > Integer.MAX_VALUE) return null;
        return workbook.getStylesSource().getBorderAt((int) borderId);
    }

    private ObjectNode regionSummary(String sheetId, String sheetName, CellRangeAddress region) {
        return objectMapper.createObjectNode()
                .put("sheetId", sheetId)
                .put("sheetName", sheetName)
                .put("address", region.formatAsString())
                .put("range", region.formatAsString())
                .put("anchor", region.formatAsString().split(":", 2)[0])
                .put("startRow", region.getFirstRow() + 1)
                .put("endRow", region.getLastRow() + 1)
                .put("startColumn", region.getFirstColumn() + 1)
                .put("endColumn", region.getLastColumn() + 1);
    }

    private ArrayNode validationSummaries(
            String sheetId, String sheetName, org.apache.poi.xssf.usermodel.XSSFSheet sheet
    ) {
        var result = objectMapper.createArrayNode();
        for (var validation : sheet.getDataValidations()) {
            for (var range : validation.getRegions().getCellRangeAddresses()) {
                var item = objectMapper.createObjectNode()
                        .put("sheetId", sheetId).put("sheetName", sheetName)
                        .put("address", range.formatAsString())
                        .put("allowBlank", validation.getEmptyCellAllowed())
                        .put("validationType", validation.getValidationConstraint().getValidationType());
                var formula1 = validation.getValidationConstraint().getFormula1();
                if (formula1 != null) item.put("formula1", formula1);
                result.add(item);
            }
        }
        return result;
    }

    private ObjectNode univerRange(CellRangeAddress region) {
        return objectMapper.createObjectNode()
                .put("startRow", region.getFirstRow())
                .put("endRow", region.getLastRow())
                .put("startColumn", region.getFirstColumn())
                .put("endColumn", region.getLastColumn());
    }

    private ObjectNode freezePane(org.apache.poi.xssf.usermodel.XSSFSheet sheet) {
        var pane = sheet.getPaneInformation();
        if (pane == null || !pane.isFreezePane()) {
            return objectMapper.createObjectNode()
                    .put("startRow", -1).put("startColumn", -1)
                    .put("xSplit", 0).put("ySplit", 0);
        }
        return objectMapper.createObjectNode()
                .put("startRow", pane.getHorizontalSplitPosition())
                .put("startColumn", pane.getVerticalSplitPosition())
                .put("xSplit", pane.getVerticalSplitPosition())
                .put("ySplit", pane.getHorizontalSplitPosition());
    }

    private Dimensions dimensions(org.apache.poi.xssf.usermodel.XSSFSheet sheet) {
        if (sheet.getPhysicalNumberOfRows() == 0) return new Dimensions(0, 0, 0, 0);
        var firstRow = Math.max(0, sheet.getFirstRowNum());
        var lastRow = Math.max(firstRow, sheet.getLastRowNum());
        var firstColumn = Integer.MAX_VALUE;
        var lastColumn = 0;
        for (var row : sheet) {
            if (row.getFirstCellNum() >= 0) firstColumn = Math.min(firstColumn, row.getFirstCellNum());
            if (row.getLastCellNum() > 0) lastColumn = Math.max(lastColumn, row.getLastCellNum() - 1);
        }
        if (firstColumn == Integer.MAX_VALUE) firstColumn = 0;
        return new Dimensions(firstRow, lastRow, firstColumn, lastColumn);
    }

    private int countFormulas(org.apache.poi.ss.usermodel.Sheet sheet) {
        var count = 0;
        for (var row : sheet) for (var cell : row) if (cell.getCellType() == CellType.FORMULA) count++;
        return count;
    }

    private int physicalCellCount(org.apache.poi.ss.usermodel.Sheet sheet) {
        var count = 0;
        for (var row : sheet) count += row.getPhysicalNumberOfCells();
        return count;
    }

    private String sha256(String value) {
        try {
            return java.util.HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException exception) {
            throw new IllegalStateException("JDK 不支持 SHA-256", exception);
        }
    }

    private String structureFingerprint(org.apache.poi.ss.usermodel.Sheet sheet,
                                        org.apache.poi.ss.usermodel.DataFormatter formatter) {
        var basis = objectMapper.createObjectNode();
        var cells = basis.putArray("cells");
        var formulaRoles = basis.putArray("formulaRoles");
        for (var row : sheet) for (var cell : row) {
            if (cell.getCellType() == CellType.BLANK) continue;
            var address = cell.getAddress().formatAsString();
            cells.addObject().put("address", address)
                    .put("value", formatter.formatCellValue(cell)
                            .trim().toLowerCase(Locale.ROOT).replaceAll("[\\s_：:（）()\\-]+", ""))
                    .put("type", cell.getCellType().name());
            if (cell.getCellType() == CellType.FORMULA) formulaRoles.add(address);
        }
        var merges = basis.putArray("merges");
        sheet.getMergedRegions().forEach(region -> merges.add(region.formatAsString()));
        return sha256(basis.toString());
    }

    private record Dimensions(int firstRow, int lastRow, int firstColumn, int lastColumn) {
        String a1() {
            return columnName(firstColumn + 1) + (firstRow + 1) + ":"
                    + columnName(lastColumn + 1) + (lastRow + 1);
        }

        private static String columnName(int column) {
            var value = column;
            var result = new StringBuilder();
            while (value > 0) {
                value--;
                result.insert(0, (char) ('A' + value % 26));
                value /= 26;
            }
            return result.toString();
        }
    }
}
