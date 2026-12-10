package com.jsd.aird.mfg.inventory.adapter.in.web;

import com.jsd.aird.mfg.inventory.application.MonthlyStocktakeService;
import com.jsd.aird.mfg.inventory.application.MonthlyStocktakeExcelImportService;
import com.jsd.aird.mfg.inventory.domain.InventoryModels.Scope;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/inventory/stocktakes")
public class MonthlyStocktakeController {
    private final MonthlyStocktakeService service;
    private final MonthlyStocktakeExcelImportService excelImports;
    public MonthlyStocktakeController(MonthlyStocktakeService service, MonthlyStocktakeExcelImportService excelImports) {
        this.service = service;
        this.excelImports = excelImports;
    }
    public record CreateRequest(String month, Scope scope) { }
    public record PhotoRequest(UUID fileId) { }
    public record ConfirmRequest(BigDecimal actualKg) { }
    public record ConfirmAllRequest(List<MonthlyStocktakeService.Confirmation> lines) { }
    public record RejectRequest(String reason) { }

    @GetMapping ApiResponse<?> list() { return ok(service.list()); }
    @PostMapping ApiResponse<?> create(@RequestBody CreateRequest input) { return ok(service.create(input.month(), input.scope())); }
    @GetMapping("/{id}") ApiResponse<?> get(@PathVariable UUID id) { return ok(service.get(id)); }
    @PostMapping("/{id}/photos") ApiResponse<?> recognize(@PathVariable UUID id, @RequestBody PhotoRequest input) {
        return ok(service.recognize(id, input.fileId()));
    }
    @PostMapping(value="/{id}/excel-import", consumes="multipart/form-data") ApiResponse<?> importExcel(@PathVariable UUID id, @RequestPart("file") MultipartFile file) {
        return ok(excelImports.importFile(id, file));
    }
    @PostMapping("/{id}/lines/{lineNo}/confirm") ApiResponse<?> confirm(@PathVariable UUID id,
            @PathVariable int lineNo, @RequestBody ConfirmRequest input) {
        return ok(service.confirm(id, lineNo, input.actualKg()));
    }
    @PostMapping("/{id}/confirm-all") ApiResponse<?> confirmAll(@PathVariable UUID id, @RequestBody ConfirmAllRequest input) {
        return ok(service.confirmAll(id, input.lines()));
    }
    @PostMapping("/{id}/submit-review") ApiResponse<?> submitReview(@PathVariable UUID id) {
        return ok(service.submitReview(id));
    }
    @PostMapping("/{id}/approve") ApiResponse<?> approve(@PathVariable UUID id) {
        return ok(service.approveReview(id));
    }
    @PostMapping("/{id}/reject") ApiResponse<?> reject(@PathVariable UUID id, @RequestBody RejectRequest input) {
        return ok(service.rejectReview(id, input.reason()));
    }
    @PostMapping("/{id}/close") ApiResponse<?> close(@PathVariable UUID id) { return ok(service.close(id)); }
    private static <T> ApiResponse<T> ok(T data) { return ResponseFactory.success(data, RequestIdHolder.currentOrUnknown()); }
}
