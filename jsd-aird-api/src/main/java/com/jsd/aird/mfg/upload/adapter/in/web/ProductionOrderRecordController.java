package com.jsd.aird.mfg.upload.adapter.in.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.mfg.upload.application.ProductionUploadExportService;
import com.jsd.aird.mfg.upload.application.ProductionUploadService;
import com.jsd.aird.mfg.upload.application.port.ProductionUploadRepository;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import com.jsd.aird.shared.review.WorkspaceReviewService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.List;

@RestController
@RequestMapping("/api/v1/production-orders/records")
public class ProductionOrderRecordController {

    private final ProductionUploadService service;
    private final ProductionUploadExportService exportService;
    private final WorkspaceReviewService reviews;

    public ProductionOrderRecordController(ProductionUploadService service,
                                           ProductionUploadExportService exportService, WorkspaceReviewService reviews) {
        this.service = service;
        this.exportService = exportService;
        this.reviews = reviews;
    }

    @GetMapping
    public ApiResponse<ProductionUploadRepository.PageResult<ProductionUploadRepository.UploadView>> list(
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String format,
            @RequestParam(required = false) UUID projectId,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int size) {
        return success(service.list(keyword, status, format, projectId, true, page, size));
    }

    @GetMapping("/{id}")
    public ApiResponse<ProductionUploadRepository.UploadView> get(@PathVariable UUID id) {
        return success(service.getViewable(id));
    }

    @PutMapping("/batch")
    public ApiResponse<Void> saveBatch(@Valid @RequestBody SaveBatchRequest request) {
        service.saveBatch(request.records().stream()
                .map(item -> new ProductionUploadService.SaveDraftCommand(
                        item.id(), item.workbookSnapshot(), item.lockVersion(),
                        item.productionName(), item.orderNo(), item.productName(),
                        item.category(), item.manufactureDate()))
                .toList());
        return success(null);
    }

    @GetMapping("/{id}/versions")
    public ApiResponse<List<ProductionUploadRepository.VersionView>> versions(@PathVariable UUID id) {
        return success(service.versions(id));
    }

    @GetMapping("/{id}/export")
    public ResponseEntity<byte[]> export(@PathVariable UUID id) {
        var file = exportService.export(id);
        var disposition = ContentDisposition.attachment()
                .filename(file.fileName(), StandardCharsets.UTF_8)
                .build();
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(file.contentType()))
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition.toString())
                .contentLength(file.content().length)
                .body(file.content());
    }

    @PostMapping("/{id}/publish")
    public ApiResponse<ProductionUploadRepository.VersionView> publish(@PathVariable UUID id,@Valid @RequestBody VersionRequest request) {
        reviews.requireApproved("PRODUCTION_UPLOAD", id);
        return success(service.publish(id,request.lockVersion()));
    }

    private <T> ApiResponse<T> success(T value) {
        return ResponseFactory.success(value, RequestIdHolder.currentOrUnknown());
    }

    public record VersionRequest(@NotNull @Min(0) Long lockVersion) {}
    public record SaveBatchRequest(@NotNull List<@Valid SaveRecordRequest> records) {
    }

    public record SaveRecordRequest(
            @NotNull UUID id,
            JsonNode workbookSnapshot,
            @Min(0) long lockVersion,
            String productionName,
            String orderNo,
            String productName,
            String category,
            java.time.LocalDate manufactureDate
    ) {
    }
}
