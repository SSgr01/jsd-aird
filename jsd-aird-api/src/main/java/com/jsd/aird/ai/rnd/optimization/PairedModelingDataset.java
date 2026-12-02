package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.text.Normalizer;
import java.util.*;
import java.util.function.Function;

/** Projects each test variant with the verified source of its resin. */
final class PairedModelingDataset {
    private final ObjectMapper json;

    PairedModelingDataset(ObjectMapper json) { this.json = json; }

    ObjectNode assemble(List<UUID> ids, List<JsonNode> synthesis, List<JsonNode> tests) {
        var result = json.createObjectNode().put("id", ids.getFirst().toString())
                .put("name", "按树脂样品配对").put("projectionVersion", HistorySampleProjection.VERSION)
                .put("pairedSamples", true);
        result.set("sourceDatasetIds", json.valueToTree(ids));
        var rows = result.putArray("rows");
        var issues = result.putArray("pairingIssues");
        var dataIssues = result.putArray("issues");
        var columns = new LinkedHashMap<String, ObjectNode>();
        var sources = new LinkedHashMap<String, List<SourceRow>>();
        for (var dataset : synthesis) for (var row : dataset.path("rows")) {
            String number = identifier(row.path("sampleNo").asText());
            if (!number.isBlank()) sources.computeIfAbsent(number, key -> new ArrayList<>())
                    .add(new SourceRow(dataset, row));
        }
        for (var dataset : tests) for (var test : dataset.path("rows")) {
            String number = identifier(test.path("resinSampleNo").asText());
            String batch = identifier(test.path("sampleBatchNo").asText());
            var candidates = candidates(sources.getOrDefault(number, List.of()), batch);
            if (test.path("resinSampleConflict").asBoolean() || number.isBlank() || candidates.size()!=1) {
                String reason = test.path("resinSampleConflict").asBoolean() ? "试样中出现不同的树脂编号"
                        : number.isBlank() ? "缺少原料或树脂样品编号"
                        : candidates.isEmpty() ? "所选合成实验中没有匹配的完整编号及批号"
                        : "同号合成记录有多个候选，请按批号核对或缩小所选范围";
                var issue = issues.addObject().put("sampleNo", test.path("resinSampleNo").asText())
                        .put("batchNo", test.path("sampleBatchNo").asText()).put("testTitle", test.path("title").asText())
                        .put("testRecord", test.path("label").asText()).put("message", reason);
                var choices = issue.putArray("candidates");
                for (var choice : candidates) {
                    var candidate = choices.addObject().put("title", choice.row().path("title").asText())
                            .put("sampleNo", choice.row().path("sampleNo").asText())
                            .put("batchNo", choice.row().path("sampleBatchNo").asText());
                    candidate.set("versionId",choice.row().path("versionId"));
                }
                continue;
            }
            var synth = candidates.getFirst();
            var row = rows.addObject().put("id", test.path("id").asText()+"|"+synth.row().path("id").asText())
                    .put("synthesisTitle",synth.row().path("title").asText())
                    .put("synthesisSampleNo",synth.row().path("sampleNo").asText());
            for (var field : List.of("versionId","sourceExperimentId","sourceDatasetId","sourceDatasetName","sampleKey",
                    "sampleNo","label","title","sourceContextKey","resinSampleNo","sampleBatchNo"))
                if (test.has(field)) row.set(field,test.get(field));
            row.set("synthesisVersionId",synth.row().path("versionId"));
            row.set("synthesisExperimentId",synth.row().path("sourceExperimentId"));
            row.putObject("values");
            row.putObject("sourceRefs");
            row.putObject("cellStates");
            project(synth, row, columns, dataIssues, true);
            project(new SourceRow(dataset,test), row, columns, dataIssues, false);
        }
        var output = result.putArray("columns");
        for (var column : columns.values()) {
            int count=0;
            for (var row : rows) if(row.path("values").has(column.path("code").asText())) count++;
            if (count>0) output.add(column.put("filledCount",count));
        }
        result.put("rowCount",rows.size());
        return result;
    }

    private static List<SourceRow> candidates(List<SourceRow> rows, String batch) {
        if (batch.isBlank()) return rows;
        Function<SourceRow,String> batchOf = row -> identifier(row.row().path("sampleBatchNo").asText());
        var exact = rows.stream().filter(r -> batch.equals(batchOf.apply(r))).toList();
        if (!exact.isEmpty()) return exact;
        if (rows.size()==1 && batchOf.apply(rows.getFirst()).isBlank()) return rows;
        return rows.stream().filter(r -> batchOf.apply(r).isBlank()).count()>1 ? rows : List.of();
    }

    private void project(SourceRow source, ObjectNode target, Map<String,ObjectNode> columns, ArrayNode issues, boolean synthesis) {
        var codes = new HashMap<String,String>();
        for (var field : source.dataset().path("columns")) {
            String original = field.path("code").asText();
            String stage = field.path("testStage").asText();
            if(stage.isBlank())stage=field.path("modelingMetricStage").asText();
            boolean material = Set.of("MATERIAL_AMOUNT","MATERIAL_RATIO").contains(field.path("semanticType").asText());
            boolean outcome = !synthesis && original.startsWith("result:") && Set.of("resin","coating","film").contains(stage);
            boolean synthesisInput = synthesis && (material || "design".equals(stage)
                    && (field.path("fieldCode").asText().startsWith("design.theoretical")
                        || "design.solidMass".equals(field.path("fieldCode").asText()))
                    || original.startsWith("process:") && Set.of("process","").contains(stage));
            boolean testInput = !synthesis && (material || original.startsWith("process:") && "conditions".equals(stage));
            if (!outcome && !synthesisInput && !testInput) continue;
            var prefix = synthesis ? "synthesis:" : outcome ? "" : "test:";
            String code = prefix+original;
            codes.put(original,code);
            var column = ((ObjectNode)field).deepCopy().put("code",code)
                    .put("modelingRole",outcome ? "TARGET" : "INPUT")
                    .put("modelingStage",synthesis ? "SYNTHESIS" : outcome ? stage.toUpperCase(Locale.ROOT) : "TEST");
            if(outcome)column.put("testStage",stage);
            if (!outcome) column.put("name",(synthesis ? "合成 · " : "测试 · ")+field.path("name").asText());
            columns.putIfAbsent(code,column);
            for (var area : List.of("values","sourceRefs","cellStates")) {
                var value=source.row().path(area).get(original);
                if (value!=null) ((ObjectNode)target.path(area)).set(code,value.deepCopy());
            }
        }
        for (var issue : source.dataset().path("issues")) {
            var code=codes.get(issue.path("columnCode").asText());
            if (code==null||!issue.path("rowId").asText().equals(source.row().path("id").asText())) continue;
            issues.add(((ObjectNode)issue).deepCopy().put("columnCode",code).put("rowId",target.path("id").asText()));
        }
    }

    private static String identifier(String value) {
        var text=Normalizer.normalize(value,Normalizer.Form.NFKC).strip().toUpperCase(Locale.ROOT);
        return Set.of("/","／","-","—","未记录").contains(text) ? "" : text;
    }

    private record SourceRow(JsonNode dataset, JsonNode row) {}
}
