package com.jsd.aird.shared.web;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.context.request.ServletWebRequest;

public final class FileRevalidation {
    private FileRevalidation() {}

    public static com.jsd.aird.ops.api.FileStorageFacade.Slice select(HttpServletResponse response,
            String variant, String hash, long size, boolean ranges) {
        if (unchanged(response, variant, hash)) return null;
        if (ranges && RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs) {
            var request = attrs.getRequest();
            response.setHeader("Accept-Ranges", "bytes");
            if ("HEAD".equals(request.getMethod())) {
                response.setContentLengthLong(size);
                return null;
            }
            String header = request.getHeader("Range");
            if (header != null && header.startsWith("bytes=") && !header.contains(",")
                    && request.getHeader("If-Range") == null) {
                try {
                    var range = org.springframework.http.HttpRange.parseRanges(header).getFirst();
                    long start = range.getRangeStart(size);
                    long end = range.getRangeEnd(size);
                    if (start < 0 || start > end || end >= size) throw new IllegalArgumentException();
                    response.setStatus(206);
                    response.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + size);
                    return new com.jsd.aird.ops.api.FileStorageFacade.Slice(start, end - start + 1);
                } catch (IllegalArgumentException | java.util.NoSuchElementException invalid) {
                    response.setStatus(416);
                    response.setHeader("Content-Range", "bytes */" + size);
                    return null;
                }
            }
        }
        return new com.jsd.aird.ops.api.FileStorageFacade.Slice(0, size);
    }

    /** Call only after checking access to the current file. */
    public static boolean unchanged(HttpServletResponse response, String variant, String checksum) {
        if (checksum == null || checksum.isBlank() ||
                !(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs)) {
            response.setHeader("Cache-Control", "private, no-store");
            return false;
        }
        response.setHeader("Cache-Control", "private, no-cache, must-revalidate");
        return new ServletWebRequest(attrs.getRequest(), response)
                .checkNotModified("W/\"" + variant + "-" + checksum + "\"");
    }
}
