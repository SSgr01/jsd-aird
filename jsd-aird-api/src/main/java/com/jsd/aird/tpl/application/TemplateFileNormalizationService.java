package com.jsd.aird.tpl.application;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.Reader;
import java.io.StringReader;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;

import com.jsd.aird.ops.application.port.FileStorageFacade;
import com.jsd.aird.ops.application.port.TemplateOfficeNormalizationFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.ops.application.port.TemplateOfficeNormalizationFacade.NormalizedOfficeFile;
import org.apache.poi.hwpf.HWPFDocument;
import org.apache.poi.hwpf.extractor.WordExtractor;
import org.apache.poi.hwpf.usermodel.Table;
import org.apache.poi.hwpf.usermodel.TableCell;
import org.apache.poi.hwpf.usermodel.TableIterator;
import org.apache.poi.hwpf.usermodel.TableRow;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.BorderStyle;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.apache.poi.xssf.usermodel.XSSFSheet;
import org.apache.poi.hssf.usermodel.HSSFWorkbook;
import org.apache.poi.xwpf.usermodel.IBodyElement;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.apache.poi.xwpf.usermodel.XWPFParagraph;
import org.apache.poi.xwpf.usermodel.XWPFTable;
import org.apache.poi.xwpf.usermodel.XWPFTableCell;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Converts legacy office files into the two canonical template workspaces.
 * The original upload is staged separately by the controller and is never
 * discarded; the returned normalized file is the one used by recognition.
 */
@Service
public class TemplateFileNormalizationService implements TemplateOfficeNormalizationFacade {
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(TemplateFileNormalizationService.class);
    private com.jsd.aird.shared.resource.IsolatedDocumentTasks isolated;
    @Autowired(required=false)
    public void setIsolated(com.jsd.aird.shared.resource.IsolatedDocumentTasks isolated) { this.isolated = isolated; }
    private com.jsd.aird.ops.api.WorkbookWorkingCopyStore workingCopies;

    @Autowired(required = false)
    public void setWorkingCopies(com.jsd.aird.ops.api.WorkbookWorkingCopyStore workingCopies) {
        this.workingCopies = workingCopies;
    }

    private static final String XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    private static final String DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

    private final FileStorageFacade storage;
    private final String libreOfficeExecutable;
    private final Duration libreOfficeTimeout;
    @Value("${app.template-normalization.libreoffice.experiment-workbook-timeout:8m}")
    private Duration experimentWorkbookConversionTimeout = Duration.ofMinutes(8);

    @Autowired
    public TemplateFileNormalizationService(
            FileStorageFacade storage,
            @Value("${app.template-normalization.libreoffice.executable:soffice}") String libreOfficeExecutable,
            @Value("${app.template-normalization.libreoffice.timeout:90s}") Duration libreOfficeTimeout
    ) {
        this.storage = storage;
        this.libreOfficeExecutable = libreOfficeExecutable == null || libreOfficeExecutable.isBlank()
                ? "soffice" : libreOfficeExecutable.strip();
        this.libreOfficeTimeout = libreOfficeTimeout == null || libreOfficeTimeout.isNegative()
                || libreOfficeTimeout.isZero() ? Duration.ofSeconds(90) : libreOfficeTimeout;
    }

    TemplateFileNormalizationService(FileStorageFacade storage) {
        this(storage, "soffice", Duration.ofSeconds(90));
    }

    public Result normalize(String originalName, String contentType, byte[] source, boolean lenientPreview) {
        String name = originalName == null || originalName.isBlank() ? "template.bin" : originalName;
        String extension = extension(name);
        Result result;
        if(isolated!=null && java.util.Set.of("xls","csv","doc").contains(extension)){
            var argument=com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode().put("name",name).put("contentType",contentType).put("lenient",lenientPreview).put("executable",libreOfficeExecutable).put("timeout",libreOfficeTimeout.toMillis());
            result = isolated.execute("normalize",new ByteArrayInputStream(source),argument,Result.class);
        } else {
            result = switch (extension) {
                case "xlsx" -> passthrough(name, contentType, source, "XLSX");
                case "docx" -> passthrough(name, contentType, source, "DOCX");
                case "xls" -> convertWorkbook(name, source, "XLS");
                case "csv" -> convertCsv(name, source);
                case "doc" -> convertDoc(name, source, lenientPreview);
                default -> throw new ApiException(ApiErrorCode.BAD_REQUEST,
                        "模板中心仅支持 XLSX、DOCX、XLS、CSV 或 DOC 文件");
            };
        }
        if ("xls".equals(extension) && "DEGRADED".equals(result.normalizationStatus())) {
            log.warn("XLS conversion continued with a fidelity warning: {}", result.normalizationMessage());
        }
        return result;
    }

    @Override
    public NormalizedOfficeFile normalizeOfficeFile(String originalName, String contentType, byte[] source) {
        var result = normalize(originalName, contentType, source, false);
        return new NormalizedOfficeFile(result.originalName(), result.normalizedName(), result.normalizedContentType(),
                result.originalFormat(), result.normalizedFormat(), result.normalizedBytes(),
                result.normalizationStatus(), result.normalizationMessage());
    }

    @Override
    public NormalizedOfficeFile normalizeOfficeFileForPreview(String originalName, String contentType, byte[] source) {
        var result = normalize(originalName, contentType, source, true);
        return new NormalizedOfficeFile(result.originalName(), result.normalizedName(), result.normalizedContentType(),
                result.originalFormat(), result.normalizedFormat(), result.normalizedBytes(),
                result.normalizationStatus(), result.normalizationMessage());
    }

    @Override
    public <T> T readNormalizedXls(java.util.UUID organization, String name, InputStream source, String sha256,
                                   java.util.function.Function<InputStream, T> reader) {
        if (isolated == null) return TemplateOfficeNormalizationFacade.super.readNormalizedXls(organization, name, source, sha256, reader);
        if (workingCopies != null) {
            var cached = workingCopies.open(organization, sha256);
            if (cached.isPresent()) {
                try (var converted = cached.get()) { return reader.apply(converted); }
                catch (IOException error) { throw new ApiException(ApiErrorCode.FILE_NOT_READY, "XLSX 工作副本读取失败"); }
            }
        }
        com.jsd.aird.shared.office.ExperimentWorkbookProgress.report(
                com.jsd.aird.shared.office.ExperimentWorkbookProgress.Stage.CONVERTING_WORKBOOK);
        var argument = com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode()
                .put("executable", libreOfficeExecutable).put("timeout", experimentWorkbookConversionTimeout.toMillis());
        return isolated.executeArtifact("normalize-xls", source, argument, sha256, (output, directory) -> {
            if (Files.size(output) > 512L * 1024 * 1024)
                throw new ApiException(ApiErrorCode.PAYLOAD_TOO_LARGE, "转换后的 XLSX 副本超过 512 MiB");
            var warning = directory.resolve("normalization-warning.txt");
            if (Files.isRegularFile(warning)) log.warn("XLS conversion: {}", Files.readString(warning));
            if (workingCopies != null) workingCopies.save(organization, sha256, output);
            try (var converted = Files.newInputStream(output)) { return reader.apply(converted); }
        });
    }

    public void normalizeXlsFile(Path source, Path output) throws IOException {
        try (var input = Files.newInputStream(source)) { validateMagic("XLS", input.readNBytes(8)); }
        var sourceFacts = readLegacyWorkbookFacts(source);
        convertWithLibreOffice("xls", "xlsx", "XLS", output.resolveSibling("lo"),
                target -> Files.copy(source, target), converted -> {
            try (var input = Files.newInputStream(converted)) { validateMagic("XLSX", input.readNBytes(4)); }
            Files.move(converted, output);
            return null;
        });
        try (var converted = new XSSFWorkbook(output.toFile())) {
            validateConvertedTable(sourceFacts, converted);
            var difference = xlsFidelityDifference(sourceFacts, converted);
            if (difference != null) Files.writeString(output.resolveSibling("normalization-warning.txt"), difference);
        } catch (ApiException error) {
            throw error;
        } catch (IOException | org.apache.poi.openxml4j.exceptions.InvalidFormatException | RuntimeException error) {
            throw invalidXlsConversion("转换结果不是可解析的 XLSX 文件");
        }
    }

    private void validateConvertedTable(LegacyWorkbookFacts source, XSSFWorkbook converted) {
        var target = workbookFacts(converted);
        if (!target.sheetNames().equals(source.sheetNames())) {
            throw invalidXlsConversion("转换后工作表数量、名称或顺序变化");
        }
        if (target.nonEmptyCells() < source.nonEmptyCells() || target.formulaCount() < source.formulaCount()
                || target.mergedRegions() < source.mergedRegions()) {
            throw invalidXlsConversion("转换后表格单元格、公式或合并区域丢失");
        }
    }

    private LegacyWorkbookFacts readLegacyWorkbookFacts(Path source) {
        try (var filesystem = new org.apache.poi.poifs.filesystem.POIFSFileSystem(source.toFile(), true);
             var workbook = new HSSFWorkbook(filesystem)) {
            return workbookFacts(workbook);
        } catch (IOException | RuntimeException error) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "XLS 文件损坏或无法读取");
        }
    }

    private Result passthrough(String name, String contentType, byte[] bytes, String format) {
        validateMagic(format, bytes);
        return new Result(name, name, contentType == null ? "application/octet-stream" : contentType,
                format, format, bytes, "PASSTHROUGH", "当前文件已是标准模板工作区格式");
    }

    private Result convertWorkbook(String name, byte[] bytes, String sourceFormat) {
        validateMagic(sourceFormat, bytes);
        var sourceFacts = legacyWorkbookFacts(bytes);
        var normalized = convertWithLibreOffice(bytes, "xls", "xlsx", sourceFormat);
        validateMagic("XLSX", normalized);
        var difference = xlsFidelityDifference(sourceFacts, normalized);
        if (difference != null) {
            return new Result(name, replaceExtension(name, "xlsx"), XLSX_MIME,
                    sourceFormat, "XLSX", normalized, "DEGRADED", "XLS 转换告警：" + difference);
        }
        return new Result(name, replaceExtension(name, "xlsx"), XLSX_MIME,
                sourceFormat, "XLSX", normalized, "NORMALIZED", "已通过 LibreOffice 高保真转换为标准 XLSX 工作区");
    }

    /**
     * Converts legacy binary Office files without rebuilding the document with
     * POI.  A POI value-only copy silently discards borders, fills, merges,
     * dimensions and other layout facts that the template recognizer needs.
     */
    private byte[] convertWithLibreOffice(
            byte[] bytes, String sourceExtension, String targetExtension, String sourceFormat
    ) {
        return convertWithLibreOffice(sourceExtension, targetExtension, sourceFormat, null,
                source -> Files.write(source, bytes), Files::readAllBytes);
    }

    @FunctionalInterface
    private interface SourceWriter { void write(Path source) throws IOException; }
    @FunctionalInterface
    private interface ConvertedReader<T> { T read(Path output) throws IOException; }

    private <T> T convertWithLibreOffice(String sourceExtension, String targetExtension, String sourceFormat,
                                        Path privateDirectory, SourceWriter writer, ConvertedReader<T> reader) {
        Path workDirectory = null;
        Process process = null;
        try {
            workDirectory = (privateDirectory == null ? Files.createTempDirectory("aird-lo-")
                    : Files.createDirectory(privateDirectory)).toAbsolutePath().normalize();
            Path sourceFile = workDirectory.resolve("source." + sourceExtension);
            Path outputFile = workDirectory.resolve("source." + targetExtension);
            Path diagnostic = workDirectory.resolve("conversion.log");
            Path profileDirectory = workDirectory.resolve("p");
            writer.write(sourceFile);
            Files.createDirectories(profileDirectory);

            process = new ProcessBuilder(
                    libreOfficeExecutable,
                    "--headless",
                    "--nologo",
                    "--nodefault",
                    "--nofirststartwizard",
                    "-env:UserInstallation=" + profileDirectory.toUri(),
                    "--convert-to",
                    targetExtension,
                    "--outdir",
                    workDirectory.toString(),
                    sourceFile.toString()
            ).directory(workDirectory.toFile()).redirectErrorStream(true)
                    .redirectOutput(diagnostic.toFile()).start();

            boolean completed = process.waitFor(Math.max(1, libreOfficeTimeout.toMillis()), TimeUnit.MILLISECONDS);
            if (!completed) {
                process.destroyForcibly();
                throw new ApiException(ApiErrorCode.FILE_NOT_READY,
                        sourceFormat + " 转换超时（" + libreOfficeTimeout.toSeconds()
                                + " 秒），请检查 LibreOffice 服务");
            }
            if (process.exitValue() != 0 || !Files.isRegularFile(outputFile)) {
                try (var stream = Files.newInputStream(diagnostic)) {
                    log.warn("LibreOffice {} conversion failed with exit code {}. Diagnostic: {}", sourceFormat,
                            process.exitValue(), new String(stream.readNBytes(4096), java.nio.charset.StandardCharsets.UTF_8));
                } catch (IOException ignored) {
                    log.warn("LibreOffice {} conversion failed with exit code {}", sourceFormat, process.exitValue());
                }
                throw new ApiException(ApiErrorCode.BAD_REQUEST,
                        "LibreOffice 未生成可用的 " + sourceFormat + " 转换文件");
            }
            return reader.read(outputFile);
        } catch (ApiException exception) {
            throw exception;
        } catch (IOException exception) {
            throw new ApiException(ApiErrorCode.FILE_NOT_READY,
                    "LibreOffice 转换器不可用，请配置 app.template-normalization.libreoffice.executable");
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new ApiException(ApiErrorCode.FILE_NOT_READY,
                    sourceFormat + " 转换任务已中断，请稍后重试");
        } finally {
            if (process != null && process.isAlive()) process.destroyForcibly();
            deleteTemporaryDirectory(workDirectory);
        }
    }

    private LegacyWorkbookFacts legacyWorkbookFacts(byte[] bytes) {
        try (var workbook = new HSSFWorkbook(new ByteArrayInputStream(bytes))) {
            return workbookFacts(workbook);
        } catch (IOException | RuntimeException exception) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "XLS 文件损坏或无法读取");
        }
    }

    private LegacyWorkbookFacts workbookFacts(Workbook workbook) {
        var sheetNames = new ArrayList<String>();
        int nonEmptyCells = 0;
        int styledCells = 0;
        int borderedCells = 0;
        int mergedRegions = 0;
        int formulaCount = 0;
        int customRowDimensions = 0;
        var columns = new ArrayList<ColumnLayout>();
        // BIFF8's built-in default cell format is XF 15. OOXML uses style 0.
        int defaultStyle = workbook instanceof HSSFWorkbook ? 15 : 0;
        for (int sheetIndex = 0; sheetIndex < workbook.getNumberOfSheets(); sheetIndex++) {
            var sheet = workbook.getSheetAt(sheetIndex);
            sheetNames.add(sheet.getSheetName());
            mergedRegions += sheet.getNumMergedRegions();
            for (Row row : sheet) {
                if (row.getZeroHeight() || row.getHeight() != sheet.getDefaultRowHeight()) customRowDimensions++;
                for (Cell cell : row) {
                    if (hasCellValue(cell)) nonEmptyCells++;
                    if (cell.getCellType() == CellType.FORMULA) formulaCount++;
                    if (cell.getCellStyle() != null && cell.getCellStyle().getIndex() != defaultStyle) styledCells++;
                    if (hasBorder(cell.getCellStyle())) borderedCells++;
                }
            }
            int defaultWidth = sheet.getDefaultColumnWidth() * 256;
            if (sheet instanceof XSSFSheet xlsx) {
                var format = xlsx.getCTWorksheet().getSheetFormatPr();
                if (format != null && format.isSetDefaultColWidth()) {
                    defaultWidth = (int) Math.round(format.getDefaultColWidth() * 256);
                }
            }
            var widths = new int[256];
            var hidden = new boolean[256];
            for (int column = 0; column < 256; column++) {
                hidden[column] = sheet.isColumnHidden(column);
                widths[column] = sheet instanceof XSSFSheet xlsx && xlsx.getColumnHelper().getColumn(column, false) == null
                        ? defaultWidth : sheet.getColumnWidth(column);
            }
            columns.add(new ColumnLayout(defaultWidth, widths, hidden));
        }
        return new LegacyWorkbookFacts(sheetNames, nonEmptyCells, styledCells, borderedCells,
                mergedRegions, formulaCount, customRowDimensions, columns, workbook.getAllPictures().size());
    }

    private String xlsFidelityDifference(LegacyWorkbookFacts source, byte[] converted) {
        try (var workbook = new XSSFWorkbook(new ByteArrayInputStream(converted))) {
            return xlsFidelityDifference(source, workbook);
        } catch (IOException | RuntimeException exception) {
            throw invalidXlsConversion("转换结果不是可解析的 XLSX 文件");
        }
    }

    private String xlsFidelityDifference(LegacyWorkbookFacts source, XSSFWorkbook workbook) {
            if (workbook.getNumberOfSheets() != source.sheetNames().size()) {
                return "工作表数量变化";
            }
            for (int index = 0; index < source.sheetNames().size(); index++) {
                if (!source.sheetNames().get(index).equals(workbook.getSheetName(index))) {
                    return "工作表名称或顺序变化";
                }
            }
            var target = workbookFacts(workbook);
            if (source.nonEmptyCells() > 0
                    && target.nonEmptyCells() < minimumRetained(source.nonEmptyCells(), 0.98d)) {
                return "转换后非空单元格丢失";
            }
            if (source.mergedRegions() > 0
                    && target.mergedRegions() < minimumRetained(source.mergedRegions(), 0.90d)) {
                return "转换后合并关系丢失";
            }
            if (source.styledCells() > 0
                    && target.styledCells() < minimumRetained(source.styledCells(), 0.90d)) {
                return "转换后单元格样式丢失";
            }
            if (source.borderedCells() > 0
                    && target.borderedCells() < minimumRetained(source.borderedCells(), 0.90d)) {
                return "转换后边框结构丢失";
            }
            if (source.formulaCount() > 0 && target.formulaCount() < source.formulaCount()) {
                return "转换后公式丢失";
            }
            if (source.customRowDimensions() > 0 && target.customRowDimensions() == 0) {
                return "转换后行高或隐藏行设置丢失";
            }
            for (int index = 0; index < source.columns().size(); index++) {
                if (columnLayoutChanged(source.columns().get(index), target.columns().get(index))) {
                    return "转换后列宽或隐藏列设置丢失";
                }
            }
            return target.pictureCount() < source.pictureCount() ? "转换后嵌入图片丢失" : null;
    }

    private boolean columnLayoutChanged(ColumnLayout source, ColumnLayout target) {
        // LibreOffice may encode a uniform BIFF8 range as the XLSX default width.
        // It may also rebase explicit widths on a different default font metric.
        boolean targetHasExplicitWidths = Arrays.stream(target.widths()).anyMatch(width -> width != target.defaultWidth());
        for (int column = 0; column < source.widths().length; column++) {
            if (source.hidden()[column] && !target.hidden()[column]
                    || !targetHasExplicitWidths && source.widths()[column] != source.defaultWidth()
                    && Math.abs(source.widths()[column] - target.widths()[column]) > 128) {
                return true;
            }
        }
        return false;
    }

    private int minimumRetained(int sourceCount, double ratio) {
        return Math.max(1, (int) Math.ceil(sourceCount * ratio));
    }

    private boolean hasCellValue(Cell cell) {
        return switch (cell.getCellType()) {
            case STRING -> !cell.getStringCellValue().isBlank();
            case NUMERIC, BOOLEAN, FORMULA, ERROR -> true;
            case BLANK, _NONE -> false;
        };
    }

    private boolean hasBorder(org.apache.poi.ss.usermodel.CellStyle style) {
        return style != null && (style.getBorderTop() != BorderStyle.NONE
                || style.getBorderRight() != BorderStyle.NONE
                || style.getBorderBottom() != BorderStyle.NONE
                || style.getBorderLeft() != BorderStyle.NONE);
    }

    private Result convertCsv(String name, byte[] bytes) {
        validateMagic("CSV", bytes);
        String text = decodeCsv(bytes);
        try (XSSFWorkbook output = new XSSFWorkbook(); ByteArrayOutputStream result = new ByteArrayOutputStream()) {
            Sheet sheet = output.createSheet("Sheet1");
            try (Reader reader = new StringReader(text)) {
                int rowNumber = 0;
                for (String line : readLines(reader)) {
                    Row row = sheet.createRow(rowNumber++);
                    List<String> values = parseCsvLine(line);
                    for (int column = 0; column < values.size(); column++) row.createCell(column).setCellValue(values.get(column));
                }
            }
            output.write(result);
            return new Result(name, replaceExtension(name, "xlsx"), XLSX_MIME,
                    "CSV", "XLSX", result.toByteArray(), "NORMALIZED", "已转换为标准 XLSX 工作区");
        } catch (IOException exception) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "CSV 文件无法解析或转换为标准 XLSX");
        }
    }

    private Result convertDoc(String name, byte[] bytes, boolean lenientPreview) {
        validateMagic("DOC", bytes);
        var sourceFacts = legacyDocFacts(bytes);
        var normalized = convertWithLibreOffice(bytes, "doc", "docx", "DOC");
        validateMagic("DOCX", normalized);
        try {
            validateDocConversion(sourceFacts, normalized);
        } catch (ApiException exception) {
            if (!lenientPreview) throw exception;
            return new Result(name, replaceExtension(name, "docx"), DOCX_MIME,
                    "DOC", "DOCX", normalized, "DEGRADED",
                    "已转换 DOCX，但高保真校验未完全通过（" + exception.getMessage()
                            + "），预览内容可能与原件存在差异");
        }
        return new Result(name, replaceExtension(name, "docx"), DOCX_MIME,
                "DOC", "DOCX", normalized, "NORMALIZED", "已通过 LibreOffice 转换为标准 DOCX 工作区");
    }

    private LegacyDocFacts legacyDocFacts(byte[] bytes) {
        try (HWPFDocument document = new HWPFDocument(new ByteArrayInputStream(bytes))) {
            var body = document.getRange();
            String text = normalizeDocumentText(WordExtractor.stripFields(body.text()));
            int tableCount = 0;
            int maxTableLevel = 0;
            int nonEmptyCells = 0;
            int mergedCells = 0;
            TableIterator tables = new TableIterator(body);
            while (tables.hasNext()) {
                Table table = tables.next();
                tableCount++;
                maxTableLevel = Math.max(maxTableLevel, table.getTableLevel());
                for (int rowIndex = 0; rowIndex < table.numRows(); rowIndex++) {
                    TableRow row = table.getRow(rowIndex);
                    for (int cellIndex = 0; cellIndex < row.numCells(); cellIndex++) {
                        TableCell cell = row.getCell(cellIndex);
                        if (!normalizeDocumentText(cell.text()).isBlank()) nonEmptyCells++;
                        if (cell.isMerged() || cell.isVerticallyMerged()) mergedCells++;
                    }
                }
            }
            return new LegacyDocFacts(text, tableCount, maxTableLevel, nonEmptyCells, mergedCells,
                    countCharacter(text, '?'), document.getPicturesTable().getAllPictures().size());
        } catch (IOException | RuntimeException exception) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "DOC 文件损坏或无法读取");
        }
    }

    private void validateDocConversion(LegacyDocFacts source, byte[] converted) {
        try (XWPFDocument document = new XWPFDocument(new ByteArrayInputStream(converted))) {
            var target = docxFacts(document);
            if (!source.text().isBlank() && characterCoverage(source.text(), target.text()) < 0.98d
                    || source.text().isBlank() && source.pictureCount() == 0 && target.text().isBlank()) {
                throw invalidDocConversion("转换后正文覆盖不足");
            }
            if (target.pictureCount() < source.pictureCount()) throw invalidDocConversion("转换后嵌入图片丢失");
            if (target.text().length() > source.text().length() * 1.20d + 100) {
                throw invalidDocConversion("转换后正文异常重复");
            }
            if (source.tableCount() > 0 && target.tableCount() < source.tableCount()) {
                throw invalidDocConversion("转换后表格数量减少");
            }
            if (source.maxTableLevel() > 0 && target.maxTableDepth() < source.maxTableLevel()) {
                throw invalidDocConversion("转换后表格层级丢失");
            }
            int minimumCells = (int) Math.floor(source.nonEmptyCells() * 0.90d);
            if (source.nonEmptyCells() > 0 && target.nonEmptyCells() < minimumCells) {
                throw invalidDocConversion("转换后非空单元格丢失");
            }
            if (source.mergedCells() > 0 && target.mergedCells() == 0) {
                throw invalidDocConversion("转换后合并单元格关系丢失");
            }
            if (target.questionMarks() > source.questionMarks() + 2) {
                throw invalidDocConversion("转换后出现异常问号，可能包含未清理的 Word 控制字符");
            }
            if (source.nonEmptyCells() > 0 && target.firstParagraph().equals(source.text())
                    && target.text().length() > target.firstParagraph().length()) {
                throw invalidDocConversion("整篇正文被错误复制到首段");
            }
        } catch (ApiException exception) {
            throw exception;
        } catch (IOException | RuntimeException exception) {
            throw invalidDocConversion("转换结果不是可解析的 DOCX 文件");
        }
    }

    private DocxFacts docxFacts(XWPFDocument document) {
        StringBuilder text = new StringBuilder();
        String firstParagraph = "";
        for (IBodyElement element : document.getBodyElements()) {
            if (element instanceof XWPFParagraph paragraph) {
                String value = normalizeDocumentText(paragraph.getText());
                if (firstParagraph.isBlank()) firstParagraph = value;
                text.append(value);
            } else if (element instanceof XWPFTable table) {
                appendTableText(table, text);
            }
        }
        var counters = new int[4];
        for (XWPFTable table : document.getTables()) collectTableFacts(table, 1, counters);
        String normalized = normalizeDocumentText(text.toString());
        return new DocxFacts(normalized, counters[0], counters[1], counters[2], counters[3],
                countCharacter(normalized, '?'), firstParagraph, document.getAllPictures().size());
    }

    private void appendTableText(XWPFTable table, StringBuilder text) {
        for (var row : table.getRows()) {
            for (var cell : row.getTableCells()) {
                for (IBodyElement element : cell.getBodyElements()) {
                    if (element instanceof XWPFParagraph paragraph) text.append(paragraph.getText());
                    else if (element instanceof XWPFTable nested) appendTableText(nested, text);
                }
            }
        }
    }

    private void collectTableFacts(XWPFTable table, int depth, int[] counters) {
        counters[0]++;
        counters[1] = Math.max(counters[1], depth);
        for (var row : table.getRows()) {
            for (XWPFTableCell cell : row.getTableCells()) {
                if (!normalizeDocumentText(cell.getText()).isBlank()) counters[2]++;
                var properties = cell.getCTTc().getTcPr();
                if (properties != null && (properties.isSetGridSpan() || properties.isSetVMerge())) counters[3]++;
                for (XWPFTable nested : cell.getTables()) collectTableFacts(nested, depth + 1, counters);
            }
        }
    }

    private double characterCoverage(String source, String target) {
        if (source.isBlank()) return target.isBlank() ? 1d : 0d;
        Map<Integer, Integer> available = new HashMap<>();
        target.codePoints().forEach(value -> available.merge(value, 1, Integer::sum));
        int matched = 0;
        for (int value : source.codePoints().toArray()) {
            int count = available.getOrDefault(value, 0);
            if (count > 0) {
                matched++;
                available.put(value, count - 1);
            }
        }
        return matched / (double) source.codePointCount(0, source.length());
    }

    private String normalizeDocumentText(String value) {
        if (value == null) return "";
        return value.replace("\u0007", "")
                .replace("\u000B", "")
                .replace("\u0001", "")
                .replace("\u0008", "")
                .replace("\uFFFD", "")
                .replaceAll("\\s+", "")
                .strip();
    }

    private int countCharacter(String value, char character) {
        int count = 0;
        for (int index = 0; index < value.length(); index++) if (value.charAt(index) == character) count++;
        return count;
    }

    private ApiException invalidDocConversion(String reason) {
        return new ApiException(ApiErrorCode.BAD_REQUEST, "DOC 高保真转换校验失败：" + reason);
    }

    private ApiException invalidXlsConversion(String reason) {
        return new ApiException(ApiErrorCode.BAD_REQUEST, "XLS 高保真转换校验失败：" + reason);
    }

    private void deleteTemporaryDirectory(Path directory) {
        if (directory == null || !Files.exists(directory)) return;
        try (var paths = Files.walk(directory)) {
            paths.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException ignored) {
                    // Best-effort cleanup of the unique conversion directory.
                }
            });
        } catch (IOException ignored) {
            // Best-effort cleanup of the unique conversion directory.
        }
    }

    private void validateMagic(String format, byte[] bytes) {
        if (bytes == null || bytes.length == 0) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, format + " 文件为空或损坏");
        }
        boolean ole2 = bytes.length >= 8
                && (bytes[0] & 0xff) == 0xd0 && (bytes[1] & 0xff) == 0xcf
                && (bytes[2] & 0xff) == 0x11 && (bytes[3] & 0xff) == 0xe0
                && (bytes[4] & 0xff) == 0xa1 && (bytes[5] & 0xff) == 0xb1
                && (bytes[6] & 0xff) == 0x1a && (bytes[7] & 0xff) == 0xe1;
        boolean zip = bytes.length >= 4 && bytes[0] == 'P' && bytes[1] == 'K'
                && bytes[2] == 3 && bytes[3] == 4;
        boolean valid = switch (format) {
            case "DOC", "XLS" -> ole2;
            case "DOCX", "XLSX" -> zip;
            default -> true;
        };
        if (!valid) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, format + " 文件格式与扩展名不一致或文件损坏");
        }
    }

    private void copyCellValue(Cell source, Cell target) {
        switch (source.getCellType()) {
            case STRING -> target.setCellValue(source.getStringCellValue());
            case NUMERIC -> target.setCellValue(source.getNumericCellValue());
            case BOOLEAN -> target.setCellValue(source.getBooleanCellValue());
            case FORMULA -> target.setCellFormula(source.getCellFormula());
            case ERROR -> target.setCellErrorValue(source.getErrorCellValue());
            default -> { }
        }
    }

    private String decodeCsv(byte[] bytes) {
        if (bytes.length >= 3 && (bytes[0] & 0xff) == 0xef && (bytes[1] & 0xff) == 0xbb && (bytes[2] & 0xff) == 0xbf) {
            return new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
        }
        try {
            var decoder = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT);
            return decoder.decode(ByteBuffer.wrap(bytes)).toString();
        } catch (CharacterCodingException ignored) {
            try {
                return Charset.forName("GBK").newDecoder()
                        .onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
                        .decode(ByteBuffer.wrap(bytes)).toString();
            } catch (CharacterCodingException exception) {
                throw new ApiException(ApiErrorCode.BAD_REQUEST, "CSV 编码无法识别，请保存为 UTF-8 或 GBK");
            }
        }
    }

    private List<String> readLines(Reader reader) throws IOException {
        List<String> lines = new ArrayList<>();
        StringBuilder line = new StringBuilder();
        int value;
        while ((value = reader.read()) >= 0) {
            if (value == '\n') { lines.add(line.toString()); line.setLength(0); }
            else if (value != '\r') line.append((char) value);
        }
        if (!line.isEmpty() || lines.isEmpty()) lines.add(line.toString());
        return lines;
    }

    private List<String> parseCsvLine(String line) {
        List<String> values = new ArrayList<>();
        StringBuilder value = new StringBuilder();
        boolean quoted = false;
        for (int i = 0; i < line.length(); i++) {
            char current = line.charAt(i);
            if (current == '"') {
                if (quoted && i + 1 < line.length() && line.charAt(i + 1) == '"') { value.append('"'); i++; }
                else quoted = !quoted;
            } else if (current == ',' && !quoted) { values.add(value.toString()); value.setLength(0); }
            else value.append(current);
        }
        values.add(value.toString());
        return values;
    }

    private String extension(String name) {
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    private String replaceExtension(String name, String extension) {
        int dot = name.lastIndexOf('.');
        return (dot < 0 ? name : name.substring(0, dot)) + "." + extension;
    }

    public record Result(
            String originalName,
            String normalizedName,
            String normalizedContentType,
            String originalFormat,
            String normalizedFormat,
            byte[] normalizedBytes,
            String normalizationStatus,
            String normalizationMessage
    ) { }

    private record LegacyWorkbookFacts(
            List<String> sheetNames,
            int nonEmptyCells,
            int styledCells,
            int borderedCells,
            int mergedRegions,
            int formulaCount,
            int customRowDimensions,
            List<ColumnLayout> columns,
            int pictureCount
    ) { }

    private record ColumnLayout(int defaultWidth, int[] widths, boolean[] hidden) { }

    private record LegacyDocFacts(String text, int tableCount, int maxTableLevel, int nonEmptyCells,
                                  int mergedCells, int questionMarks, int pictureCount) { }

    private record DocxFacts(String text, int tableCount, int maxTableDepth, int nonEmptyCells,
                             int mergedCells, int questionMarks,
                             String firstParagraph, int pictureCount) { }
}
