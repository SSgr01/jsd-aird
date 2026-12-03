package com.jsd.aird.ops.application.port;

import java.io.InputStream;
import java.util.function.Function;

/** Shared boundary for normalizing legacy Office files for imports and previews. */
public interface TemplateOfficeNormalizationFacade {

    NormalizedOfficeFile normalizeOfficeFile(String originalName, String contentType, byte[] source);

    /**
     * Lenient variant for browser preview: converted files are returned even
     * when high-fidelity validation reports layout differences.
     */
    NormalizedOfficeFile normalizeOfficeFileForPreview(String originalName, String contentType, byte[] source);

    default <T> T readNormalizedXls(java.util.UUID organization, String name, InputStream source, String sha256,
                                    Function<InputStream, T> reader) {
        try {
            var bytes = com.jsd.aird.shared.resource.BoundedStreams.readBytes(source, 512L * 1024 * 1024);
            var normalized = normalizeOfficeFile(name, "application/vnd.ms-excel", bytes);
            return reader.apply(new java.io.ByteArrayInputStream(normalized.content()));
        } catch (java.io.IOException error) {
            throw new com.jsd.aird.shared.error.ApiException(
                    com.jsd.aird.shared.error.ApiErrorCode.FILE_NOT_READY, "实验 XLS 原件读取失败");
        }
    }

    record NormalizedOfficeFile(
            String originalName,
            String normalizedName,
            String normalizedContentType,
            String originalFormat,
            String normalizedFormat,
            byte[] content,
            String status,
            String message
    ) { }
}
