package com.jsd.aird.ai.rnd.research;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class FormulaConditionDraftControllerTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void acceptsExplicitConditionsAndFlagsModelOutputThatCannotBeApplied() throws Exception {
        var context = json.readTree("""
                {"formulaBasis":"MASS_PERCENT",
                 "materialIntersection":[{"materialId":"resin","name":"树脂"},{"materialId":"locked","fixedValue":5}],
                 "requiredInputs":[{"code":"temperature","name":"温度","valueType":"NUMBER","unit":"°C"}]}
                """);
        var output = json.readTree("""
                {"needsReview":false,"conditions":[
                  {"kind":"MATERIAL","key":"resin","unit":"%","mode":"RANGE","minimum":40,"maximum":60,"source":"树脂40-60%"},
                  {"kind":"INPUT","key":"temperature","unit":"°C","mode":"FIXED","value":-5,"source":"温度固定为−５°C"},
                  {"kind":"MATERIAL","key":"locked","unit":"%","mode":"FIXED","value":5,"source":"固定料5%"},
                  {"kind":"INPUT","key":"temperature","unit":"°C","mode":"RANGE","minimum":10,"maximum":30,"source":"温度保持常温"},
                  {"kind":"MATERIAL","key":"resin","unit":"g","mode":"RANGE","minimum":40,"maximum":60,"source":"树脂40-60%"}
                ]}
                """);
        var draft = FormulaConditionDraftController.readDraft(output,
                FormulaConditionDraftController.fields(context), "树脂40-60%，温度固定为−５°C，固定料5%，温度保持常温");

        assertThat(draft.needsReview()).isTrue();
        assertThat(draft.conditions()).extracting(FormulaConditionDraftController.Condition::key)
                .containsExactly("resin", "temperature");
        assertThat(draft.conditions().getFirst().maximum()).isEqualByComparingTo("60");
        assertThat(draft.conditions().getLast().value()).isEqualByComparingTo("-5");
    }
}
