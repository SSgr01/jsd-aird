package com.jsd.aird.ai.rnd.optimization;

import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;

import java.math.BigDecimal;
import java.math.MathContext;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.LinkedHashMap;

final class OrthogonalDesign {
    enum ArrayType {
        L4(2, 3), L9(3, 4);

        final int levels;
        final int columns;

        ArrayType(int levels, int columns) {
            this.levels = levels;
            this.columns = columns;
        }
    }

    enum Direction { MAXIMIZE, MINIMIZE, MATCH }
    enum Role { CONTROL, NOISE }
    record Factor(String name, String unit, List<String> levels, Role role) {
        Factor(String name, String unit, List<String> levels) { this(name, unit, levels, null); }
    }
    record Target(String name, String unit, Direction direction, BigDecimal targetValue, BigDecimal tolerance, BigDecimal weight) {
        Target(String name, String unit, Direction direction, BigDecimal targetValue, BigDecimal tolerance) {
            this(name, unit, direction, targetValue, tolerance, null);
        }
        Target(String name, String unit, Direction direction) { this(name, unit, direction, null, null); }
        NominalTarget nominal() { return direction == Direction.MATCH ? new NominalTarget(targetValue, tolerance) : null; }
    }
    record SourceSelection(java.util.UUID datasetId, String sourceVersion, String name, List<String> factorCodes,
                           String targetCode, List<String> experimentVersions) {}
    record Definition(ArrayType arrayType, List<Factor> factors, Target target, Integer repetitions, SourceSelection source,
                      List<Target> additionalTargets) {
        Definition(ArrayType arrayType, List<Factor> factors, Target target, Integer repetitions, SourceSelection source) {
            this(arrayType, factors, target, repetitions, source, List.of());
        }
        List<Target> targets() {
            var targets = new ArrayList<Target>();
            targets.add(target);
            if (additionalTargets != null) targets.addAll(additionalTargets);
            return targets;
        }
        Definition(ArrayType arrayType, List<Factor> factors, Target target) { this(arrayType, factors, target, null); }
        Definition(ArrayType arrayType, List<Factor> factors, Target target, Integer repetitions) {
            this(arrayType, factors, target, repetitions, null);
        }
    }
    record Row(int number, List<String> settings, Integer controlCombination, Integer noiseCombination, Integer repetition) {
        Row(int number, List<String> settings) { this(number, settings, null, null, null); }
    }
    record Observation(int number, BigDecimal value, String deviation, String note, List<String> actualSettings,
                       Map<String, BigDecimal> additionalValues) {
        Observation(int number, BigDecimal value, String deviation, String note, List<String> actualSettings) {
            this(number, value, deviation, note, actualSettings, null);
        }
        BigDecimal reading(Definition definition, Target target) {
            if (target.equals(definition.target())) return value;
            return additionalValues == null ? null : additionalValues.get(target.name());
        }
    }
    record LevelMean(String level, BigDecimal mean, long count) {}
    record FactorEffect(String name, String unit, List<LevelMean> levels, BigDecimal range) {}
    record Analysis(int measured, int comparable, Integer bestRow, BigDecimal bestValue, BigDecimal mean,
                    List<FactorEffect> effects, List<String> priorityFactors) {}

    private OrthogonalDesign() {}

    static Definition normalize(Definition definition, boolean generate) {
        if (definition == null || definition.arrayType() == null || definition.factors() == null
                || definition.target() == null || definition.target().direction() == null) {
            throw invalid("请填写正交表、因素和目标");
        }
        var type = definition.arrayType();
        boolean taguchi = definition.repetitions() != null;
        int limit = taguchi ? 2 * type.columns : type.columns;
        int minimum = taguchi ? 2 : 1;
        if (definition.factors().size() < minimum || definition.factors().size() > limit) {
            throw invalid(type + " 支持 " + minimum + " 至 " + limit + " 个因素");
        }
        if (taguchi && (definition.repetitions() < 1 || definition.repetitions() > 3)) {
            throw invalid("每种内表与外表组合可重复 1 至 3 次");
        }
        var names = new HashSet<String>();
        var factors = new ArrayList<Factor>();
        for (var factor : definition.factors()) {
            if (factor == null || factor.levels() == null || factor.levels().size() != type.levels) {
                throw invalid("每个因素需要 " + type.levels + " 个水平");
            }
            var name = bounded(factor.name(), 60, generate, "因素名称");
            if (generate && !names.add(name.toLowerCase(Locale.ROOT))) throw invalid("因素名称不能重复");
            var levels = factor.levels().stream().map(v -> bounded(v, 60, generate, "因素水平")).toList();
            if (generate && levels.stream().map(OrthogonalDesign::levelIdentity).distinct().count() != levels.size()) {
                throw invalid("「" + name + "」的水平不能重复");
            }
            if (taguchi && factor.role() == null) throw invalid("请选择每个因素的角色");
            factors.add(new Factor(name, bounded(factor.unit(), 24, false, "因素单位"), levels, taguchi ? factor.role() : null));
        }
        if (definition.targets().size() > 16) throw invalid("最多支持 16 项优化目标");
        var targets = new ArrayList<Target>();
        for (var target : definition.targets()) {
            if (target == null || target.direction() == null) throw invalid("请选择目标方向");
            var nominal = target.nominal();
            var name = bounded(target.name(), 60, generate, "目标名称");
            if (!name.isEmpty() && !names.add(name.toLowerCase(Locale.ROOT))) throw invalid("目标名称不能重复或与因素同名");
            var weight = target.weight() == null ? BigDecimal.ONE : target.weight();
            if (weight.signum() <= 0 || weight.compareTo(BigDecimal.valueOf(1000)) > 0 || weight.scale() > 10)
                throw invalid("目标权重须大于 0 且不超过 1000，最多 10 位小数");
            targets.add(new Target(name, bounded(target.unit(), 24, false, "目标单位"), target.direction(),
                    nominal == null ? null : nominal.value(), nominal == null ? null : nominal.tolerance(), weight));
        }
        if (taguchi) {
            long controls = factors.stream().filter(factor -> factor.role() == Role.CONTROL).count();
            long noise = factors.size() - controls;
            if (controls < 1 || noise < 1 || controls > type.columns || noise > type.columns) {
                throw invalid("控制因素和噪声因素各需 1 至 " + type.columns + " 个");
            }
        }
        return new Definition(type, List.copyOf(factors), targets.getFirst(), definition.repetitions(),
                definition.source(), List.copyOf(targets.subList(1, targets.size())));
    }

    static List<Row> matrix(Definition definition) {
        var type = definition.arrayType();
        if (definition.factors().size() == 1) {
            var levels = definition.factors().getFirst().levels();
            return java.util.stream.IntStream.range(0, levels.size())
                    .mapToObj(index -> new Row(index + 1, List.of(levels.get(index)))).toList();
        }
        var rows = new ArrayList<Row>();
        // Columns are distinct linear forms over GF(2) or GF(3), so each pair of levels occurs once.
        for (int a = 0; a < type.levels; a++) {
            for (int b = 0; b < type.levels; b++) {
                int[] columns = {a, b, (a + b) % type.levels, (a + 2 * b) % type.levels};
                var settings = new ArrayList<String>();
                for (int index = 0; index < definition.factors().size(); index++) {
                    settings.add(definition.factors().get(index).levels().get(columns[index]));
                }
                rows.add(new Row(rows.size() + 1, List.copyOf(settings)));
            }
        }
        return List.copyOf(rows);
    }

    static List<Observation> normalizeObservations(List<Row> rows, List<Observation> observations) {
        return normalizeObservations(rows, observations, List.of());
    }

    static List<Observation> normalizeObservations(List<Row> rows, List<Observation> observations, List<Target> additionalTargets) {
        if (observations == null || observations.size() > rows.size()) throw invalid("实测组数超出方案范围");
        var numbers = new HashSet<Integer>();
        var result = new ArrayList<Observation>();
        for (var entry : observations) {
            if (entry == null || entry.number() < 1 || entry.number() > rows.size() || !numbers.add(entry.number())) {
                throw invalid("实测结果包含无效或重复组号");
            }
            var value = normalizeReading(entry.value());
            var additional = new LinkedHashMap<String, BigDecimal>();
            if (entry.additionalValues() != null) {
                for (var reading : entry.additionalValues().entrySet()) {
                    if (additionalTargets.stream().noneMatch(target -> target.name().equals(reading.getKey())))
                        throw invalid("实测值包含未知目标");
                    if (reading.getValue() != null) additional.put(reading.getKey(), normalizeReading(reading.getValue()));
                }
            }
            var deviation = bounded(entry.deviation(), 500, false, "执行偏差");
            var note = bounded(entry.note(), 500, false, "备注");
            var actual = entry.actualSettings();
            if (actual != null) {
                if (actual.size() != rows.get(entry.number() - 1).settings().size()) {
                    throw invalid("请填写第 " + entry.number() + " 组各因素的实际条件");
                }
                actual = actual.stream().map(setting -> bounded(setting, 60, true, "实际条件")).toList();
                if (!matchesPlan(rows.get(entry.number() - 1), actual) && deviation.isEmpty()) {
                    throw invalid("请记录第 " + entry.number() + " 组实际执行条件变更的原因");
                }
            }
            if (value != null || !additional.isEmpty() || !deviation.isEmpty() || !note.isEmpty() || actual != null) {
                result.add(new Observation(entry.number(), value, deviation, note, actual,
                        additional.isEmpty() ? null : Map.copyOf(additional)));
            }
        }
        return result.stream().sorted(Comparator.comparingInt(Observation::number)).toList();
    }

    private static BigDecimal normalizeReading(BigDecimal value) {
        if (value == null) return null;
        if (value.precision() > 30 || Math.abs((long) value.scale()) > 100)
            throw invalid("实测值超出支持的数值范围");
        return value.stripTrailingZeros();
    }

    static Analysis analyze(Definition definition, List<Row> rows, List<Observation> observations) {
        return analyze(definition, rows, observations, false);
    }

    static Analysis analyze(Definition definition, List<Row> rows, List<Observation> observations, boolean includeTaguchiEffects) {
        var measured = observations.stream().filter(entry -> entry.value() != null).toList();
        boolean taguchi = definition.repetitions() != null;
        var comparable = measured.stream().filter(entry -> comparable(rows.get(entry.number() - 1), entry, taguchi)).toList();
        Observation best = null;
        for (var entry : measured) {
            if (best == null || better(entry, best, definition.target())) best = entry;
        }
        var effects = new ArrayList<FactorEffect>();
        if ((!taguchi || includeTaguchiEffects) && !rows.isEmpty() && comparable.size() == rows.size()) {
            for (int column = 0; column < definition.factors().size(); column++) {
                var factor = definition.factors().get(column);
                var levels = new ArrayList<LevelMean>();
                int index = column;
                for (var level : factor.levels()) {
                    var values = comparable.stream()
                            .filter(entry -> level.equals(rows.get(entry.number() - 1).settings().get(index))).toList();
                    levels.add(new LevelMean(level, mean(values), values.size()));
                }
                var statistics = levels.stream().map(LevelMean::mean).sorted().toList();
                effects.add(new FactorEffect(factor.name(), factor.unit(), List.copyOf(levels),
                        statistics.getLast().subtract(statistics.getFirst())));
            }
        }
        effects.sort(Comparator.comparing(FactorEffect::range).reversed());
        var priority = effects.isEmpty() || effects.getFirst().range().signum() == 0 ? List.<String>of()
                : effects.stream().filter(effect -> effect.range().compareTo(effects.getFirst().range()) == 0)
                        .map(FactorEffect::name).toList();
        return new Analysis(measured.size(), comparable.size(), best == null ? null : best.number(),
                best == null ? null : best.value(), mean(measured), List.copyOf(effects), priority);
    }

    static boolean comparable(Row row, Observation observation, boolean requireActual) {
        return observation.deviation().isBlank() && (observation.actualSettings() == null
                ? !requireActual : matchesPlan(row, observation.actualSettings()));
    }

    static boolean matchesPlan(Row row, List<String> actual) {
        for (int index = 0; index < row.settings().size(); index++) {
            if (!levelIdentity(row.settings().get(index)).equals(levelIdentity(actual.get(index)))) return false;
        }
        return true;
    }

    private static boolean better(Observation candidate, Observation best, Target target) {
        var nominal = target.nominal();
        int comparison = nominal == null ? candidate.value().compareTo(best.value())
                : nominal.distance(candidate.value()).compareTo(nominal.distance(best.value()));
        if (comparison == 0) return candidate.number() < best.number();
        return target.direction() == Direction.MAXIMIZE ? comparison > 0 : comparison < 0;
    }

    private static BigDecimal mean(List<Observation> observations) {
        if (observations.isEmpty()) return null;
        return observations.stream().map(Observation::value).reduce(BigDecimal.ZERO, BigDecimal::add)
                .divide(BigDecimal.valueOf(observations.size()), MathContext.DECIMAL128);
    }

    private static String levelIdentity(String level) {
        try {
            return "#" + new BigDecimal(level).stripTrailingZeros();
        } catch (NumberFormatException | ArithmeticException ignored) {
            return ":" + level.toLowerCase(Locale.ROOT);
        }
    }

    static String bounded(String raw, int max, boolean required, String label) {
        var value = raw == null ? "" : raw.strip();
        if (value.length() > max || required && value.isEmpty() || value.indexOf(0) >= 0) {
            throw invalid(label + (required ? "不能为空，且" : "") + "最多 " + max + " 字");
        }
        return value;
    }

    static ApiException invalid(String message) {
        return new ApiException(ApiErrorCode.VALIDATION_ERROR, message);
    }
}
