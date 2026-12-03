package com.jsd.aird.rnd.adapter.in.web;

import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.rnd.application.ExperimentWorkbookImages;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/experiments/{id}/workbook-images")
public class ExperimentWorkbookImageController {
    private final ExperimentWorkbookImages images;

    public ExperimentWorkbookImageController(ExperimentWorkbookImages images) {
        this.images = images;
    }

    @GetMapping
    public ApiResponse<ExperimentWorkbookImages.ImageStatus> status(@PathVariable UUID id) {
        return ResponseFactory.success(images.status(id), RequestIdHolder.currentOrUnknown());
    }

    @PostMapping("/retry")
    public ApiResponse<ExperimentWorkbookImages.ImageStatus> retry(@PathVariable UUID id) throws Exception {
        return ResponseFactory.success(images.retry(id), RequestIdHolder.currentOrUnknown());
    }
}
