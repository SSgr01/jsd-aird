package com.jsd.aird.shared.office;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.resource.OperationBudget;
import com.jsd.aird.shared.resource.WorkingMemory;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;

public final class WorkbookRowArtifacts {
    public static final int ROWS_PER_ARTIFACT = 512;
    public static final long MAX_ARTIFACT_BYTES = 64L * 1024 * 1024;
    public static final String DIRECTORY = "rows";
    private WorkbookRowArtifacts() {}

    public static boolean validName(String name) {
        return name.matches("sheet-[1-9][0-9]{0,5}-[0-9]{1,4}\\.json");
    }

    public static String name(String sheet, int rowGroup) {
        return sheet + "-" + rowGroup + ".json";
    }

    public static void write(ObjectMapper mapper, Path directory, String name, ObjectNode batch) throws IOException {
        var temporary = Files.createTempFile(directory, "rows-", ".tmp");
        try {
            mapper.writeValue(temporary.toFile(), batch);
            requireSize(temporary);
            Files.move(temporary, directory.resolve(name), java.nio.file.StandardCopyOption.ATOMIC_MOVE);
        } finally {
            Files.deleteIfExists(temporary);
        }
    }

    public static ObjectNode batch(ObjectMapper mapper, Path file) throws IOException {
        requireSize(file);
        if (!(mapper.readTree(file.toFile()) instanceof ObjectNode content)
                || !content.path("cells").isObject() || !content.path("styles").isObject()
                || !content.path("formulas").isIntegralNumber())
            throw new IOException("Invalid workbook row artifact");
        return content;
    }

    public static void read(ObjectMapper mapper, JsonNode snapshot, Path directory, long manifestBytes) throws IOException {
        long bytes = manifestBytes;
        var pending = new ArrayList<RowArtifact>();
        for (var value : snapshot.path("sheets")) {
            var sheet = (ObjectNode) value;
            var files = sheet.remove("_rowArtifacts");
            if (files == null) continue;
            var cells = sheet.putObject("cellData");
            for (var entry : files) {
                var name = entry.asText();
                if (!validName(name) || !name.startsWith(sheet.path("id").asText() + "-"))
                    throw new IOException("Invalid workbook row artifact name");
                var file = directory.resolve(DIRECTORY).resolve(name);
                bytes = Math.addExact(bytes, requireSize(file));
                pending.add(new RowArtifact(cells, file));
            }
        }
        long memory = Math.multiplyExact(bytes, 4);
        if (memory > WorkingMemory.limit())
            throw new ApiException(ApiErrorCode.PAYLOAD_TOO_LARGE, "工作表内容超过当前工作簿容量");
        if (OperationBudget.active()) OperationBudget.hold(WorkingMemory.reserve(memory));
        for (var artifact : pending)
            artifact.target().setAll((ObjectNode) batch(mapper, artifact.file()).path("cells"));
    }

    private static long requireSize(Path file) throws IOException {
        long bytes = Files.size(file);
        if (bytes > MAX_ARTIFACT_BYTES)
            throw new ApiException(ApiErrorCode.PAYLOAD_TOO_LARGE, "工作表行批次超过解析容量");
        return bytes;
    }

    private record RowArtifact(ObjectNode target, Path file) {}
}
