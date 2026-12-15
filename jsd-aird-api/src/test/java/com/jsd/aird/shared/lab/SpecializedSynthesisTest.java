package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.shared.office.SnapshotWorkbookExporter;
import com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog;
import com.jsd.aird.tpl.infrastructure.XlsxStructureParser;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import static org.assertj.core.api.Assertions.*;

class SpecializedSynthesisTest {
    private static final String[] INSPECTIONS={"通过","未通过","待复检","1","合格（需留样）","是","未送检","复检后通过"};
    static java.util.stream.Stream<String> codes(){return UnifiedLabTemplateCodes.SPECIALIZED.keySet().stream();}
    private final ObjectMapper json = new ObjectMapper();
    private final XlsxStructureParser parser = new XlsxStructureParser(json);
    private final SnapshotWorkbookExporter exporter = new SnapshotWorkbookExporter(json);
    private java.io.InputStream source(String code) throws Exception {
        return java.nio.file.Files.newInputStream(java.nio.file.Path.of("src/main/resources/templates/unified/"+code+".xlsx"));
    }

    @ParameterizedTest @MethodSource("codes")
    void explicitUnitsAndLegacyHeadings(String code)throws Exception {
        var baseline=new UnifiedLabTemplateCatalog(json).compile(code,parser.parseInstance(source(code))).payload().path("snapshot");
        var legacy=parser.parseInstance(source(code)).snapshot();
        var sheet=(com.fasterxml.jackson.databind.node.ObjectNode)legacy.path("sheets").elements().next();
        for(var f:LabWorkbook.definition(baseline).path("fields")){
            var title=f.path("label").asText();
            String name=title.split("[（(]")[0];
            String unit=switch(name){
                case "转化率","收率","纯度","含水率" -> "%";
                case "电导率" -> "μS/cm";
                case "刮板细度" -> "μm";
                case "粒径" -> "";
                default -> null;
            };
            if(unit==null)continue;
            assertThat(f.path("unit").asText()).as(title).isEqualTo(unit);
            if(name.equals("粒径")) {
                for(String u:java.util.List.of("nm","μm")){
                    var p=LabValues.parse(json,json.valueToTree("15"+u+"，正常"),f,"");
                    assertThat(p.path("unit").asText()).isEqualTo(u);
                    assertThat(p.path("parseStatus").asText()).isEqualTo("EXACT");
                }
            }
            var header=LabWorkbook.cell(sheet,f.path("row").asInt(),1);
            header.remove("p");
            header.put("v",name);
        }
        var rebound=LabWorkbook.prepare(json,legacy,baseline,code);
        assertThat(LabWorkbook.extract(json,rebound,json.createObjectNode(),code).at("/templateInstance/issues")).isEmpty();
    }
    @ParameterizedTest @MethodSource("codes")
    void workflow(String code)throws Exception {
        var catalog=new UnifiedLabTemplateCatalog(json);
        var pack=catalog.compile(code,parser.parseInstance(source(code))).payload();
        var baseline=pack.path("snapshot");
        assertThat(pack.at("/contract/importContractVersion").asInt()).isEqualTo(9);
        var blank=exporter.conversionBlank(baseline,code);
        assertThat(exporter.conversionBlank(baseline,code)).isEqualTo(blank);
        var original=LabWorkbook.prepare(json,parser.parseInstance(source(code)).snapshot(),baseline,code);
        assertThat(LabWorkbook.extract(json,original,json.createObjectNode(),code).at("/templateInstance/issues").size()).isZero();
        int noteRow=LabWorkbook.definition(original).at("/fields/notes.text/row").asInt();
        LabWorkbook.cell(LabWorkbook.sheet(original),noteRow,3).put("v","样品备注");
        var notes=LabWorkbook.extract(json,original,json.createObjectNode(),code);
        assertThat(notes.at("/dynamicValues/columnNotes/D"+(noteRow+1)).asText()).isEqualTo("样品备注");
        assertThat(notes.at("/templateInstance/issues").toString()).contains("分列备注");
        for(String other:UnifiedLabTemplateCodes.SPECIALIZED.keySet())if(!other.equals(code)){
            var wrong=parser.parseInstance(source(other)).snapshot();
            assertThatThrownBy(()->LabWorkbook.prepare(json,wrong,baseline,code)).as("%s vs %s",code,other).hasMessageContaining("模板");
        }
        for(int count:new int[]{1,6,8})try(var book=new XSSFWorkbook(new ByteArrayInputStream(blank))) {
            assertThat(book.getNumberOfSheets()).isEqualTo(1);
            var sheet=book.getSheetAt(0);
            assertThat(sheet.getDataValidations().getFirst().getRegions().getCellRangeAddress(0).formatAsString()).isEqualTo("D11:I23");
            assertThat(sheet.getRow(23).getCell(3).getCellFormula()).contains("D11:D23");
            var fields=LabWorkbook.definition(baseline).path("fields");
            int lines=count==8?16:2;
            if(lines>13) sheet.shiftRows(23,sheet.getLastRowNum(),3);
            for(int j=0;j<lines;j++) {
                var row=sheet.getRow(10+j);
                if(row==null)row=sheet.createRow(10+j);
                row.createCell(1).setCellValue("M"+j);
                row.createCell(2).setCellValue("Material"+j);
                for(int i=0;i<count;i++) row.createCell(i+3).setCellValue(i+j+1);
            }
            for(var f:fields)if(f.path("scope").asText().equals("SAMPLE")&&!f.path("fieldCode").asText().equals("formula.total")){
                int r=f.path("row").asInt();
                var row=sheet.getRow(r+(lines>13&&r>=23?3:0));
                for(int i=0;i<count;i++) {
                    var input=row.createCell(i+3);
                    if("product.productionInspection".equals(f.path("fieldCode").asText()))input.setCellValue(INSPECTIONS[i]);
                    else input.setCellValue((r+1)*10+i);
                }
            }
            var buffer=new ByteArrayOutputStream();
            book.write(buffer);
            var snapshot=LabWorkbook.prepare(json,parser.parseInstance(new ByteArrayInputStream(buffer.toByteArray())).snapshot(),baseline,code);
            var model=LabWorkbook.extract(json,snapshot,json.createObjectNode(),code);
            assertThat(model.at("/templateInstance/issues").toString()).isEqualTo("[]");
            assertThat(model.path("sampleGroups").size()).isEqualTo(count);
            assertThat(model.path("formulaItems").size()).isEqualTo(lines*count);
            for(int i=0;i<count;i++){
                var group=model.path("sampleGroups").get(i);
                assertThat(group.path("calculatedTotal").asInt()).isEqualTo(lines*(i+1)+lines*(lines-1)/2);
                for(var f:fields)if(f.path("scope").asText().equals("SAMPLE")&&!f.path("fieldCode").asText().equals("formula.total")){
                    boolean found=false;
                    for(var item:model.path(f.path("domain").asText().equals("TEST")?"testResults":"processSteps"))
                        if(item.path("sampleKey").equals(group.path("sampleKey"))&&item.path("fieldCode").equals(f.path("fieldCode"))) {
                            found=true;
                            if("product.productionInspection".equals(f.path("fieldCode").asText())) {
                                assertThat(item.path("value").isTextual()).isTrue();
                                assertThat(item.path("value").textValue()).isEqualTo(INSPECTIONS[i]);
                                assertThat(item.path("parseStatus").asText()).isEqualTo("TEXT");
                            } else assertThat(item.path("rawValue").asDouble()).as(item.toString()).isEqualTo((f.path("row").asInt()+1)*10+i);
                        }
                    assertThat(found).as(f.toString()).isTrue();
                }
            }
            var result=LabWorkbook.present(json,snapshot);
            var restored=LabWorkbook.prepare(json,parser.parseInstance(new ByteArrayInputStream(exporter.exportForImport(result.snapshot()).content())).snapshot(),baseline,code);
            var after=LabWorkbook.extract(json,restored,json.createObjectNode(),code);
            assertThat(after.path("sampleGroups")).isEqualTo(model.path("sampleGroups"));
            if(code.equals(UnifiedLabTemplateCodes.SMALL_MOLECULE)) {
                var inspections=new java.util.ArrayList<String>();
                for(var item:after.path("testResults"))if("product.productionInspection".equals(item.path("fieldCode").asText()))
                    inspections.add(item.path("value").textValue());
                assertThat(inspections).containsExactly(java.util.Arrays.copyOf(INSPECTIONS,count));
            }
        }
    }
}
