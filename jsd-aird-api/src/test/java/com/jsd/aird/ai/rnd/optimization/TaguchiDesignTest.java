package com.jsd.aird.ai.rnd.optimization;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import static com.jsd.aird.ai.rnd.optimization.OrthogonalDesign.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

class TaguchiDesignTest {
    @Test
    void ranksCompleteNominalCombinationsByBiasAndVariability() {
        var target = new Target("纯度", "%", Direction.MATCH, new BigDecimal("99.5"), new BigDecimal("0.2"));
        var definition = normalize(new Definition(ArrayType.L4, List.of(
                new Factor("压力", "", List.of("1", "2"), Role.CONTROL),
                new Factor("温度", "", List.of("20", "25"), Role.NOISE)), target, 1), true);
        var rows = TaguchiDesign.matrix(definition);
        var values = List.of("99.0", "100.0", "99.3", "99.4");
        var readings = rows.stream().map(row -> new Observation(row.number(), new BigDecimal(values.get(row.number() - 1)),
                "", "", row.settings())).toList();
        var partial = TaguchiDesign.analyze(definition, rows, readings.subList(0, 3));
        assertThat(partial.recommended()).containsExactly(1);
        assertThat(partial.combinations().getLast().withinTolerance()).isEqualTo(1);
        var full = TaguchiDesign.analyze(definition, rows, readings);
        assertThat(full.ranking()).isEqualTo(TaguchiDesign.Ranking.TARGET_DEVIATION);
        assertThat(full.recommended()).containsExactly(2);
        assertThat(full.combinations().getFirst().meanDeviation()).isEqualByComparingTo("0");
        assertThat(full.combinations().getLast().withinTolerance()).isEqualTo(2);
    }

    @Test
    void crossesTheExistingOrthogonalArraysIndependentlyAndPreservesFactorOrder() {
        var definition = normalize(new Definition(ArrayType.L9, List.of(
                new Factor("温度", "°C", List.of("20", "25", "30"), Role.NOISE),
                new Factor("压力", "", List.of("1", "2", "3"), Role.CONTROL),
                new Factor("时间", "", List.of("5", "6", "7"), Role.CONTROL)),
                new Target("纯度", "%", Direction.MAXIMIZE), 2), true);
        var rows = TaguchiDesign.matrix(definition);
        assertThat(rows).hasSize(54);
        assertThat(rows.getFirst().settings()).containsExactly("20", "1", "5");
        assertThat(rows.subList(0, 6)).extracting(Row::noiseCombination).containsExactly(1, 1, 2, 2, 3, 3);
        assertThat(rows.subList(0, 6)).extracting(Row::repetition).containsExactly(1, 2, 1, 2, 1, 2);
        assertThat(rows.stream().collect(Collectors.groupingBy(Row::controlCombination, Collectors.counting())).values())
                .containsOnly(6L);
    }

    @Test
    void reportsPartialStatisticsAndOnlyRanksCompleteNoiseCoverage() {
        var definition = definition(Direction.MAXIMIZE, 2);
        var rows = TaguchiDesign.matrix(definition);
        var observations = List.of(reading(rows, 1, "10", ""), reading(rows, 2, "10", ""),
                reading(rows, 3, "10", ""), reading(rows, 4, "10", ""),
                reading(rows, 5, "20", ""), reading(rows, 6, "22", ""),
                reading(rows, 7, "24", ""), reading(rows, 8, "26", "设备变更"));
        var result = TaguchiDesign.analyze(definition, rows, observations);
        assertThat(result.ranking()).isEqualTo(TaguchiDesign.Ranking.SIGNAL_TO_NOISE);
        assertThat(result.recommended()).containsExactly(1);
        assertThat(result.combinations().getFirst().signalToNoise()).isCloseTo(20.0, within(1e-10));
        var incomplete = result.combinations().getLast();
        assertThat(incomplete.measured()).isEqualTo(4);
        assertThat(incomplete.comparable()).isEqualTo(3);
        assertThat(incomplete.coveredNoise()).isEqualTo(1);
        assertThat(incomplete.mean()).isEqualByComparingTo("22");
        assertThat(incomplete.variance()).isEqualByComparingTo("4");
        assertThat(incomplete.signalToNoise()).isNull();
    }

    @Test
    void choosesTheSmallerLossAndHandlesSignedResponsesWithWorstCaseRanking() {
        var definition = definition(Direction.MINIMIZE, 1);
        var rows = TaguchiDesign.matrix(definition);
        assertThat(rows).hasSize(4);
        var result = TaguchiDesign.analyze(definition, rows, List.of(reading(rows, 1, "2", ""),
                reading(rows, 2, "2", ""), reading(rows, 3, "4", ""), reading(rows, 4, "4", "")));
        assertThat(result.recommended()).containsExactly(1);
        assertThat(result.combinations().getFirst().signalToNoise()).isCloseTo(-10 * Math.log10(4), within(1e-10));
        var signed = TaguchiDesign.analyze(definition, rows, List.of(reading(rows, 1, "-5", ""),
                reading(rows, 2, "5", ""), reading(rows, 3, "-4", ""), reading(rows, 4, "3", "")));
        assertThat(signed.ranking()).isEqualTo(TaguchiDesign.Ranking.WORST_CASE);
        assertThat(signed.recommended()).containsExactly(2);
        assertThat(rows.stream().map(Row::settings).collect(Collectors.toSet()))
                .isEqualTo(Set.of(List.of("1", "低"), List.of("1", "高"), List.of("2", "低"), List.of("2", "高")));
    }

    private Definition definition(Direction direction, int repeats) {
        return normalize(new Definition(ArrayType.L4, List.of(new Factor("压力", "", List.of("1", "2"), Role.CONTROL),
                new Factor("温度", "", List.of("低", "高"), Role.NOISE)), new Target("读数", "", direction), repeats), true);
    }

    private Observation reading(List<Row> rows, int number, String value, String deviation) {
        return new Observation(number, new BigDecimal(value), deviation, "", rows.get(number - 1).settings());
    }
}
