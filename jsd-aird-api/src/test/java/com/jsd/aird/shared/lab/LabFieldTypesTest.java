package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog;
import com.jsd.aird.tpl.infrastructure.XlsxStructureParser;
import java.util.stream.Stream;
import java.util.stream.StreamSupport;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import static org.assertj.core.api.Assertions.*;

class LabFieldTypesTest {
    static Stream<String> codes() {
        return Stream.concat(Stream.of(UnifiedLabTemplateCatalog.TEST), UnifiedLabTemplateCodes.SPECIALIZED.keySet().stream());
    }

    @ParameterizedTest @MethodSource("codes")
    void consistentTypesAcrossAllFields(String code) throws Exception {
        var json=new ObjectMapper();
        String file=code.equals(UnifiedLabTemplateCatalog.TEST)?"test":code;
        var book=new XlsxStructureParser(json).parseInstance(getClass().getResourceAsStream("/templates/unified/"+file+".xlsx"));
        var pack=new UnifiedLabTemplateCatalog(json).compile(code,book).payload();
        var fields=pack.at("/schema/x-jsd-lab-template/fields");
        var model=pack.at("/schema/x-jsd-field-model/fields");
        assertThat(fields.size()).isGreaterThan(20);
        assertThat(model.size()).isEqualTo(fields.size());
        for(var f:fields) {
            String id=f.path("fieldCode").asText();
            String type=f.path("valueType").asText();
            if(id.equals("product.productionInspection"))assertThat(type).isEqualTo("string");
            var prop=StreamSupport.stream(model.spliterator(),false).filter(p->id.equals(p.path("fieldCode").asText())).findFirst().orElseThrow();
            var binding=StreamSupport.stream(pack.path("mapping").spliterator(),false).filter(p->id.equals(p.path("fieldCode").asText())).findFirst().orElseThrow();
            assertThat(prop.path("valueType").asText()).as(id).isEqualTo(type);
            assertThat(binding.path("valueType").asText()).as(id).isEqualToIgnoringCase(type.equals("string")?"TEXT":type);
            var input=switch(type) {
                case "number" -> "85，正常";
                case "integer" -> "3次";
                case "grade" -> id.startsWith("hardness.")?"2H":"4B";
                case "duration" -> "2h（保温）";
                case "date" -> "2026/12/15";
                case "string" -> "00123";
                default -> throw new AssertionError(id);
            };
            if(id.equals("formula.total"))input="85g";
            var parsed=LabValues.parse(json,json.valueToTree(input),f,"");
            assertThat(parsed.path("rawValue").asText()).isEqualTo(input);
            assertThat(parsed.path("parseStatus").asText()).as(id).isEqualTo(type.equals("string")?"TEXT":type.equals("grade")?"GRADE":"EXACT");
            if(type.equals("duration"))assertThat(parsed.path("value").asInt()).isEqualTo(7200);
            if(type.equals("integer"))assertThat(LabValues.parse(json,json.valueToTree(2.5),f,"").path("parseStatus").asText()).isEqualTo("CONFLICT");
        }
    }
}
