package com.jsd.aird.ai.rnd.research;

import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/ai/rnd/research-runs/{runId}/formula-validations")
public class FormulaExperimentValidationController {
    private final FormulaExperimentValidationService validations;

    public FormulaExperimentValidationController(FormulaExperimentValidationService validations) {
        this.validations = validations;
    }

    @GetMapping
    public ApiResponse<List<FormulaExperimentValidationService.Validation>> list(@PathVariable UUID runId) {
        return ok(validations.validations(runId));
    }

    @GetMapping("/source")
    public ApiResponse<FormulaExperimentValidationService.Source> source(@PathVariable UUID runId,
                                                                        @RequestParam UUID experimentId) {
        return ok(validations.source(runId, experimentId));
    }

    @PostMapping("/{candidateId}")
    public ApiResponse<Boolean> record(@PathVariable UUID runId, @PathVariable UUID candidateId,
                                       @RequestBody FormulaExperimentValidationService.Review review) {
        validations.record(runId, candidateId, review);
        return ok(true);
    }

    private <T> ApiResponse<T> ok(T value) {
        return ResponseFactory.success(value, RequestIdHolder.currentOrUnknown());
    }
}
