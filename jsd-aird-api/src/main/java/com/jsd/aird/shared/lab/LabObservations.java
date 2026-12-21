package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.text.Normalizer;
import java.util.regex.Pattern;

/** A number is usable only when its context identifies a single measurement. */
final class LabObservations {
    private LabObservations() {}
    private static final String NUMBER = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?";
    private static final Pattern TOKEN = Pattern.compile(NUMBER);
    private static final Pattern GROUPED = Pattern.compile("(?i)^[+-]?[1-9]\\d{0,2}(?:,\\d{3})+(?:\\.\\d+)?(?=\\s*(?:cps?|mPa[·.]s|rpm|ppm|nm|μm)(?:$|[\\s,;(。]))");
    private static final Pattern UNIT = Pattern.compile("(?i)^(?:m[jw]/cm2|[jw]/cm2|[μu]S/cm|mN/m|g/ml|m?Pa[·.]s|°C|℃|%RH|%|°|cps?|GU|KU|rpm|ppm|mpa|nm|[μu]m|mm|cm|min|小时|分钟|秒|次|mg|kg|ml|g|s|h|V|Ω)(?![a-zA-Z/])");
    private static final Pattern RANGE = Pattern.compile("^(" + NUMBER + ")\\s*([^\\d+~—–至,;()\\s-]*)"
            + "\\s*[-~—–至]\\s*(" + NUMBER + ")\\s*([^\\d+~—–至,;()\\s-]*)$");
    private static final Pattern LIMIT = Pattern.compile("(?:>=|<=|≥|≤|>|<|不低于|不高于|大于|小于|至少|至多)$");
    private static final Pattern APPROX = Pattern.compile("约|大概|大致|估[计算]|左右|接近|近似|≈|上下|大约|~|±|不确定");
    private static final Pattern EXCLUDED = Pattern.compile("编号|批号|编码|型号|牌号|名称|备注|说明|描述|日期|等级|硬度|附着力|实验内容|样品号|配方号");
    static String normalize(String text) {
        return Normalizer.normalize(text, Normalizer.Form.NFKC).replace('µ','μ').strip();
    }
    static boolean unitLabel(String text) {
        return UNIT.matcher(normalize(text)).matches();
    }
    static void recommend(ObjectNode field, JsonNode sheet, int row, int first) {
        var label=field.path("label").asText();
        if(EXCLUDED.matcher(label).find() || field.path("supplemental").asBoolean()) return;
        var match=Pattern.compile("[(（]([^()（）]+)[）)]$").matcher(label.strip());
        if(field.path("unit").asText().isBlank() && match.find() && unitLabel(match.group(1)))field.put("unit",match.group(1).strip());
        var known=!field.path("unit").asText().isBlank() || label.matches("(?i).*\\bph值?.*|.*(?:温度|固含|转速|转化率|黏度|粘度|粒径|保温时间).*");
        int measured=0, filled=0;
        var cells=sheet.path("cellData").path(""+row).fields();
        while(cells.hasNext()) {
            var entry=cells.next();
            if(Integer.parseInt(entry.getKey())<first) continue;
            var value=normalize(entry.getValue().path("v").asText(""));
            if(!LabValues.recorded(value)) continue;
            filled++;
            if(value.matches(NUMBER) && !value.matches("0\\d+")) measured++;
        }
        if(known || (measured>=2 && measured==filled))
            field.put("resultKind","NUMBER").put("valueType","number");
    }

    static boolean parse(ObjectMapper json, ObjectNode out, JsonNode field, String text, boolean material) {
        if(text.length()>4096)return false;
        var grouped=GROUPED.matcher(text);
        if(!material && grouped.find())text=grouped.group().replace(",","")+text.substring(grouped.end());
        boolean testMeasurement = !material && "TEST".equals(field.path("domain").asText())
                && "NUMBER".equals(field.path("resultKind").asText());
        var bounds = RANGE.matcher(text);
        if (testMeasurement && bounds.matches()) {
            String lowerUnit = bounds.group(2), upperUnit = bounds.group(4);
            var lower = LabValues.scalar(json, json.getNodeFactory().textNode(bounds.group(1)
                    + (lowerUnit.isEmpty() ? upperUnit : lowerUnit)), field, "");
            var upper = LabValues.scalar(json, json.getNodeFactory().textNode(bounds.group(3)
                    + (upperUnit.isEmpty() ? lowerUnit : upperUnit)), field, "");
            out.set("value", out.path("rawValue"));
            out.put("trainingEligible", false);
            if ((!lowerUnit.isEmpty() && !upperUnit.isEmpty()
                    && !LabValues.canonicalUnit(lowerUnit).equals(LabValues.canonicalUnit(upperUnit)))
                    || !lower.path("value").isNumber() || !upper.path("value").isNumber()
                    || !"EXACT".equals(lower.path("parseStatus").asText())
                    || !"EXACT".equals(upper.path("parseStatus").asText())
                    || lower.path("value").decimalValue().compareTo(upper.path("value").decimalValue()) > 0) {
                out.put("parseStatus", "CONFLICT").put("reviewRequired", true);
            } else {
                out.put("parseStatus", "RANGE").put("unit", lower.path("unit").asText())
                        .put("rawUnit", lowerUnit.isEmpty() ? upperUnit : lowerUnit);
                var range = out.putObject("range");
                range.set("lower", lower.path("value"));
                range.set("upper", upper.path("value"));
            }
            return true;
        }
        var tokens=TOKEN.matcher(text);
        if(!tokens.find()) return false;
        int start=tokens.start(), end=tokens.end();
        var number=tokens.group();
        String prefix=text.substring(0,start).strip(), rest=text.substring(end).strip();
        var unitMatcher=UNIT.matcher(rest);
        String unit=unitMatcher.find()?unitMatcher.group():"";
        String suffix=rest.substring(unit.length()).strip();
        var expected=field.path("unit").asText();
        if(tokens.find()) {
            var between=text.substring(end,tokens.start()).strip();
            var range=between.matches("(?:[^\\d,;]*?)(?:~|至|—|–|-)") ||
                    (tokens.group().startsWith("-") && (between.isBlank() || unitLabel(between)));
            out.put("value",text).put("trainingEligible",false);
            var candidates=out.putArray("candidates");
            var all=TOKEN.matcher(text);
            while(all.find() && candidates.size()<32) {
                var tail=UNIT.matcher(text.substring(all.end()).strip());
                String part=all.group();
                if(range && candidates.size()==1 && part.startsWith("-") && !between.endsWith("~") && !between.endsWith("至") && !between.endsWith("-"))part=part.substring(1);
                candidates.addObject().put("value",part).put("unit",tail.find()?tail.group():"").put("offset",all.start());
            }
            if (range && candidates.size() == 2 && !material && !testMeasurement) out.put("parseStatus", "RANGE");
            else out.put("parseStatus",material?"CONFLICT":"MULTIPLE").put("reviewRequired",true);
            return true;
        }
        var approx=APPROX.matcher(text).find();
        var inequality=LIMIT.matcher(prefix);
        String op="";
        if(inequality.find()) {
            op=switch(inequality.group()) {
                case ">=","不低于","至少" -> "≥";
                case "<=","不高于","至多" -> "≤";
                case "大于" -> ">";
                case "小于" -> "<";
                default -> inequality.group();
            };
            prefix=prefix.substring(0,inequality.start()).strip();
        }
        if(suffix.equals("以上")||suffix.equals("以下")) op=suffix.equals("以上")?"≥":"≤";
        if(approx) prefix=APPROX.matcher(prefix).replaceAll("").strip();
        prefix=prefix.replaceFirst("[:=]\\s*$","").strip();
        if(!prefix.isEmpty() && !prefix.equalsIgnoreCase(field.path("label").asText().replaceFirst("[（(].*$","").strip())
                && !(prefix.equals("温度")&&LabValues.canonicalUnit(expected).equals("℃"))
                && !(prefix.equalsIgnoreCase("pH")&&expected.isEmpty()&&field.path("label").asText().toLowerCase(java.util.Locale.ROOT).contains("ph"))
                && !(material && prefix.equals("补加"))) return false;
        if(!suffix.isEmpty() && !suffix.matches("(?s)^[,;、(。\\s].*|左右|以上|以下|上下")) return false;
        if(!unit.isEmpty() && expected.isEmpty() && !field.path("allowedUnits").isArray())return false;
        // Delegate unit compatibility and scaling to the same strict scalar parser.
        var parsed=LabValues.scalar(json, json.getNodeFactory().textNode(op+number+unit),field,"");
        if(!parsed.path("value").isNumber() || "CONFLICT".equals(parsed.path("parseStatus").asText())) return false;
        if(material && (approx || !op.isEmpty())) return false;
        var note=suffix.replaceFirst("^[,;、(。\\s]+","").replaceFirst("[)]$","").strip();
        if(!note.isBlank())out.put("observationNote",note);
        if(material) {
            out.put("value",text).put("parseStatus","CONFLICT").put("reviewRequired",true)
                    .put("trainingEligible",false).put("rawUnit",unit).put("unit","g");
            out.set("candidateValue",parsed.path("value"));
            return true;
        }
        if(note.matches("(?s).*(?:无效|未测|异常值|作废|错误|不准|待测|估测|待确认|未达到|未达标|目标值|参考值|以上|以下|超出|不可信).*") && op.isEmpty())return false;
        for(var name:java.util.List.of("value","unit","rawUnit","parseStatus","operator"))
            if(parsed.has(name))out.set(name,parsed.path(name));
        if(approx && op.isEmpty())out.put("parseStatus","ESTIMATED");
        if(!"EXACT".equals(out.path("parseStatus").asText()))out.put("trainingEligible",false);
        return true;
    }
}
