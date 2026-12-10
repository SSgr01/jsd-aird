package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import org.springframework.web.bind.annotation.*;

import java.util.UUID;
import java.util.List;

import static com.jsd.aird.ai.rnd.optimization.OptimizationTaskService.*;
import static com.jsd.aird.ai.rnd.optimization.OrthogonalDesign.*;

@RestController
@RequestMapping("/api/v1/ai/rnd/optimization-tasks")
public class OptimizationTaskController {
    private final OptimizationTaskService service;
    private final BayesianTaskService bayesian;

    public OptimizationTaskController(OptimizationTaskService service, BayesianTaskService bayesian) {
        this.service = service;
        this.bayesian = bayesian;
    }

    @GetMapping
    public ApiResponse<Page> list(@RequestParam(required = false) String keyword,
                                  @RequestParam(required = false) Method method,
                                  @RequestParam(required = false) Status status,
                                  @RequestParam(defaultValue = "false") boolean archived,
                                  @RequestParam(defaultValue = "0") int offset) {
        return ok(service.list(keyword, method, status, archived, offset));
    }

    @PostMapping
    public ApiResponse<Task> create(@RequestBody Create request) {
        return ok(service.create(request));
    }

    @PostMapping("/preview")
    public ApiResponse<List<Row>> preview(@RequestBody Definition definition) {
        return ok(service.preview(definition));
    }

    @GetMapping("/{id}")
    public ApiResponse<Task> get(@PathVariable UUID id) {
        return ok(service.get(id));
    }

    @GetMapping("/{id}/history")
    public ApiResponse<HistoryPage> history(@PathVariable UUID id, @RequestParam(defaultValue = "0") int offset) {
        return ok(service.history(id, offset));
    }

    @GetMapping("/{id}/research-basis")
    public ApiResponse<ObjectNode> researchBasis(@PathVariable UUID id) {
        return ok(service.researchBasis(id));
    }

    @PutMapping("/{id}/definition")
    public ApiResponse<Task> definition(@PathVariable UUID id, @RequestBody SaveDefinition request) {
        return ok(service.saveDefinition(id, request));
    }

    @PutMapping("/{id}/observations")
    public ApiResponse<Task> observations(@PathVariable UUID id, @RequestBody SaveObservations request) {
        return ok(service.saveObservations(id, request));
    }

    @PutMapping("/{id}/state")
    public ApiResponse<Task> state(@PathVariable UUID id, @RequestBody ChangeState request) {
        return ok(service.changeState(id, request));
    }

    @PostMapping("/{id}/experiment-draft")
    public ApiResponse<Task> draft(@PathVariable UUID id, @RequestBody CreateDraft request) {
        return ok(service.createDraft(id, request));
    }

    @GetMapping("/bayesian/{id}")
    public ApiResponse<BayesianTaskService.Overview> bayesian(@PathVariable UUID id) {
        return ok(bayesian.overview(id));
    }

    record Reason(String reason) {}

    @PutMapping("/bayesian/{id}/groups/{candidateId}/skip")
    public ApiResponse<BayesianTaskService.Overview> skip(@PathVariable UUID id, @PathVariable UUID candidateId,
                                                         @RequestBody Reason request) {
        bayesian.skip(id, candidateId, request.reason());
        return ok(bayesian.overview(id));
    }

    @PutMapping("/bayesian/{id}/end")
    public ApiResponse<BayesianTaskService.Overview> end(@PathVariable UUID id, @RequestBody Reason request) {
        bayesian.end(id, request.reason());
        return ok(bayesian.overview(id));
    }

    private <T> ApiResponse<T> ok(T value) {
        return ResponseFactory.success(value, RequestIdHolder.currentOrUnknown());
    }
}
