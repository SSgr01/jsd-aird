package com.jsd.aird.mfg.inventory.application;

import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;

@Service
public class MonthlyStocktakeExcelImportService {
    public record ImportResult(MonthlyStocktakeService.Detail detail, int imported, int skippedBlank,
                               int skippedConfirmed, List<Integer> skippedInvalid) { }
    private record Quantity(UUID lineId, BigDecimal value) { }

    private final JdbcTemplate jdbc;
    private final MonthlyStocktakeService stocktakes;
    public MonthlyStocktakeExcelImportService(JdbcTemplate jdbc, MonthlyStocktakeService stocktakes) {
        this.jdbc = jdbc;
        this.stocktakes = stocktakes;
    }

    @Transactional
    public ImportResult importFile(UUID stocktakeId, MultipartFile file) {
        var actor = ActorContext.required();
        var statuses = jdbc.query("SELECT status FROM mfg.inventory_stocktake WHERE id=? AND organization_id=? FOR UPDATE",
                (rs, ignored) -> rs.getString(1), stocktakeId, actor.organizationId());
        if (statuses.isEmpty()) throw invalid("盘点单不存在");
        if (!"OPEN".equals(statuses.getFirst())) throw invalid("盘点单已关闭");
        var detail = stocktakes.get(stocktakeId);
        if (!"DRAFT".equals(detail.header().reviewStatus()) && !"REJECTED".equals(detail.header().reviewStatus()))
            throw invalid("盘点单已提交审核，暂不可导入 Excel");
        if (file.getOriginalFilename() == null || !file.getOriginalFilename().toLowerCase(java.util.Locale.ROOT).matches(".*\\.xlsx?"))
            throw invalid("仅支持 Excel 文件（.xlsx 或 .xls）");
        if (file.getSize() > 10 * 1024 * 1024) throw invalid("Excel 文件不能超过 10 MB");
        var known = new HashMap<Integer, MonthlyStocktakeService.Line>();
        detail.lines().forEach(line -> known.put(line.lineNo(), line));
        var seen = new HashSet<Integer>();
        var quantities = new ArrayList<Quantity>();
        var invalidLines = new ArrayList<Integer>();
        int blank = 0;
        int confirmed = 0;
        try (var stream = file.getInputStream(); var workbook = WorkbookFactory.create(stream)) {
            if (workbook.getNumberOfSheets() == 0) throw invalid("Excel 文件没有工作表");
            var sheet = workbook.getSheetAt(0);
            var formatter = new DataFormatter();
            var metadata = sheet.getRow(0);
            var heading = sheet.getRow(1);
            if (!"月度库存盘点表".equals(cell(metadata, 0, formatter))
                    || !List.of("行号", "物料编码", "物料名称", "批号", "库位", "账面数量 KG", "实盘数量 KG")
                    .equals(java.util.stream.IntStream.range(0, 7).mapToObj(index -> cell(heading, index, formatter)).toList()))
                throw invalid("文件格式不符，请使用本盘点单导出的 Excel 表");
            var expectedScope = detail.header().scope() == com.jsd.aird.mfg.inventory.domain.InventoryModels.Scope.RND ? "研发" : "生产";
            if (!(detail.header().month() + " " + expectedScope).equals(cell(metadata, 1, formatter)))
                throw invalid("Excel 的月份或库存类型与当前盘点单不一致");
            if (sheet.getLastRowNum() > 10002) throw invalid("Excel 行数过多");
            for (int index = 2; index <= sheet.getLastRowNum(); index++) {
                var row = sheet.getRow(index);
                if (row == null) continue;
                var lineText = cell(row, 0, formatter);
                var amountText = cell(row, 6, formatter);
                if (lineText.isBlank() && amountText.isBlank()) continue;
                int lineNo;
                try { lineNo = Integer.parseInt(lineText); }
                catch (NumberFormatException failure) { throw invalid("Excel 第 " + (index + 1) + " 行的行号无效"); }
                if (!seen.add(lineNo)) throw invalid("Excel 行号 " + lineNo + " 重复");
                var line = known.get(lineNo);
                if (line == null) throw invalid("Excel 行号 " + lineNo + " 不属于当前盘点单");
                if (!line.productCode().equalsIgnoreCase(cell(row, 1, formatter))
                        || !line.batchNo().equalsIgnoreCase(cell(row, 3, formatter))
                        || !line.storageLocation().equalsIgnoreCase(cell(row, 4, formatter)))
                    throw invalid("Excel 行号 " + lineNo + " 的物料、批号或库位不匹配");
                if (amountText.isBlank()) { blank++; continue; }
                if (line.confirmedAt() != null) { confirmed++; continue; }
                BigDecimal value;
                try {
                    var amountCell = row.getCell(6);
                    value = amountCell.getCellType() == CellType.NUMERIC
                            ? BigDecimal.valueOf(amountCell.getNumericCellValue())
                            : new BigDecimal(amountText.replace(",", ""));
                    value = value.stripTrailingZeros();
                } catch (NumberFormatException failure) {
                    throw invalid("Excel 行号 " + lineNo + " 的实盘数量不是数字");
                }
                if (value.signum() < 0 || value.scale() > 6 || value.precision() - value.scale() > 14) {
                    invalidLines.add(lineNo);
                    continue;
                }
                quantities.add(new Quantity(line.id(), value));
            }
        } catch (ApiException failure) {
            throw failure;
        } catch (Exception failure) {
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "Excel 文件无法读取，请检查文件格式", failure);
        }
        if (quantities.isEmpty()) throw invalid(invalidLines.isEmpty()
                ? "Excel 中没有可导入的未确认实盘数量"
                : "Excel 实盘数量无有效行；负数或超过六位小数的行号：" + invalidLines);
        for (var quantity : quantities) jdbc.update("""
                UPDATE mfg.inventory_stocktake_line
                SET recognized_kg=?,recognition_issue=NULL,recognition_confidence=NULL,recognized_file_id=NULL
                WHERE id=? AND stocktake_id=? AND confirmed_at IS NULL
                """, quantity.value(), quantity.lineId(), stocktakeId);
        return new ImportResult(stocktakes.get(stocktakeId), quantities.size(), blank, confirmed, List.copyOf(invalidLines));
    }

    private static String cell(org.apache.poi.ss.usermodel.Row row, int index, DataFormatter formatter) {
        return row == null ? "" : formatter.formatCellValue(row.getCell(index)).trim();
    }

    private static ApiException invalid(String message) {
        return new ApiException(ApiErrorCode.VALIDATION_ERROR, message);
    }
}
