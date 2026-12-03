package com.jsd.aird.rnd.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.kb.api.DocumentParser;
import com.jsd.aird.kb.api.OcrMode;
import com.jsd.aird.shared.office.ExperimentImagePdfConverter;
import com.jsd.aird.shared.office.WorkbookImageStore;
import com.jsd.aird.shared.resource.BoundedStreams;
import com.jsd.aird.shared.resource.OperationBudget;
import com.jsd.aird.shared.security.Actor;
import com.jsd.aird.shared.security.ActorContext;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Base64;
import java.util.HashMap;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

record ExperimentEmbeddedImageOcr(ObjectMapper json, DocumentParser mineru, WorkbookImageStore images) {
    private static final int MAX_IMAGE_BYTES = 20 * 1024 * 1024;
    private static final int MAX_TEXT_LENGTH = 32_000;

    void writeToDraft(ObjectNode snapshot, ArrayNode results, boolean workbook) {
        var recognized = new ArrayList<JsonNode>();
        for (var result : results) {
            if ("COMPLETED".equals(result.path("status").asText()) && !result.path("text").asText().isBlank()) {
                recognized.add(result);
            }
        }
        if (recognized.isEmpty()) return;
        if (workbook) {
            appendOcrCells(snapshot, recognized);
            return;
        }
        boolean written = appendOcrParagraphs(snapshot, recognized);
        if (!written) return;
        // The draft owns the editable text. Keep the source and status without a second display copy.
        for (var result : recognized) ((ObjectNode) result).remove("text");
    }

    private boolean appendOcrParagraphs(ObjectNode snapshot, List<JsonNode> results) {
        if (!(snapshot.path("body") instanceof ObjectNode body)
                || !(body.path("paragraphs") instanceof ArrayNode paragraphs)) return false;
        var original = body.path("dataStream").asText();
        if (!original.endsWith("\r\n")) return false;
        int terminal = original.length() - 1;
        var stream = new StringBuilder(original.substring(0, terminal));
        for (var result : results) {
            appendParagraph(stream, paragraphs, "图片 OCR · " + result.path("drawingId").asText());
            for (var line : lines(result)) appendParagraph(stream, paragraphs, line);
        }
        for (var section : body.path("sectionBreaks")) {
            if (section.path("startIndex").asInt(-1) == terminal) {
                ((ObjectNode) section).put("startIndex", stream.length());
            }
        }
        body.put("dataStream", stream.append('\n').toString());
        return true;
    }

    private void appendParagraph(StringBuilder stream, ArrayNode paragraphs, String text) {
        paragraphs.addObject().put("startIndex", stream.length()).put("paragraphIndex", 0);
        stream.append(text).append('\r');
    }

    private void appendOcrCells(ObjectNode snapshot, List<JsonNode> results) {
        var nextRows = new HashMap<String, Integer>();
        for (var entry : results) {
            var result = (ObjectNode) entry;
            var sheetId = result.path("sheetId").asText();
            if (!(snapshot.path("sheets").path(sheetId) instanceof ObjectNode sheet)) continue;
            var cells = sheet.withObject("/cellData");
            int firstFreeRow = nextRows.computeIfAbsent(sheetId, ignored -> {
                int lastRow = -1;
                for (var row : cells.properties()) {
                    lastRow = Math.max(lastRow, Integer.parseInt(row.getKey()));
                }
                for (var merge : sheet.path("mergeData")) {
                    lastRow = Math.max(lastRow, merge.path("endRow").asInt(-1));
                }
                for (var image : results) {
                    if (sheetId.equals(image.path("sheetId").asText())) {
                        lastRow = Math.max(lastRow, image.path("imageEndRow").asInt(-1));
                    }
                }
                return lastRow + 1;
            });
            var textLines = lines(result);
            if (firstFreeRow + textLines.length > 1_048_576) continue;
            int row = firstFreeRow;
            for (var line : textLines) {
                cells.putObject(Integer.toString(row++)).putObject("0").put("v", line).put("t", 1);
            }
            sheet.put("rowCount", Math.max(sheet.path("rowCount").asInt(), row));
            nextRows.put(sheetId, row);
            result.remove("text");
        }
    }

    private String[] lines(JsonNode result) {
        return result.path("text").asText().replaceAll("[\\p{Cc}&&[^\\t\\r\\n]]", "").split("\\R");
    }

    ArrayNode read(JsonNode snapshot, Actor actor, UUID sourceId, boolean workbook) {
        var results = json.createArrayNode();
        var bySource = new HashMap<String, ObjectNode>();
        long deadline = workbook ? System.nanoTime() + TimeUnit.SECONDS.toNanos(30) : Long.MAX_VALUE;
        for (var drawing : snapshot.path("drawings")) {
            add(results, bySource, drawing, "", actor, sourceId, deadline);
        }
        for (var resource : snapshot.path("resources")) {
            if (!"SHEET_DRAWING_PLUGIN".equals(resource.path("name").asText())) continue;
            try {
                var drawings = resource.path("data");
                if (drawings.isTextual()) drawings = json.readTree(drawings.textValue());
                for (var sheet : drawings) {
                    for (var drawing : sheet.path("data")) {
                        var sheetId = drawing.path("subUnitId").asText();
                        var name = snapshot.path("sheets").path(sheetId).path("name").asText(sheetId);
                        add(results, bySource, drawing, name, actor, sourceId, deadline);
                    }
                }
            } catch (IOException error) {
                results.addObject().put("status", "FAILED").put("message", "无法读取 Excel 图片清单");
            }
        }
        return results;
    }

    private void add(ArrayNode results, HashMap<String, ObjectNode> bySource, JsonNode drawing,
                     String sheet, Actor actor, UUID sourceId, long deadline) {
        var source = drawing.path("source").asText();
        if (source.isBlank()) return;
        OperationBudget.check();
        var recognized = bySource.computeIfAbsent(source, key -> recognizeWithin(key, actor, sourceId, deadline));
        if (recognized == null) return;
        var result = recognized.deepCopy();
        result.put("drawingId", drawing.path("drawingId").asText());
        if (!sheet.isBlank()) {
            result.put("sheetName", sheet);
            result.put("sheetId", drawing.path("subUnitId").asText());
            result.put("imageEndRow", drawing.path("sheetTransform").path("to").path("row").asInt(-1));
        }
        results.add(result);
    }

    private ObjectNode recognizeWithin(String source, Actor actor, UUID sourceId, long deadline) {
        if (deadline == Long.MAX_VALUE || !mineru.isConfigured()) return recognize(source, actor, sourceId);
        long remainingMillis = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime());
        if (remainingMillis <= 0) return null;
        var task = new FutureTask<>(OperationBudget.propagate(() -> {
            ActorContext.set(actor);
            try {
                return recognize(source, actor, sourceId);
            } finally {
                ActorContext.clear();
            }
        }));
        Thread.startVirtualThread(task);
        try {
            return task.get(remainingMillis, TimeUnit.MILLISECONDS);
        } catch (TimeoutException error) {
            return null;
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            OperationBudget.check();
            throw new IllegalStateException(error);
        } catch (ExecutionException error) {
            OperationBudget.check();
            return json.createObjectNode().put("status", "FAILED").put("message", "图片 OCR 未完成");
        } finally {
            task.cancel(true);
        }
    }

    private ObjectNode recognize(String source, Actor actor, UUID sourceId) {
        var result = json.createObjectNode();
        if (!mineru.isConfigured()) {
            return result.put("status", "UNAVAILABLE").put("message", "MinerU OCR 尚未配置");
        }
        try {
            var pdf = ExperimentImagePdfConverter.convert(readImage(source, sourceId));
            var document = mineru.parse(new ByteArrayInputStream(pdf), UUID.randomUUID() + ".pdf",
                    new DocumentParser.ParseContext(actor.organizationId(), actor.userId(), sourceId,
                            "application/pdf", pdf.length, OcrMode.ON, false));
            var text = new StringBuilder();
            for (var block : document.blocks()) {
                var content = block.content();
                if (content == null || content.isBlank()) continue;
                if (!text.isEmpty()) text.append('\n');
                text.append(content, 0, Math.min(content.length(), MAX_TEXT_LENGTH - text.length()));
                if (text.length() >= MAX_TEXT_LENGTH) break;
            }
            return result.put("status", text.isEmpty() ? "NO_TEXT" : "COMPLETED").put("text", text.toString());
        } catch (IOException | RuntimeException error) {
            OperationBudget.check();
            return result.put("status", "FAILED").put("message", "图片 OCR 未完成");
        }
    }

    private byte[] readImage(String source, UUID sourceId) throws IOException {
        var prefix = WorkbookImageStore.URL_PREFIX + sourceId + "/";
        if (source.startsWith(prefix) && images != null) {
            var file = source.substring(prefix.length());
            if (file.matches("[a-f0-9]{64}\\.(png|jpg|jpeg|gif|bmp)")) {
                try (var image = images.open(sourceId, file)) {
                    return BoundedStreams.readBytes(image.stream(), MAX_IMAGE_BYTES);
                }
            }
        }
        int separator = source.indexOf(',');
        if (source.startsWith("data:image/") && separator > 0 && source.substring(0, separator).endsWith(";base64")
                && source.length() - separator <= (MAX_IMAGE_BYTES + 2) / 3 * 4 + 1) {
            return Base64.getDecoder().decode(source.substring(separator + 1));
        }
        throw new IOException("Unsupported embedded image source");
    }
}
