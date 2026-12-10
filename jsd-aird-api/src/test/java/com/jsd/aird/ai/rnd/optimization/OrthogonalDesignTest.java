package com.jsd.aird.ai.rnd.optimization;

import com.jsd.aird.shared.error.ApiException;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;

import static com.jsd.aird.ai.rnd.optimization.OrthogonalDesign.*;
import static org.assertj.core.api.Assertions.*;

class OrthogonalDesignTest {
    @Test
    void allPairsOfLevelsAppearExactlyOnce() {
        for (var type : ArrayType.values()) {
            var rows = matrix(normalize(definition(type, Direction.MAXIMIZE), true));
            assertThat(rows).hasSize(type.levels * type.levels);
            for (int first = 0; first < type.columns; first++) {
                for (int second = first + 1; second < type.columns; second++) {
                    var pairs = new HashSet<List<String>>();
                    for (var row : rows) {
                        assertThat(pairs.add(List.of(row.settings().get(first), row.settings().get(second)))).isTrue();
                    }
                }
            }
        }
    }

    @Test
    void summariesIncludeReadingsButMainEffectsRequireTheCompleteDesign() {
        var definition = normalize(definition(ArrayType.L4, Direction.MINIMIZE), true);
        var rows = matrix(definition);
        var readings = List.of(observation(1, "0", ""), observation(2, "2", ""),
                observation(3, "4", ""), observation(4, "6", ""));
        var result = analyze(definition, rows, normalizeObservations(rows, readings));
        assertThat(result.bestRow()).isEqualTo(1);
        assertThat(result.mean()).isEqualByComparingTo("3");
        assertThat(result.effects().getFirst().range()).isEqualByComparingTo("4");
        assertThat(result.effects().getFirst().levels()).extracting(LevelMean::count).containsExactly(2L, 2L);
        assertThat(result.priorityFactors()).containsExactly("因素 0");

        var changed = new ArrayList<>(readings);
        changed.set(0, observation(1, "0", "执行条件变化"));
        var incomplete = analyze(definition, rows, normalizeObservations(rows, changed));
        assertThat(incomplete.measured()).isEqualTo(4);
        assertThat(incomplete.comparable()).isEqualTo(3);
        assertThat(incomplete.effects()).isEmpty();
        assertThat(analyze(definition, rows, readings.subList(0, 3)).effects()).isEmpty();
    }

    @Test
    void actualConditionsArePreservedAndChangedConditionsRequireAnExplanation() {
        var definition = normalize(definition(ArrayType.L4, Direction.MAXIMIZE), true);
        var rows = matrix(definition);
        var entered = List.of("高", "低", "低");
        var planned = rows.getFirst().settings();
        assertThatThrownBy(() -> normalizeObservations(rows, List.of(new Observation(1, BigDecimal.ONE, "", "", entered))))
                .isInstanceOf(ApiException.class).hasMessageContaining("变更的原因");
        var reading = new Observation(1, BigDecimal.ONE, "设备调整", "", entered);
        var stored = normalizeObservations(rows, List.of(reading));
        assertThat(stored.getFirst().actualSettings()).containsExactlyElementsOf(entered);
        assertThat(rows.getFirst().settings()).containsExactlyElementsOf(planned);
        assertThat(analyze(definition, rows, stored).comparable()).isZero();
    }

    @Test
    void rejectsEquivalentLevelsAndRepeatedObservationRows() {
        var original = definition(ArrayType.L4, Direction.MAXIMIZE);
        var factors = new ArrayList<>(original.factors());
        factors.set(0, new Factor("温度", "", List.of("1", "1.00")));
        assertThatThrownBy(() -> normalize(new Definition(ArrayType.L4, factors, original.target()), true))
                .isInstanceOf(ApiException.class).hasMessageContaining("水平不能重复");
        var rows = matrix(original);
        assertThatThrownBy(() -> normalizeObservations(rows, List.of(observation(2, "2", ""), observation(2, "3", ""))))
                .isInstanceOf(ApiException.class).hasMessageContaining("重复组号");
    }

    private Definition definition(ArrayType type, Direction direction) {
        var factors = new ArrayList<Factor>();
        var levels = type == ArrayType.L4 ? List.of("低", "高") : List.of("低", "中", "高");
        for (int index = 0; index < type.columns; index++) factors.add(new Factor("因素 " + index, "", levels));
        return new Definition(type, factors, new Target("指标", "", direction));
    }

    private Observation observation(int number, String value, String deviation) {
        return new Observation(number, new BigDecimal(value), deviation, "", null);
    }
}
