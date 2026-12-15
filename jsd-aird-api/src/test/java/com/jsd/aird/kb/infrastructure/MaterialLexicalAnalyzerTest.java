package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class MaterialLexicalAnalyzerTest {

    private final MaterialLexicalAnalyzer analyzer = new MaterialLexicalAnalyzer();

    @Test
    void ignoresLongOcrFormulaCodeAndScriptRunsWithoutOverflowOrInventedKeywords() {
        for (var oversized : java.util.List.of(
                "C".repeat(20000), "CH2".repeat(10000),
                "UV" + "-A1".repeat(10000), "C" + "_2".repeat(10000))) {
            var text = oversized + " zirconia UV-203";

            var document = analyzer.analyzeDocument(text);
            assertThat(document.frequencies()).containsOnlyKeys("zirconia", "uv-203");
            assertThat(document.documentLength()).isEqualTo(2);
            assertThat(analyzer.analyzeQuery(text)).isEqualTo(document);
            assertThat(analyzer.analyzeCompatibleQuery(text))
                    .flatExtracting(family -> family.alternatives())
                    .allSatisfy(term -> assertThat(
                            com.jsd.aird.kb.domain.LexicalAnalyzer.indexableTerm(term.term())).isTrue());
        }
    }

    @Test
    void ignoresOversizedOcrIdentifiersWithoutTruncatingThemIntoFalseKeywords() {
        var oversized = "UV-" + "Resin".repeat(50);
        var text = "正常材料 " + oversized + " zirconia UV-203";
        var analysis = analyzer.analyzeDocument(text);
        assertThat(analysis.frequencies()).containsKey("uv-203");
        assertThat(analysis.frequencies().keySet()).allSatisfy(term ->
                assertThat(term.codePointCount(0, term.length())).isLessThanOrEqualTo(160));
        assertThat(analysis.documentLength()).isEqualTo(analysis.frequencies().values().stream().mapToInt(Integer::intValue).sum());
        assertThat(analyzer.analyzeCompatibleQuery(text)).flatExtracting(family -> family.alternatives())
                .allSatisfy(term -> assertThat(term.term().codePointCount(0, term.term().length())).isLessThanOrEqualTo(160));
    }

    @Test
    void protectsCrossDomainCodesFormulaeRangesAndCompoundUnits() {
        var analysis = analyzer.analyzeDocument(
                "UA-1117 的参数为 400-700cps 和 25 mJ/cm²；CaCl<sub>2</sub> 为 1 mol L−1，"
                        + "样品浓度 2 mg mL−1，过程约 10 s。");

        assertThat(analysis.frequencies()).containsKeys(
                "ua-1117", "400-700cps", "25mj/cm^2", "cacl_2", "1mol/l", "2mg/ml", "10s");
        assertThat(analysis.frequencies()).doesNotContainKeys("的", "为");
        assertThat(analysis.documentLength()).isEqualTo(
                analysis.frequencies().values().stream().mapToInt(Integer::intValue).sum());
        assertThat(analyzer.version()).isEqualTo("material-smartcn-v3");
    }

    @Test
    void doesNotContainAHandWrittenDomainSynonymDictionary() {
        assertThat(analyzer.analyzeQuery("粘度").frequencies())
                .isEqualTo(analyzer.analyzeDocument("粘度").frequencies())
                .containsKey("粘度").doesNotContainKey("黏度");
    }

    @Test
    void normalizesLatexChemicalSubscriptsWithoutKnowingTheCompound() {
        assertThat(analyzer.analyzeDocument("$\\mathrm { C a C l } _ { 2 }$").frequencies())
                .containsKey("cacl_2");
    }

    @Test
    void modelsScriptlessCompatibilityAsAliasesOfOneOccurrence() {
        var families = analyzer.analyzeCompatibleQuery("H₂O");

        assertThat(families).hasSize(1);
        assertThat(families.getFirst().alternatives()).containsExactlyInAnyOrder(
                new com.jsd.aird.kb.domain.LexicalAnalyzer.QueryAlternative("material-smartcn-v3", "h_2o"),
                new com.jsd.aird.kb.domain.LexicalAnalyzer.QueryAlternative("material-smartcn-v3", "h2o"),
                new com.jsd.aird.kb.domain.LexicalAnalyzer.QueryAlternative("material-smartcn-v2", "h2o"));
        assertThat(analyzer.analyzeDocument("H₂O").documentLength()).isEqualTo(1);
        assertThat(analyzer.analyzeDocument("H₂O").frequencies()).containsOnlyKeys("h_2o");
    }
}
