package com.jsd.aird.shared.web;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import static org.assertj.core.api.Assertions.assertThat;

class FileRevalidationTest {
    @Test
    void readsOnlySelectedBytes(@org.junit.jupiter.api.io.TempDir java.nio.file.Path root) throws Exception {
        var storage = new com.jsd.aird.ops.infrastructure.LocalFileObjectStorage(root.toString());
        java.nio.file.Files.writeString(root.resolve("sample"), "0123456789");
        var previous = RequestContextHolder.getRequestAttributes();
        try {
            for (String range : java.util.List.of("bytes=3-5", "bytes=-3", "bytes=10-")) {
                var request = new MockHttpServletRequest("GET", "/content");
                request.addHeader("Range", range);
                RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
                var response = new MockHttpServletResponse();
                var slice = FileRevalidation.select(response, "original", "abc", 10, true);
                if (range.equals("bytes=10-")) {
                    assertThat(slice).isNull();
                    assertThat(response.getStatus()).isEqualTo(416);
                    continue;
                }
                assertThat(response.getStatus()).isEqualTo(206);
                try (var stored = storage.getRange("sample", slice.offset(), slice.length())) {
                    assertThat(new String(stored.stream().readAllBytes())).isEqualTo(range.endsWith("5") ? "345" : "789");
                }
            }
        } finally {
            RequestContextHolder.setRequestAttributes(previous);
        }
    }
    @Test
    void validatesOnlySameRepresentationAndVersion() {
        var previous = RequestContextHolder.getRequestAttributes();
        var request = new MockHttpServletRequest("GET", "/content");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        try {
            var first = new MockHttpServletResponse();
            assertThat(FileRevalidation.unchanged(first, "original", "abc")).isFalse();
            assertThat(first.getHeader("Cache-Control")).contains("private", "no-cache", "must-revalidate");
            request.addHeader("If-None-Match", first.getHeader("ETag"));
            var repeat = new MockHttpServletResponse();
            assertThat(FileRevalidation.unchanged(repeat, "original", "abc")).isTrue();
            assertThat(repeat.getStatus()).isEqualTo(304);
            assertThat(FileRevalidation.unchanged(new MockHttpServletResponse(), "preview", "abc")).isFalse();
            assertThat(FileRevalidation.unchanged(new MockHttpServletResponse(), "original", "def")).isFalse();
        } finally {
            RequestContextHolder.setRequestAttributes(previous);
        }
    }
}
