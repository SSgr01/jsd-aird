package com.jsd.aird.rnd.application;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.jsd.aird.kb.api.DocumentParser.TextBlock;
import com.jsd.aird.ops.application.port.FileStorageFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.office.EmbeddedOfficeImage;
import com.jsd.aird.shared.resource.BoundedStreams;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.poi.openxml4j.exceptions.InvalidFormatException;
import org.apache.poi.util.Units;
import org.apache.poi.xwpf.usermodel.XWPFDocument;

/** Projects MinerU's ordered blocks and stored pictures through the existing Word importer. */
final class ExperimentPdfOcrDocument {
    private static final int MAX_IMAGE_BYTES = 5 * 1024 * 1024;
    private static final int MAX_DOCUMENT_IMAGE_BYTES = 16 * 1024 * 1024;
    private static final String IMAGE_PLACEHOLDER = "[图片]";
    private static final String CHART_PLACEHOLDER = "[图表]";

    private ExperimentPdfOcrDocument() { }

    static byte[] withPictures(List<TextBlock> blocks, FileStorageFacade files, UUID organizationId) {
        var picturesByBlock = new ArrayList<List<EmbeddedOfficeImage>>(blocks.size());
        int remaining = MAX_DOCUMENT_IMAGE_BYTES;
        for (var block : blocks) {
            var pictures = new ArrayList<EmbeddedOfficeImage>();
            for (var assetId : pictureIds(block)) {
                if (remaining == 0) break;
                var picture = readPicture(files, organizationId, assetId, Math.min(MAX_IMAGE_BYTES, remaining));
                if (picture == null) continue;
                pictures.add(picture);
                remaining -= picture.bytes().length;
            }
            picturesByBlock.add(pictures);
        }
        if (remaining == MAX_DOCUMENT_IMAGE_BYTES) return null;

        try (var document = new XWPFDocument(); var output = new ByteArrayOutputStream()) {
            for (int index = 0; index < blocks.size(); index++) {
                var block = blocks.get(index);
                var pictures = picturesByBlock.get(index);
                for (var picture : pictures) {
                    var scale = Math.min(1d, Math.min(570d / picture.width(), 720d / picture.height()));
                    var run = document.createParagraph().createRun();
                    try (var input = new ByteArrayInputStream(picture.bytes())) {
                        run.addPicture(input, picture.pictureType(), "mineru-image." + picture.extension(),
                                Units.pixelToEMU(Math.max(1, (int) Math.round(picture.width() * scale))),
                                Units.pixelToEMU(Math.max(1, (int) Math.round(picture.height() * scale))));
                    }
                }
                var text = block.content();
                if (text == null || text.isBlank()) continue;
                if (!pictures.isEmpty() && (IMAGE_PLACEHOLDER.equals(text) || CHART_PLACEHOLDER.equals(text))) continue;
                for (var line : text.split("\\R")) {
                    if (!line.isBlank()) document.createParagraph().createRun().setText(line);
                }
            }
            document.write(output);
            return output.toByteArray();
        } catch (IOException | InvalidFormatException exception) {
            throw new ApiException(ApiErrorCode.FILE_NOT_READY, "PDF 识别结果无法生成 Word 草稿");
        }
    }

    private static List<String> pictureIds(TextBlock block) {
        var ids = new ArrayList<String>();
        var attributes = block.attributes();
        if (attributes.get("assetFileId") instanceof String id) ids.add(id);
        if (attributes.get("cells") instanceof List<?> cells) {
            for (var cell : cells) {
                if (cell instanceof Map<?, ?> value && value.get("images") instanceof List<?> images) {
                    for (var image : images) {
                        if (image instanceof Map<?, ?> valueImage && valueImage.get("assetFileId") instanceof String id) {
                            ids.add(id);
                        }
                    }
                }
            }
        }
        return ids;
    }

    private static EmbeddedOfficeImage readPicture(FileStorageFacade files, UUID organizationId, String id, int limit) {
        try {
            var image = files.open(organizationId, UUID.fromString(id));
            try (var stream = image.stream()) {
                if (image.size() > limit || image.contentType() == null || !image.contentType().startsWith("image/")) return null;
                var bytes = BoundedStreams.readBytes(stream, limit);
                var source = "data:" + image.contentType() + ";base64," + Base64.getEncoder().encodeToString(bytes);
                var picture = EmbeddedOfficeImage.read(JsonNodeFactory.instance.objectNode().put("source", source),
                        JsonNodeFactory.instance.arrayNode());
                return picture.bytes().length <= limit ? picture : null;
            }
        } catch (IOException | IllegalArgumentException ignored) {
            return null;
        } catch (ApiException exception) {
            if (exception.errorCode() == ApiErrorCode.NOT_FOUND || exception.errorCode() == ApiErrorCode.PAYLOAD_TOO_LARGE) return null;
            throw exception;
        }
    }
}
