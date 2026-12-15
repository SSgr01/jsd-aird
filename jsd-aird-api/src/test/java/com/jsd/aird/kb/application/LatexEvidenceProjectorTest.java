package com.jsd.aird.kb.application;
import com.jsd.aird.shared.text.MineruLatexNormalizer;
import com.jsd.aird.shared.text.LatexEvidenceProjector;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.URL;
import java.util.Enumeration;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.Test;

class LatexEvidenceProjectorTest {

    private final LatexEvidenceProjector projector = new LatexEvidenceProjector();

    @Test
    void usesTheLatexAstForStandardSymbolsAndSimpleScripts() {
        assertThat(projector.project("H_{2}O + \\alpha \\times \\Omega + 10^{-12}"))
                .isEqualTo("H₂O+α×Ω+10⁻¹²");
    }

    @Test
    void keepsComplexStructuresAsCompleteLatexInsteadOfGuessingAPlainTextMeaning() {
        var latex = "\\frac{\\partial^2 C}{\\partial x^2}";

        assertThat(projector.project(latex)).isEqualTo("$" + latex + "$");
    }

    @Test
    void projectsFormulaBatchesWithoutScanningXmlServiceProviders() {
        var thread = Thread.currentThread();
        var originalLoader = thread.getContextClassLoader();
        var lookups = new AtomicInteger();
        var loader = new ClassLoader(originalLoader) {
            @Override
            public Enumeration<URL> getResources(String name) throws IOException {
                if (name.startsWith("META-INF/services/javax.xml.")) lookups.incrementAndGet();
                return super.getResources(name);
            }
        };
        try {
            thread.setContextClassLoader(loader);
            for (int index = 0; index < 20; index++) {
                assertThat(projector.project("H_{2}O + \\alpha \\times 10^{-12}"))
                        .isEqualTo("H₂O+α×10⁻¹²");
                assertThat(projector.project("\\frac{a}{b}"))
                        .isEqualTo("$\\frac{a}{b}$");
            }
        } finally {
            thread.setContextClassLoader(originalLoader);
        }
        assertThat(lookups.get()).as("XML provider lookups while projecting formulas").isZero();
    }

    @Test
    void preservesXmlSensitiveMathAndTextCharacters() {
        assertThat(projector.project("x < y > z")).isEqualTo("x<y>z");
        assertThat(projector.project("\\text{A \\& B}")).isEqualTo("A&B");
    }

    @Test
    void onlyNormalizesNarrowMineruSpacingArtifactsForRendering() {
        assertThat(MineruLatexNormalizer.normalizeForRender(
                "\\mathrm { P V A c } = 1 0 ^ { - 1 2 }"))
                .isEqualTo("\\mathrm{PVAc} = 10 ^ { - 12 }");
    }
}
