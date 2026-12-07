package com.jsd.aird.ops.adapter.in.web;

import com.jsd.aird.shared.office.WorkbookImageStore;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;

@RestController
public class WorkbookImageController {
    private final WorkbookImageStore images;

    public WorkbookImageController(WorkbookImageStore images) {
        this.images = images;
    }

    @GetMapping("/api/v1/files/workbook-images/{source}/{name}")
    public void read(@PathVariable UUID source, @PathVariable String name, HttpServletResponse response)
            throws IOException {
        WorkbookImageStore.Image stored;
        try {
            stored = images.open(source, name);
        } catch (com.jsd.aird.shared.error.ApiException error) {
            if (error.errorCode() != com.jsd.aird.shared.error.ApiErrorCode.NOT_FOUND
                    || !name.matches("[a-f0-9]{64}\\.(png|jpg|jpeg|gif|bmp)")) throw error;
            var placeholder = java.util.Base64.getDecoder().decode(WorkbookImageStore.PLACEHOLDER_BASE64);
            stored = new WorkbookImageStore.Image(new java.io.ByteArrayInputStream(placeholder), placeholder.length, "image/png");
        }
        try (var image = stored) {
            response.setContentType(image.contentType());
            response.setContentLengthLong(image.size());
            response.setHeader("Cache-Control", "private, no-store");
            response.setHeader("X-Content-Type-Options", "nosniff");
            image.stream().transferTo(response.getOutputStream());
        }
    }
}
