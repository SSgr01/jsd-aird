package com.jsd.aird.mfg.upload.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

/** Reads the material table from the saved production workbook. Quantities are KG. */
public final class ProductionMaterialReader {
    private ProductionMaterialReader() { }

    public record Material(String key, String name, String batch, BigDecimal quantityKg) { }

    public static List<Material> read(JsonNode snapshot) {
        var result = new ArrayList<Material>();
        if (snapshot == null) return List.of();
        for (var sheetEntry = snapshot.path("sheets").fields(); sheetEntry.hasNext();) {
            var sheet = sheetEntry.next();
            var cells = sheet.getValue().path("cellData");
            var header = header(cells);
            if (header == null) continue;
            if (!"KG".equalsIgnoreCase(text(cells, header.row() + 1, header.plannedColumn()))
                    || !"KG".equalsIgnoreCase(text(cells, header.row() + 1, header.actualColumn()))) {
                throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "生产单投料量单位必须为 KG");
            }
            for (int row = header.row() + 2, blanks = 0; row < header.row() + 502 && blanks < 3; row++) {
                var name = text(cells, row, header.materialColumn());
                if (name.isBlank()) { blanks++; continue; }
                blanks = 0;
                var actual = text(cells, row, header.actualColumn());
                var planned = text(cells, row, header.plannedColumn());
                var quantity = number(actual.isBlank() ? planned : actual, name);
                if (quantity.signum() <= 0) {
                    throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "原料“" + name + "”的投料量必须大于 0");
                }
                var batch = header.batchColumn() < 0 ? "" : text(cells, row, header.batchColumn());
                result.add(new Material(sheet.getKey() + ":" + row, name, batch, quantity));
            }
        }
        if (result.isEmpty()) {
            int index = 0;
            for (var row : snapshot.path("productionBusiness").path("materialRows")) {
                var name = row.path("material").asText("").trim();
                if (name.isBlank()) continue;
                var actual = row.path("actual").asText("");
                var planned = row.path("theoretical").asText("");
                var quantity = number(actual.isBlank() || "0".equals(actual) ? planned : actual, name);
                if (quantity.signum() <= 0)
                    throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "原料“" + name + "”的投料量必须大于 0");
                result.add(new Material("business:" + index++, name, row.path("batch").asText(""), quantity));
            }
        }
        return List.copyOf(result);
    }

    private static Header header(JsonNode cells) {
        for (int row = 0; row < 100; row++) {
            int material = -1, planned = -1, actual = -1, batch = -1;
            for (int column = 0; column < 60; column++) {
                var label = text(cells, row, column).replaceAll("\\s+", "");
                if (label.contains("原料编号") || label.contains("原料名称")) material = column;
                if (label.contains("配方比例") || label.contains("理论用量")) planned = column;
                if (label.contains("实际投料量") || label.contains("实际用量")) actual = column;
                if (label.equals("批号") || label.equals("批次")) batch = column;
            }
            if (material >= 0 && planned >= 0 && actual >= 0)
                return new Header(row, material, planned, actual, batch);
        }
        return null;
    }

    private static String text(JsonNode cells, int row, int column) {
        if (column < 0) return "";
        var value = cells.path(String.valueOf(row)).path(String.valueOf(column)).path("v");
        return value.isMissingNode() || value.isNull() ? "" : value.asText("").trim();
    }

    private static BigDecimal number(String value, String name) {
        try { return new BigDecimal(value.replace(",", "").trim()); }
        catch (RuntimeException exception) {
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "原料“" + name + "”缺少有效的 KG 投料量");
        }
    }

    private record Header(int row, int materialColumn, int plannedColumn, int actualColumn, int batchColumn) { }
}
