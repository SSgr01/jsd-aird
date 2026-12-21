package com.jsd.aird.ai.rnd.optimization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.shared.data.MeasurementValueParser;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.Normalizer;
import java.util.*;

/** A report is a source document; samples, not documents, are learning observations. */
public final class HistorySampleProjection {
    public static final int VERSION = 6;
    static final int OPTIMIZATION_VERSION = 7;
    private static final List<String> OBSERVATION_DOMAINS = List.of("formulaItems", "processSteps", "testResults");
    private final ObjectMapper json;
    private record Observation(String domain, JsonNode item) {}
    private record MassFormula(Map<JsonNode, BigDecimal> charges, BigDecimal total) {}
    public HistorySampleProjection(ObjectMapper json) { this.json = json; }

    public ObjectNode dataset(UUID datasetId, String name, List<OptimizationRepository.HistoryRecordRow> records,
                              Map<String,String> fieldNames, MaterialCatalogSnapshot materialCatalog) {
        return dataset(datasetId, name, records, fieldNames, materialCatalog, false);
    }

    ObjectNode optimizationDataset(UUID datasetId, String name, List<OptimizationRepository.HistoryRecordRow> records,
                                   Map<String,String> fieldNames, MaterialCatalogSnapshot materialCatalog) {
        return dataset(datasetId, name, records, fieldNames, materialCatalog, true);
    }

    private ObjectNode dataset(UUID datasetId, String name, List<OptimizationRepository.HistoryRecordRow> records,
                               Map<String,String> fieldNames, MaterialCatalogSnapshot materialCatalog, boolean massPercent) {
        var out=json.createObjectNode().put("id",datasetId.toString()).put("name",name)
                .put("projectionVersion",massPercent ? OPTIMIZATION_VERSION : VERSION);
        out.set("sourceDatasetIds",json.valueToTree(List.of(datasetId.toString())));
        var rows=out.putArray("rows");var issues=out.putArray("issues");
        var columns=new LinkedHashMap<String,ObjectNode>();
        var convertedRows = new ArrayList<Map.Entry<ObjectNode, BigDecimal>>();
        for(var record:records) {
            var model=record.editModel();var groups=groups(model);
            var groupedObservations = new HashMap<String, List<Observation>>();
            for (var group : groups) groupedObservations.put(sampleGroupKey(group), new ArrayList<>());
            var unassigned = new ArrayList<Observation>();
            for (var domain : OBSERVATION_DOMAINS) for (var item : observations(model, domain)) {
                var observation = new Observation(domain, item);
                var key = observationSampleKey(item);
                if (!key.isBlank()) {
                    groupedObservations.getOrDefault(key, unassigned).add(observation);
                    continue;
                }
                boolean assigned = false;
                for (var group : groups) {
                    if (!belongs(item, group, groups)) continue;
                    groupedObservations.get(sampleGroupKey(group)).add(observation);
                    assigned = true;
                }
                if (!assigned) unassigned.add(observation);
            }
            boolean unassignedFormula = massPercent && unassigned.stream().anyMatch(HistorySampleProjection::formulaObservation);
            for(var group:groups) {
                var groupKey=sampleGroupKey(group);
                var context=text(group,"sourceContextKey");
                var sample=text(group,"sourceIdentity");
                var row=rows.addObject().put("id",record.versionId()+":"+(!groupKey.isBlank()?groupKey:"sample"))
                        .put("sourceExperimentId",record.experimentId().toString()).put("versionId",record.versionId().toString())
                        .put("sampleKey",groupKey).put("sourceContextKey",context).put("sampleNo",sample)
                        .put("label",sample.isBlank()?Objects.toString(record.experimentNo(),record.title()):sample)
                        .put("title",record.title()).put("sourceDatasetId",datasetId.toString()).put("sourceDatasetName",name);
                var values=row.putObject("values");var refs=row.putObject("sourceRefs");var states=row.putObject("cellStates");var conflicts=new HashSet<String>();
                var batchNo=text(group,"sampleBatchNo","batchNo");
                if(!batchNo.isBlank())row.put("sampleBatchNo",batchNo);
                var groupObservations = groupedObservations.get(groupKey);
                var formulaMass = massPercent ? massFormula(model, group, groupObservations, unassignedFormula) : null;
                boolean invalidFormula = formulaMass != null && formulaMass.total() == null;
                boolean reportedFormula = false;
                if (formulaMass != null && !invalidFormula) {
                    row.put("formulaTotalGrams", formulaMass.total());
                    convertedRows.add(Map.entry(values, formulaMass.total()));
                }
                for(var observation : groupObservations) {
                    var domain = observation.domain();
                    var item = observation.item();
                    var fieldCode=fieldCode(item);
                    if("resin.materialCode".equals(fieldCode)) {
                        var resin=raw(model,item,"value").asText();
                        if(!MeasurementValueParser.missing(resin)) {
                            if(row.hasNonNull("resinSampleNo")&&!row.path("resinSampleNo").asText().equals(resin))
                                row.put("resinSampleConflict",true);
                            else row.put("resinSampleNo",resin);
                        }
                    }
                    boolean formula=domain.equals("formulaItems");
                    if(!eligible(item) && !(massPercent && formula && invalidFormula))continue;
                    var label=observationLabel(item);
                    if(label.isBlank()||metadata(label))continue;
                    var unit=cleanUnit(text(item,"unit","rawUnit"));
                    var raw=raw(model,item,formula?"ratio":"value");
                    var basis=formula ? compositionBasis(item) : text(item,"compositionBasis","basis");
                    boolean massAmount=formula&&"MASS_AMOUNT".equals(basis);
                    boolean convert=massPercent&&massAmount;
                    if(massAmount&&item.path("actualQty").isNumber())raw=item.path("actualQty");
                    if(massAmount&&unit.isBlank())unit="g";
                    if (convert) {
                        unit = "%";
                        basis = "MASS_PERCENT";
                    }
                    if (massPercent && "MASS_PERCENT".equals(basis) && Set.of("", "%", "PERCENT").contains(unit))
                        unit = "%";
                    if(!formula&&item.path("valueStatus").asText().matches("NOT_MEASURED|NOT_APPLICABLE"))continue;
                    if(item.path("reviewRequired").asBoolean() || item.path("parseStatus").asText().matches("LIMIT|RANGE|CONFLICT|ESTIMATED|MULTIPLE"))continue;
                    if(!formula&&!item.has("direction")&&item.path("value").isNumber()&&"EXACT".equals(item.path("parseStatus").asText()))raw=item.path("value");
                    if(unit.isBlank()&&snapshotPercentage(model,item))unit="%";
                    if(unit.isBlank())unit=MeasurementValueParser.inferredUnit(raw.asText());
                    if(unit.isBlank()&&label.matches(".*[/／][µμu]m$"))unit="μm";
                    String code;
                    var column=json.createObjectNode().put("name",label).put("unit",unit);
                    if(!fieldCode.isBlank())column.put("fieldCode",fieldCode);
                    var stageHint=stageHint(item);
                    if(!stageHint.isBlank())column.put("modelingMetricStage",stageHint);
                    if(formula) {
                        var identity=text(item,"materialCode","code","materialName","name","materialId");
                        if(identity.isBlank())continue;
                        var suppliedId=canonicalMaterialId(text(item,"materialId"));
                        if(!materialCatalog.validIds().contains(suppliedId))suppliedId="";
                        var materialCode=text(item,"materialCode","code");
                        var materialCodeId=canonicalMaterialId(materialCode);
                        var codeId=!materialCodeId.isBlank()
                                ? materialCatalog.validIds().contains(materialCodeId)?materialCodeId:null
                                : materialCatalog.resolve(materialCode);
                        boolean identityConflict=!suppliedId.isBlank()&&!materialCode.isBlank()
                                &&(codeId==null||!suppliedId.equals(codeId));
                        var materialId=identityConflict?"":!suppliedId.isBlank()?suppliedId:Objects.toString(codeId,"");
                        column.put("semanticType",massAmount&&!convert?"MATERIAL_AMOUNT":"MATERIAL_RATIO")
                                .put("mappingStatus",materialId.isBlank()?"UNMAPPED":"MAPPED")
                                .put("compositionBasis",basis.isBlank()?"UNSPECIFIED":basis);
                        if(!materialId.isBlank()) {
                            var canonicalCode=materialCatalog.code(materialId);
                            column.put("materialId",materialId).put("materialCode",Objects.toString(canonicalCode,materialCode));
                            code="formula:"+materialId;
                            if(!"MASS_PERCENT".equals(basis)||!Set.of("%","PERCENT").contains(unit))
                                code+="|"+normal(unit)+"|"+normal(basis.isBlank()?"UNSPECIFIED":basis);
                        } else {
                            column.put("materialCode",materialCode);
                            code="ratio-unmapped:"+datasetId+":"+normal(materialCode.isBlank()?identity:materialCode)
                                    +"|"+normal(unit)+"|"+normal(basis);
                        }
                        var ratioName=convert ? label.replaceFirst("用量$", "")+"质量百分比"
                                : massAmount?label+"用量":label.endsWith("比例")?label:label+"比例";
                        column.put("name",ratioName);
                    } else {
                        var method=text(item,"testMethod");var stage=text(item,"testStage");
                        var legacyLabel=text(item,"legacyMetricLabel");
                        var semantic=normal(legacyLabel.isBlank()?label:legacyLabel)+"|"+normal(unit)+"|"+normal(method)+"|"+normal(stage);
                        var condition=item.path("testCondition");
                        if(item.path("testContextColumns").asBoolean()) {
                            var substrate=text(item,"substrate");
                            var setup=condition.asText("");
                            if(!substrate.isBlank())column.put("substrate",substrate);
                            if(!setup.isBlank())column.set("testConditions",condition.deepCopy());
                            if(!legacyLabel.isBlank())column.put("name",legacyLabel);
                            else if(!substrate.isBlank()||!setup.isBlank()) {
                                var testContext=json.createArrayNode()
                                        .add(com.jsd.aird.shared.lab.LabTestContext.normalize(substrate))
                                        .add(com.jsd.aird.shared.lab.LabTestContext.normalize(setup));
                                semantic+="|context:"+new com.jsd.aird.shared.json.JsonCanonicalizer(json).hash(testContext);
                                column.put("name",label+"（"+String.join("，",java.util.stream.Stream.of(substrate,setup).filter(s->!s.isBlank()).toList())+"）");
                            }
                        } else if(!condition.isMissingNode()&&!condition.isNull()&&!condition.isEmpty()) {
                            semantic+="|conditions:"+new com.jsd.aird.shared.json.JsonCanonicalizer(json).hash(condition);
                            column.set("testConditions",condition.deepCopy());
                        }
                        code=(domain.equals("testResults")?"result:":"process:")+semantic;
                        column.put("testStage",stage);column.set("testMethods",json.valueToTree(method.isBlank()?List.of():List.of(method)));
                    }
                    column.put("code",code).put("semanticKey",code);
                    if(item.hasNonNull("measurementComponent"))column.set("measurementComponent",item.get("measurementComponent"));
                    if(!item.hasNonNull("measurementComponent") && label.contains("翘曲") && curvature(columns,values,refs,conflicts,issues,row,column,item,raw))continue;
                    boolean categorical="product.productionInspection".equals(fieldCode) && "string".equals(item.path("valueType").asText())
                            || label.matches(".*(?:硬度|附着力|附着性|外观|表干|素材|基材|编号|内容|方式|光源|条件).* ".strip())
                            && !label.contains("邵氏") && !label.contains("固含");
                    if(unit.equals("H")||unit.equals("B")) { unit="";column.put("unit","");categorical=true; }
                    BigDecimal number = convert || categorical ? null : MeasurementValueParser.number(raw.asText(),unit);
                    if(unit.isBlank()&&number!=null){unit=MeasurementValueParser.inferredUnit(raw.asText());column.put("unit",unit);}
                    boolean numeric=formula||number!=null||!unit.isBlank()&&!categorical||label.matches(".*(?:温度|湿度|膜厚|粘度|分子量|伸长率|耐磨|能量|光强|固含).* ".strip());
                    column.put("kind",numeric?"NUMERIC":"CATEGORICAL");
                    var prior=columns.putIfAbsent(code,column);
                    if(prior!=null&&numeric)prior.put("kind","NUMERIC");
                    var locations=refs.withArray(code);
                    var chargeGrams = convert && !invalidFormula ? formulaMass.charges().get(item) : null;
                    for (var ref : item.path("sourceRefs")) {
                        var location = ref.deepCopy();
                        if (chargeGrams != null && location instanceof ObjectNode object)
                            object.put("formulaChargeGrams", chargeGrams);
                        locations.add(location);
                    }
                    if (formula && invalidFormula) {
                        states.put(code, "MISSING");
                        if (!reportedFormula) {
                            issue(issues, row, code, raw, "配方用量不完整、单位无法换算或合计无效，无法计算质量百分比");
                            reportedFormula = true;
                        }
                        continue;
                    }
                    if (convert) {
                        values.put(code, values.path(code).decimalValue().add(chargeGrams));
                        continue;
                    }
                    if(number!=null&&!item.has("valueStatus")&&snapshotPercentage(model,item)) {
                        if(!Set.of("%","PERCENT").contains(unit)) {
                            states.put(code,"CONFLICT");
                            issue(issues,row,code,raw,"原单元格使用百分比格式，但字段单位为“"+unit+"”，请确认原始单位后再使用");
                            continue;
                        }
                        number=number.movePointRight(2);
                    }
                    if(MeasurementValueParser.missing(raw.asText())){states.put(code,"MISSING");continue;}
                    if(raw.asText().contains("估")||label.contains("估的")||raw.asText().matches("(?s).*[<>＜＞≤≥～~].*")) {
                        states.put(code,raw.asText().matches("(?s).*[<>＜＞≤≥].*")?"LIMIT":label.contains("估")||raw.asText().contains("估")?"ESTIMATED":"RANGE");
                        issue(issues,row,code,raw,"请确认并填写精确实测值；估计、范围和测试上限不能作为精确结果");continue;
                    }
                    JsonNode value=number!=null?json.getNodeFactory().numberNode(number):raw;
                    if(numeric&&number==null) {issue(issues,row,code,raw,"请将实测数值与观察描述分开填写，并确认单位和判定方法");continue;}
                    if(value.asText().contains("\n")&&categorical){issue(issues,row,code,raw,"包含多个等级或结果，请在指标映射中确认最终结果的判定规则");continue;}
                    if(massAmount&&value.isNumber()&&values.path(code).isNumber())values.put(code,values.path(code).decimalValue().add(value.decimalValue()));
                    else put(values,conflicts,code,value,issues,row);

                }
                // Native single-sample fields remain usable. Imported layout keys require an explicit sample association.
                model.path("dynamicValues").fields().forEachRemaining(entry->{
                    var key=entry.getKey();String label=fieldNames.getOrDefault(key,key);JsonNode target=entry.getValue();
                    if(key.startsWith("IMPORT:")) {
                        int split=key.lastIndexOf(":TABLE.COLUMN.");
                        if(split<0)return;
                        var recordKey=key.substring(0,split);
                        boolean own=false;for(var k:group.path("sourceRecordKeys"))if(recordKey.equals(k.asText()))own=true;
                        if(!own)return;label=key.substring(split+14);
                    } else if(groups.size()>1)return;
                    if(metadata(label)||target.isContainerNode()||MeasurementValueParser.missing(target.asText()))return;
                    var n=MeasurementValueParser.number(target.asText(),"");var code="input:"+normal(label);
                    var c=json.createObjectNode().put("code",code).put("semanticKey",code).put("name",label)
                            .put("unit",MeasurementValueParser.inferredUnit(target.asText())).put("kind",n==null?"CATEGORICAL":"NUMERIC");
                    columns.putIfAbsent(code,c);put(values,conflicts,code,n==null?target:json.getNodeFactory().numberNode(n),issues,row);
                });
            }
            for(var observation : unassigned) {
                var domain = observation.domain();
                var item = observation.item();
                var label=text(item,"targetName","testItem","materialName","labelPath","operation","name","field");
                if(label.isBlank()||metadata(label))continue;
                var unit=cleanUnit(text(item,"unit","rawUnit"));
                var code=(domain.equals("testResults")?"result:":"process:")+normal(label)+"|"+normal(unit)+"|"+normal(text(item,"testMethod"))+"|"+normal(text(item,"testStage"));
                var issue=issues.addObject().put("rowId", "").put("sampleNo",Objects.toString(record.experimentNo(),record.title()))
                        .put("columnCode",code).put("rawValue",raw(model,item,domain.equals("formulaItems")?"ratio":"value").asText())
                        .put("message","没有明确关联的样品或条件组，请在原记录中确认归属");
                issue.set("sourceRefs",item.path("sourceRefs"));
            }
        }
        if (!convertedRows.isEmpty()) {
            var ratioCodes = columns.values().stream()
                    .filter(column -> "MASS_PERCENT".equals(column.path("compositionBasis").asText()))
                    .map(column -> column.path("code").asText()).collect(java.util.stream.Collectors.toSet());
            for (var row : convertedRows) {
                for (var value : row.getKey().properties()) {
                    if (!ratioCodes.contains(value.getKey())) continue;
                    var percent = value.getValue().decimalValue().movePointRight(2)
                            .divide(row.getValue(), 12, RoundingMode.HALF_UP);
                    value.setValue(json.getNodeFactory().numberNode(percent));
                }
            }
        }
        // A bad scalar must not turn a numerical measurement into a classification target.
        for(var c:columns.values())if("NUMERIC".equals(c.path("kind").asText()))for(var r:rows){
            var v=r.path("values").path(c.path("code").asText());
            if(!v.isMissingNode()&&!v.isNumber()){issue(issues,(ObjectNode)r,c.path("code").asText(),v,"请填写数值，观察描述请单独保存");((ObjectNode)r.path("values")).remove(c.path("code").asText());}
        }
        var array=out.putArray("columns");for(var c:columns.values()) {
            int filled=0;for(var r:rows)if(r.path("values").hasNonNull(c.path("code").asText()))filled++;
            c.put("filledCount",filled);array.add(c);
        }
        return out.put("rowCount",rows.size()).put("sourceDocumentCount",records.size());
    }

    private static boolean eligible(JsonNode item) {
        return !item.has("trainingEligible") || item.path("trainingEligible").asBoolean();
    }

    private static String observationLabel(JsonNode item) {
        return text(item,"targetName","testItem","materialName","labelPath","operation","name","field");
    }

    private static boolean formulaObservation(Observation observation) {
        return observation.domain().equals("formulaItems") && !metadata(observationLabel(observation.item()));
    }

    private static String compositionBasis(JsonNode item) {
        var basis = text(item, "compositionBasis", "basis");
        if (basis.isBlank() || "UNSPECIFIED".equals(basis)) {
            for (var ref : item.path("sourceRefs")) {
                if (ref.path("valuePath").asText().matches("/x-jsd-list-projections/(?:[^/]+\\.)?formula-materials/\\d+/actual_qty"))
                    return "MASS_AMOUNT";
            }
        }
        return basis;
    }

    private MassFormula massFormula(JsonNode model, JsonNode group, List<Observation> observations, boolean unassignedFormula) {
        var items = observations.stream().filter(HistorySampleProjection::formulaObservation).map(Observation::item).toList();
        if (items.stream().noneMatch(item -> "MASS_AMOUNT".equals(compositionBasis(item)))) return null;
        var invalid = new MassFormula(Map.of(), null);
        if (unassignedFormula || !group.path("formulaComplete").asBoolean(true)) return invalid;
        var charges = new IdentityHashMap<JsonNode, BigDecimal>();
        var total = BigDecimal.ZERO;
        for (var item : items) {
            if (!"MASS_AMOUNT".equals(compositionBasis(item)) || !eligible(item) || !item.path("formulaComplete").asBoolean(true)
                    || observationLabel(item).isBlank() || text(item, "materialCode", "code", "materialName", "name", "materialId").isBlank()
                    || item.path("parseStatus").asText().matches("LIMIT|RANGE|CONFLICT|ESTIMATED")
                    || !item.has("valueStatus") && snapshotPercentage(model, item)) return invalid;
            var value = item.path("actualQty").isNumber() ? item.path("actualQty") : raw(model, item, "ratio");
            var unit = MeasurementValueParser.unit(text(item, "unit", "rawUnit"));
            if (unit.isBlank()) unit = MeasurementValueParser.inferredUnit(value.asText());
            if (unit.isBlank()) unit = "g";
            var convertedUnit = MeasurementValueParser.number("1 " + unit, "g");
            var amount = MeasurementValueParser.number(value.asText(), unit);
            if (convertedUnit == null || amount == null || amount.signum() < 0) return invalid;
            var grams = amount.multiply(convertedUnit);
            charges.put(item, grams);
            total = total.add(grams);
        }
        var recordedTotal = group.path("calculatedTotal");
        if (total.signum() <= 0 || recordedTotal.isNumber() && total.subtract(recordedTotal.decimalValue()).abs()
                .compareTo(new BigDecimal("0.001")) > 0) return invalid;
        return new MassFormula(charges, total);
    }

    private List<JsonNode> observations(JsonNode model,String domain) {
        var observations=new ArrayList<JsonNode>();
        for(var item:model.path(domain)) {
            if(domain.equals("processSteps")&&!item.has("value")) {
                for(var key:List.of("temperature","duration","pressure","speed"))if(item.hasNonNull(key)) {
                    var copy=(ObjectNode)item.deepCopy();copy.set("value",item.get(key));
                    copy.put("name",text(item,"stepName","name")+"·"+key).put("field",key);observations.add(copy);
                }
            } else observations.add(item);
        }
        return observations;
    }

    public int sampleCount(JsonNode model) { return groups(model).size(); }

    private boolean curvature(Map<String,ObjectNode> columns,ObjectNode values,ObjectNode refs,Set<String> conflicts,
                              ArrayNode issues,ObjectNode row,ObjectNode original,JsonNode item,JsonNode raw) {
        var text=raw.asText().strip();
        var matcher=java.util.regex.Pattern.compile("^(反(?:向)?翘(?:曲)?|正(?:向)?翘(?:曲)?|卷曲)\\s*([0-9]+(?:\\.[0-9]+)?)\\s*(cm|mm)$").matcher(text);
        boolean flat=text.matches("平整[，,、]?不翘(?:曲)?|不翘(?:曲)?|平整");
        if(!flat&&!matcher.matches())return false;
        var heightCode=original.path("code").asText()+":height";var directionCode=original.path("code").asText()+":direction";
        var height=original.deepCopy().put("code",heightCode).put("semanticKey",heightCode).put("name",original.path("name").asText()+"高度")
                .put("kind","NUMERIC").put("unit","cm").put("measurementComponent","HEIGHT");
        var direction=original.deepCopy().put("code",directionCode).put("semanticKey",directionCode).put("name",original.path("name").asText()+"方向")
                .put("kind","CATEGORICAL").put("unit","").put("measurementComponent","DIRECTION");
        columns.putIfAbsent(heightCode,height);columns.putIfAbsent(directionCode,direction);
        var number=flat?java.math.BigDecimal.ZERO:new java.math.BigDecimal(matcher.group(2));
        if(!flat&&matcher.group(3).equals("mm"))number=number.movePointLeft(1);
        var label=flat?"平整":matcher.group(1).startsWith("反")?"反翘":matcher.group(1).startsWith("正")?"正翘":"卷曲";
        refs.set(heightCode,item.path("sourceRefs"));refs.set(directionCode,item.path("sourceRefs"));
        put(values,conflicts,heightCode,json.getNodeFactory().numberNode(number),issues,row);
        put(values,conflicts,directionCode,json.getNodeFactory().textNode(label),issues,row);return true;
    }

    private List<JsonNode> groups(JsonNode model) {
        var groups=new LinkedHashMap<String,ObjectNode>();
        for(var collection:List.of("sourceGroups","sampleGroups"))for(var source:model.path(collection)) {
            var key=sampleGroupKey(source);if(key.isBlank())continue;
            var group=groups.computeIfAbsent(key,ignored->{var copy=(ObjectNode)source.deepCopy();if(!copy.has("sampleKey"))copy.put("sampleKey",key);return copy;});
            source.path("sourceRecordKeys").forEach(recordKey->addRecordKey(group,recordKey.asText()));
            addRecordKey(group,text(source,"sourceRecordKey"));
        }
        for(var domain:OBSERVATION_DOMAINS)for(var item:model.path(domain)) {
            var key=observationSampleKey(item);if(key.isBlank())continue;
            var group=groups.computeIfAbsent(key,ignored->json.createObjectNode().put("sampleKey",key)
                    .put("sourceContextKey",text(item,"sourceContextKey")).put("sourceIdentity",text(item,"sourceIdentity")));
            addRecordKey(group,text(item,"sourceRecordKey"));
        }
        if(groups.isEmpty())return model.hasNonNull("sourceImportJobId")?List.of():List.of(json.createObjectNode());
        return new ArrayList<>(groups.values());
    }
    private boolean belongs(JsonNode item,JsonNode group,List<JsonNode> groups) {
        var key=observationSampleKey(item);var selected=sampleGroupKey(group);
        if(!key.isBlank())return key.equals(selected);
        var record=text(item,"sourceRecordKey");
        for(var k:group.path("sourceRecordKeys"))if(!record.isBlank()&&record.equals(k.asText()))return true;
        if(!record.isBlank())for(var other:groups)for(var keyOfOther:other.path("sourceRecordKeys"))
            if(record.equals(keyOfOther.asText()))return false;
        if(!text(item,"sourceIdentity").isBlank())return false;
        var context=text(item,"sourceContextKey");
        if(!context.isBlank())return context.equals(text(group,"sourceContextKey"));
        return record.isBlank()&&groups.size()==1;
    }
    private String observationSampleKey(JsonNode node) {
        var key=text(node,"logicalSampleKey","sampleKey","sourceGroupKey");
        return key.isBlank()&&!text(node,"sourceIdentity").isBlank()?text(node,"sourceRecordKey"):key;
    }
    private String sampleGroupKey(JsonNode node) {
        var key=text(node,"logicalSampleKey","sampleKey","sourceGroupKey");
        return key.isBlank()?text(node,"sourceRecordKey"):key;
    }
    private void addRecordKey(ObjectNode group,String recordKey) {
        if(recordKey.isBlank())return;
        var keys=group.withArray("sourceRecordKeys");
        for(var existing:keys)if(recordKey.equals(existing.asText()))return;
        keys.add(recordKey);
    }
    private String canonicalMaterialId(String raw) {
        try {
            if(raw==null||raw.isBlank())return "";
            var value=raw.strip();var id=UUID.fromString(value);
            return id.toString().equalsIgnoreCase(value)?id.toString():"";
        }
        catch(IllegalArgumentException ignored){return "";}
    }
    private JsonNode raw(JsonNode model,JsonNode item,String key) {
        for(var ref:item.path("sourceRefs")) {
            if(ref.hasNonNull("rawNumericValue"))return ref.get("rawNumericValue");
            var cell=snapshotCell(model,ref);if(cell.path("v").isNumber())return cell.get("v");
            if(ref.hasNonNull("displayValue"))return ref.get("displayValue");
            if(cell.hasNonNull("v"))return cell.get("v");
        }
        for(var candidate:List.of("rawValue",key,"parsedValue","result","amount"))if(item.hasNonNull(candidate)&&!item.get(candidate).isContainerNode())return item.get(candidate);
        return json.nullNode();
    }

    private static String fieldCode(JsonNode item) {
        var code=item.path("fieldCode").asText();
        if(!code.isBlank())return code;
        for(var ref:item.path("sourceRefs")) {
            var binding=ref.path("bindingId").asText();
            if(!binding.isBlank())return binding.replaceFirst("^s[0-9a-f]{16}\\.","");
        }
        return "";
    }

    private static String stageHint(JsonNode item) {
        var legacySection=item.path("labelPathSegments").path(0).asText();
        return switch (legacySection) {
            case "树脂物性" -> "resin";
            case "涂料物性" -> "coating";
            case "涂层性能" -> "film";
            case "实验条件" -> "conditions";
            case "设计参数" -> "design";
            case "合成工艺" -> "process";
            case "出料外观" -> "appearance";
            case "测试结果" -> "results";
            default -> "";
        };
    }
    private JsonNode snapshotCell(JsonNode model,JsonNode ref) {
        return model.path("documentSnapshot").path("sheets").path(ref.path("sheetId").asText())
                .path("cellData").path(Integer.toString(ref.path("row").asInt()-1)).path(Integer.toString(ref.path("column").asInt()-1));
    }
    private boolean snapshotPercentage(JsonNode model,JsonNode item) {
        for(var ref:item.path("sourceRefs")) {
            if(ref.hasNonNull("rawNumericValue"))return ref.path("numberFormat").asText().contains("%");
            if(snapshotCell(model,ref).path("v").isNumber())return ref.path("numberFormat").asText().contains("%");
            if(ref.hasNonNull("displayValue"))return false;
        }return false;
    }
    private void put(ObjectNode values,Set<String> conflicts,String code,JsonNode value,ArrayNode issues,ObjectNode row) {
        if(conflicts.contains(code))return;
        if(values.has(code)&&!values.get(code).equals(value)) {issue(issues,row,code,json.getNodeFactory().textNode(values.get(code).asText()+" / "+value.asText()),"同一样品存在冲突记录，请确认原始结果");values.remove(code);conflicts.add(code);}
        else values.set(code,value.deepCopy());
    }
    private void issue(ArrayNode issues,ObjectNode row,String code,JsonNode raw,String message) {
        var issue=issues.addObject().put("rowId",row.path("id").asText()).put("sampleNo",row.path("label").asText())
                .put("columnCode",code).put("rawValue",raw.asText()).put("message",message);
        issue.set("sourceRefs",row.path("sourceRefs").path(code));
    }
    private static boolean metadata(String label) { return label.matches(".*(?:备注|补充说明|合计|总计|实验编号|样品编号|配方编号|样品\\s*[/／]\\s*方案编号).* ".strip()); }

    static boolean processMetadata(String code) {
        int separator=code.indexOf('|');
        return code.startsWith("process:")&&separator>"process:".length()&&metadata(code.substring("process:".length(),separator));
    }
    private String cleanUnit(String unit) {
        var value=MeasurementValueParser.unit(unit);
        if(Set.of("份","质量份","重量份","体积份","次","秒").contains(value))return value;
        return value.replace(" ", "").matches("[%°℃A-Za-z0-9μ²/·.Ω]+")?value:"";
    }
    static String normal(String text) { return Normalizer.normalize(text,Normalizer.Form.NFKC).strip().replaceAll("\\s+"," ").toLowerCase(Locale.ROOT); }
    static String text(JsonNode node,String...keys) {for(var key:keys){var value=node.path(key);if(value.isValueNode()&&!value.isNull()&&!value.asText().isBlank())return value.asText().strip();}return "";}
}
