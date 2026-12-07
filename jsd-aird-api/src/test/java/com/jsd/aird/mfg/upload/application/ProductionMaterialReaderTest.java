package com.jsd.aird.mfg.upload.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class ProductionMaterialReaderTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void readsMaterialRowsAndUsesActualQuantityWhenPresent() throws Exception {
        var workbook = mapper.readTree("""
                {"sheets":{"sheet-1":{"cellData":{
                  "5":{"1":{"v":"原料编号"},"2":{"v":"配方比例"},"3":{"v":"实际投料量"},"4":{"v":"批号"}},
                  "6":{"2":{"v":"KG"},"3":{"v":"KG"}},
                  "7":{"1":{"v":"UA-275"},"2":{"v":8.660},"3":{"v":8.661},"4":{"v":"20261113"}},
                  "8":{"1":{"v":"U-3107D"},"2":{"v":34.660},"3":{"v":""},"4":{"v":"20261113"}}
                }}}}
                """);

        var materials = ProductionMaterialReader.read(workbook);

        assertThat(materials).hasSize(2);
        assertThat(materials.get(0).name()).isEqualTo("UA-275");
        assertThat(materials.get(0).batch()).isEqualTo("20261113");
        assertThat(materials.get(0).quantityKg()).isEqualByComparingTo(new BigDecimal("8.661"));
        assertThat(materials.get(1).quantityKg()).isEqualByComparingTo(new BigDecimal("34.660"));
    }

    @Test
    void rejectsMaterialWithoutQuantity() throws Exception {
        var workbook = mapper.readTree("""
                {"sheets":{"sheet-1":{"cellData":{
                  "5":{"1":{"v":"原料编号"},"2":{"v":"配方比例"},"3":{"v":"实际投料量"}},
                  "6":{"2":{"v":"KG"},"3":{"v":"KG"}},
                  "7":{"1":{"v":"UA-275"}}
                }}}}
                """);

        assertThatThrownBy(() -> ProductionMaterialReader.read(workbook))
                .hasMessageContaining("UA-275");
    }
}
