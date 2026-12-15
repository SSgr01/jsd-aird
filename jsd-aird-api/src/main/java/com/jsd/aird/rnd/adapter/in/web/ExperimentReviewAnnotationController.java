package com.jsd.aird.rnd.adapter.in.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.rnd.application.ExperimentReviewAnnotationService;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/experiments/{experimentId}/annotations")
public class ExperimentReviewAnnotationController {
    private final ExperimentReviewAnnotationService service;

    public ExperimentReviewAnnotationController(ExperimentReviewAnnotationService service) {
        this.service = service;
    }

    @GetMapping
    public ApiResponse<?> list(@PathVariable UUID experimentId) { return ok(service.list(experimentId)); }

    @PostMapping
    public ApiResponse<?> create(@PathVariable UUID experimentId, @Valid @RequestBody CreateRequest request) {
        return ok(service.create(experimentId, request.anchor(), request.note()));
    }

    @PutMapping("/{annotationId}")
    public ApiResponse<?> update(@PathVariable UUID experimentId, @PathVariable UUID annotationId,
                                 @Valid @RequestBody ChangeRequest request) {
        return ok(service.update(experimentId, annotationId, request.revision(), request.note()));
    }

    @DeleteMapping("/{annotationId}")
    public ApiResponse<?> delete(@PathVariable UUID experimentId, @PathVariable UUID annotationId,
                                 @RequestParam @PositiveOrZero long revision) {
        service.delete(experimentId, annotationId, revision);
        return ok(null);
    }

    @PostMapping("/{annotationId}/handled")
    public ApiResponse<?> handled(@PathVariable UUID experimentId, @PathVariable UUID annotationId,
                                  @Valid @RequestBody RevisionRequest request) {
        return ok(service.markHandled(experimentId, annotationId, request.revision()));
    }

    @PostMapping("/{annotationId}/reopen")
    public ApiResponse<?> reopen(@PathVariable UUID experimentId, @PathVariable UUID annotationId,
                                 @Valid @RequestBody RevisionRequest request) {
        return ok(service.reopen(experimentId, annotationId, request.revision()));
    }

    public record CreateRequest(@NotNull JsonNode anchor, @NotBlank String note) {}
    public record ChangeRequest(@NotNull @PositiveOrZero Long revision, @NotBlank String note) {}
    public record RevisionRequest(@NotNull @PositiveOrZero Long revision) {}

    private static <T> ApiResponse<T> ok(T value) {
        return ResponseFactory.success(value, RequestIdHolder.currentOrUnknown());
    }
}
