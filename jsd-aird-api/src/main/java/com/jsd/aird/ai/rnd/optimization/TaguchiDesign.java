package com.jsd.aird.ai.rnd.optimization;

import java.math.BigDecimal;
import java.math.MathContext;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import static com.jsd.aird.ai.rnd.optimization.OrthogonalDesign.*;

final class TaguchiDesign {
    enum Ranking { SIGNAL_TO_NOISE, WORST_CASE, TARGET_DEVIATION }
    record Combination(int number, List<String> settings, int measured, int comparable, int planned,
                       int coveredNoise, int plannedNoise, BigDecimal mean, BigDecimal variance, BigDecimal minimum,
                       BigDecimal maximum, Double signalToNoise, BigDecimal meanDeviation,
                       BigDecimal rootMeanSquareDeviation, Integer withinTolerance) {
        boolean complete() { return comparable == planned; }
    }
    record Robustness(List<Combination> combinations, List<Integer> recommended, Ranking ranking) {}

    private TaguchiDesign() {}

    static List<Row> matrix(Definition definition) {
        var factors = definition.factors();
        var controls = array(definition, Role.CONTROL);
        var noise = array(definition, Role.NOISE);
        var rows = new ArrayList<Row>();
        for (var inner : controls) {
            for (var outer : noise) {
                var settings = new ArrayList<String>();
                int controlIndex = 0;
                int noiseIndex = 0;
                for (var factor : factors) {
                    settings.add(factor.role() == Role.CONTROL
                            ? inner.settings().get(controlIndex++) : outer.settings().get(noiseIndex++));
                }
                var values = List.copyOf(settings);
                for (int repeat = 1; repeat <= definition.repetitions(); repeat++) {
                    rows.add(new Row(rows.size() + 1, values, inner.number(), outer.number(), repeat));
                }
            }
        }
        return List.copyOf(rows);
    }

    private static List<Row> array(Definition definition, Role role) {
        var factors = definition.factors().stream().filter(factor -> factor.role() == role).toList();
        if (factors.size() == 1) {
            var levels = factors.getFirst().levels();
            return IntStream.range(0, levels.size()).mapToObj(index -> new Row(index + 1, List.of(levels.get(index)))).toList();
        }
        return OrthogonalDesign.matrix(new Definition(definition.arrayType(), factors, definition.target()));
    }

    static Robustness analyze(Definition definition, List<Row> rows, List<Observation> observations) {
        var byNumber = observations.stream().collect(Collectors.toMap(Observation::number, Function.identity()));
        var inner = rows.stream().collect(Collectors.groupingBy(Row::controlCombination, LinkedHashMap::new, Collectors.toList()));
        var combinations = inner.values().stream().map(group -> summarize(definition, group, byNumber)).toList();
        var complete = combinations.stream().filter(Combination::complete).toList();
        if (complete.isEmpty()) return new Robustness(combinations, List.of(), null);

        var ranking = definition.target().nominal() != null ? Ranking.TARGET_DEVIATION
                : complete.stream().allMatch(item -> item.signalToNoise() != null) ? Ranking.SIGNAL_TO_NOISE : Ranking.WORST_CASE;
        boolean maximize = definition.target().direction() == Direction.MAXIMIZE;
        var byGoal = maximize ? Comparator.<BigDecimal>reverseOrder() : Comparator.<BigDecimal>naturalOrder();
        Comparator<Combination> order = switch (ranking) {
            case TARGET_DEVIATION -> Comparator.comparing(Combination::rootMeanSquareDeviation)
                    .thenComparing(Combination::withinTolerance, Comparator.reverseOrder());
            case SIGNAL_TO_NOISE -> Comparator.comparing(Combination::signalToNoise, Comparator.reverseOrder())
                    .thenComparing(Combination::mean, byGoal);
            case WORST_CASE -> Comparator.comparing(maximize ? Combination::minimum : Combination::maximum, byGoal)
                    .thenComparing(Combination::mean, byGoal);
        };
        order = order.thenComparing(Combination::variance);
        var best = complete.stream().min(order).orElseThrow();
        var comparator = order;
        var recommended = complete.stream().filter(item -> comparator.compare(item, best) == 0)
                .map(Combination::number).toList();
        return new Robustness(combinations, recommended, ranking);
    }

    private static Combination summarize(Definition definition, List<Row> group, java.util.Map<Integer, Observation> byNumber) {
        var first = group.getFirst();
        var controlSettings = IntStream.range(0, definition.factors().size())
                .filter(index -> definition.factors().get(index).role() == Role.CONTROL)
                .mapToObj(first.settings()::get).toList();
        var outer = group.stream().collect(Collectors.groupingBy(Row::noiseCombination));
        var readings = new ArrayList<BigDecimal>();
        int measured = 0;
        int covered = 0;
        for (var repetitions : outer.values()) {
            int before = readings.size();
            for (var row : repetitions) {
                var observation = byNumber.get(row.number());
                if (observation == null || observation.value() == null) continue;
                measured++;
                if (comparable(row, observation, true)) readings.add(observation.value());
            }
            if (readings.size() - before == repetitions.size()) covered++;
        }
        BigDecimal mean = null, variance = null, minimum = null, maximum = null;
        Double sn = null;
        BigDecimal meanDeviation = null, rmsDeviation = null;
        Integer withinTolerance = null;
        var nominal = definition.target().nominal();
        if (!readings.isEmpty()) {
            mean = average(readings);
            minimum = readings.stream().min(BigDecimal::compareTo).orElseThrow();
            maximum = readings.stream().max(BigDecimal::compareTo).orElseThrow();
            if (readings.size() > 1) {
                var average = mean;
                var squared = readings.stream().map(value -> value.subtract(average).pow(2))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);
                variance = squared.divide(BigDecimal.valueOf(readings.size() - 1L), MathContext.DECIMAL128);
            }
            if (nominal != null) {
                meanDeviation = nominal.distance(mean);
                rmsDeviation = average(readings.stream().map(value -> nominal.distance(value).pow(2)).toList())
                        .sqrt(MathContext.DECIMAL128);
                withinTolerance = (int) readings.stream().filter(nominal::contains).count();
            } else if (readings.size() == group.size()) sn = signalToNoise(readings, definition.target().direction());
        }
        return new Combination(first.controlCombination(), controlSettings, measured, readings.size(), group.size(),
                covered, outer.size(), mean, variance, minimum, maximum, sn, meanDeviation, rmsDeviation, withinTolerance);
    }

    private static BigDecimal average(List<BigDecimal> values) {
        return values.stream().reduce(BigDecimal.ZERO, BigDecimal::add)
                .divide(BigDecimal.valueOf(values.size()), MathContext.DECIMAL128);
    }

    private static Double signalToNoise(List<BigDecimal> readings, Direction direction) {
        boolean maximize = direction == Direction.MAXIMIZE;
        if (readings.stream().anyMatch(value -> maximize ? value.signum() <= 0 : value.signum() < 0)) return null;
        double meanSquaredLoss = readings.stream().mapToDouble(BigDecimal::doubleValue)
                .map(value -> maximize ? 1 / value : value).map(value -> value * value).average().orElseThrow();
        return meanSquaredLoss > 0 && Double.isFinite(meanSquaredLoss) ? -10 * Math.log10(meanSquaredLoss) : null;
    }
}
