package com.jsd.aird.ops.adapter.in.web;

import com.jsd.aird.ops.application.ExperimentUploadSessionService;
import com.jsd.aird.ops.application.FileObjectService;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import java.io.IOException;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/files/staged/experiment-uploads")
public class ExperimentUploadSessionController {
    private final ExperimentUploadSessionService uploads;

    public ExperimentUploadSessionController(ExperimentUploadSessionService uploads) {
        this.uploads = uploads;
    }

    @PostMapping
    public ApiResponse<ExperimentUploadSessionService.UploadStatus> start(@RequestBody Manifest manifest) {
        return ResponseFactory.success(uploads.start(manifest.name(), manifest.size(), manifest.partHashes()),
                RequestIdHolder.currentOrUnknown());
    }

    @GetMapping("/{id}")
    public ApiResponse<ExperimentUploadSessionService.UploadStatus> status(@PathVariable UUID id) {
        return ResponseFactory.success(uploads.get(id), RequestIdHolder.currentOrUnknown());
    }

    @PutMapping("/{id}/parts/{part}")
    public ApiResponse<Void> upload(@PathVariable UUID id, @PathVariable int part, @RequestPart MultipartFile file)
            throws IOException {
        try (var input = file.getInputStream()) {
            uploads.upload(id, part, input);
        }
        return ResponseFactory.success(null, RequestIdHolder.currentOrUnknown());
    }

    @PostMapping("/{id}/complete")
    public ApiResponse<FileObjectService.StagedFile> finish(@PathVariable UUID id) {
        return ResponseFactory.success(uploads.finish(id), RequestIdHolder.currentOrUnknown());
    }

    public record Manifest(String name, long size, List<String> partHashes) {}
}
