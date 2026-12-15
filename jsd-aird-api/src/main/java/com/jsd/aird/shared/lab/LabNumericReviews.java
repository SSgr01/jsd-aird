package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Reuse only a persisted decision on the same observation, never a client-supplied audit stamp. */
public final class LabNumericReviews {
    private final Map<String,JsonNode> prior=new HashMap<>();
    private final Map<String,JsonNode> requests=new HashMap<>();
    private final String actor;
    private final String time=Instant.now().toString();
    public LabNumericReviews(JsonNode saved, JsonNode changes, String actor) {
        this.actor=actor;
        if(saved!=null)for(var group:List.of("formulaItems","processSteps","testResults"))
            for(var item:saved.path(group))prior.put(item.path("itemId").asText(),item);
        if(changes!=null)for(var change:changes) {
            var id=change.path("itemId").asText();
            if(!prior.containsKey(id)||requests.put(id,change)!=null)throw invalid();
        }
    }
    public void validate() {if(!requests.isEmpty())throw invalid();}
    private static ApiException invalid() {
        return new ApiException(ApiErrorCode.VALIDATION_ERROR,"识别内容已变化或确认数值无效，请保存草稿后重新核对");
    }
    void apply(ObjectNode item,JsonNode field,String context) {
        var status=item.path("parseStatus").asText();
        boolean qty="ACTUAL_QTY".equals(field.path("semantic").asText());
        if(!qty && (!field.path("resultKind").asText().matches("NUMBER|MIXED") ||
                !(status.equals("EXACT") && item.path("value").isNumber() || status.equals("MULTIPLE"))))return;
        if(qty && !item.path("valueStatus").asText().equals("RECORDED"))return;
        var id=item.path("itemId").asText();
        var old=prior.get(id);
        var change=requests.remove(id);
        var unit=qty?"g":item.path("unit").asText();
        item.put("recognitionContext",context).put("reviewUnit",unit);
        if(old==null || !old.path("rawValue").equals(item.path("rawValue"))
                || !context.equals(old.path("recognitionContext").asText()) || !unit.equals(old.path("reviewUnit").asText())) {
            if(change!=null)throw invalid();
            return;
        }
        var review=old.path("numericReview");
        if(change!=null) {
            String input=change.path("value").asText();
            if(!input.matches("[+-]?(?:\\d{1,24}(?:\\.\\d{0,16})?|\\.\\d{1,16})(?:[eE][+-]?\\d{1,2})?"))throw invalid();
            var value=new BigDecimal(input);
            if(qty && value.signum()<0 || field.path("valueType").asText().equals("integer") && value.stripTrailingZeros().scale()>0)throw invalid();
            review=item.putObject("numericReview").put("value",value).put("unit",unit).put("confirmedBy",actor).put("confirmedAt",time);
        } else if(review.isObject())item.set("numericReview",review.deepCopy());
        else return;
        item.set("value",review.path("value"));
        item.put("unit",unit).put("parseStatus","EXACT").put("reviewRequired",false).put("trainingEligible",true);
    }
}
