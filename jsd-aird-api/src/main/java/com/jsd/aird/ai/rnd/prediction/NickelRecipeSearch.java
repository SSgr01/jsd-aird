package com.jsd.aird.ai.rnd.prediction;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.DoubleNode;
import com.jsd.aird.ai.rnd.compute.ModelComputeClient;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class NickelRecipeSearch {
    private static final String VZ = "VZ";
    private static final String STD = "BT003 + STD";
    private static final String OTHER = "其他历史体系";
    private static final double EPSILON = 1e-8;
    private final PredictionRepository repository;
    private final PredictionService prediction;
    private final ModelComputeClient compute;
    private final ObjectMapper json;

    public NickelRecipeSearch(PredictionRepository repository, PredictionService prediction,
                              ModelComputeClient compute, ObjectMapper json) {
        this.repository = repository;
        this.prediction = prediction;
        this.compute = compute;
        this.json = json;
    }

    public record Goal(UUID targetId, UUID modelVersionId, double target, double tolerancePercent) {}
    public record Command(List<Goal> goals, Double total, Double totalTolerance, String family, Integer count) {}
    public record Bound(double minimum, double maximum) {}
    public record Model(UUID targetId, UUID modelVersionId, String name, String inputMode) {}
    public record HistoricalBounds(int trainingCount, Bound total, Bound btNi, Map<String, Bound> materials) {}
    public record TargetResult(UUID targetId, String name, double target, double lower, double upper,
                               double prediction, double deviationPercent, boolean passed) {}
    public record Candidate(Map<String, Double> materials, Double total, String family, Double btNi,
                            String nearestBatch, double historicalDistancePercent, boolean blended,
                            List<TargetResult> results, boolean passed, double score) {}

    private record Recipe(String batch, Map<String, Double> amounts, String family, double total, double btNi) {}
    private record Profile(PredictionRepository.TargetBinding binding, Map<String, String> columns, List<Recipe> recipes) {}

    public JsonNode context(List<UUID> targetIds) {
        var organization = ActorContext.required().organizationId();
        var ids = repository.targetCatalog(organization).stream().map(PredictionRepository.TargetCatalog::id).toList();
        var profiles = repository.targetBindings(organization, ids).stream()
                .filter(this::supports)
                .filter(binding -> prediction.gateAvailability(binding).isEmpty())
                .toList();
        var response = json.createObjectNode();
        response.set("models", json.valueToTree(profiles.stream().map(binding ->
                new Model(binding.targetId(), binding.modelId(), binding.targetName(), inputMode(binding))).toList()));
        if (targetIds == null || targetIds.isEmpty()) return response;
        var selectedBindings = bindings(targetIds);
        if (!"RECIPE".equals(inputMode(selectedBindings.getFirst()))) {
            var binding = selectedBindings.getFirst();
            var rows = numericHistory(binding);
            var history = response.putObject("history").putObject(binding.targetId().toString());
            history.put("trainingCount", rows.size());
            var ranges = new LinkedHashMap<String, Bound>();
            for (var name : rows.getFirst().amounts().keySet())
                ranges.put(name, range(rows.stream().mapToDouble(row -> row.amounts().get(name)).toArray()));
            history.set("materials", json.valueToTree(ranges));
            return response;
        }
        var selected = load(selectedBindings);
        response.set("history", json.valueToTree(selected.stream().collect(java.util.stream.Collectors.toMap(
                profile -> profile.binding().targetId(), profile -> bounds(profile.recipes())))));
        response.set("families", json.valueToTree(commonFamilies(selected)));
        return response;
    }

    public JsonNode search(Command command) {
        if (command == null || command.goals() == null || command.goals().isEmpty() || command.goals().size() > 5)
            throw invalid("请选择 1 至 5 个黏度目标");
        for (var goal : command.goals()) {
            if (goal == null || goal.targetId() == null || goal.modelVersionId() == null || !Double.isFinite(goal.target())
                    || goal.target() == 0 || !Double.isFinite(goal.tolerancePercent())
                    || goal.tolerancePercent() <= 0 || goal.tolerancePercent() > 100)
                throw invalid("目标值须为非零数值，允许偏差须在 0% 至 100% 之间");
        }
        if (command.total() != null && (!Double.isFinite(command.total()) || command.total() <= 0))
            throw invalid("目标投料总量须大于零");
        double totalTolerance = command.totalTolerance() == null ? 0 : command.totalTolerance();
        if (!Double.isFinite(totalTolerance) || totalTolerance < 0) throw invalid("总量允许偏差须为非负数");
        int count = command.count() == null ? 5 : command.count();
        if (count < 1 || count > 16) throw invalid("推荐数量须在 1 至 16 之间");

        var selectedBindings = bindings(command.goals().stream().map(Goal::targetId).toList());
        if (!"RECIPE".equals(inputMode(selectedBindings.getFirst())))
            return searchNumeric(selectedBindings.getFirst(), command, count);
        if (command.goals().stream().anyMatch(goal -> goal.target() <= 0)) throw invalid("原始黏度目标须大于零");
        var profiles = load(selectedBindings);
        var commonFamilies = commonFamilies(profiles);
        var orderedGoals = new ArrayList<Goal>();
        for (var profile : profiles) {
            var goal = command.goals().stream().filter(item -> item.targetId().equals(profile.binding().targetId())).findFirst().orElseThrow();
            if (!goal.modelVersionId().equals(profile.binding().modelId())) throw new ApiException(ApiErrorCode.MODEL_VERSION_CHANGED);
            orderedGoals.add(goal);
        }
        var history = new LinkedHashMap<Map<String, Double>, Recipe>();
        var ranges = new ArrayList<Map<String, HistoricalBounds>>();
        for (var profile : profiles) {
            var perFamily = new LinkedHashMap<String, HistoricalBounds>();
            for (var family : commonFamilies) {
                if (command.family() != null && !command.family().equals(family)) continue;
                var recipes = profile.recipes().stream().filter(recipe -> family.equals(recipe.family())).toList();
                perFamily.put(family, bounds(recipes));
                recipes.forEach(recipe -> history.putIfAbsent(recipe.amounts(), recipe));
            }
            ranges.add(perFamily);
        }
        var samples = new ArrayList<>(history.values());
        var pool = new LinkedHashMap<Map<String, Double>, Recipe>();
        for (int i = 0; i < samples.size(); i++) {
            var start = samples.get(i);
            accept(pool, ranges, start, command.total(), totalTolerance);
            var nearest = samples.stream().filter(recipe -> recipe != start && signature(start).equals(signature(recipe)))
                    .sorted(Comparator.comparingDouble(recipe -> distance(start, recipe))).limit(4).toList();
            for (var end : nearest) {
                for (double fraction : new double[]{.25, .5, .75})
                    accept(pool, ranges, blend(start, end, fraction), command.total(), totalTolerance);
                if (command.total() != null && Math.abs(start.total() - end.total()) > EPSILON) {
                    double fraction = (command.total() - start.total()) / (end.total() - start.total());
                    if (fraction > 0 && fraction < 1)
                        accept(pool, ranges, blend(start, end, fraction), command.total(), totalTolerance);
                }
            }
        }
        var result = json.createObjectNode().put("historyCount", samples.size()).put("evaluatedCount", pool.size());
        if (pool.isEmpty()) return result.put("matchedCount", 0).set("candidates", json.createArrayNode());
        var candidates = new ArrayList<>(pool.values());
        var payload = json.createObjectNode().put("requestId", UUID.randomUUID().toString());
        var bindings = payload.putArray("modelBindings");
        profiles.forEach(profile -> bindings.add(prediction.scoreBinding(profile.binding())));
        var inputs = payload.putArray("inputs");
        for (var candidate : candidates) {
            var row = new LinkedHashMap<String, JsonNode>();
            for (var profile : profiles) {
                var values = new LinkedHashMap<String, JsonNode>();
                candidate.amounts().forEach((name, amount) -> values.put(profile.columns().get(name), DoubleNode.valueOf(amount)));
                row.putAll(NickelRecipeFeatures.expand(profile.columns(), values));
            }
            inputs.add(json.valueToTree(row));
        }
        var scores = compute.scoreRecipeCandidates(payload).path("predictions");
        var ranked = new ArrayList<Candidate>();
        for (int i = 0; i < candidates.size(); i++) {
            var recipe = candidates.get(i);
            var observations = new ArrayList<TargetResult>();
            double score = 0;
            for (int m = 0; m < profiles.size(); m++) {
                var binding = profiles.get(m).binding();
                var goal = orderedGoals.get(m);
                var point = scores.path(binding.modelId().toString()).path(i);
                if (!point.isNumber() || !Double.isFinite(point.asDouble()))
                    throw new ApiException(ApiErrorCode.COMPUTE_UNAVAILABLE, "未收到完整的配方候选分数");
                double error = (point.asDouble() - goal.target()) / goal.target() * 100;
                double tolerance = goal.tolerancePercent() / 100;
                observations.add(new TargetResult(binding.targetId(), binding.targetName(), goal.target(),
                        goal.target() * (1 - tolerance), goal.target() * (1 + tolerance), point.asDouble(),
                        error, Math.abs(error) <= goal.tolerancePercent()));
                score += Math.abs(error) / goal.tolerancePercent();
            }
            var nearest = samples.stream().filter(sample -> signature(sample).equals(signature(recipe)))
                    .min(Comparator.comparingDouble(sample -> distance(recipe, sample))).orElseThrow();
            ranked.add(new Candidate(recipe.amounts(), recipe.total(), recipe.family(), recipe.btNi(), nearest.batch(),
                    distance(recipe, nearest), recipe.batch() == null, observations,
                    observations.stream().allMatch(TargetResult::passed), score / profiles.size()));
        }
        ranked.sort(Comparator.comparing(Candidate::passed).reversed().thenComparingDouble(Candidate::score)
                .thenComparingDouble(Candidate::historicalDistancePercent));
        return result.put("matchedCount", ranked.stream().filter(Candidate::passed).count())
                .set("candidates", json.valueToTree(ranked.stream().limit(count).toList()));
    }

    private String inputMode(PredictionRepository.TargetBinding binding) {
        return NickelRecipeFeatures.columns(binding).isEmpty() ? "NUMERIC" : "RECIPE";
    }

    private boolean supports(PredictionRepository.TargetBinding binding) {
        var fields = binding.frozenInputScheme().path("fields");
        var source = binding.definition().path("modelSource");
        return "CONTINUOUS".equals(binding.valueType()) && prediction.gateAvailability(binding).isEmpty()
                && "FIXED_FOLDS".equals(source.path("splitRule").asText())
                && !fields.isEmpty() && fields.size() <= 100
                && java.util.stream.StreamSupport.stream(fields.spliterator(), false).allMatch(field ->
                    "NUMBER".equals(field.path("valueType").asText())
                    && !"POST_EXPERIMENT".equals(field.path("availabilityStage").asText())
                    && com.jsd.aird.ai.rnd.modeling.WorkbenchFormulaSupport.formulaKey(field) == null);
    }

    private List<PredictionRepository.TargetBinding> bindings(List<UUID> ids) {
        if (ids.isEmpty() || ids.size() > 5 || ids.stream().distinct().count() != ids.size())
            throw invalid("目标重复或数量超限");
        var organization = ActorContext.required().organizationId();
        var selected = repository.targetBindings(organization, ids);
        if (selected.size() != ids.size() || selected.stream().anyMatch(binding -> !supports(binding)))
            throw invalid("存在不可用的模型");
        if (selected.size() > 1 && selected.stream().anyMatch(binding -> !"RECIPE".equals(inputMode(binding))))
            throw invalid("所选模型的输入结构不同，请分别预测");
        return selected;
    }

    private List<Profile> load(List<PredictionRepository.TargetBinding> bindings) {
        return bindings.stream().map(binding -> {
            var columns = NickelRecipeFeatures.columns(binding);
            return new Profile(binding, columns, readHistory(binding, (request, target) -> recipes(request, target, columns)));
        }).toList();
    }

    private List<Recipe> readHistory(PredictionRepository.TargetBinding binding,
                                    java.util.function.BiFunction<JsonNode, String, List<Recipe>> read) {
        var rows = repository.jdbc().query("""
                SELECT request_jsonb::text, selected_y_jsonb->>'code'
                FROM ai.modeling_workbench_run WHERE organization_id=? AND id=? AND status='SUCCEEDED'
                """, (rs, index) -> {
            try {
                return read.apply(json.readTree(rs.getString(1)), rs.getString(2));
            } catch (com.fasterxml.jackson.core.JsonProcessingException exception) {
                throw new IllegalStateException("Invalid training snapshot", exception);
            }
        }, ActorContext.required().organizationId(), binding.workbenchRunId());
        if (rows.isEmpty() || rows.getFirst().isEmpty()) throw invalid("模型没有可用的训练记录");
        return rows.getFirst();
    }

    private List<Recipe> numericHistory(PredictionRepository.TargetBinding binding) {
        var columns = numericColumns(binding);
        return readHistory(binding, (request, target) -> {
            var distinct = new LinkedHashMap<Map<String, Double>, Recipe>();
            for (var row : request.path("rows")) {
                if (row.path("evaluationFold").asInt(-1) < 0 || !row.path("values").path(target).isNumber()) continue;
                var inputs = new LinkedHashMap<String, Double>();
                for (var entry : columns.entrySet()) {
                    var value = row.path("values").path(entry.getValue());
                    if (value.isNumber() && Double.isFinite(value.asDouble())) inputs.put(entry.getKey(), value.asDouble());
                }
                if (inputs.size() == columns.size()) distinct.putIfAbsent(inputs,
                        new Recipe(row.path("label").asText(), inputs, null, 0, 0));
            }
            return List.copyOf(distinct.values());
        });
    }

    private static Map<String, String> numericColumns(PredictionRepository.TargetBinding binding) {
        var fields = new LinkedHashMap<String, String>();
        for (var field : binding.frozenInputScheme().path("fields")) {
            var code = field.path("code").asText();
            var name = field.path("name").asText(code);
            fields.put(fields.containsKey(name) ? name + " · " + code : name, code);
        }
        return fields;
    }

    private JsonNode searchNumeric(PredictionRepository.TargetBinding binding, Command command, int count) {
        var goal = command.goals().getFirst();
        if (!goal.modelVersionId().equals(binding.modelId())) throw new ApiException(ApiErrorCode.MODEL_VERSION_CHANGED);
        var history = numericHistory(binding);
        var rows = history.stream().limit(1000).toList();
        var columns = numericColumns(binding);
        var payload = json.createObjectNode().put("requestId", UUID.randomUUID().toString());
        payload.putArray("modelBindings").add(prediction.scoreBinding(binding));
        var inputs = payload.putArray("inputs");
        for (var row : rows) {
            var fields = inputs.addObject();
            row.amounts().forEach((name, value) -> fields.put(columns.get(name), value));
        }
        var scores = compute.scoreRecipeCandidates(payload).path("predictions").path(binding.modelId().toString());
        var ranked = new ArrayList<Candidate>();
        var target = goal.target();
        var radius = Math.abs(target) * goal.tolerancePercent() / 100;
        for (int i = 0; i < rows.size(); i++) {
            var value = scores.path(i);
            if (!value.isNumber() || !Double.isFinite(value.asDouble()))
                throw new ApiException(ApiErrorCode.COMPUTE_UNAVAILABLE, "未收到完整的配方候选分数");
            var point = value.asDouble();
            var deviation = (point - target) / Math.abs(target) * 100;
            boolean passed = Math.abs(point - target) <= radius;
            var result = new TargetResult(goal.targetId(), binding.targetName(), target, target - radius,
                    target + radius, point, deviation, passed);
            ranked.add(new Candidate(rows.get(i).amounts(), null, null, null, rows.get(i).batch(), 0,
                    false, List.of(result), passed, Math.abs(deviation)));
        }
        ranked.sort(Comparator.comparing(Candidate::passed).reversed().thenComparingDouble(Candidate::score));
        return json.createObjectNode().put("historyCount", history.size()).put("evaluatedCount", rows.size())
                .put("matchedCount", ranked.stream().filter(Candidate::passed).count())
                .set("candidates", json.valueToTree(ranked.stream().limit(count).toList()));
    }

    private static List<Recipe> recipes(JsonNode request, String target, Map<String, String> columns) {
        var settings = request.path("evaluationSettings");
        if (!"FIXED_FOLDS".equals(settings.path("splitRule").asText())) return List.of();
        var recipes = new ArrayList<Recipe>();
        for (var row : request.path("rows")) {
            var values = row.path("values");
            var fold = row.path("evaluationFold");
            if (fold.asText().isBlank() || fold.asInt(-1) < 0 || !values.path(target).isNumber()) continue;
            var amounts = new LinkedHashMap<String, Double>();
            for (var name : NickelRecipeFeatures.RAW) {
                var value = values.path(columns.get(name));
                if (value.isNumber() && Double.isFinite(value.asDouble()) && value.asDouble() >= 0)
                    amounts.put(name, value.asDouble());
            }
            if (amounts.size() != NickelRecipeFeatures.RAW.size()) continue;
            var recipe = recipe(row.path("label").asText(row.path("id").asText()), amounts);
            if (recipe.total() > 0 && Double.isFinite(recipe.btNi()) && !"混用".equals(recipe.family())) recipes.add(recipe);
        }
        return recipes;
    }

    private static List<String> commonFamilies(List<Profile> profiles) {
        return List.of(VZ, STD, OTHER).stream().filter(family -> profiles.stream().allMatch(profile ->
                profile.recipes().stream().anyMatch(recipe -> family.equals(recipe.family())))).toList();
    }

    private static HistoricalBounds bounds(List<Recipe> recipes) {
        var materials = new LinkedHashMap<String, Bound>();
        for (var name : NickelRecipeFeatures.RAW)
            materials.put(name, range(recipes.stream().mapToDouble(recipe -> recipe.amounts().get(name)).toArray()));
        return new HistoricalBounds(recipes.size(), range(recipes.stream().mapToDouble(Recipe::total).toArray()),
                range(recipes.stream().mapToDouble(Recipe::btNi).toArray()), materials);
    }

    private static Bound range(double[] values) {
        return new Bound(Arrays.stream(values).min().orElseThrow(), Arrays.stream(values).max().orElseThrow());
    }

    private static Recipe recipe(String batch, Map<String, Double> amounts) {
        double vz = amounts.get("VZ1a") + amounts.get("VZ1b") + amounts.get("VZ2");
        double std = amounts.get("STD10") + amounts.get("STD300") + amounts.get("STD200");
        var family = vz > EPSILON ? std > EPSILON ? "混用" : VZ : std > EPSILON && amounts.get("BT003") > EPSILON ? STD : OTHER;
        double bt = .41 * (amounts.get("BT001-T024") + amounts.get("BT002-T025")) + .6 * amounts.get("BT003");
        return new Recipe(batch, amounts, family, amounts.values().stream().mapToDouble(Double::doubleValue).sum(),
                amounts.get("C052") > EPSILON ? bt / amounts.get("C052") : Double.POSITIVE_INFINITY);
    }

    private static List<String> signature(Recipe recipe) {
        return recipe.amounts().entrySet().stream().filter(entry -> entry.getValue() > EPSILON).map(Map.Entry::getKey).toList();
    }

    private static Recipe blend(Recipe start, Recipe end, double fraction) {
        var amounts = new LinkedHashMap<String, Double>();
        start.amounts().forEach((name, value) -> amounts.put(name, value + fraction * (end.amounts().get(name) - value)));
        return recipe(null, amounts);
    }

    private static double distance(Recipe a, Recipe b) {
        double difference = 0;
        for (var name : NickelRecipeFeatures.RAW)
            difference += Math.abs(a.amounts().get(name) / a.total() - b.amounts().get(name) / b.total());
        return 50 * difference;
    }

    private static void accept(Map<Map<String, Double>, Recipe> pool, List<Map<String, HistoricalBounds>> ranges,
                               Recipe recipe, Double total, double totalTolerance) {
        if (pool.size() >= 750 || !Double.isFinite(recipe.btNi())
                || total != null && Math.abs(recipe.total() - total) > totalTolerance + EPSILON) return;
        for (var range : ranges) {
            var bounds = range.get(recipe.family());
            if (bounds == null || !within(bounds.total(), recipe.total()) || !within(bounds.btNi(), recipe.btNi())) return;
            for (var entry : recipe.amounts().entrySet())
                if (!within(bounds.materials().get(entry.getKey()), entry.getValue())) return;
        }
        pool.putIfAbsent(recipe.amounts(), recipe);
    }

    private static boolean within(Bound bound, double value) {
        return value >= bound.minimum() - EPSILON && value <= bound.maximum() + EPSILON;
    }

    private static ApiException invalid(String message) {
        return new ApiException(ApiErrorCode.VALIDATION_ERROR, message);
    }
}
