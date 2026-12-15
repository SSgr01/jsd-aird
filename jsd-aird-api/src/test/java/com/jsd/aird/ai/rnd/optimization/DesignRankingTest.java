package com.jsd.aird.ai.rnd.optimization;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

import static com.jsd.aird.ai.rnd.optimization.OrthogonalDesign.*;
import static org.assertj.core.api.Assertions.assertThat;

class DesignRankingTest {
    private static final Target PRESSURE = new Target("Pressure", "", Direction.MAXIMIZE);
    private static final Target PURITY = new Target("Purity", "", Direction.MAXIMIZE);

    @Test
    void equivalentTradeoffsTieAndIncompleteRowsAreExcluded() {
        var definition = new Definition(ArrayType.L9, List.of(new Factor("Temperature", "", List.of("800", "850", "900"))),
                PRESSURE, null, null, List.of(PURITY));
        var rows = matrix(definition);
        var result = DesignRanking.analyze(definition, rows, List.of(
                reading(1, "2", "98", rows.get(0).settings()), reading(2, "1", "99", rows.get(1).settings()),
                reading(3, "3", null, rows.get(2).settings())));
        assertThat(result.experiments()).extracting(DesignRanking.Rank::rank).containsExactly(1, 1);
        assertThat(result.experiments()).allMatch(DesignRanking.Rank::pareto);
    }

    @Test
    void oneFactorUsesEachLevelOnceAndEffectsWaitForThatMetricsReadings() {
        for (var type : ArrayType.values()) {
            var levels = List.of("800", "850", "900").subList(0, type.levels);
            var definition = normalize(new Definition(type, List.of(new Factor("Temperature", "", levels)),
                    PRESSURE, null, null, List.of(PURITY)), true);
            var rows = matrix(definition);
            assertThat(rows).extracting(row -> row.settings().getFirst()).containsExactlyElementsOf(levels);
            var observations = rows.stream().map(row -> reading(row.number(), "1." + row.number(),
                    row.number() == 1 ? null : "98.2", row.settings())).toList();
            var result = DesignRanking.analyze(definition, rows, observations);
            assertThat(result.effects().get("Pressure").effects().getFirst().levels()).hasSize(type.levels);
            assertThat(result.effects().get("Purity").effects()).isEmpty();
        }
    }

    @Test
    void taguchiRanksOnlyCompleteNoiseCoverageForEveryMetric() {
        var definition = new Definition(ArrayType.L4, List.of(
                new Factor("Temperature", "", List.of("800", "900"), Role.CONTROL),
                new Factor("Ambient", "", List.of("20", "30"), Role.NOISE)
        ), PRESSURE, 1, null, List.of(PURITY));
        var rows = TaguchiDesign.matrix(definition);
        var readings = rows.stream().map(row -> reading(row.number(), "1." + row.number(),
                row.number() == 4 ? null : "98." + row.number(), row.settings())).toList();
        var partial = DesignRanking.analyze(definition, rows, readings);
        assertThat(partial.robust()).extracting(DesignRanking.Rank::number).containsExactly(1);
        assertThat(partial.metrics().get("Purity").combinations().getLast().coveredNoise()).isEqualTo(1);
        var complete = new java.util.ArrayList<>(readings);
        complete.set(3, reading(4, "1.4", "98.4", rows.getLast().settings()));
        var result = DesignRanking.analyze(definition, rows, complete);
        assertThat(result.robust()).extracting(DesignRanking.Rank::number).containsExactly(2, 1);
        var winner = result.robust().getFirst();
        assertThat(result.robustCriteria()).containsEntry("Pressure", TaguchiDesign.Ranking.SIGNAL_TO_NOISE);
        assertThat(winner.contributions().get("Purity").normalizedScore()).isEqualByComparingTo("100");
        assertThat(winner.contributions().values().stream().map(DesignRanking.Contribution::points)
                .reduce(BigDecimal.ZERO, BigDecimal::add)).isEqualByComparingTo(winner.score());
    }

    private static Observation reading(int number, String pressure, String purity, List<String> settings) {
        return new Observation(number, new BigDecimal(pressure), "", "", settings,
                purity == null ? Map.of() : Map.of("Purity", new BigDecimal(purity)));
    }
}
