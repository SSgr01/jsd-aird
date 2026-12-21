package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import static org.assertj.core.api.Assertions.*;

class LabNumericReviewTest {
    private final ObjectMapper json=new ObjectMapper();
    private final ObjectNode field=json.createObjectNode().put("resultKind","NUMBER").put("label","pH值");

    @ParameterizedTest
    @CsvSource({"85℃（未达到）,℃","85℃，作废,℃","85℃（未测）,℃",
        "85℃（不确定）,℃","50g（正常）,%","温度85%（正常）,℃","85℃，约,℃"})
    void uncertainReadingsCannotBecomeExact(String text,String unit) {
        var p=LabValues.parse(json,json.valueToTree(text),field.put("unit",unit),"");
        assertThat(p.path("parseStatus").asText()).isNotEqualTo("EXACT");
        assertThat(p.path("rawValue").asText()).isEqualTo(text);
    }

    @Test void groupedNumbersAreNotTwoMeasurements() {
        var raw=json.valueToTree("1,500cps，透明");
        var p=LabValues.parse(json,raw,field.put("unit","cP"),"");
        assertThat(p.path("value").intValue()).isEqualTo(1500);
        assertThat(p.path("rawValue")).isEqualTo(raw);
        assertThat(p.path("candidates").isMissingNode()).isTrue();
    }

    @Test void staleDuplicateAndNegativeConfirmationsAreRejected() {
        field.put("unit","g").put("semantic","ACTUAL_QTY");
        var original=LabValues.parse(json,json.valueToTree("50g（补加）"),field,"").put("itemId","A");
        new LabNumericReviews(null,null,"").apply(original,field,"M1");
        var saved=json.createObjectNode();
        saved.putArray("formulaItems").add(original);
        var changes=json.createArrayNode();
        var req=changes.addObject().put("itemId","A").put("value","-5");
        assertThatThrownBy(()->new LabNumericReviews(saved,changes,"u").apply(original.deepCopy(),field,"M1"))
                .isInstanceOf(com.jsd.aird.shared.error.ApiException.class);
        req.put("value","55");
        assertThatThrownBy(()->new LabNumericReviews(saved,changes,"u").apply(original.deepCopy().put("rawValue","51g"),field,"M1"))
                .isInstanceOf(com.jsd.aird.shared.error.ApiException.class);
        changes.add(req.deepCopy());
        assertThatThrownBy(()->new LabNumericReviews(saved,changes,"u"))
                .isInstanceOf(com.jsd.aird.shared.error.ApiException.class);
    }

    @ParameterizedTest
    @CsvSource({
        "85℃，反应正常,℃,85,℃,反应正常",
        "温度85℃，正常,℃,85,℃,正常",
        "50%（略有偏差）,%,50,%,略有偏差",
        "1500cps，透明,cP,1500,cP,透明",
        "35μS/cm，正常,μS/cm,35,μS/cm,正常",
        "12μm，正常,μm,12,μm,正常",
        "2h（保温）,h,7200,s,保温",
        "pH 7.5，正常,'',7.5,'',正常"
    })
    void exact(String raw,String expected,double number,String unit,String note) {
        var parsed=LabValues.parse(json,json.valueToTree(raw),field.put("unit",expected),"");
        assertThat(parsed.path("rawValue").asText()).isEqualTo(raw);
        assertThat(parsed.path("parseStatus").asText()).isEqualTo("EXACT");
        assertThat(parsed.path("value").doubleValue()).isEqualTo(number);
        assertThat(parsed.path("unit").asText()).isEqualTo(unit);
        assertThat(parsed.path("observationNote").asText()).isEqualTo(note);
    }

    @ParameterizedTest
    @CsvSource({"约85℃,ESTIMATED","80~90℃,RANGE","油温85℃，料温75℃,MULTIPLE","≥95℃,LIMIT","未测,EMPTY","透明、无沉淀,TEXT_ONLY"})
    void nonMeasurements(String input,String status) {
        var p=LabValues.parse(json,json.valueToTree(input),field.put("unit","℃"),"");
        assertThat(p.path("parseStatus").asText()).isEqualTo(status);
        if(status.equals("MULTIPLE"))assertThat(p.path("candidates")).hasSize(2);
    }

    @ParameterizedTest
    @CsvSource({"9-10μm,μm,9,10", "1.03-1.35%,%,1.03,1.35", "9 μm–10 μm,μm,9,10",
            "-10--5℃,℃,-10,-5"})
    void retainsMeasurementBounds(String raw, String unit, String lower, String upper) {
        var parsed = LabValues.parse(json, json.valueToTree(raw), field.put("domain", "TEST").put("unit", unit), "");
        assertThat(parsed.path("rawValue").asText()).isEqualTo(raw);
        assertThat(parsed.path("parseStatus").asText()).isEqualTo("RANGE");
        assertThat(parsed.path("unit").asText()).isEqualTo(unit);
        assertThat(parsed.at("/range/lower").decimalValue()).isEqualByComparingTo(lower);
        assertThat(parsed.at("/range/upper").decimalValue()).isEqualByComparingTo(upper);
        assertThat(parsed.path("trainingEligible").asBoolean()).isFalse();
    }

    @ParameterizedTest
    @CsvSource({"10-9μm,CONFLICT", "9mm-10μm,CONFLICT", "9-10μm / 11-12μm,MULTIPLE"})
    void flagsInvalidOrMultipleRanges(String raw, String status) {
        var parsed = LabValues.parse(json, json.valueToTree(raw), field.put("domain", "TEST").put("unit", "μm"), "");
        assertThat(parsed.path("parseStatus").asText()).isEqualTo(status);
        assertThat(parsed.path("reviewRequired").asBoolean()).isTrue();
        assertThat(parsed.has("range")).isFalse();
    }

    @Test void confirmationIsBoundToOriginalMaterialAndReading() {
        field.put("unit","g").put("semantic","ACTUAL_QTY");
        var original=LabValues.parse(json,json.valueToTree("50g（补加）"),field,"").put("itemId","A");
        new LabNumericReviews(null,null,"").apply(original,field,"M1");
        assertThat(original.path("candidateValue").intValue()).isEqualTo(50);
        var saved=json.createObjectNode();
        saved.putArray("formulaItems").add(original);
        var requests=json.createArrayNode();
        requests.addObject().put("itemId","A").put("value","55");
        var reviews=new LabNumericReviews(saved,requests,"tester");
        var corrected=original.deepCopy();
        reviews.apply(corrected,field,"M1");
        reviews.validate();
        assertThat(corrected.path("value").intValue()).isEqualTo(55);
        assertThat(corrected.at("/numericReview/confirmedBy").asText()).isEqualTo("tester");
        saved.putArray("formulaItems").add(corrected);
        var persisted=new LabNumericReviews(saved,null,"");
        var updated=original.deepCopy().put("rawValue","51g（补加）");
        persisted.apply(updated,field,"M1");
        assertThat(updated.has("numericReview")).isFalse();
        persisted.apply(original,field,"M2");
        assertThat(original.has("numericReview")).isFalse();
        persisted.apply(original,field,"M1");
        assertThat(original.path("value").intValue()).isEqualTo(55);
    }

    @Test void recommendNumericButProtectIdentifiers() {
        var sheet=json.createObjectNode();
        var row=sheet.putObject("cellData").putObject("4");
        row.putObject("3").put("v",23);
        row.putObject("4").put("v",45);
        for(var label:java.util.List.of("批号","固含量（%）","转速（rpm）","自定义指标")) {
            var f=json.createObjectNode().put("label",label).put("resultKind","TEXT");
            LabObservations.recommend(f,sheet,4,3);
            assertThat(f.path("resultKind").asText()).isEqualTo(label.equals("批号")?"TEXT":"NUMBER");
        }
    }
}
