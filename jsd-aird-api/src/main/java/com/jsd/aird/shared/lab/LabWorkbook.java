package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.Pattern;

/** Shared deterministic execution of the two unified templates. All coordinates are zero based. */
public final class LabWorkbook {
    public static final String META_SHEET="_JSD_LAB_META";
    public static final String DEFINITION="labTemplate";
    private LabWorkbook() {}
    public static JsonNode definition(JsonNode snapshot) {
        if(snapshot==null)return com.fasterxml.jackson.databind.node.MissingNode.getInstance();
        for(var sheet:snapshot.path("sheets"))if(sheet.path("custom").path(DEFINITION).isObject())return sheet.path("custom").path(DEFINITION);
        return com.fasterxml.jackson.databind.node.MissingNode.getInstance();
    }
    public static boolean supported(JsonNode snapshot) {
        int version = definition(snapshot).path("version").asInt();
        return version == 1 || version == 2;
    }
    public static void applyStructure(ObjectMapper json,JsonNode snapshot) {
        if(!LabWorkbookSheets.multiple(snapshot)) {LabStructureAdapter.apply(json,snapshot);return;}
        for(var sheet:LabWorkbookSheets.businessSheets(snapshot)) {
            var local=LabWorkbookSheets.single(json,snapshot,sheet);
            LabStructureAdapter.apply(json,local);
            ((ObjectNode)snapshot.path("sheets")).set(sheet.path("id").asText(),local.path("sheets").path(sheet.path("id").asText()));
        }
    }
    public static void seedStructure(ObjectMapper json,JsonNode snapshot,ObjectNode instance,boolean fresh) {
        if(supported(snapshot)) {
            if(LabWorkbookSheets.multiple(snapshot))LabWorkbookSheets.seed(json,snapshot,instance,fresh);
            else LabStructureAdapter.seed(json,snapshot,instance,fresh);
        }
    }
    public static ObjectNode sheet(JsonNode snapshot) {
        for(var s:snapshot.path("sheets"))if(s.path("custom").path(DEFINITION).isObject())return (ObjectNode)s;
        return null;
    }
    public static String value(JsonNode sheet,int row,int col) {
        var cell=sheet.path("cellData").path(""+row).path(""+col);
        if(cell.hasNonNull("v"))return LabValues.text(cell.get("v"));
        return cell.path("p").path("body").path("dataStream").asText("").strip();
    }
    public static ObjectNode cell(ObjectNode sheet,int row,int col) {
        var data=sheet.withObject("/cellData");
        var cells=data.path(""+row) instanceof ObjectNode existing?existing:data.putObject(""+row);
        return cells.path(""+col) instanceof ObjectNode existing?existing:cells.putObject(""+col);
    }
    private static final java.util.regex.Pattern LABEL_WHITESPACE = java.util.regex.Pattern.compile("[\\s　]");
    private static String normalized(String s) {return LABEL_WHITESPACE.matcher(s).replaceAll("").replace('：',':').replace('（','(').replace('）',')');}
    public static String id(String seed,String key) {return UUID.nameUUIDFromBytes((seed+":"+key).getBytes(StandardCharsets.UTF_8)).toString();}
    public static String address(int row,int col) {var b=new StringBuilder();for(int n=col+1;n>0;n=(n-1)/26)b.insert(0,(char)('A'+(n-1)%26));return b.append(row+1).toString();}
    private static ObjectNode mark(ObjectNode cell) {return cell.withObject("/custom/lab");}
    private static ObjectNode configuration(ObjectNode sheet,JsonNode def) {sheet.withObject("/custom").set(DEFINITION,def.deepCopy());return (ObjectNode)sheet.path("custom").path(DEFINITION);}

    /** Rebinds ordinary or compacted Excel by confirmed label/section evidence, never by filename. */
    public static ObjectNode prepare(ObjectMapper json,JsonNode source,JsonNode baseline,String seed) {
        if(LabWorkbookSheets.multiple(source))return LabWorkbookSheets.prepare(json,source,baseline,seed);
        var copy=(ObjectNode)source.deepCopy();
        LabStructureAdapter.apply(json,copy);
        // Published generic bindings are authoritative too: the template editor
        // can change field names/types without rebuilding legacy lab metadata.
        var effectiveBaseline=baseline==null?null:baseline.deepCopy();
        if(effectiveBaseline!=null)LabStructureAdapter.apply(json,effectiveBaseline);
        var authoritative=definition(effectiveBaseline);
        if(!authoritative.isObject())return copy;
        var incoming=definition(copy);
        if(incoming.isObject()&&!incoming.path("templateCode").asText().equals(authoritative.path("templateCode").asText()))throw invalid("上传文件与选择的实验模板不一致");
        if(incoming.path("presentation").asText().equals("RESULT")&&incoming.has("formulaTotalRow")
                &&!hasCustomTotalFormula(sheet(copy),incoming))
            return prepare(json,expand(json,copy,baseline,seed),baseline,seed);
        ObjectNode target=sheet(copy);
        if(target==null) {
            for(var s:LabWorkbookSheets.businessSheets(copy))if(s instanceof ObjectNode obj){target=obj;break;}
        }
        if(target==null)throw invalid("实验工作表不存在");
        var def=(ObjectNode)authoritative.deepCopy();
        boolean test=UnifiedLabTemplateCodes.TEST.equals(def.path("templateCode").asText());
        boolean contextColumns=test && LabTestContext.hasLayout(target);
        if(test) {
            def.put("firstSampleColumn",contextColumns?LabTestContext.FIRST_SAMPLE:2)
                .put("testContextColumns",contextColumns);
            if(!contextColumns && def.path("legacyTestFields").isObject())def.set("fields",def.path("legacyTestFields").deepCopy());
        }
        int testFirst=def.path("firstSampleColumn").asInt(2);
        boolean paired=test && (incoming.path("sampleColumnStride").asInt(1)==2 || testRecipeBatchHeader(target)>=0);
        int sourceQuantityOffset = materialQuantityHeaderOffset(target);
        if(paired) {
            def.put("sampleColumnStride",2).put("initialLastSampleColumn",testFirst+10).put("materialQuantityOffset",0);
        } else if(test) {
            def.remove(List.of("sampleColumnStride","materialQuantityOffset"));
            def.put("initialLastSampleColumn",testFirst+5);
        } else if (sourceQuantityOffset >= 0 && UnifiedLabTemplateCodes.specialized(def.path("templateCode").asText())) {
            def.put("sampleColumnStride", 4).put("initialLastSampleColumn", 23)
                    .put("materialQuantityOffset", sourceQuantityOffset);
        } else if (def.path("sampleColumnStride").asInt(1) == 4
                && incoming.path("sampleColumnStride").asInt(1) != 4) {
            def.remove("sampleColumnStride");
            def.put("initialLastSampleColumn", 8);
        } else if (incoming.path("sampleColumnStride").asInt(1) == 4) {
            def.put("materialQuantityOffset", materialQuantityOffset(incoming));
        }
        var fields=(ObjectNode)def.path("fields");
        if(incoming.path("fields").isObject())incoming.path("fields").fields().forEachRemaining(entry->{
            if(!entry.getKey().matches("(?:LOCAL_|INSTANCE_LOCAL[.])[A-Za-z0-9_.]{1,160}"))return;
            // A template may contain an older unconfirmed copy of the same local
            // field. The saved instance's reviewed definition takes precedence.
            if(fields.has(entry.getKey())&&!fields.path(entry.getKey()).path("local").asBoolean())return;
            var local=(ObjectNode)entry.getValue().deepCopy();
            if(!Set.of("TEXT","NUMBER","MIXED","HARDNESS","ADHESION").contains(local.path("resultKind").asText()))throw invalid("临时字段结果类型无效");
            local.put("local",true).put("trainingEligible",false);
            fields.set(entry.getKey(),local);
        });
        configuration(target,def);
        int maxRow=Math.max(def.path("lastRow").asInt(),target.path("rowCount").asInt());
        var cells=target.path("cellData");
        var sectionByRow=new HashMap<Integer,String>();var current="";
        var starts=new LinkedHashMap<String,Integer>();
        for(int r=0;r<maxRow;r++) {
            var a=value(target,r,0);var meta=cells.path(""+r).path("0").path("custom").path("lab");
            for(var region:def.path("regions"))if(!a.isBlank()&&matchesRegionLabel(a,region.path("label").asText())) {
                current=region.path("id").asText();starts.put(current,r);
                mark(cell(target,r,0)).put("role","GROUP").put("groupId",current);break;
            }
            if(a.isBlank() && meta.path("role").asText().equals("GROUP") && !starts.containsKey(meta.path("groupId").asText()))
                current=meta.path("groupId").asText();
            sectionByRow.put(r,current);
        }
        if(!starts.isEmpty()) {
            ObjectNode lastRegion=null;
            for(var region:def.path("regions")) {
                var start=starts.get(region.path("id").asText());
                if(start==null)continue;
                if(lastRegion!=null)lastRegion.put("endRow",start-1);
                lastRegion=(ObjectNode)region;
                int height=region.path("endRow").asInt()-region.path("startRow").asInt();
                lastRegion.put("startRow",start).put("endRow",start+height);
            }
        }
        boolean specialized=UnifiedLabTemplateCodes.specialized(def.path("templateCode").asText());
        if(specialized) {
            // Only accept the original unitless labels in their own template section.
            for(int r=0;r<maxRow;r++) {
                String label=normalized(value(target,r,1));
                String replacement=switch(label) {
                    case "粒径" -> "粒径(nm/μm)";
                    case "刮板细度" -> "刮板细度(μm)";
                    case "电导率" -> "电导率(μS/cm)";
                    case "纯度","转化率","收率","含水率" -> label+"(%)";
                    default -> "";
                };
                if(replacement.isEmpty())continue;
                for(var field:fields) {
                    if(field.path("local").asBoolean() || !field.path("groupId").asText().equals(sectionByRow.get(r)))continue;
                    String title=field.path("label").asText();
                    if(!replacement.equals(normalized(title)))continue;
                    var header=cell(target,r,1);
                    header.remove("p");
                    header.put("v",title);
                    break;
                }
            }
            // Raw uploads lack an identity. Match section-qualified labels, tolerating
            // custom rows without admitting the other published synthesis layouts.
            if(!incoming.isObject()) {
                var present=new HashSet<String>();
                for(int r=0;r<maxRow;r++) {
                    var group=sectionByRow.get(r);
                    var label=normalized(value(target,r,1));
                    if(DYNAMIC_GROUPS.contains(group)&&!label.isBlank()&&!label.equals(normalized(fields.path("formula.total").path("label").asText())))
                        present.add(group+":"+label);
                }
                int matchedFields=0, standardFields=0;
                for(var f:fields)if(!f.path("local").asBoolean()&&DYNAMIC_GROUPS.contains(f.path("groupId").asText())) {
                    standardFields++;
                    if(present.contains(f.path("groupId").asText()+":"+normalized(f.path("label").asText())))matchedFields++;
                }
                // Require 75% overlap of the union, not just the shorter form's labels.
                if(standardFields==0 || 4*matchedFields < 3*(standardFields+present.size()-matchedFields))
                    throw invalid("所选模板与文件不匹配，请核对合成实验类型或使用实验转换");
            }
            int start=-1;
            for(var region:def.path("regions")) {
                if(region.path("id").asText().equals("basic"))continue;
                String title=region.path("label").asText();
                int next=starts.getOrDefault(region.path("id").asText(),-1);
                if(next<=start)throw invalid("所选模板与工作表不匹配，请检查区域："+title);
                start=next;
            }
            var regions=def.path("regions");
            ((ObjectNode)regions.get(0)).put("endRow",regions.get(1).path("startRow").asInt()-1);
        }
        int dataStart = starts.getOrDefault(def.path("regions").path(1).path("id").asText(), firstDataRow(def));
        if(contextColumns)((ObjectNode)def.path("regions").get(0)).put("endRow",dataStart-1);
        var contextOrdinals=new HashMap<String,Integer>();
        // Import fallback: anchors are labels + business group, not absolute row numbers.
        for(int r=0;r<maxRow;r++) {
            var group=sectionByRow.get(r);
            if(contextColumns && LabTestContext.measurement(group)) {
                if(!LabTestContext.isHeader(target,r))LabTestContext.bind(target,r,group,def,contextOrdinals);
                continue;
            }
            var label=normalized(value(target,r,1));
            if(label.isBlank())label=normalized(value(target,r,0));
            var previousLabel=target.path("cellData").path(""+r).path("1").path("custom").path("lab");
            if(previousLabel.path("role").asText().equals("LABEL")) {
                var previousField=fields.path(previousLabel.path("fieldCode").asText());
                if(label.equals(normalized(previousField.path("label").asText()))
                        && (!DYNAMIC_GROUPS.contains(sectionByRow.get(r)) || previousField.path("groupId").asText().equals(sectionByRow.get(r))))continue;
                if(label.isBlank()) {
                    if(previousField.path("supplemental").asBoolean())continue;
                    for(var c:target.path("cellData").path(""+r))if(c instanceof ObjectNode obj&&obj.path("custom").isObject())((ObjectNode)obj.path("custom")).remove("lab");
                    continue;
                }
                if(!DYNAMIC_GROUPS.contains(sectionByRow.get(r)))continue;
                for(var c:target.path("cellData").path(""+r))if(c.path("custom").path("lab").has("fieldCode"))
                    ((ObjectNode)c.path("custom")).remove("lab");
            }
            if(label.isBlank())continue;
            boolean matched=false;
            var candidates=new ArrayList<String>();var scoped=new ArrayList<String>();
            for(var entry:iterable(fields.fields())) {
                var f=entry.getValue();
                if(!"SAMPLE".equals(f.path("scope").asText())||!normalized(f.path("label").asText()).equals(label))continue;
                candidates.add(entry.getKey());
                if(f.path("groupId").asText().equals(sectionByRow.get(r)))scoped.add(entry.getKey());
            }
            // Reduced customer forms can omit a section title or place a known
            // field under a different section. A unique exact label is sufficient
            // evidence; ambiguous labels still require their section context.
            List<String> matches=scoped.isEmpty()&&!specialized&&!DYNAMIC_GROUPS.contains(group)?candidates:scoped;
            // The total belongs to the recipe, but its label starts the design section.
            if(candidates.contains("formula.total")&&"design".equals(group))matches=List.of("formula.total");
            if(matches.size()==1) {
                mark(cell(target,r,1)).put("role","LABEL").put("fieldCode",matches.getFirst());
                matched=true;
            }
            if(!matched&&DYNAMIC_GROUPS.contains(group)&&!value(target,r,1).isBlank()) {
                var code="LOCAL_"+id(seed,"field:"+group+":"+label).replace("-","");
                var local=fields.putObject(code).put("fieldCode",code).put("label",value(target,r,1)).put("groupId",group).put("scope","SAMPLE").put("domain","TEST").put("semantic","VALUE").put("resultKind","TEXT").put("unit","").put("local",true).put("confirmed",false).put("trainingEligible",false);
                if(PROCESS_GROUPS.contains(group))local.put("domain","PROCESS").put("semantic","APPLICATION_CONDITION");
                describeLocalLabel(local,value(target,r,1),fields);
                LabObservations.recommend(local,target,r,def.path("firstSampleColumn").asInt(2));
                mark(cell(target,r,1)).put("role","LABEL").put("fieldCode",code);
            }
        }
        if(specialized) {
            var assigned=new HashSet<String>();
            for(var row:target.path("cellData")) {
                var label=row.path("1").path("custom").path("lab");
                if("LABEL".equals(label.path("role").asText()))assigned.add(label.path("fieldCode").asText());
            }
            for(var f:fields)if("SAMPLE".equals(f.path("scope").asText())&&!f.path("local").asBoolean()
                    &&!DYNAMIC_GROUPS.contains(f.path("groupId").asText())&&!assigned.contains(f.path("fieldCode").asText()))
                throw invalid("请选择正确的"+UnifiedLabTemplateCodes.name(def.path("templateCode").asText())+"模板，缺少标准字段："+f.path("label").asText());
        }
        // Distinct physical rows must never share a binding, even when their
        // visible labels are identical. Preserve the standard code separately.
        var seenLabels=new HashSet<String>();
        for(int r=0;r<maxRow;r++) {
            var meta=target.path("cellData").path(""+r).path("1").path("custom").path("lab");
            if(!meta.path("role").asText().equals("LABEL"))continue;
            var code=meta.path("fieldCode").asText();var original=fields.path(code);
            if(!seenLabels.add(code)&&original.isObject()) {
                ((ObjectNode)original).put("trainingEligible",false);
                var localCode="LOCAL_"+id(seed,"duplicate:"+code+":"+r).replace("-","");
                var duplicate=(ObjectNode)original.deepCopy();
                duplicate.put("fieldCode",localCode).put("local",true).put("confirmed",false).put("trainingEligible",false).put("duplicateOf",code);
                fields.set(localCode,duplicate);
                mark(cell(target,r,1)).put("role","LABEL").put("fieldCode",localCode);
            }
        }
        for(var field:fields)if(field.hasNonNull("duplicateOf")&&fields.path(field.path("duplicateOf").asText()) instanceof ObjectNode original)original.put("trainingEligible",false);
        // Unlabelled sample-column text is retained as a per-column note.
        // The blank title cell remains untouched in the user's workbook.
        int noteFirst=def.path("firstSampleColumn").asInt(2);
        for(int r=dataStart;r<maxRow;r++) {
            if(!DYNAMIC_GROUPS.contains(sectionByRow.get(r)))continue;
            if(contextColumns && LabTestContext.measurement(sectionByRow.get(r)))continue;
            if(!value(target,r,1).isBlank()||target.path("cellData").path(""+r).path("1").path("custom").path("lab").has("role"))continue;
            boolean recorded=false;
            for(var col:iterable(target.path("cellData").path(""+r).fields()))if(Integer.parseInt(col.getKey())>=noteFirst&&!col.getValue().hasNonNull("f")&&LabValues.recorded(LabValues.text(col.getValue().path("v"))))recorded=true;
            if(!recorded)continue;
            var code="LOCAL_"+id(seed,"note:"+sectionByRow.get(r)+":"+r).replace("-","");
            fields.putObject(code).put("fieldCode",code).put("label","补充说明").put("groupId",sectionByRow.get(r)).put("scope","SAMPLE").put("domain","OTHER").put("semantic","DYNAMIC_VALUE").put("resultKind","TEXT").put("unit","").put("local",true).put("confirmed",true).put("trainingEligible",false).put("supplemental",true);
            mark(cell(target,r,1)).put("role","LABEL").put("fieldCode",code);
        }
        // Global anchors also survive inserted columns via native cell custom metadata.
        for(var entry:iterable(fields.fields())) {
            var f=entry.getValue();if(!f.path("scope").asText().equals("EXPERIMENT"))continue;
            if(findField(target,entry.getKey())!=null)continue;
            int r=f.path("row").asInt(), c=f.path("column").asInt();
            if(normalized(value(target,r,Math.max(0,c-1))).equals(normalized(f.path("label").asText())))mark(cell(target,r,c)).put("role","VALUE").put("fieldCode",entry.getKey());
            if(findField(target,entry.getKey())==null) {
                int found=-1;
                for(int row=0;row<maxRow;row++)if(normalized(value(target,row,0)).equals(normalized(f.path("label").asText()))) {
                    if(found>=0){found=-2;break;}found=row;
                }
                if(found>=0)mark(cell(target,found,1)).put("role","VALUE").put("fieldCode",entry.getKey());
            }
        }
        int first=def.path("firstSampleColumn").asInt(2),end=first;
        int stride=def.path("sampleColumnStride").asInt(1);
        int quantityOffset=materialQuantityOffset(def);
        for(var row:iterable(target.path("cellData").fields()))for(var c:iterable(row.getValue().fields())) {
            int r=Integer.parseInt(row.getKey()), column=Integer.parseInt(c.getKey());
            if(r>=dataStart&&column>=first&&!value(target,r,column).isBlank())end=Math.max(end,column);
        }
        // Keep the physical editing surface, including explicitly added blank groups.
        for(var c:iterable(target.path("columnData").fields()))if(c.getValue().path("custom").path("lab").has("sampleKey"))end=Math.max(end,Integer.parseInt(c.getKey()));
        end=Math.max(end,def.path("initialLastSampleColumn").asInt(7));
        end -= (end-first)%stride;
        var seenKeys=new HashSet<String>();
        for(int c=first;c<=end;c+=stride) {
            var cm=target.withObject("/columnData/"+c+"/custom/lab");
            var key=cm.path("sampleKey").asText(id(seed,"sample:"+c));
            if(!seenKeys.add(key)){key=id(seed,"new-sample:"+c+":"+key);seenKeys.add(key);}
            cm.put("sampleKey",key);
        }
        for(var row:iterable(target.path("cellData").fields())) {
            int r=Integer.parseInt(row.getKey());
            var labelMeta=row.getValue().path("1").path("custom").path("lab");
            var code=labelMeta.path("fieldCode").asText();var f=fields.path(code);
            if(f.isMissingNode()||!f.path("scope").asText().equals("SAMPLE"))continue;
            for(int c=first;c<=end;c+=stride)mark(cell(target,r,c)).put("role","VALUE").put("fieldCode",code);
        }
        var identity=findField(target,"sample.experimentNo");
        var total=findField(target,"formula.total");
        var sampleIdentity=findField(target,"sample.number");
        var sampleSheet=target;
        boolean recipeAbsent=UnifiedLabTemplateCodes.TEST.equals(def.path("templateCode").asText())
                && identity==null && total==null && !starts.containsKey("formula")
                && sampleIdentity!=null && (starts.containsKey("coating") || starts.containsKey("film"))
                && fields.properties().stream().filter(f -> !f.getValue().path("local").asBoolean())
                    .filter(f -> Set.of("coating","film").contains(f.getValue().path("groupId").asText()))
                    .map(f -> findField(sampleSheet,f.getKey())).filter(Objects::nonNull)
                    .anyMatch(at -> sampleSheet.path("cellData").path(""+at[0]).properties().stream()
                        .anyMatch(c -> Integer.parseInt(c.getKey())>=first && LabValues.recorded(inputValue(c.getValue()).asText())));
        if(!recipeAbsent && (identity==null||total==null||identity[0]>=total[0]))
            throw invalid("无法确认实验编号与配方合计边界，请恢复对应行或确认选择的模板");
        int materialColumn=def.path("formulaMaterialColumn").asInt(1);
        int formulaStart=recipeAbsent?0:identity[0]+1, formulaEnd=recipeAbsent?-1:total[0]-1;
        if(paired && testRecipeBatchHeader(target)==formulaStart)formulaStart++;
        if (materialColumn>1 && normalized(value(target,formulaStart,materialColumn)).equals("物料名称")) formulaStart++;
        var lineIds=new HashSet<String>();
        for(int r=formulaStart;r<=formulaEnd;r++) {
            var m=mark(cell(target,r,materialColumn));
            var line=m.path("lineId").asText(id(seed,"line:"+r));
            if(!lineIds.add(line)){line=id(seed,"new-line:"+r+":"+line);lineIds.add(line);}
            m.put("role","MATERIAL_CODE").put("lineId",line);
            for(int c=first;c<=end;c+=stride) {
                mark(cell(target,r,c+quantityOffset)).put("role","MATERIAL_QTY").put("lineId",line);
                if(stride>1)for(int offset:materialDetailOffsets(def))mark(cell(target,r,c+offset)).put("role","MATERIAL_DETAIL").put("lineId",line);
            }
        }
        def.put("lastSampleColumn",end).put("formulaStartRow",formulaStart).put("formulaEndRow",formulaEnd);
        if(recipeAbsent) {
            def.remove("formulaTotalRow");
            fields.withObject("/sample.number").put("domain","BASIC").put("semantic","SOURCE_IDENTITY").put("trainingEligible",false);
        } else def.put("formulaTotalRow",total[0]);
        var last=0;for(var row:iterable(target.path("cellData").fields()))last=Math.max(last,Integer.parseInt(row.getKey()));
        def.put("lastRow",last);
        for(var entry:iterable(fields.fields()))if(entry.getValue() instanceof ObjectNode field) {
            var at=findField(target,entry.getKey());
            if(at!=null)field.put("row",at[0]).put("column",field.path("scope").asText().equals("SAMPLE")?first:at[1]);
        }
        configuration(target,def);
        var print=target.withObject("/custom/print");print.put("lastRow",last).put("lastColumn",end+stride-1);
        LabStructureAdapter.apply(json,copy);
        return copy;
    }

    public static int materialQuantityOffset(JsonNode definition) {
        return definition.path("sampleColumnStride").asInt(1) == 4
                && definition.path("materialQuantityOffset").asInt(1) != 0 ? 1 : 0;
    }

    static int[] materialDetailOffsets(JsonNode definition) {
        return definition.path("sampleColumnStride").asInt(1)==4
                ? new int[]{1-materialQuantityOffset(definition),2,3} : new int[]{1};
    }

    public static void bindRecipeDetailColumns(ObjectNode projection,JsonNode def,int first,int last) {
        int stride=def.path("sampleColumnStride").asInt(1);
        if(stride==1){projection.remove("materialColumnRanges");return;}
        var order = stride==2 ? List.of("quantity","batch")
                : materialQuantityOffset(def)==0 ? List.of("quantity","batch","purity","water")
                : List.of("batch","quantity","purity","water");
        var ranges=projection.putObject("materialColumnRanges");
        int start=def.path("formulaStartRow").asInt(),end=def.path("formulaEndRow").asInt();
        for(int offset=0;offset<order.size();offset++) {
            var columns=ranges.putArray(order.get(offset));
            for(int c=first+offset;c<=last+offset;c+=stride)columns.add(address(start,c)+":"+address(end,c));
        }
    }

    private static int testRecipeBatchHeader(JsonNode sheet) {
        int first=LabTestContext.hasLayout(sheet)?LabTestContext.FIRST_SAMPLE:2;
        for(var row:iterable(sheet.path("cellData").fields())) {
            int r=Integer.parseInt(row.getKey());
            if(r>0 && value(sheet,r-1,1).equals("实验编号") && value(sheet,r,first).equals("数量")
                    && value(sheet,r,first+1).equals("批号"))return r;
        }
        return -1;
    }

    public static boolean isStaticHeader(JsonNode sheet,int row,int column) {
        if(LabTestContext.isSampleHeader(sheet,row,column))return true;
        var def=sheet.path("custom").path(DEFINITION);
        if(!UnifiedLabTemplateCodes.TEST.equals(def.path("templateCode").asText())
                ||def.path("sampleColumnStride").asInt(1)!=2||row!=def.path("formulaStartRow").asInt()-1)return false;
        int first=def.path("firstSampleColumn").asInt(2),last=def.path("lastSampleColumn").asInt(7);
        return column>=first&&column<=last+1
                &&value(sheet,row,column).equals((column-first)%2==0?"数量":"批号");
    }

    public static int firstDataRow(JsonNode definition) {
        return definition.path("regions").path(0).path("endRow").asInt(5) + 1;
    }

    public static int materialQuantityHeaderOffset(JsonNode sheet) {
        // The current templates omit the project number row. Both workbook layouts can be uploaded.
        for (int row : new int[]{9, 8}) {
            if (!value(sheet, row, 5).equals("纯度") || !value(sheet, row, 6).equals("含水率")) continue;
            if (value(sheet, row, 3).equals("数量") && value(sheet, row, 4).equals("批号")) return 0;
            if (value(sheet, row, 3).equals("批号") && value(sheet, row, 4).equals("数量")) return 1;
        }
        return -1;
    }


    private static boolean hasCustomTotalFormula(JsonNode sheet, JsonNode definition) {
        if(sheet==null)return false;
        var total=findField(sheet,"formula.total");
        var identity=findField(sheet,"sample.experimentNo");
        if(total==null || identity==null)return false;
        int start=identity[0]+1,materialColumn=definition.path("formulaMaterialColumn").asInt(1);
        if(materialColumn>1&&normalized(value(sheet,start,materialColumn)).equals("物料名称"))start++;
        for(var column:iterable(sheet.path("cellData").path(""+total[0]).fields())) {
            var cell=column.getValue();
            if(cell.hasNonNull("f")&&!massFormula(Integer.parseInt(column.getKey())+materialQuantityOffset(definition),start,total[0]-1,materialColumn).equals(cell.path("f").asText()))return true;
        }
        return false;
    }

    /** Only newly generated standard blank forms receive default totals. */
    public static void initializeDefaultTotals(JsonNode snapshot) {
        for (var sheet : LabWorkbookSheets.businessSheets(snapshot)) {
            var def = sheet.path("custom").path(DEFINITION);
            if (!(sheet instanceof ObjectNode target) || !def.has("formulaTotalRow")) continue;
            for (int c = def.path("firstSampleColumn").asInt(2); c <= def.path("lastSampleColumn").asInt(); c += def.path("sampleColumnStride").asInt(1)) {
                var total = cell(target, def.path("formulaTotalRow").asInt(), c);
                total.remove(List.of("v", "p", "t"));
                total.put("f", massFormula(c+materialQuantityOffset(def), def.path("formulaStartRow").asInt(), def.path("formulaEndRow").asInt(), def.path("formulaMaterialColumn").asInt(1)));
            }
        }
    }
    public static int[] findField(JsonNode sheet,String code) {
        for(var row:iterable(sheet.path("cellData").fields()))for(var c:iterable(row.getValue().fields()))if(c.getValue().path("custom").path("lab").path("fieldCode").asText().equals(code))return new int[]{Integer.parseInt(row.getKey()),Integer.parseInt(c.getKey())};
        return null;
    }
    private static boolean matchesRegionLabel(String actual,String expected) {
        String label=normalized(actual),standard=normalized(expected);
        return label.equals(standard)||("涂层性能".equals(standard)&&"性能测试".equals(label));
    }
    private static final Set<String> PROCESS_GROUPS=Set.of("conditions","design","process");
    private static final Set<String> DYNAMIC_GROUPS=Set.of("conditions","resin","coating","film","design","process","appearance","results");

    private static void describeLocalLabel(ObjectNode local,String title,JsonNode fields) {
        var matcher=Pattern.compile("^(.*?)\\s*[（(]([^（）()]*)[）)]\\s*$").matcher(title.strip());
        String stem=title.strip(),condition="",unit="";
        if(matcher.matches()) {
            stem=matcher.group(1).strip();var suffix=matcher.group(2).strip();
            if(LabObservations.unitLabel(suffix))unit=suffix;
            else condition=suffix;
        }
        String base=stem;
        for(var field:fields) {
            if(field==local||field.path("local").asBoolean()||!field.path("groupId").equals(local.path("groupId")))continue;
            var standard=field.path("label").asText().replaceAll("\\s*[（(][^（）()]*[）)]\\s*$","").strip();
            if(!standard.isBlank()&&stem.endsWith(standard)&&standard.length()<stem.length()) {
                base=standard;var prefix=stem.substring(0,stem.length()-standard.length()).strip();
                condition=condition.isBlank()?prefix:prefix+"；"+condition;break;
            }
        }
        local.put("baseMetric",base).put("testCondition",condition).put("unit",unit);
    }
    private static <T> Iterable<T> iterable(Iterator<T> iterator){return ()->iterator;}
    private static String pattern(JsonNode snapshot,JsonNode cell) {return cell.path("s").isTextual()?snapshot.path("styles").path(cell.path("s").asText()).path("n").path("pattern").asText(""):cell.path("s").path("n").path("pattern").asText("");}
    private static String materialPercentage(JsonNode snapshot, JsonNode sheet, int row, int column) {
        var cell = sheet.path("cellData").path(""+row).path(""+column);
        var raw = cell.path("v");
        var format = pattern(snapshot, cell);
        if (raw.isNumber() && format.contains("%"))
            return new org.apache.poi.ss.usermodel.DataFormatter(Locale.ROOT).formatRawCellContents(raw.asDouble(), -1, format);
        return value(sheet, row, column);
    }

    private static JsonNode inputValue(JsonNode cell) {
        var scalar = cell.path("v");
        if (scalar.isValueNode() && !scalar.isNull()) return scalar;
        var text = cell.path("p").path("body").path("dataStream").asText("").strip();
        return text.isBlank() ? scalar : com.fasterxml.jackson.databind.node.TextNode.valueOf(text);
    }

    private static boolean hasSampleInput(JsonNode cell, JsonNode fields) {
        var meta = cell.path("custom").path("lab");
        var role = meta.path("role").asText();
        var code = meta.path("fieldCode").asText();
        var field = fields.path(code);
        if (!role.equals("MATERIAL_QTY") && !(role.equals("VALUE") && field.path("scope").asText().equals("SAMPLE"))) return false;
        var input = LabValues.text(inputValue(cell));
        if (field.path("semantic").asText().equals("SOURCE_IDENTITY")) return LabValues.recorded(input);
        // Every blank template column can contain a calculated total, including a cache of zero.
        if (cell.hasNonNull("f")) return !field.path("valueSource").asText().equals("FORMULA");
        return !input.isBlank();
    }

    /** Snapshot is the editing source; all facts are rebuilt together on the server. */
    public static ObjectNode extract(ObjectMapper json,JsonNode snapshot,JsonNode previous,String seed) {
        return extract(json,snapshot,previous,seed,new LabNumericReviews(null,null,""));
    }
    public static ObjectNode extract(ObjectMapper json,JsonNode snapshot,JsonNode previous,String seed,LabNumericReviews reviews) {
        return extract(json,snapshot,previous,seed,reviews,null);
    }
    public static ObjectNode extract(ObjectMapper json,JsonNode snapshot,JsonNode previous,String seed,LabNumericReviews reviews,JsonNode savedModel) {
        LabRecipeValues.evaluateFormulas(snapshot,savedModel==null?null:savedModel.path("documentSnapshot"));
        return extractEvaluated(json,snapshot,previous,seed,reviews,LabRecipeValues.unchangedHistoricalValues(json,snapshot,savedModel));
    }
    static ObjectNode extractEvaluated(ObjectMapper json,JsonNode snapshot,JsonNode previous,String seed,LabNumericReviews reviews,Set<String> historicalValues) {
        if(LabWorkbookSheets.multiple(snapshot))return LabWorkbookSheets.extract(json,snapshot,previous,seed,reviews,historicalValues);
        var model=(ObjectNode)previous.deepCopy();var sheet=sheet(snapshot);if(sheet==null)return model;
        var def=definition(snapshot);var fields=def.path("fields");
        int dataStart = firstDataRow(def);
        var groups=json.createArrayNode();var formula=json.createArrayNode();var processes=json.createArrayNode();var tests=json.createArrayNode();var issues=json.createArrayNode();
        for(var issue:LabRecipeValues.issues(json,sheet))
            if(!LabRecipeValues.INVALID.equals(issue.path("code").asText())||!historicalValues.contains(issue.path("recipeKey").asText()))issues.add(issue);
        var dynamic=json.createObjectNode();var instance=json.createObjectNode().put("version",1).put("templateCode",def.path("templateCode").asText());
        var uniqueFields=new HashMap<String,Integer>();
        for(var row:iterable(sheet.path("cellData").fields())) {
            var meta=row.getValue().path("1").path("custom").path("lab");var code=meta.path("fieldCode").asText();var field=fields.path(code);int r=Integer.parseInt(row.getKey());
            if(!meta.path("role").asText().equals("LABEL"))continue;
            if(uniqueFields.putIfAbsent(code,r)!=null)issues.addObject().put("code","DUPLICATE_FIELD").put("address",address(r,1)).put("message","同一指标出现多行，请确认不同的测试条件或删除重复行");
            if(field.hasNonNull("duplicateOf"))issues.addObject().put("code","DUPLICATE_FIELD").put("address",address(r,1)).put("message","同名测试项目已分别保留，请核对测试条件");
            if(field.path("local").asBoolean()&&!field.path("confirmed").asBoolean())issues.addObject().put("code","FIELD_UNCONFIRMED").put("address",address(r,1)).put("message","新增测试项目“"+field.path("label").asText()+"”待确认类型和单位");
            var label=value(sheet,r,1);if(!label.isBlank()&&!normalized(label).equals(normalized(field.path("label").asText())))issues.addObject().put("code","FIELD_LABEL_CHANGED").put("address",address(r,1)).put("message","项目名称已变化，请按新项目确认字段含义");
        }
        var splitNotes=UnifiedLabTemplateCodes.specialized(def.path("templateCode").asText())?findField(sheet,"notes.text"):null;
        var order=instance.putArray("sampleOrder");var lines=instance.putArray("materialLines");var bindings=instance.putArray("bindings");
        var first=def.path("firstSampleColumn").asInt(2);var end=def.path("lastSampleColumn").asInt(7);var sid=sheet.path("id").asText();
        int stride=def.path("sampleColumnStride").asInt(1);
        int quantityOffset=materialQuantityOffset(def);
        int batchOffset=1-quantityOffset;
        for(var row:iterable(sheet.path("cellData").fields()))for(var column:iterable(row.getValue().fields())) {
            int r=Integer.parseInt(row.getKey()),c=Integer.parseInt(column.getKey());var cell=column.getValue();var role=cell.path("custom").path("lab").path("role").asText();
            if(splitNotes!=null&&r==splitNotes[0]&&c>splitNotes[1]&&LabValues.recorded(value(sheet,r,c))) {
                dynamic.withObject("/columnNotes").put(address(r,c),value(sheet,r,c));
                issues.addObject().put("code","UNBOUND_VALUE").put("address",address(r,c)).put("message","已保留分列备注，请确认后合并到公共备注或移至对应样品的补充说明");
            } else if(r>=dataStart&&c>=first&&!(stride>1&&r==def.path("formulaStartRow").asInt()-1)
                    && !(def.path("testContextColumns").asBoolean()&&LabTestContext.isHeader(sheet,r))
                    && LabValues.recorded(value(sheet,r,c))&&!cell.hasNonNull("f")&&!Set.of("VALUE","MATERIAL_QTY","MATERIAL_DETAIL").contains(role))issues.addObject().put("code","UNBOUND_VALUE").put("address",address(r,c)).put("message","此处有内容但没有对应项目，请填写项目名称或确认字段位置");
        }
        var active=new HashSet<Integer>();
        for(int c=first;c<=end;c+=stride) {
            boolean populated=false;
            for(var row:iterable(sheet.path("cellData").fields())) {
                if (hasSampleInput(row.getValue().path(""+c), fields)
                        || stride==4&&hasSampleInput(row.getValue().path(""+(c+quantityOffset)), fields)
                        || stride==2&&"MATERIAL_DETAIL".equals(row.getValue().path(""+(c+1)).at("/custom/lab/role").asText())
                            && !inputValue(row.getValue().path(""+(c+1))).asText("").isBlank()) {
                    populated = true;
                    break;
                }
            }
            if(!populated)continue;
            active.add(c);var key=sheet.path("columnData").path(""+c).path("custom").path("lab").path("sampleKey").asText();
            var no=findField(sheet,"sample.experimentNo");var label=no==null?"":value(sheet,no[0],c);
            var sampleNo=!def.has("formulaTotalRow") && label.isBlank()?findField(sheet,"sample.number"):null;
            if(sampleNo!=null)label=value(sheet,sampleNo[0],c);
            groups.addObject().put("sampleKey",key).put("sourceGroupKey",key).put("logicalSampleKey",key).put("sourceIdentity",label)
                    .put("sourceIdentityType",sampleNo==null?"EXPERIMENT_NO":"SAMPLE_NO").put("sourceContextKey",seed).put("column",c);
            order.add(key);
        }
        for(var row:iterable(sheet.path("cellData").fields())) {
            int r=Integer.parseInt(row.getKey());
            for(var col:iterable(row.getValue().fields())) {
                int c=Integer.parseInt(col.getKey());var cell=col.getValue();var meta=cell.path("custom").path("lab");
                if(!meta.path("role").asText().equals("VALUE"))continue;
                var code=meta.path("fieldCode").asText();var field=fields.path(code);if(!field.isObject())continue;
                var sample=field.path("scope").asText().equals("SAMPLE");
                var raw=inputValue(cell);
                var binding=json.createObjectNode().put("bindingId",id(seed,"binding:"+code+":"+c)).put("fieldCode",code).put("dataPath","/fields/"+code).put("role","FIELD").put("mappingKind","SCALAR").put("locatorType","CELL_RANGE").put("syncDirection","TWO_WAY").put("primaryBinding",true).put("bindingStatus","VALID");
                binding.set("locator",json.createObjectNode().put("sheetId",sid).put("sheetName",sheet.path("name").asText()).put("address",address(r,c)).put("valueRange",address(r,c)));
                if(!sample||active.contains(c))bindings.add(binding);
                if(!sample) {
                    dynamic.withObject("/fields").set(code,raw.isMissingNode()?json.nullNode():raw.deepCopy());
                    if(Set.of("basic.temperature","basic.humidity").contains(code))for(var group:groups) {
                        var common=LabValues.parse(json,raw,field,pattern(snapshot,cell));var key=group.path("sampleKey").asText();
                        common.put("itemId",id(seed,code+":"+key)).put("sampleKey",key).put("logicalSampleKey",key).put("operation",field.path("label").asText()).put("sourceContextKey",seed).put("fieldCode",code);
                        common.set("sourceRefs",json.createArrayNode().add(json.createObjectNode().put("sheetId",sid).put("cellRange",address(r,c))));processes.add(common);
                    }
                    continue;
                }
                if(!active.contains(c)||field.path("valueSource").asText().equals("FORMULA"))continue;
                var parsed=LabValues.parse(json,raw,field,pattern(snapshot,cell));
                if (parsed.path("parseStatus").asText().equals("CONFLICT")
                        || ("TEST".equals(field.path("domain").asText()) && "NUMBER".equals(field.path("resultKind").asText())
                            && parsed.path("reviewRequired").asBoolean())
                        || value(sheet,r,c).matches("#(?:REF!|DIV/0!|VALUE!|N/A|NAME\\?|NUM!|SPILL!)")) {
                    issues.addObject().put("code","VALUE_CONFLICT").put("address",address(r,c))
                            .put("message","请核对原始测量值、单位、范围或公式");
                }
                var key=sheet.path("columnData").path(""+c).path("custom").path("lab").path("sampleKey").asText();
                boolean duplicate=uniqueFields.getOrDefault(code,r)!=r;
                parsed.put("itemId",id(seed,code+":"+key+(duplicate?":duplicate:"+r:""))).put("sampleKey",key).put("sourceGroupKey",key).put("logicalSampleKey",key).put("sourceContextKey",seed).put("fieldCode",code).put("testItem",field.path("label").asText()).put("operation",field.path("label").asText()).put("testMethod",field.path("method").asText("")).put("testStage",field.path("groupId").asText());
                reviews.apply(parsed,field,field.path("label").asText()+"|"+field.path("unit").asText()+"|"+pattern(snapshot,cell));
                boolean eligible=field.path("local").asBoolean()
                        ?field.path("confirmed").asBoolean() && !field.has("duplicateOf") && !field.path("supplemental").asBoolean()
                        && field.path("resultKind").asText().equals("NUMBER") && "EXACT".equals(parsed.path("parseStatus").asText())
                        :field.path("trainingEligible").asBoolean(true);
                parsed.put("trainingEligible",eligible && !duplicate && parsed.path("trainingEligible").asBoolean(true)
                        && !parsed.path("parseStatus").asText().matches("LIMIT|RANGE|ESTIMATED|CONFLICT|MULTIPLE")
                        && !parsed.path("unitStatus").asText().equals("SOURCE_REPORTED_NONSTANDARD"));
                for(var property:List.of("baseMetric","testCondition","duplicateOf","supplemental"))if(field.has(property))parsed.set(property,field.path(property).deepCopy());
                if(def.path("testContextColumns").asBoolean()&&LabTestContext.measurement(field.path("groupId").asText()))
                    LabTestContext.attach(parsed,field,sheet,r);
                // Execution metadata belongs to this sample and version, not to the standard template.
                var protocol=cell.path("custom").path("measurementProtocol");
                if(protocol.isObject()) {
                    if(protocol.hasNonNull("method"))parsed.put("testMethod",protocol.path("method").asText());
                    if(protocol.has("conditions"))parsed.set("testCondition",protocol.path("conditions").deepCopy());
                    parsed.set("measurementProtocol",protocol.deepCopy());
                }
                parsed.set("sourceRefs",json.createArrayNode().add(json.createObjectNode().put("sheetId",sid).put("cellRange",address(r,c)).put("sampleKey",key)));
                if(field.path("domain").asText().equals("TEST"))tests.add(parsed);else processes.add(parsed);
            }
        }
        int start=def.path("formulaStartRow").asInt(),last=def.path("formulaEndRow").asInt();
        int materialColumn=def.path("formulaMaterialColumn").asInt(1);
        int codeColumn=def.path("formulaMaterialCodeColumn").asInt(materialColumn);
        var materialField=json.createObjectNode().put("semantic","ACTUAL_QTY").put("resultKind","NUMBER").put("unit","g");
        var totals=new HashMap<Integer,java.math.BigDecimal>();var complete=new HashMap<Integer,Boolean>();
        active.forEach(c->{totals.put(c,java.math.BigDecimal.ZERO);complete.put(c,true);});
        for(int r=start;r<=last;r++) {
            var material=value(sheet,r,materialColumn);var code=value(sheet,r,codeColumn);
            var lineId=sheet.path("cellData").path(""+r).path(""+materialColumn).path("custom").path("lab").path("lineId").asText();
            boolean any=false;
            for(int c:active) {
                var quantity = sheet.path("cellData").path(""+r).path(""+(c+quantityOffset));
                any |= quantity.hasNonNull("f") || LabValues.recorded(value(sheet,r,c+quantityOffset));
                if(stride>1)any |= !value(sheet,r,c+batchOffset).isBlank();
                if(stride==4)any |= !value(sheet,r,c+2).isBlank() || !value(sheet,r,c+3).isBlank();
            }
            // The latest synthesis template numbers its first six empty material rows.
            var codeCell=sheet.path("cellData").path(""+r).path(""+codeColumn).path("v");
            int sequence=r-start+1;
            if(!any&&material.isBlank()&&codeColumn!=materialColumn&&sequence<=6
                    &&codeCell.isNumber()&&codeCell.decimalValue().compareTo(java.math.BigDecimal.valueOf(sequence))==0)continue;
            if(material.isBlank())material=code;
            if(material.isBlank()&&!any)continue;
            lines.addObject().put("lineId",lineId).put("materialCode",code).put("materialName",material).put("sequence",r-start+1);
            if(material.isBlank())issues.addObject().put("code","MATERIAL_CODE_MISSING").put("address",address(r,materialColumn)).put("message","用量对应的物料名称或编码未填写");
            for(int c:active) {
                int quantityColumn=c+quantityOffset;
                var sourceQuantity=sheet.path("cellData").path(""+r).path(""+quantityColumn);
                var entry=LabValues.parse(json,inputValue(sourceQuantity),materialField,"");
                if(stride>1)entry.put("materialBatchNo",value(sheet,r,c+batchOffset));
                if(stride==4)entry.put("materialPurity",materialPercentage(snapshot,sheet,r,c+2))
                        .put("materialWaterContent",materialPercentage(snapshot,sheet,r,c+3));
                var key=sheet.path("columnData").path(""+c).path("custom").path("lab").path("sampleKey").asText();
                entry.put("itemId",id(seed,lineId+":"+key));
                reviews.apply(entry,materialField,code+"|"+material);
                boolean invalidInput=!LabRecipeValues.allowed(LabRecipeValues.input(sourceQuantity))
                        && !historicalValues.contains(LabRecipeValues.key(sheet,r,quantityColumn));
                if(invalidInput) {
                    entry.remove("numericReview");
                    entry.put("parseStatus","CONFLICT").put("reviewRequired",false).put("trainingEligible",false);
                }
                var valid=!material.isBlank()&&entry.path("value").isNumber()&&!entry.path("parseStatus").asText().equals("CONFLICT")
                        && !(sourceQuantity.hasNonNull("f")&&"UNVERIFIED".equals(sourceQuantity.at("/custom/lab/quantityCalculationStatus").asText()));
                if(!valid){
                    complete.put(c,false);
                    // A bound blank cell is an unfinished observation, not a parsing error.
                    if(!material.isBlank()&&entry.path("valueStatus").asText().equals("RECORDED"))
                        issues.addObject().put("code","FORMULA_INCOMPLETE").put("address",address(r,quantityColumn)).put("message","物料编码或g用量待确认");
                }
                else totals.put(c,totals.get(c).add(entry.path("value").decimalValue()));
                if(valid)entry.set("actualQty",entry.path("value").deepCopy());else entry.putNull("actualQty");
                entry.put("itemId",id(seed,lineId+":"+key)).put("lineId",lineId).put("feedSequence",r-start+1).put("materialCode",code).put("materialName",material).put("sampleKey",key).put("sourceGroupKey",key).put("logicalSampleKey",key).put("sourceContextKey",seed).put("compositionBasis","MASS_AMOUNT");
                entry.set("sourceRefs",json.createArrayNode().add(json.createObjectNode().put("sheetId",sid).put("cellRange",address(r,quantityColumn)).put("sampleKey",key)));
                formula.add(entry);
            }
        }
        for(var f:formula) {
            for(var group:groups)if(group.path("sampleKey").equals(f.path("sampleKey"))) {
                int c=group.path("column").asInt();
                ((ObjectNode)f).put("formulaComplete",complete.get(c));
                if(!complete.get(c))((ObjectNode)f).put("trainingEligible",false);
                if(complete.get(c)&&totals.get(c).signum()>0&&f.path("actualQty").isNumber())((ObjectNode)f).put("massPercent",f.path("actualQty").decimalValue().multiply(java.math.BigDecimal.valueOf(100)).divide(totals.get(c),12,java.math.RoundingMode.HALF_UP));
            }
        }
        for(var group:groups) {
            if(!def.has("formulaTotalRow"))continue;
            int c=group.path("column").asInt();
            var summary=(ObjectNode)group;
            summary.put("formulaComplete",complete.get(c));
            summary.put("filledAmountSubtotal",totals.get(c));
            if(complete.get(c)&&lines.size()>0)summary.put("calculatedTotal",totals.get(c));
        }
        instance.set("definition",def.deepCopy());instance.set("issues",issues);
        var generic=com.jsd.aird.shared.excel.WorkbookStructure.instance(snapshot);
        if(generic.isObject()) {
            var merged=com.jsd.aird.shared.excel.WorkbookStructure.validate(json,snapshot,generic);
            var allIssues=(ArrayNode)merged.path("issues").deepCopy();
            var unbound=new HashSet<String>();
            for(var issue:allIssues)if(issue.path("code").asText().equals("UNBOUND_VALUE"))unbound.add(issue.path("sheetId").asText(sid)+":"+issue.path("address").asText());
            for(var issue:issues) {
                if(issue.path("code").asText().equals("UNBOUND_VALUE")&&!unbound.add(sid+":"+issue.path("address").asText()))continue;
                allIssues.add(issue);
            }
            merged.set("issues",allIssues);
            merged.set("definition",def.deepCopy());merged.set("sampleOrder",order);merged.set("materialLines",lines);merged.set("businessBindings",bindings);
            instance=merged;
        }
        model.set("templateInstance",instance);model.set("sourceGroups",groups);model.set("sampleGroups",groups.deepCopy());model.set("formulaItems",formula);model.set("processSteps",processes);model.set("testResults",tests);model.set("dynamicValues",dynamic);model.set("documentSnapshot",snapshot.deepCopy());
        model.put("documentFormat","excel");return model;
    }

    /** Physically compacts a disposable projection. Stored input is never edited. */
    public static Presentation present(ObjectMapper json,JsonNode source) {
        // Preserve both material columns and all section anchors for a lossless reimport.
        if(UnifiedLabTemplateCodes.specialized(definition(source).path("templateCode").asText())
                || definition(source).path("testContextColumns").asBoolean()
                || definition(source).path("sampleColumnStride").asInt(1)==2)
            return new Presentation(source.deepCopy(),json.createObjectNode());
        if(LabWorkbookSheets.multiple(source))return new Presentation(source.deepCopy(),json.createObjectNode());
        if(!supported(source))return new Presentation(source.deepCopy(),json.createObjectNode());
        // Compacting changes coordinates and removes unmapped content. Preserve the
        // authored layout whenever it contains drawings or an extra calculation area.
        for(var resource:source.path("resources"))if("SHEET_DRAWING_PLUGIN".equals(resource.path("name").asText())) {
            try {
                for(var drawingSheet:json.readTree(resource.path("data").asText("{}")))
                    if(!drawingSheet.path("data").isEmpty())return new Presentation(source.deepCopy(),json.createObjectNode());
            } catch(Exception ignored) { return new Presentation(source.deepCopy(),json.createObjectNode()); }
        }
        var authoredSheet=sheet(source);int sampleEnd=definition(source).path("lastSampleColumn").asInt(7);
        if(hasCustomTotalFormula(authoredSheet,definition(source)))return new Presentation(source.deepCopy(),json.createObjectNode());
        for(var row:iterable(authoredSheet.path("cellData").fields()))for(var col:iterable(row.getValue().fields())) {
            var cell=col.getValue();
            if(!cell.path("p").path("drawings").isEmpty()
                ||Integer.parseInt(col.getKey())>sampleEnd&&(cell.hasNonNull("f")||!value(authoredSheet,Integer.parseInt(row.getKey()),Integer.parseInt(col.getKey())).isBlank())
                ||cell.hasNonNull("f")&&cell.path("custom").path("lab").path("fieldCode").asText().isBlank())
                return new Presentation(source.deepCopy(),json.createObjectNode());
        }
        var out=(ObjectNode)source.deepCopy();var sheet=sheet(out);var def=definition(out);var fields=def.path("fields");
        int first=def.path("firstSampleColumn").asInt(2),end=def.path("lastSampleColumn").asInt(7);
        int dataStart = firstDataRow(def);
        var keepColumns=new TreeSet<Integer>();keepColumns.add(0);keepColumns.add(1);
        var keepRows=new TreeSet<Integer>();var rows=sheet.path("cellData");
        for(var row:iterable(rows.fields()))for(var col:iterable(row.getValue().fields())) {
            int r=Integer.parseInt(row.getKey()),c=Integer.parseInt(col.getKey());
            var cell=col.getValue();
            var field=fields.path(cell.path("custom").path("lab").path("fieldCode").asText());
            if(r>=dataStart&&c>=first&&c<=end&&(hasSampleInput(cell,fields)
                    ||(!field.isObject()&&LabValues.recorded(value(sheet,r,c)))))keepColumns.add(c);
        }
        if(!def.path("stackedHeader").asBoolean()&&keepColumns.size()<8) {
            // The original second row holds four shared fields across A:H.
            // Fewer sample columns must not delete the shared date/ambient values.
            var original=sheet.path("cellData").path("1").deepCopy();
            insertRows(json,sheet,2,3);
            for(int r=1;r<=4;r++) {
                var row=json.createObjectNode();var label=original.path(""+((r-1)*2));var val=original.path(""+((r-1)*2+1));
                if(label.isObject())row.set("0",label.deepCopy());if(val.isObject())row.set("1",val.deepCopy());
                sheet.withObject("/cellData").set(""+r,row);
                if(sheet.path("rowData").has("1"))sheet.withObject("/rowData").set(""+r,sheet.path("rowData").path("1").deepCopy());
                if(end>1)sheet.withArray("mergeData").addObject().put("startRow",r).put("endRow",r).put("startColumn",1).put("endColumn",end);
            }
            ((ObjectNode)def).put("stackedHeader",true);
            sheet.withObject("/custom/print").put("repeatFirstRow",0).put("repeatLastRow",4);
            var projected=present(json,out);var locations=(ObjectNode)projected.locationMap();var mapped=json.createObjectNode();var rowsAfter=locations.path("rows");
            for(var row:iterable(rowsAfter.fields())){int r=Integer.parseInt(row.getKey());if(r<2)mapped.set(row.getKey(),row.getValue());else if(r>=5)mapped.set(""+(r-3),row.getValue());}
            locations.set("rows",mapped);return projected;
        }
        for(var row:iterable(rows.fields())) {
            int r=Integer.parseInt(row.getKey());boolean keep=false;
            for(var col:iterable(row.getValue().fields())) {
                int c=Integer.parseInt(col.getKey());var cell=col.getValue();var meta=cell.path("custom").path("lab");var role=meta.path("role").asText();
                if(role.equals("VALUE")) {
                    var field=fields.path(meta.path("fieldCode").asText());
                    if(field.path("scope").asText().equals("EXPERIMENT"))keep|=LabValues.recorded(value(sheet,r,c))||field.path("required").asBoolean();
                    else if(keepColumns.contains(c))keep|=LabValues.recorded(value(sheet,r,c))||cell.hasNonNull("f");
                } else if(role.equals("MATERIAL_CODE"))keep|=!value(sheet,r,c).isBlank();
                else if(role.equals("MATERIAL_QTY")&&keepColumns.contains(c))keep|=hasSampleInput(cell,fields);
                else if(c>=first&&keepColumns.contains(c)&&!cell.hasNonNull("f"))keep|=LabValues.recorded(value(sheet,r,c));
            }
            // Identity labels remain when a group contains real content.
            if(keepColumns.size()>2&&row.getValue().path("1").path("custom").path("lab").path("fieldCode").asText().equals("sample.experimentNo"))keep=true;
            if(keep)keepRows.add(r);
        }
        var rowMap=index(keepRows);var colMap=index(keepColumns);var newCells=json.createObjectNode();var newRows=json.createObjectNode();var newColumns=json.createObjectNode();
        var usedFields=new HashSet<String>();
        for(int r:keepRows) {
            if(sheet.path("rowData").has(""+r))newRows.set(""+rowMap.get(r),sheet.path("rowData").path(""+r).deepCopy());
            for(int c:keepColumns) {
                var original=rows.path(""+r).path(""+c);if(!original.isObject())continue;
                var cell=(ObjectNode)original.deepCopy();
                if(cell.hasNonNull("f"))cell.put("f",formula(cell.path("f").asText(),rowMap,colMap));
                var code=cell.path("custom").path("lab").path("fieldCode").asText();if(!code.isBlank())usedFields.add(code);
                newCells.withObject("/"+rowMap.get(r)).set(""+colMap.get(c),cell);
            }
        }
        for(int c:keepColumns)if(sheet.path("columnData").has(""+c))newColumns.set(""+colMap.get(c),sheet.path("columnData").path(""+c).deepCopy());
        var merges=json.createArrayNode();
        for(var merge:sheet.path("mergeData")) {
            var rr=keepRows.subSet(merge.path("startRow").asInt(),true,merge.path("endRow").asInt(),true);
            var cc=keepColumns.subSet(merge.path("startColumn").asInt(),true,merge.path("endColumn").asInt(),true);
            if(rr.isEmpty()||cc.isEmpty())continue;
            int r0=rowMap.get(rr.first()),r1=rowMap.get(rr.last()),c0=colMap.get(cc.first()),c1=colMap.get(cc.last());
            if(r0!=r1||c0!=c1)merges.addObject().put("startRow",r0).put("endRow",r1).put("startColumn",c0).put("endColumn",c1);
            var anchor=rows.path(merge.path("startRow").asText()).path(merge.path("startColumn").asText());
            if(!keepRows.contains(merge.path("startRow").asInt())&&anchor.isObject()&&!LabValues.text(anchor.path("v")).isBlank())newCells.withObject("/"+r0).set(""+c0,anchor.deepCopy());
        }
        sheet.set("cellData",newCells);sheet.set("rowData",newRows);sheet.set("columnData",newColumns);sheet.set("mergeData",merges);
        if(sheet.path("freeze") instanceof ObjectNode freeze) {
            int rowSplit=(int)keepRows.stream().filter(r->r<freeze.path("ySplit").asInt()).count();
            int columnSplit=(int)keepColumns.stream().filter(c->c<freeze.path("xSplit").asInt()).count();
            freeze.put("ySplit",rowSplit).put("startRow",rowSplit).put("xSplit",columnSplit).put("startColumn",columnSplit);
        }
        sheet.put("rowCount",Math.max(1,keepRows.size())).put("columnCount",Math.max(2,keepColumns.size()));
        var filtered=(ObjectNode)def.deepCopy();var keptDefs=json.createObjectNode();usedFields.forEach(code->{if(fields.has(code))keptDefs.set(code,fields.path(code).deepCopy());});filtered.set("fields",keptDefs);filtered.put("presentation","RESULT");configuration(sheet,filtered);
        // Layout identities contain no observations, but preserve the position of a
        // local field relative to standard fields omitted from a printed result.
        var fieldOrder=filtered.putArray("fieldOrder");
        fields.fields().forEachRemaining(entry->fieldOrder.addObject().put("fieldCode",entry.getKey()).put("row",entry.getValue().path("row").asInt()).put("groupId",entry.getValue().path("groupId").asText()));
        configuration(sheet,filtered);
        var print=sheet.withObject("/custom/print");print.put("lastRow",Math.max(0,keepRows.size()-1)).put("lastColumn",Math.max(1,keepColumns.size()-1));
        if(print.has("repeatFirstRow")) {
            var repeated=keepRows.subSet(print.path("repeatFirstRow").asInt(),true,print.path("repeatLastRow").asInt(),true);
            if(repeated.isEmpty())print.remove(List.of("repeatFirstRow","repeatLastRow"));
            else print.put("repeatFirstRow",rowMap.get(repeated.first())).put("repeatLastRow",rowMap.get(repeated.last()));
        }
        var map=json.createObjectNode();map.set("rows",json.valueToTree(rowMap));map.set("columns",json.valueToTree(colMap));
        // Unknown resources can include full original values; the unified forms have no drawings.
        var only=json.createObjectNode();only.set(sheet.path("id").asText(),sheet);out.set("sheets",only);out.set("sheetOrder",json.createArrayNode().add(sheet.path("id").asText()));
        sheet.withObject("/custom").remove("templateInstance");
        out.remove("resources");return new Presentation(out,map);
    }

    /** A compact printed form reopens as a full editing form, with only its recorded values applied. */
    private static ObjectNode expand(ObjectMapper json,ObjectNode source,JsonNode baseline,String seed) {
        var out=(ObjectNode)blank(baseline);var target=sheet(out);var original=sheet(source);
        if(original==null)throw invalid("无法定位实验数据工作表");
        var def=(ObjectNode)definition(out).deepCopy();var sourceDef=definition(source);
        var cols=new ArrayList<Integer>();
        original.path("columnData").fields().forEachRemaining(c->{if(c.getValue().path("custom").path("lab").has("sampleKey"))cols.add(Integer.parseInt(c.getKey()));});Collections.sort(cols);
        int end=Math.max(7,1+cols.size());
        for(int c=8;c<=end;c++) {
            for(var row:iterable(target.path("cellData").fields()))if(Integer.parseInt(row.getKey())>=6&&row.getValue().path("7").isObject()) {
                var cloned=(ObjectNode)row.getValue().path("7").deepCopy();cloned.remove(List.of("v","p","f"));((ObjectNode)row.getValue()).set(""+c,cloned);
            }
            target.withObject("/columnData").set(""+c,target.path("columnData").path("7").deepCopy());
        }
        for(var merge:target.path("mergeData"))if(merge.path("startColumn").asInt()<2&&merge.path("endColumn").asInt()==7)((ObjectNode)merge).put("endColumn",end);
        for(int i=0;i<cols.size();i++)target.withObject("/columnData").set(""+(i+2),original.path("columnData").path(""+cols.get(i)).deepCopy());
        var materialRows=new ArrayList<Integer>();
        for(var row:iterable(original.path("cellData").fields()))if(row.getValue().path("1").path("custom").path("lab").path("role").asText().equals("MATERIAL_CODE"))materialRows.add(Integer.parseInt(row.getKey()));Collections.sort(materialRows);
        var total=findField(target,"formula.total");var identity=findField(target,"sample.experimentNo");
        if(total==null||identity==null)throw invalid("模板缺少配方边界");
        int capacity=total[0]-identity[0]-1;
        if(materialRows.size()>capacity)insertRows(json,target,total[0],materialRows.size()-capacity);
        // Restore confirmed local field definitions, while keeping all standard fields from the baseline.
        var localFields=new ArrayList<Map.Entry<String,JsonNode>>();sourceDef.path("fields").fields().forEachRemaining(localFields::add);
        localFields.sort(Comparator.comparingInt(f->f.getValue().path("row").asInt()));
        for(var f:localFields)if(!def.path("fields").has(f.getKey())&&f.getValue().path("local").asBoolean()&&f.getKey().matches("(?:LOCAL_|INSTANCE_LOCAL[.])[A-Za-z0-9_.]{1,160}")) {
            ((ObjectNode)def.path("fields")).set(f.getKey(),f.getValue().deepCopy());
            boolean sample=f.getValue().path("scope").asText().equals("SAMPLE");
            int at=6;for(var row:iterable(target.path("cellData").fields())) {
                var code=row.getValue().path("1").path("custom").path("lab").path("fieldCode").asText();
                if(!sample||def.path("fields").path(code).path("groupId").equals(f.getValue().path("groupId")))at=Math.max(at,Integer.parseInt(row.getKey())+1);
            }
            int following=Integer.MAX_VALUE,followingRow=Integer.MAX_VALUE;
            for(var candidate:localFields) {
                var candidateField=candidate.getValue();int sourceRow=candidateField.path("row").asInt();
                if(sourceRow<=f.getValue().path("row").asInt()||sourceRow>=following||!candidateField.path("groupId").equals(f.getValue().path("groupId")))continue;
                var anchor=findField(target,candidate.getKey());if(anchor!=null){following=sourceRow;followingRow=anchor[0];}
            }
            for(var candidate:sourceDef.path("fieldOrder")) {
                int sourceRow=candidate.path("row").asInt();
                if(sourceRow<=f.getValue().path("row").asInt()||sourceRow>=following||!candidate.path("groupId").equals(f.getValue().path("groupId")))continue;
                var anchor=findField(target,candidate.path("fieldCode").asText());if(anchor!=null){following=sourceRow;followingRow=anchor[0];}
            }
            if(followingRow!=Integer.MAX_VALUE)at=followingRow;
            else {
                int firstInGroup=at;for(var row:iterable(target.path("cellData").fields())) {
                    var code=row.getValue().path("1").path("custom").path("lab").path("fieldCode").asText();
                    if(def.path("fields").path(code).path("groupId").equals(f.getValue().path("groupId")))firstInGroup=Math.min(firstInGroup,Integer.parseInt(row.getKey()));
                }
                at=Math.max(firstInGroup,Math.min(at,f.getValue().path("row").asInt(at)));
            }
            insertRows(json,target,at,1);
            var prototype=target.path("cellData").path(""+(at-1));
            for(int c=1;c<=end;c++) {
                var cloned=prototype.path(""+c).isObject()?(ObjectNode)prototype.path(""+c).deepCopy():json.createObjectNode();cloned.remove(List.of("v","p","f"));
                if(c==1&&!f.getValue().path("supplemental").asBoolean())cloned.put("v",f.getValue().path("label").asText());
                if(sample||c==2)mark(cloned).put("role",c==1?"LABEL":"VALUE").put("fieldCode",f.getKey());
                else if(cloned.path("custom") instanceof ObjectNode custom)custom.remove("lab");
                target.withObject("/cellData/"+at).set(""+c,cloned);
            }
        }
        configuration(target,def);
        identity=findField(target,"sample.experimentNo");total=findField(target,"formula.total");
        var sourceRowMap=new LinkedHashMap<Integer,Integer>();var sourceColumnMap=new LinkedHashMap<Integer,Integer>();sourceColumnMap.put(0,0);sourceColumnMap.put(1,1);for(int i=0;i<cols.size();i++)sourceColumnMap.put(cols.get(i),i+2);
        for(int i=0;i<materialRows.size();i++) {
            int r=identity[0]+1+i,sr=materialRows.get(i);sourceRowMap.put(sr,r);
            cell(target,r,1).put("v",value(original,sr,1));
            cell(target,r,1).set("custom",original.path("cellData").path(""+sr).path("1").path("custom").deepCopy());
            for(int j=0;j<cols.size();j++)copyValue(original,sr,cols.get(j),target,r,j+2,source.path("styles"));
        }
        for(var row:iterable(original.path("cellData").fields()))for(var column:iterable(row.getValue().fields())) {
            var meta=column.getValue().path("custom").path("lab");if(!meta.path("role").asText().equals("VALUE"))continue;
            var code=meta.path("fieldCode").asText();var field=def.path("fields").path(code);var at=findField(target,code);if(at==null)continue;
            int sr=Integer.parseInt(row.getKey()),sc=Integer.parseInt(column.getKey());sourceRowMap.put(sr,at[0]);
            if(field.path("scope").asText().equals("EXPERIMENT"))copyValue(original,sr,sc,target,at[0],at[1],source.path("styles"));
            else if(sourceColumnMap.containsKey(sc))copyValue(original,sr,sc,target,at[0],sourceColumnMap.get(sc),source.path("styles"));
        }
        // Only formulas copied from the compact source use its coordinates.
        for(var row:iterable(original.path("cellData").fields())) {
            int sr=Integer.parseInt(row.getKey());
            if(!sourceRowMap.containsKey(sr))continue;
            for(var column:iterable(row.getValue().fields())) {
                int sc=Integer.parseInt(column.getKey());
                if(column.getValue().hasNonNull("f")&&sourceColumnMap.containsKey(sc)) {
                    cell(target,sourceRowMap.get(sr),sourceColumnMap.get(sc)).put("f",formula(column.getValue().path("f").asText(),sourceRowMap,sourceColumnMap));
                }
            }
        }
        target.put("columnCount",Math.max(50,end+10));
        return out;
    }
    private static void copyValue(JsonNode from,int row,int column,ObjectNode target,int targetRow,int targetColumn,JsonNode styles) {
        var src=from.path("cellData").path(""+row).path(""+column);var cell=cell(target,targetRow,targetColumn);
        for(var key:List.of("v","p","f"))if(src.has(key))cell.set(key,src.path(key).deepCopy());else cell.remove(key);
        var style=src.path("s").isTextual()?styles.path(src.path("s").asText()):src.path("s");
        if(style.isObject())cell.set("s",style.deepCopy());
        if(from.path("rowData").path(""+row).isObject())target.withObject("/rowData").set(""+targetRow,from.path("rowData").path(""+row).deepCopy());
        if(!src.hasNonNull("v")&&Set.of("ABSENT","NOT_APPLICABLE").contains(src.path("custom").path("lab").path("valueStatus").asText()))cell.put("v","/");
    }
    private static void insertRows(ObjectMapper json,ObjectNode sheet,int at,int count) {
        var cells=json.createObjectNode();var rowData=json.createObjectNode();var mapping=new LinkedHashMap<Integer,Integer>();
        int last=sheet.path("rowCount").asInt(200);
        for(int r=0;r<last;r++)mapping.put(r,r>=at?r+count:r);
        sheet.path("cellData").fields().forEachRemaining(row->{int r=Integer.parseInt(row.getKey());cells.set(""+mapping.getOrDefault(r,r),row.getValue().deepCopy());});
        sheet.path("rowData").fields().forEachRemaining(row->{int r=Integer.parseInt(row.getKey());rowData.set(""+mapping.getOrDefault(r,r),row.getValue().deepCopy());});
        var cols=new LinkedHashMap<Integer,Integer>();for(int c=0;c<sheet.path("columnCount").asInt(50);c++)cols.put(c,c);
        for(var row:cells)for(var cell:row)if(cell.hasNonNull("f"))((ObjectNode)cell).put("f",formula(cell.path("f").asText(),mapping,cols));
        for(var merge:sheet.path("mergeData")) {
            var m=(ObjectNode)merge;int start=m.path("startRow").asInt(),end=m.path("endRow").asInt();
            if(start>=at)m.put("startRow",start+count);if(end>=at)m.put("endRow",end+count);
        }
        sheet.set("cellData",cells);sheet.set("rowData",rowData);sheet.put("rowCount",last+count);
    }

    /** Adds a text batch cell beside each test-recipe quantity while keeping the sample grid aligned. */
    public static void addTestRecipeBatchColumns(ObjectMapper json,ObjectNode snapshot) {
        var sheet=sheet(snapshot);var def=(ObjectNode)definition(snapshot);
        if(!UnifiedLabTemplateCodes.TEST.equals(def.path("templateCode").asText())
                || def.path("sampleColumnStride").asInt(1)!=1 || !def.has("formulaTotalRow"))return;
        int header=def.path("formulaStartRow").asInt(), first=def.path("firstSampleColumn").asInt();
        int last=def.path("lastSampleColumn").asInt(), oldColumnCount=sheet.path("columnCount").asInt();
        insertRows(json,sheet,header,1);
        for(var field:def.path("fields"))shiftTemplateRows((ObjectNode)field,header-1,1,"row");
        for(var region:def.path("regions"))shiftTemplateRows((ObjectNode)region,header-1,1,"startRow","endRow");
        shiftTemplateRows(def,header-1,1,"formulaStartRow","formulaEndRow","formulaTotalRow","lastRow");
        int recipeEnd=def.path("formulaEndRow").asInt();
        var cols=new LinkedHashMap<Integer,Integer>();
        for(int c=0;c<oldColumnCount;c++)
            cols.put(c,c+Math.max(0,Math.min(c,last+1)-first));
        var rows=new LinkedHashMap<Integer,Integer>();
        for(int r=0;r<sheet.path("rowCount").asInt();r++)rows.put(r,r);
        var merges=sheet.withArray("mergeData");
        for(var merge:merges) {
            var m=(ObjectNode)merge;int end=m.path("endColumn").asInt();
            m.put("startColumn",cols.get(m.path("startColumn").asInt()));
            m.put("endColumn",cols.get(end)+(end>=first&&end<=last?1:0));
        }
        var cells=json.createObjectNode();
        for(var row:iterable(sheet.path("cellData").fields())) {
            int r=Integer.parseInt(row.getKey());
            var moved=cells.putObject(row.getKey());
            for(var entry:iterable(row.getValue().fields())) {
                int c=Integer.parseInt(entry.getKey()), next=cols.get(c);
                var cell=(ObjectNode)entry.getValue();
                if(cell.hasNonNull("f"))cell.put("f",formula(cell.path("f").asText(),rows,cols));
                moved.set(""+next,cell);
                if(c<first||c>last)continue;
                var pairedCell=moved.putObject(""+(next+1));
                if(r>header&&r<=recipeEnd) {
                    var style=cell.path("s").isTextual()?snapshot.path("styles").path(cell.path("s").asText()):cell.path("s");
                    if(style.isObject())pairedCell.set("s",style.deepCopy());
                    pairedCell.withObject("/s/n").put("pattern","@");
                } else {
                    if(cell.hasNonNull("s"))pairedCell.set("s",cell.get("s").deepCopy());
                    int col=next;
                    if(merges.valueStream().noneMatch(m->m.path("startRow").asInt()<=r&&r<=m.path("endRow").asInt()
                            && m.path("startColumn").asInt()<=col&&col<=m.path("endColumn").asInt()))
                        merges.addObject().put("startRow",r).put("endRow",r).put("startColumn",next).put("endColumn",next+1);
                }
            }
        }
        sheet.set("cellData",cells);
        for(int c=0;c<first;c++) {
            var style=cell(sheet,header+1,c).get("s");
            if(style!=null)cell(sheet,header,c).set("s",style.deepCopy());
        }
        int materialColumn=def.path("formulaMaterialColumn").asInt(1);
        cell(sheet,header,materialColumn).put("v","物料编码").put("t",1);
        if(first-materialColumn>1) {
            merges.addObject().put("startRow",header).put("endRow",header)
                    .put("startColumn",materialColumn).put("endColumn",first-1);
        }
        var columns=json.createObjectNode();
        for(var entry:iterable(sheet.path("columnData").fields()))
            columns.set(""+cols.get(Integer.parseInt(entry.getKey())),entry.getValue());
        for(int c=first;c<=last;c++) {
            String key=""+cols.get(c);
            var left=columns.withObject("/"+key);
            double width=left.path("w").asDouble(sheet.path("defaultColumnWidth").asDouble(56));
            left.put("w",Math.ceil(width/2));columns.putObject(""+(cols.get(c)+1)).put("w",Math.floor(width/2));
            var style=cell(sheet,header+1,cols.get(c)).get("s");
            for(int offset=0;offset<=1;offset++) {
                var label=cell(sheet,header,cols.get(c)+offset).put("v",offset==0?"数量":"批号").put("t",1);
                if(style!=null)label.set("s",style.deepCopy());
            }
        }
        sheet.set("columnData",columns);
        sheet.put("columnCount",oldColumnCount+last-first+1);
        var print=sheet.withObject("/custom/print");
        print.put("lastColumn",cols.get(last)+1);
        shiftTemplateRows(print,header-1,1,"lastRow","repeatFirstRow","repeatLastRow");
        def.put("sampleColumnStride",2).put("materialQuantityOffset",0)
                .put("lastSampleColumn",cols.get(last)).put("initialLastSampleColumn",cols.get(last));
        sheet.withObject("/custom").remove("templateInstance");
    }

    /** The authored source keeps the legacy layout as input for compiling old workbook coordinates. */
    public static void omitTemplateProjectNumber(ObjectMapper json,ObjectNode snapshot) {
        var sheet=sheet(snapshot);var def=(ObjectNode)definition(snapshot);
        var at=findField(sheet,"basic.projectNo");
        if(at==null||!value(sheet,at[0],0).equals("项目编号"))return;
        int removed=at[0], last=sheet.path("rowCount").asInt();
        var rows=new LinkedHashMap<Integer,Integer>();
        for(int r=0;r<last;r++)if(r!=removed)rows.put(r,r>removed?r-1:r);
        var columns=new LinkedHashMap<Integer,Integer>();
        for(int c=0;c<sheet.path("columnCount").asInt();c++)columns.put(c,c);
        for(var property:List.of("cellData","rowData")) {
            var moved=json.createObjectNode();
            sheet.path(property).fields().forEachRemaining(entry->{
                var row=rows.get(Integer.parseInt(entry.getKey()));
                if(row!=null)moved.set(""+row,entry.getValue());
            });
            sheet.set(property,moved);
        }
        for(var row:sheet.path("cellData"))for(var c:row)
            if(c instanceof ObjectNode cell&&cell.hasNonNull("f"))cell.put("f",formula(cell.path("f").asText(),rows,columns));
        var merges=json.createArrayNode();
        for(var merge:sheet.path("mergeData")) {
            int start=merge.path("startRow").asInt(),end=merge.path("endRow").asInt();
            if(start==removed&&end==removed)continue;
            var moved=(ObjectNode)merge;
            moved.put("startRow",start>removed?start-1:start).put("endRow",end>=removed?end-1:end);
            merges.add(moved);
        }
        sheet.set("mergeData",merges);sheet.put("rowCount",last-1);
        var fields=def.withObject("/fields");fields.remove("basic.projectNo");
        for(var field:fields)shiftTemplateRows((ObjectNode)field,removed,"row");
        for(var region:def.path("regions"))shiftTemplateRows((ObjectNode)region,removed,"startRow","endRow");
        shiftTemplateRows(def,removed,"formulaStartRow","formulaEndRow","formulaTotalRow","lastRow");
        if(sheet.at("/custom/print") instanceof ObjectNode print)
            shiftTemplateRows(print,removed,"lastRow","repeatFirstRow","repeatLastRow");
        if(sheet.path("freeze") instanceof ObjectNode freeze)shiftTemplateRows(freeze,removed,"ySplit","startRow");
    }

    private static void shiftTemplateRows(ObjectNode owner,int removed,String... keys) {
        shiftTemplateRows(owner,removed,-1,keys);
    }

    private static void shiftTemplateRows(ObjectNode owner,int after,int delta,String... keys) {
        for(var key:keys)if(owner.path(key).asInt(-1)>after)owner.put(key,owner.path(key).asInt()+delta);
    }
    public static String massFormula(int column,int first,int last,int materialColumn) {
        if(first>last)return "=SUM(0)";
        return "=SUM("+address(first,column)+":"+address(last,column)+")";
    }
    private static Map<Integer,Integer> index(SortedSet<Integer> source){var result=new LinkedHashMap<Integer,Integer>();int i=0;for(int n:source)result.put(n,i++);return result;}
    private static String formula(String source,Map<Integer,Integer> rows,Map<Integer,Integer> columns) {
        var parts=source.split("(?=\\\")|(?<=\\\")",-1);var out=new StringBuilder();boolean quoted=false;
        for(var part:parts) {if(part.equals("\"")){quoted=!quoted;out.append(part);}else out.append(quoted?part:formulaReferences(part,rows,columns));}
        return out.toString();
    }
    private static String formulaReferences(String source,Map<Integer,Integer> rows,Map<Integer,Integer> columns) {
        var p=Pattern.compile("(\\$?)([A-Z]{1,3})(\\$?)([1-9][0-9]*)(?::(\\$?)([A-Z]{1,3})(\\$?)([1-9][0-9]*))?");
        var result=new StringBuilder();var matcher=p.matcher(source);int offset=0;
        while(matcher.find()) {
            result.append(source,offset,matcher.start());
            int r=Integer.parseInt(matcher.group(4))-1,c=column(matcher.group(2));
            if(matcher.group(8)!=null) {
                int re=Integer.parseInt(matcher.group(8))-1,ce=column(matcher.group(6));
                var rr=rows.keySet().stream().filter(n->n>=r&&n<=re).toList();var cc=columns.keySet().stream().filter(n->n>=c&&n<=ce).toList();
                if(rr.isEmpty()||cc.isEmpty())result.append('0');else result.append(ref(rows.get(rr.getFirst()),columns.get(cc.getFirst()),matcher.group(1),matcher.group(3))).append(':').append(ref(rows.get(rr.getLast()),columns.get(cc.getLast()),matcher.group(5),matcher.group(7)));
            } else if(rows.containsKey(r)&&columns.containsKey(c))result.append(ref(rows.get(r),columns.get(c),matcher.group(1),matcher.group(3)));else result.append('0');
            offset=matcher.end();
        }
        return result.append(source.substring(offset)).toString();
    }
    private static String ref(int row,int col,String ac,String ar){var a=address(row,col);int i=0;while(i<a.length()&&Character.isLetter(a.charAt(i)))i++;return ac+a.substring(0,i)+ar+a.substring(i);}
    private static int column(String letters){int c=0;for(char x:letters.toCharArray())c=c*26+x-'A'+1;return c-1;}
    public static JsonNode metadata(ObjectMapper json,JsonNode snapshot) {
        var sheet=sheet(snapshot);var meta=json.createObjectNode().put("version",1);if(sheet==null)return meta;
        meta.set("custom",sheet.path("custom").deepCopy());
        var cellMetadata=meta.putObject("cells");
        sheet.path("cellData").fields().forEachRemaining(r->r.getValue().fields().forEachRemaining(c->{if(c.getValue().path("custom").has("lab"))cellMetadata.withObject("/"+r.getKey()).set(c.getKey(),c.getValue().path("custom").deepCopy());}));
        var columns=meta.putObject("columns");sheet.path("columnData").fields().forEachRemaining(c->{if(c.getValue().has("custom"))columns.set(c.getKey(),c.getValue().path("custom").deepCopy());});
        var identities=meta.putObject("groupLabels");String identityCode="sample.experimentNo";var identity=findField(sheet,identityCode);
        var sampleIdentity=findField(sheet,"sample.number");
        if(identity!=null&&value(sheet,identity[0],2).isBlank()&&sampleIdentity!=null&&!value(sheet,sampleIdentity[0],2).isBlank()){identity=sampleIdentity;identityCode="sample.number";}
        meta.put("groupIdentityFieldCode",identityCode);
        if(identity!=null){int identityRow=identity[0];columns.fieldNames().forEachRemaining(c->identities.put(c,value(sheet,identityRow,Integer.parseInt(c))));}
        var materials=meta.putObject("materialLabels");
        sheet.path("cellData").fields().forEachRemaining(r->{if(r.getValue().path("1").path("custom").path("lab").path("role").asText().equals("MATERIAL_CODE"))materials.put(r.getKey(),value(sheet,Integer.parseInt(r.getKey()),1));});
        return meta;
    }
    public static void restoreMetadata(ObjectMapper json,ObjectNode snapshot) {
        var sheets=(ObjectNode)snapshot.path("sheets");String metaId=null;ObjectNode target=null;
        for(var e:iterable(sheets.fields()))if(e.getValue().path("name").asText().equals(META_SHEET))metaId=e.getKey();else if(!e.getValue().path("name").asText().startsWith("_JSD"))if(target==null)target=(ObjectNode)e.getValue();
        if(metaId==null||target==null)return;
        var encoded=new StringBuilder();for(var row:sheets.path(metaId).path("cellData"))encoded.append(row.path("0").path("v").asText(""));
        try {
            var meta=json.readTree(encoded.toString());if(meta.path("version").asInt()!=1)throw invalid("实验文件定位信息版本不受支持");
            target.set("custom",meta.path("custom").deepCopy());
            // External Excel insertions update visible anchors, not embedded JSON coordinates.
            // Rebuild the generic instance from the relocated legacy metadata on next open.
            target.withObject("/custom").remove("templateInstance");
            var restoredRows=new HashMap<Integer,Integer>();var claimedRows=new HashSet<Integer>();var defs=definition(snapshot).path("fields");
            int max=target.path("rowCount").asInt(200);
            // Excel updates visible cells on insertion, but cannot update our hidden locator JSON.
            // Relocate label anchors first, then restore metadata through that mapping.
            for(var row:iterable(meta.path("cells").fields())) {
                int old=Integer.parseInt(row.getKey());var labelMeta=row.getValue().path("1").path("lab");
                String expected="";int labelColumn=1;boolean groupAnchor=false;
                if(labelMeta.path("role").asText().equals("LABEL"))expected=defs.path(labelMeta.path("fieldCode").asText()).path("label").asText();
                else if(labelMeta.path("role").asText().equals("MATERIAL_CODE"))expected=meta.path("materialLabels").path(row.getKey()).asText();
                else if(row.getValue().path("0").path("lab").path("role").asText().equals("GROUP")) {
                    groupAnchor=true;labelColumn=0;var gid=row.getValue().path("0").path("lab").path("groupId").asText();for(var region:definition(snapshot).path("regions"))if(region.path("id").asText().equals(gid))expected=region.path("label").asText();
                }
                if(expected.isBlank())for(var entry:iterable(row.getValue().fields())) {
                    var field=defs.path(entry.getValue().path("lab").path("fieldCode").asText());
                    if(field.path("scope").asText().equals("EXPERIMENT")&&!field.path("label").asText().isBlank()){expected=field.path("label").asText();labelColumn=Math.max(0,Integer.parseInt(entry.getKey())-1);break;}
                }
                if(expected.isBlank()){restoredRows.put(old,old);continue;}
                int found=-1;
                for(int r=0;r<max;r++)if(!claimedRows.contains(r)&&((groupAnchor?matchesRegionLabel(value(target,r,labelColumn),expected):normalized(value(target,r,labelColumn)).equals(normalized(expected)))||labelColumn==1&&value(target,r,1).isBlank()&&normalized(value(target,r,0)).equals(normalized(expected)))){found=r;break;}
                if(found>=0){restoredRows.put(old,found);claimedRows.add(found);}
            }
            // A supplemental row deliberately has no visible title. Restore
            // it only when its surrounding anchors moved by the same amount;
            // using a fabricated label would lose the original observations.
            for(var row:iterable(meta.path("cells").fields())) {
                int old=Integer.parseInt(row.getKey());if(restoredRows.containsKey(old))continue;
                var code=row.getValue().path("1").path("lab").path("fieldCode").asText();
                if(!defs.path(code).path("supplemental").asBoolean())continue;
                Integer before=null,after=null;
                for(int anchor:restoredRows.keySet()) {
                    if(anchor<old&&(before==null||anchor>before))before=anchor;
                    if(anchor>old&&(after==null||anchor<after))after=anchor;
                }
                if(before==null||after==null)continue;
                int leftDelta=restoredRows.get(before)-before,rightDelta=restoredRows.get(after)-after;
                int found=old+leftDelta;
                if(leftDelta!=rightDelta||found<0||found>=max||claimedRows.contains(found)||!value(target,found,1).isBlank())continue;
                boolean hasValue=false;for(var cell:target.path("cellData").path(""+found))if(LabValues.recorded(LabValues.text(cell.path("v"))))hasValue=true;
                if(hasValue){restoredRows.put(old,found);claimedRows.add(found);}
            }
            var identityCode=meta.path("groupIdentityFieldCode").asText("sample.experimentNo");
            var identity=defs.path(identityCode);int oldIdentity=identity.path("row").asInt(-1);
            // Compact exports retain current label metadata even though definition rows refer to the full form.
            for(var row:iterable(meta.path("cells").fields()))if(row.getValue().path("1").path("lab").path("fieldCode").asText().equals(identityCode))oldIdentity=Integer.parseInt(row.getKey());
            int identityRow=restoredRows.getOrDefault(oldIdentity,oldIdentity);var columnMap=new HashMap<Integer,Integer>();columnMap.put(0,0);columnMap.put(1,1);var claimedColumns=new HashSet<Integer>();
            for(var c:iterable(meta.path("columns").fields())) {
                int old=Integer.parseInt(c.getKey()),found=old;var label=meta.path("groupLabels").path(c.getKey()).asText();
                if(!label.isBlank()&&identityRow>=0){found=-1;for(int col=2;col<target.path("columnCount").asInt(50);col++)if(!claimedColumns.contains(col)&&value(target,identityRow,col).equals(label)){found=col;break;}}
                if(found>=0){columnMap.put(old,found);claimedColumns.add(found);target.withObject("/columnData/"+found).set("custom",c.getValue().deepCopy());}
            }
            for(var r:iterable(meta.path("cells").fields()))if(restoredRows.containsKey(Integer.parseInt(r.getKey())))for(var c:iterable(r.getValue().fields())) {
                int col=Integer.parseInt(c.getKey());var field=defs.path(c.getValue().path("lab").path("fieldCode").asText());
                if(field.path("scope").asText().equals("EXPERIMENT"))cell(target,restoredRows.get(Integer.parseInt(r.getKey())),col).set("custom",c.getValue().deepCopy());
                else if(columnMap.containsKey(col))cell(target,restoredRows.get(Integer.parseInt(r.getKey())),columnMap.get(col)).set("custom",c.getValue().deepCopy());
            }
            sheets.remove(metaId);var order=(ArrayNode)snapshot.path("sheetOrder");for(int i=order.size()-1;i>=0;i--)if(order.get(i).asText().equals(metaId))order.remove(i);
        }catch(Exception ex){throw invalid("实验文件定位信息损坏，请核对导入文件");}
    }
    public record Presentation(JsonNode snapshot,JsonNode locationMap) {}
    public static JsonNode blank(JsonNode source) {
        var copy=(ObjectNode)source.deepCopy();var sheet=sheet(copy);if(sheet==null)return copy;
        for(var row:sheet.path("cellData"))for(var c:row) {
            var role=c.path("custom").path("lab").path("role").asText();
            if(Set.of("VALUE","MATERIAL_CODE","MATERIAL_QTY","MATERIAL_DETAIL").contains(role)) {
                ((ObjectNode)c).remove(List.of("v","p"));
                if(c.path("custom").path("lab") instanceof ObjectNode metadata)metadata.remove("valueStatus");
            }
        }
        return copy;
    }
    private static ApiException invalid(String message){return new ApiException(ApiErrorCode.VALIDATION_ERROR,message);}
}
