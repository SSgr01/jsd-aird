package com.jsd.aird.kb.adapter.in.web;

import java.util.List;
import java.util.UUID;

import com.jsd.aird.kb.application.KnowledgeTranslationHistory;
import com.jsd.aird.platform.web.RequestIdHolder;
import com.jsd.aird.shared.api.ApiResponse;
import com.jsd.aird.shared.api.ResponseFactory;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class KnowledgeTranslationHistoryController {
    private final KnowledgeTranslationHistory history;

    public KnowledgeTranslationHistoryController(KnowledgeTranslationHistory history) {
        this.history = history;
    }

    @GetMapping("/api/v1/knowledge/documents/translation-states")
    public ApiResponse<List<KnowledgeTranslationHistory.Entry>> list(@RequestParam List<UUID> versionIds,
            HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "private, no-store");
        return ResponseFactory.success(history.forVersions(versionIds), RequestIdHolder.currentOrUnknown());
    }
}
