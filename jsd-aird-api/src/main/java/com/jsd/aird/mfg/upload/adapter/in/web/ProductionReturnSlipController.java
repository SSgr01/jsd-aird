package com.jsd.aird.mfg.upload.adapter.in.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.mfg.upload.application.ProductionReturnSlipService;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/production-uploads/{uploadId}/return-slip")
public class ProductionReturnSlipController {
    private final ProductionReturnSlipService service;

    public ProductionReturnSlipController(ProductionReturnSlipService service) { this.service = service; }

    @GetMapping
    public ApiResponse<ProductionReturnSlipService.View> get(@PathVariable UUID uploadId) {
        return ok(service.get(uploadId));
    }

    public record PhotoRequest(UUID fileId) { }
    @PostMapping("/recognize")
    public ApiResponse<ProductionReturnSlipService.View> recognize(@PathVariable UUID uploadId,
            @RequestBody PhotoRequest request) {
        return ok(service.recognize(uploadId, request.fileId()));
    }

    public record ConfirmRequest(List<ProductionReturnSlipService.Decision> rows, JsonNode outputs) { }
    @PutMapping("/draft")
    public ApiResponse<ProductionReturnSlipService.View> saveDraft(@PathVariable UUID uploadId,
            @RequestBody ConfirmRequest request) {
        return ok(service.saveDraft(uploadId, request.rows(), request.outputs()));
    }

    @PutMapping("/confirm")
    public ApiResponse<ProductionReturnSlipService.View> confirm(@PathVariable UUID uploadId,
            @RequestBody ConfirmRequest request) {
        return ok(service.confirm(uploadId, request.rows(), request.outputs()));
    }

    @PostMapping("/submit")
    public ApiResponse<ProductionReturnSlipService.View> submit(@PathVariable UUID uploadId,
            @RequestBody ConfirmRequest request) {
        return ok(service.submit(uploadId, request.rows(), request.outputs()));
    }

    public record RejectRequest(String reason) { }
    @PostMapping("/reject")
    public ApiResponse<ProductionReturnSlipService.View> reject(@PathVariable UUID uploadId,
            @RequestBody RejectRequest request) {
        return ok(service.reject(uploadId, request.reason()));
    }

    @PostMapping("/approve")
    public ApiResponse<ProductionReturnSlipService.View> approve(@PathVariable UUID uploadId) {
        return ok(service.approve(uploadId));
    }

    @PostMapping("/revise")
    public ApiResponse<ProductionReturnSlipService.View> revise(@PathVariable UUID uploadId) {
        return ok(service.revise(uploadId));
    }

    private static <T> ApiResponse<T> ok(T value) {
        return ResponseFactory.success(value, RequestIdHolder.currentOrUnknown());
    }
}
