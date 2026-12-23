package com.jsd.aird.kb.infrastructure;

import java.io.File;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import static org.assertj.core.api.Assertions.assertThat;

class SearchableScanTest {
    @Test
    @EnabledIfEnvironmentVariable(named = "NMR_SCAN_PDF", matches = ".+")
    void turriPaperReusesHiddenTextWithScanMasking() throws Exception {
        try (var pdf = Loader.loadPDF(new File(System.getenv("NMR_SCAN_PDF")))) {
            assertThat(pdf.getNumberOfPages()).isEqualTo(5);
            for (var page : pdf.getPages()) {
                try (var single = new PDDocument()) {
                    single.importPage(page).setResources(page.getResources());
                    assertThat(MineruPdfOcrLayer.needsOcr(single)).isFalse();
                    assertThat(MineruPdfOcrLayer.hasHiddenOcr(single)).isTrue();
                }
            }
        }
    }
}
