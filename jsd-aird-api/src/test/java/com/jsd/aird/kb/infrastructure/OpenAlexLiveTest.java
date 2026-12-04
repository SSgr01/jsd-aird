package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Path;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

/** Explicit opt-in; spends a small part of the free OpenAlex allowance, saves no files. */
@EnabledIfEnvironmentVariable(named="JSD_AIRD_OPENALEX_LIVE_TEST", matches="true")
class OpenAlexLiveTest {
    @Test void waterborneResinReviewComparesTheSameQueryAcrossProviders() throws Exception {
        var mapper = new ObjectMapper();
        var service = new ScholarlyLiteratureService(new OpenAlexClient(mapper, System.getenv("JSD_AIRD_OPENALEX_API_KEY")), mapper);
        var query = mapper.createObjectNode().put("query", "waterborne polyurethane coatings water resistance modification")
            .put("from_year", 2014).put("to_year", 2025).put("limit", 10);
        long started = System.nanoTime();
        var single = service.search(query);
        long firstDuration = System.nanoTime() - started;
        started = System.nanoTime();
        var second = service.search(query.deepCopy().put("database", "crossref"));
        long secondDuration = System.nanoTime() - started;
        var capture = mapper.createObjectNode();
        capture.set("request", query);
        capture.set("openalex", single);
        capture.set("crossref", second);
        started = System.nanoTime();
        var equalBudget = service.search(query.deepCopy().put("limit", 20));
        capture.set("openalex_20", equalBudget);
        capture.putObject("search_milliseconds").put("openalex_10", firstDuration / 1_000_000)
            .put("crossref_10", secondDuration / 1_000_000).put("openalex_20", (System.nanoTime() - started) / 1_000_000);
        var first = second.path("results").path(0).path("doi").asText();
        if (!first.isBlank()) capture.set("verification", service.lookup(mapper.createObjectNode().put("query", first).put("verify_doi", true)));
        var output = System.getenv("JSD_AIRD_LITERATURE_COMPARISON_OUTPUT");
        if (output != null) mapper.writerWithDefaultPrettyPrinter().writeValue(Path.of(output).toFile(), capture);
        var fullText = service.download("W4200223734");
        try (var document = Loader.loadPDF(fullText.content())) {
            var text = new PDFTextStripper().getText(document).replaceAll("\\s+", " ").toLowerCase(java.util.Locale.ROOT);
            assertThat(text.contains("table 6. performance of the ps-wpu samples") && text.contains("maximum water absorption"))
                .withFailMessage("Expected Table 6 and its water absorption heading in the licensed full text").isTrue();
            capture.putObject("full_text_check").put("doi", "10.3390/polym13244283")
                .put("pages", document.getNumberOfPages()).put("checked_section", "Table 6").set("provenance", fullText.provenance());
        }
        if (output != null) mapper.writerWithDefaultPrettyPrinter().writeValue(Path.of(output).toFile(), capture);
        assertThat(single.path("results").size()).withFailMessage(single.toString()).isEqualTo(10);
        assertThat(second.path("results").size()).withFailMessage(second.toString()).isEqualTo(10);
        assertThat(equalBudget.path("results").size()).withFailMessage(equalBudget.toString()).isEqualTo(20);
        assertThat(capture.path("verification").path("results").path(0).path("doi").asText()).isEqualToIgnoringCase(first);
    }

    @Test void realDiscoveryDoiCitationExpansionSemanticPaginationAndReusablePdf() throws Exception {
        var mapper = new ObjectMapper();
        var client = new OpenAlexClient(mapper, System.getenv("JSD_AIRD_OPENALEX_API_KEY"));
        var service = new ScholarlyLiteratureService(client, mapper);
        var lookup = service.lookup(mapper.createObjectNode().put("query", "10.3389/fchem.2018.00449"));
        assertThat(lookup.has("error")).isFalse();
        assertThat(lookup.path("results").get(0).path("work_id").asText()).isEqualTo("W2895247957");
        var query = mapper.createObjectNode().put("query", "self healing hydrogels").put("limit", 2);
        var search = service.search(query);
        assertThat(search.has("error")).isFalse(); assertThat(search.path("results").size()).isEqualTo(2);
        assertThat(search.path("next_cursor").isTextual()).isTrue();
        assertThat(service.search(query.deepCopy().put("cursor", search.path("next_cursor").asText())).has("error")).isFalse();
        for (var direction : new String[]{"references", "citations"}) {
            var page = service.expand(mapper.createObjectNode().put("work_id", "W2895247957").put("direction", direction).put("limit", 2));
            assertThat(page.has("error")).isFalse(); assertThat(page.path("results").size()).isEqualTo(2);
        }
        var semantic = service.search(query.deepCopy().put("mode", "semantic"));
        assertThat(semantic.has("error")).isFalse();
        assertThat(semantic.path("next_cursor").asText()).isEqualTo("semantic:2:2");
        assertThat(service.search(query.deepCopy().put("mode", "semantic").put("cursor", semantic.path("next_cursor").asText())).has("error")).isFalse();
        var pdf = service.download("W2895247957");
        try (var document = Loader.loadPDF(pdf.content())) {
            assertThat(document.getNumberOfPages()).isGreaterThan(1);
            assertThat(new PDFTextStripper().getText(document)).containsIgnoringCase("self-healing");
        }
        assertThat(pdf.provenance().path("sha256").asText()).hasSize(64);
    }
}
