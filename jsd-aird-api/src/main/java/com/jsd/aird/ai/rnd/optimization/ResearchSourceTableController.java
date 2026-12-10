package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import java.io.IOException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/v1/ai/rnd/source-tables/{area}")
public class ResearchSourceTableController {
    private final ResearchSourceTables tables;

    public ResearchSourceTableController(ResearchSourceTables tables) {
        this.tables = tables;
    }

    @PostMapping("/upload")
    public ApiResponse<JsonNode> upload(@PathVariable String area, @RequestParam MultipartFile file) throws IOException {
        return ResponseFactory.success(tables.upload(area, file), RequestIdHolder.currentOrUnknown());
    }

    @PostMapping("/manual")
    public ApiResponse<JsonNode> manual(@PathVariable String area, @RequestBody ResearchSourceTables.ManualTable table) {
        return ResponseFactory.success(tables.manual(area, table), RequestIdHolder.currentOrUnknown());
    }
}
