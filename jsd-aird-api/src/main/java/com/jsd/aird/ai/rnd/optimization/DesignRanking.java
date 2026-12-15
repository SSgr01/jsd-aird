package com.jsd.aird.ai.rnd.optimization;

import java.math.BigDecimal;
import java.math.MathContext;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.LinkedHashMap;

import static com.jsd.aird.ai.rnd.optimization.OrthogonalDesign.*;

final class DesignRanking {
    record Entry(int number, List<BigDecimal> utilities) {}
    record Contribution(BigDecimal weight, BigDecimal normalizedScore, BigDecimal points) {}
    record Rank(int number, int rank, BigDecimal score, boolean pareto, Map<String, Contribution> contributions) {}
    record Result(List<Rank> experiments, List<Rank> robust, Map<String, TaguchiDesign.Robustness> metrics,
                  Map<String, Analysis> effects, Map<String, TaguchiDesign.Ranking> robustCriteria) {}
    private record Score(Entry entry, BigDecimal value, Map<String, Contribution> contributions) {}
    private DesignRanking() {}

    static Result analyze(Definition definition, List<Row> rows, List<Observation> observations) {
        var targets = definition.targets();
        if (targets.size() == 1) return null;
        var experiments = new ArrayList<Entry>();
        for (var observation : observations) {
            var values = targets.stream().map(t -> observation.reading(definition, t)).toList();
            if (values.contains(null)) continue;
            var utilities = new ArrayList<BigDecimal>();
            for (int i = 0; i < targets.size(); i++) {
                var target = targets.get(i);
                var value = values.get(i);
                utilities.add(switch (target.direction()) {
                    case MAXIMIZE -> value;
                    case MINIMIZE -> value.negate();
                    case MATCH -> target.nominal().distance(value).subtract(target.tolerance()).max(BigDecimal.ZERO).negate();
                });
            }
            experiments.add(new Entry(observation.number(), utilities));
        }
        var effects = new LinkedHashMap<String, Analysis>();
        for (var target : targets) {
            var single = new Definition(definition.arrayType(), definition.factors(), target, definition.repetitions());
            effects.put(target.name(), OrthogonalDesign.analyze(single, rows, readings(definition, target, observations), true));
        }
        var metrics = new LinkedHashMap<String, TaguchiDesign.Robustness>();
        var robustCriteria = new LinkedHashMap<String, TaguchiDesign.Ranking>();
        var robust = new ArrayList<Entry>();
        if (definition.repetitions() != null) {
            var completeInputs = observations.stream().filter(o -> targets.stream().allMatch(t -> o.reading(definition, t) != null)).toList();
            var comparableMetrics = new ArrayList<TaguchiDesign.Robustness>();
            for (var target : targets) {
                var single = new Definition(definition.arrayType(), definition.factors(), target, definition.repetitions());
                metrics.put(target.name(), TaguchiDesign.analyze(single, rows, readings(definition, target, observations)));
                var comparable = TaguchiDesign.analyze(single, rows, readings(definition, target, completeInputs));
                comparableMetrics.add(comparable);
                if (comparable.ranking() != null) robustCriteria.put(target.name(), comparable.ranking());
            }
            for (int i = 0; i < comparableMetrics.getFirst().combinations().size(); i++) {
                var first = comparableMetrics.getFirst().combinations().get(i);
                if (!first.complete()) continue;
                var utilities = new ArrayList<BigDecimal>();
                for (int j = 0; j < targets.size(); j++) {
                    var analysis = comparableMetrics.get(j);
                    var combination = analysis.combinations().get(i);
                    utilities.add(switch (analysis.ranking()) {
                        case SIGNAL_TO_NOISE -> BigDecimal.valueOf(combination.signalToNoise());
                        case TARGET_DEVIATION -> combination.rootMeanSquareDeviation().negate();
                        case WORST_CASE -> targets.get(j).direction() == Direction.MAXIMIZE
                                ? combination.minimum() : combination.maximum().negate();
                    });
                }
                robust.add(new Entry(first.number(), utilities));
            }
        }
        return new Result(rank(experiments, targets, false), rank(robust, targets, true), metrics, effects, robustCriteria);
    }

    private static List<Observation> readings(Definition definition, Target target, List<Observation> observations) {
        return observations.stream().map(o -> new Observation(o.number(), o.reading(definition, target),
                o.deviation(), o.note(), o.actualSettings())).toList();
    }

    private static List<Rank> rank(List<Entry> entries, List<Target> targets, boolean explain) {
        if (entries.isEmpty()) return List.of();
        var scores = new ArrayList<Score>();
        var minima = new ArrayList<BigDecimal>();
        var spans = new ArrayList<BigDecimal>();
        for (int i = 0; i < targets.size(); i++) {
            int index = i;
            var stats = entries.stream().map(e -> e.utilities().get(index)).sorted().toList();
            minima.add(stats.getFirst());
            spans.add(stats.getLast().subtract(stats.getFirst()));
        }
        var weights = new ArrayList<BigDecimal>();
        BigDecimal totalWeight = BigDecimal.ZERO;
        for (int i = 0; i < targets.size(); i++) {
            var weight = targets.get(i).weight() == null ? BigDecimal.ONE : targets.get(i).weight();
            weights.add(weight);
            if (spans.get(i).signum() != 0) totalWeight = totalWeight.add(weight);
        }
        for (var entry : entries) {
            BigDecimal sum = BigDecimal.ZERO;
            var contributions = new LinkedHashMap<String, Contribution>();
            for (int i = 0; i < targets.size(); i++) {
                var weight = weights.get(i);
                BigDecimal normalized = null;
                BigDecimal points = BigDecimal.ZERO;
                if (spans.get(i).signum() != 0) {
                    normalized = entry.utilities().get(i).subtract(minima.get(i)).divide(spans.get(i), MathContext.DECIMAL128);
                    var weighted = weight.multiply(normalized);
                    sum = sum.add(weighted);
                    points = weighted.movePointRight(2).divide(totalWeight, MathContext.DECIMAL128);
                }
                if (explain) contributions.put(targets.get(i).name(),
                        new Contribution(weight, normalized == null ? null : normalized.movePointRight(2), points));
            }
            var score = totalWeight.signum() == 0 ? BigDecimal.valueOf(100)
                    : sum.movePointRight(2).divide(totalWeight, 8, java.math.RoundingMode.HALF_UP);
            scores.add(new Score(entry, score, contributions));
        }
        scores.sort(Comparator.comparing(Score::value).reversed().thenComparingInt(s -> s.entry().number()));
        var result = new ArrayList<Rank>();
        int rank = 1;
        BigDecimal previous = null;
        for (var score : scores) {
            if (previous != null && previous.compareTo(score.value()) != 0) rank = result.size() + 1;
            var entry = score.entry();
            result.add(new Rank(entry.number(), rank, score.value(),
                    entries.stream().noneMatch(other -> dominates(other, entry)), score.contributions()));
            previous = score.value();
        }
        return List.copyOf(result);
    }

    private static boolean dominates(Entry left, Entry right) {
        boolean better = false;
        for (int i = 0; i < left.utilities().size(); i++) {
            int comparison = left.utilities().get(i).compareTo(right.utilities().get(i));
            if (comparison < 0) return false;
            better |= comparison > 0;
        }
        return better;
    }
}
