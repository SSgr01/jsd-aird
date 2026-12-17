package com.jsd.aird.ai.rnd.prediction;

import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/ai/rnd/formula-designs/model-inputs")
public class NickelRecipeSearchController {
    private final NickelRecipeSearch search;

    public NickelRecipeSearchController(NickelRecipeSearch search) {
        this.search = search;
    }

    @GetMapping
    public ApiResponse<?> context(@RequestParam(required = false) List<UUID> targetId) {
        return ResponseFactory.success(search.context(targetId), RequestIdHolder.currentOrUnknown());
    }

    @PostMapping
    public ApiResponse<?> recommend(@RequestBody NickelRecipeSearch.Command command) {
        return ResponseFactory.success(search.search(command), RequestIdHolder.currentOrUnknown());
    }
}
