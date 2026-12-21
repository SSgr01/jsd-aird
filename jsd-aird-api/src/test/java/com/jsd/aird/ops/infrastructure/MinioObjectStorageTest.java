package com.jsd.aird.ops.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicInteger;

import com.jsd.aird.shared.resource.BoundedStreams;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

class MinioObjectStorageTest {
    @Test
    void reportsTheActualLengthOfFullAndRangeReadsAndFallsBackToObjectMetadata() throws Exception {
        var data = "translated PDF page".getBytes(StandardCharsets.UTF_8);
        var statRequests = new AtomicInteger();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            try (exchange) {
                String query = exchange.getRequestURI().getQuery();
                if (query != null && query.startsWith("location")) {
                    var location = "<LocationConstraint xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\">us-east-1</LocationConstraint>"
                            .getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", "application/xml");
                    exchange.sendResponseHeaders(200, location.length);
                    exchange.getResponseBody().write(location);
                    return;
                }
                exchange.getResponseHeaders().set("Content-Type", "application/pdf");
                exchange.getResponseHeaders().set("Last-Modified", "Fri, 18 Dec 2026 08:25:19 GMT");
                exchange.getResponseHeaders().set("ETag", "\"test-etag\"");
                if ("HEAD".equals(exchange.getRequestMethod())) {
                    statRequests.incrementAndGet();
                    exchange.getResponseHeaders().set("Content-Length", Integer.toString(data.length));
                    exchange.sendResponseHeaders(200, -1);
                    return;
                }
                if (exchange.getRequestHeaders().getFirst("Range") != null) {
                    var range = Arrays.copyOfRange(data, 4, data.length);
                    exchange.getResponseHeaders().set("Content-Range", "bytes 4-" + (data.length - 1) + "/" + data.length);
                    exchange.sendResponseHeaders(206, range.length);
                    exchange.getResponseBody().write(range);
                    return;
                }
                boolean chunked = exchange.getRequestURI().getPath().endsWith("/chunked.pdf");
                exchange.sendResponseHeaders(200, chunked ? 0 : data.length);
                exchange.getResponseBody().write(data);
            }
        });
        server.start();
        try {
            var storage = new MinioObjectStorage("http://127.0.0.1:" + server.getAddress().getPort(), "",
                    "test-access", "test-secret", "test-bucket");
            try (var object = storage.get("translated.pdf")) {
                assertThat(object.size()).isEqualTo(data.length);
                assertThat(BoundedStreams.readBytes(object.stream(), object.size())).isEqualTo(data);
            }
            try (var object = storage.getRange("translated.pdf", 4, data.length)) {
                assertThat(object.size()).isEqualTo(data.length - 4);
                assertThat(BoundedStreams.readBytes(object.stream(), object.size())).isEqualTo(Arrays.copyOfRange(data, 4, data.length));
            }
            assertThat(statRequests).hasValue(0);
            try (var object = storage.get("chunked.pdf")) {
                assertThat(object.size()).isEqualTo(data.length);
                assertThat(BoundedStreams.readBytes(object.stream(), object.size())).isEqualTo(data);
            }
            assertThat(statRequests).hasValue(1);
        } finally {
            server.stop(0);
        }
    }
}
