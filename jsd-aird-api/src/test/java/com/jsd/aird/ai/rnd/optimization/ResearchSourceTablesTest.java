package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;

class ResearchSourceTablesTest {
    @Test
    void importsExplicitGramAmountsWithoutBindingMaterialMasterData() {
        var service = new ResearchSourceTables(null, new ObjectMapper(), null, null);
        var source = service.project("配方记录", "FILE", "配方", 2,
                List.of("C052用量（g）", "试样质量（g）", "黏度（cP）"),
                List.of(List.of("50", "120", "9208")));

        var amount = source.at("/columns/0");
        assertThat(amount.path("semanticType").asText()).isEqualTo("MATERIAL_AMOUNT");
        assertThat(amount.path("compositionBasis").asText()).isEqualTo("MASS_AMOUNT");
        assertThat(amount.path("mappingStatus").asText()).isEqualTo("UNMAPPED");
        assertThat(amount.has("materialId")).isFalse();
        assertThat(source.at("/columns/1").has("semanticType")).isFalse();
    }

    @Test
    void retainsNumericUnitsAndPhysicalRowNumbers() {
        var service = new ResearchSourceTables(null, new ObjectMapper(), null, null);
        var source = service.project("工艺记录", "FILE", "工艺", 3, List.of("温度（℃）", "回收率（%）"),
                List.of(List.of("20", "98.5%"), List.of(), List.of("25", "99.5")));
        var target = source.path("columns").get(1);

        assertThat(target.path("kind").asText()).isEqualTo("NUMERIC");
        assertThat(target.path("unit").asText()).isEqualTo("%");
        assertThat(source.path("rowCount").asInt()).isEqualTo(2);
        assertThat(source.at("/rows/1/sourceRowNumber").asInt()).isEqualTo(5);
        assertThat(source.at("/rows/0/values").path(target.path("code").asText()).decimalValue())
                .isEqualByComparingTo("98.5");
    }
}
