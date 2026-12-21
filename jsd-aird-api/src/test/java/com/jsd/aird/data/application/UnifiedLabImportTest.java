package com.jsd.aird.data.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.ops.application.port.FileObjectRepository;
import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.ops.application.port.TemplateOfficeNormalizationFacade;
import com.jsd.aird.shared.lab.LabWorkbook;
import com.jsd.aird.shared.office.SnapshotWorkbookExporter;
import com.jsd.aird.tpl.application.StandardFieldService;
import com.jsd.aird.tpl.application.TemplateDataImportFacadeImpl;
import com.jsd.aird.tpl.application.UnifiedLabTemplateCatalog;
import com.jsd.aird.tpl.application.port.TemplateRepository;
import com.jsd.aird.tpl.api.TemplateFormat;
import com.jsd.aird.tpl.infrastructure.GenericTabularStructureParser;
import com.jsd.aird.tpl.infrastructure.XlsxStructureParser;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import java.io.ByteArrayInputStream;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.AdditionalMatchers.aryEq;
import static org.mockito.Mockito.*;

class UnifiedLabImportTest {
    @Test void upgradesAnOldFirstSheetDraftWithoutCopyingItsLocalObservationsToTheSecondSheet() throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);
        var pack=new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST,
                parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var source=pack.path("snapshot").deepCopy();var first=LabWorkbook.sheet(source);
        var second=first.deepCopy();second.put("id","sheet-2").put("name","Second sheet");
        ((com.fasterxml.jackson.databind.node.ObjectNode)source.path("sheets")).set("sheet-2",second);
        ((com.fasterxml.jackson.databind.node.ArrayNode)source.path("sheetOrder")).add("sheet-2");
        int localRow=LabWorkbook.findField(first,"resin.composition")[0];
        for(var sheet:List.of(first,second)) {
            boolean initial=sheet==first;var code=initial?"LOCAL_FIRST":"LOCAL_SECOND";var label=initial?"First only":"Second only";
            sheet.withObject("/custom/"+LabWorkbook.DEFINITION+"/fields").putObject(code)
                    .put("fieldCode",code).put("label",label).put("groupId","resin").put("scope","SAMPLE")
                    .put("domain","TEST").put("semantic","VALUE").put("resultKind","TEXT").put("local",true).put("confirmed",true);
            LabWorkbook.cell(sheet,localRow,1).put("v",label).withObject("/custom/lab").put("role","LABEL").put("fieldCode",code);
            LabWorkbook.cell(sheet,localRow,2).put("v",initial?99:22);
        }
        var prepared=LabWorkbook.prepare(json,source,pack.path("snapshot"),"draft");
        var complete=com.jsd.aird.shared.excel.WorkbookStructure.seed(json,prepared,pack.path("schema"),pack.path("mapping"),"draft");
        var old=com.jsd.aird.shared.lab.LabWorkbookSheets.localInstance(json,complete,first.path("id").asText());
        com.jsd.aird.shared.excel.WorkbookStructure.attach(prepared,old);
        var org=UUID.randomUUID();var version=UUID.randomUUID();var repository=mock(TemplateRepository.class);
        var workspace=mock(TemplateRepository.TemplateWorkspace.class);
        when(workspace.versionId()).thenReturn(version);
        when(repository.findWorkspace(org,version)).thenReturn(Optional.of(workspace));
        when(workspace.schema()).thenReturn(pack.path("schema"));when(workspace.mapping()).thenReturn(pack.path("mapping"));
        when(workspace.inlineSnapshot()).thenReturn(pack.path("snapshot"));when(workspace.templateCode()).thenReturn(UnifiedLabTemplateCatalog.TEST);
        var review=new TemplateDataImportFacadeImpl(repository,null,null,new GenericTabularStructureParser(),null,
                new SnapshotWorkbookExporter(json),json).prepareWorkbookReview(org,version,prepared,old);
        var upgraded=review.definition().schema().path("x-jsd-workbook-instance");
        var secondLocal=com.jsd.aird.shared.lab.LabWorkbookSheets.localInstance(json,upgraded,"sheet-2");
        assertThat(secondLocal.path("model").path("fields").findValuesAsText("fieldCode")).contains("LOCAL_SECOND").doesNotContain("LOCAL_FIRST");
        assertThat(secondLocal.path("mapping")).allSatisfy(binding->assertThat(binding.path("locator").path("sheetId").asText()).isEqualTo("sheet-2"));
        int requiredPerSheet=(int)java.util.stream.StreamSupport.stream(pack.path("mapping").spliterator(),false).filter(f->f.path("required").asBoolean()).count();
        assertThat(review.definition().fields().stream().filter(com.jsd.aird.tpl.api.TemplateDataImportFacade.FieldDefinition::required)).hasSize(requiredPerSheet*2);
    }
    @Test void importsAndReopensEverySheetWithoutJoiningRepeatedExperimentNumbers() throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);var exporter=new SnapshotWorkbookExporter(json);
        var pack=new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST,
                parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var source=pack.path("snapshot").deepCopy();var first=LabWorkbook.sheet(source);
        LabWorkbook.cell(first,0,1).put("v","First experiment");LabWorkbook.cell(first,1,1).put("v","First author");
        LabWorkbook.cell(first,1,3).put("v","2026-09-01");
        int identity=LabWorkbook.findField(first,"sample.experimentNo")[0];
        int material=LabWorkbook.definition(source).path("formulaStartRow").asInt();
        LabWorkbook.cell(first,identity,2).put("v","SAME-NUMBER");
        LabWorkbook.cell(first,material,1).put("v","MATERIAL-A");LabWorkbook.cell(first,material,2).put("v",40);
        LabWorkbook.cell(first,material+1,1).put("v","MATERIAL-A");LabWorkbook.cell(first,material+1,2).put("v",60);
        var second=first.deepCopy();second.put("id","sheet-2").put("name","Second sheet");
        LabWorkbook.cell(second,0,1).put("v","Second experiment");LabWorkbook.cell(second,1,1).put("v","Second author");
        LabWorkbook.cell(second,1,3).put("v","2026-10-02");
        LabWorkbook.cell(second,material,2).put("v",15);LabWorkbook.cell(second,material+1,2).put("v",25);
        ((com.fasterxml.jackson.databind.node.ObjectNode)source.path("sheets")).set("sheet-2",second);
        ((com.fasterxml.jackson.databind.node.ArrayNode)source.path("sheetOrder")).add("sheet-2");
        var bytes=exporter.export(source,json.createArrayNode(),json.createObjectNode(),null).content();
        var org=UUID.randomUUID();var version=UUID.randomUUID();var fileId=UUID.randomUUID();
        var repository=mock(TemplateRepository.class);var files=mock(FileObjectRepository.class);var storage=mock(ObjectStorage.class);
        var workspace=mock(TemplateRepository.TemplateWorkspace.class);
        when(workspace.versionId()).thenReturn(version);
        when(repository.findWorkspace(org,version)).thenReturn(Optional.of(workspace));
        when(workspace.schema()).thenReturn(pack.path("schema"));when(workspace.mapping()).thenReturn(pack.path("mapping"));
        when(workspace.inlineSnapshot()).thenReturn(pack.path("snapshot"));when(workspace.templateCode()).thenReturn(UnifiedLabTemplateCatalog.TEST);
        when(files.find(org,fileId)).thenReturn(Optional.of(new FileObjectRepository.FileObject(fileId,org,"fixture","two-sheets.xlsx","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",bytes.length,"hash","ACTIVE")));
        when(storage.get("fixture")).thenAnswer(call->new ObjectStorage.StoredObject(new ByteArrayInputStream(bytes),bytes.length,"application/octet-stream"));
        var facade=new TemplateDataImportFacadeImpl(repository,files,storage,new GenericTabularStructureParser(),mock(StandardFieldService.class),exporter,json,parser);
        var execution=facade.prepareImport(org,version,fileId);
        assertThat(execution.parsed().sheets()).hasSize(2);
        var displayed=com.jsd.aird.shared.excel.WorkbookStructure.instance(execution.preparedSnapshot());
        assertThat(displayed.path("labMultiSheet").asBoolean()).isTrue();
        assertThat(displayed).isEqualTo(execution.definition().schema().path("x-jsd-workbook-instance"));
        assertThat(displayed.path("mapping").findValuesAsText("sheetId")).contains(first.path("id").asText(),"sheet-2");
        var required=execution.definition().fields().stream().filter(com.jsd.aird.tpl.api.TemplateDataImportFacade.FieldDefinition::required).toList();
        int requiredPerSheet=(int)java.util.stream.StreamSupport.stream(pack.path("mapping").spliterator(),false).filter(f->f.path("required").asBoolean()).count();
        assertThat(required).hasSize(requiredPerSheet*2);
        assertThat(required).allSatisfy(field -> {
            assertThat(field.fieldCode()).startsWith("s");
            assertThat(execution.bindings()).anySatisfy(binding -> assertThat(binding.fieldCode()).isEqualTo(field.fieldCode()));
        });
        var resolved=new BindingLabelResolver(json).resolve(execution.bindings(),execution.definition().fields(),execution.parsed().sheets());
        var rows=new java.util.ArrayList<com.jsd.aird.data.application.port.DataRepository.Row>();
        for(var sheet:execution.parsed().sheets()) {
            var extracted=new StructuredDataExtractor(json).extract(sheet,execution.definition().fields(),resolved.executableBindings(),1,sheet.lastRow(),9,execution.definition().importContract()).orElseThrow();
            rows.addAll(extracted.rows());
        }
        assertThat(rows).hasSize(2);
        assertThat(rows.stream().map(row->row.sourceMetadata().path("sourceIdentity").asText())).containsOnly("SAME-NUMBER");
        assertThat(rows.get(0).rawValues().toString()).contains("First author").doesNotContain("Second author");
        assertThat(rows.get(1).rawValues().toString()).contains("Second author").doesNotContain("First author");
        var prepared=LabWorkbook.prepare(json,parser.parseSnapshot(new ByteArrayInputStream(bytes)),pack.path("snapshot"),fileId.toString());
        var instance=com.jsd.aird.shared.excel.WorkbookStructure.seed(json,prepared,execution.definition().schema(),execution.definition().mappings(),fileId.toString());
        var model=LabWorkbook.extract(json,prepared,json.createObjectNode(),"experiment");
        assertThat(model.path("sourceGroups")).hasSize(2);assertThat(model.path("sourceContexts")).hasSize(2);
        assertThat(model.path("formulaItems").findValues("actualQty")).extracting(com.fasterxml.jackson.databind.JsonNode::asInt).containsExactly(40,60,15,25);
        assertThat(model.path("templateInstance").path("issues")).isEmpty();
        assertThat(model.path("sourceGroups").get(0).path("sampleKey")).isNotEqualTo(model.path("sourceGroups").get(1).path("sampleKey"));
        var saved=facade.prepareWorkbookImport(org,version,prepared,instance);
        assertThat(saved.parsed().sheets()).hasSize(2);
        var reopened=LabWorkbook.extract(json,LabWorkbook.prepare(json,prepared,pack.path("snapshot"),"experiment"),model,"experiment");
        assertThat(reopened.path("formulaItems")).isEqualTo(model.path("formulaItems"));
        assertThat(LabWorkbook.present(json,prepared).snapshot().path("sheets")).hasSize(2);
    }

    @Test void normalizesLegacyXlsBeforePreparingUnifiedTemplate() throws Exception {
        var json = new ObjectMapper();
        var xlsx = new XlsxStructureParser(json);
        var exporter = new SnapshotWorkbookExporter(json);
        var pack = new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST,
                xlsx.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var source = pack.path("snapshot").deepCopy();
        LabWorkbook.cell(LabWorkbook.sheet(source), 0, 1).put("v", "Legacy XLS experiment");
        var convertedBytes = exporter.export(source, json.createArrayNode(), json.createObjectNode(), null).content();
        var org = UUID.randomUUID();
        var version = UUID.randomUUID();
        var fileId = UUID.randomUUID();
        var repository = mock(TemplateRepository.class);
        var workspace = mock(TemplateRepository.TemplateWorkspace.class);
        when(workspace.versionId()).thenReturn(version);
        when(repository.findWorkspace(org, version)).thenReturn(Optional.of(workspace));
        when(workspace.schema()).thenReturn(pack.path("schema"));
        when(workspace.inlineSnapshot()).thenReturn(pack.path("snapshot"));
        when(workspace.templateCode()).thenReturn(UnifiedLabTemplateCatalog.TEST);
        var files = mock(FileObjectRepository.class);
        var storage = mock(ObjectStorage.class);
        var normalization = mock(TemplateOfficeNormalizationFacade.class, CALLS_REAL_METHODS);
        var originalName = "source.XLS";
        var originalMime = "application/vnd.ms-excel";
        var originalBytes = new byte[]{1, 2, 3};
        when(files.find(org, fileId)).thenReturn(Optional.of(new FileObjectRepository.FileObject(
                fileId, org, "original", originalName, originalMime, originalBytes.length, "original-hash", "ACTIVE")));
        when(storage.get("original")).thenReturn(new ObjectStorage.StoredObject(
                new ByteArrayInputStream(originalBytes), originalBytes.length, originalMime));
        when(normalization.normalizeOfficeFile(eq(originalName), eq(originalMime), aryEq(originalBytes)))
                .thenReturn(new TemplateOfficeNormalizationFacade.NormalizedOfficeFile(originalName, "source.xlsx",
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "XLS", "XLSX",
                        convertedBytes, "DEGRADED", "XLS conversion warning"));
        var facade = new TemplateDataImportFacadeImpl(repository, files, storage, new GenericTabularStructureParser(),
                mock(StandardFieldService.class), exporter, json, xlsx, normalization);

        var execution = facade.prepareImport(org, version, fileId);

        verify(normalization).normalizeOfficeFile(eq(originalName), eq(originalMime), aryEq(originalBytes));
        verify(files).find(org, fileId);
        verify(storage).get("original");
        verifyNoMoreInteractions(files, storage);
        assertThat(execution.parsed().sheets()).hasSize(1);
        assertThat(execution.parsed().sheets().getFirst().rows()).anySatisfy(row ->
                assertThat(row).contains("Legacy XLS experiment"));
        assertThat(execution.definition().fields().stream().anyMatch(field -> "basic.title".equals(field.fieldCode())))
                .as("the experiment title field is available").isTrue();
        assertThat(execution.bindings().stream().anyMatch(binding -> "basic.title".equals(binding.fieldCode())))
                .as("the experiment title field has an import binding").isTrue();
    }
    @Test void reviewResolvesTheSameContractWithoutExportingAndReparsingTheWorkbook() throws Exception {
        var json = new ObjectMapper(); var xlsx = new XlsxStructureParser(json);
        var pack = new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST,
                xlsx.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var org = UUID.randomUUID(); var version = UUID.randomUUID();
        var repository = mock(TemplateRepository.class);
        var workspace = mock(TemplateRepository.TemplateWorkspace.class);
        when(workspace.versionId()).thenReturn(version);
        when(repository.findWorkspace(org, version)).thenReturn(Optional.of(workspace));
        when(workspace.schema()).thenReturn(pack.path("schema"));
        when(workspace.mapping()).thenReturn(pack.path("mapping"));
        when(workspace.inlineSnapshot()).thenReturn(pack.path("snapshot"));
        var snapshot = LabWorkbook.prepare(json, xlsx.parseInstance(getClass().getResourceAsStream("/unified-lab/test-example.xlsx")).snapshot(),
                pack.path("snapshot"), version.toString());
        var instance = com.jsd.aird.shared.excel.WorkbookStructure.seed(json,snapshot,pack.path("schema"),pack.path("mapping"),version.toString());
        var full = new TemplateDataImportFacadeImpl(repository,null,null,new GenericTabularStructureParser(),null,
                new SnapshotWorkbookExporter(json),json).prepareWorkbookImport(org,version,snapshot,instance);
        var exporter = mock(SnapshotWorkbookExporter.class);
        var tabularParser = mock(com.jsd.aird.tpl.application.port.TabularStructureParser.class);
        var review = new TemplateDataImportFacadeImpl(repository,null,null,tabularParser,null,exporter,json)
                .prepareWorkbookReview(org,version,snapshot,instance);
        assertThat(review.definition()).isEqualTo(full.definition());
        assertThat(review.bindings()).isEqualTo(full.bindings());
        assertThat(review.issues()).isEqualTo(full.issues());
        var preparedReview = new TemplateDataImportFacadeImpl(repository,null,null,tabularParser,null,exporter,json)
                .describePreparedWorkbook(org,version,snapshot,instance);
        assertThat(preparedReview.bindings()).isEqualTo(review.bindings());
        assertThat(preparedReview.definition().fields()).isEqualTo(review.definition().fields());
        verifyNoInteractions(exporter,tabularParser);
    }
    @Test void importsAllSixSynthesisIdentitiesAndMergedTitleFieldsFromTheCustomerExample()throws Exception {
        var json=new ObjectMapper();var parser=new XlsxStructureParser(json);var exporter=new SnapshotWorkbookExporter(json);
        var bytes=getClass().getResourceAsStream("/unified-lab/synthesis-example.xlsx").readAllBytes();
        // This historical fixture uses the original synthesis layout. Select its matching template.
        var pack=new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.SYNTHESIS,
                parser.parseInstance(new ByteArrayInputStream(bytes))).payload();
        var org=UUID.randomUUID();var version=UUID.randomUUID();var fileId=UUID.randomUUID();
        var repository=mock(TemplateRepository.class);var files=mock(FileObjectRepository.class);var storage=mock(ObjectStorage.class);
        var workspace=mock(TemplateRepository.TemplateWorkspace.class);
        when(workspace.versionId()).thenReturn(version);
        when(repository.findWorkspace(org,version)).thenReturn(Optional.of(workspace));
        when(workspace.schema()).thenReturn(pack.path("schema"));when(workspace.mapping()).thenReturn(pack.path("mapping"));
        when(workspace.inlineSnapshot()).thenReturn(pack.path("snapshot"));when(workspace.templateCode()).thenReturn(UnifiedLabTemplateCatalog.SYNTHESIS);
        when(workspace.name()).thenReturn("合成实验");when(workspace.format()).thenReturn(TemplateFormat.XLSX);
        when(files.find(org,fileId)).thenReturn(Optional.of(new FileObjectRepository.FileObject(fileId,org,"fixture","input.xlsx","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",bytes.length,"hash","ACTIVE")));
        when(storage.get("fixture")).thenAnswer(call->new ObjectStorage.StoredObject(new ByteArrayInputStream(bytes),bytes.length,"application/octet-stream"));
        var facade=new TemplateDataImportFacadeImpl(repository,files,storage,new GenericTabularStructureParser(),mock(StandardFieldService.class),exporter,json,parser);
        var execution=facade.prepareImport(org,version,fileId);var sheet=execution.parsed().sheets().getFirst();
        var resolved=new BindingLabelResolver(json).resolve(execution.bindings(),execution.definition().fields(),execution.parsed().sheets());
        for(var code:List.of("plan.content","sample.experimentNo","best.choice"))
            assertThat(resolved.executableBindings().stream().filter(b->code.equals(b.fieldCode())).findFirst().orElseThrow().locator().path("valueRange").asText()).startsWith("C").contains(":H");
        var result=new StructuredDataExtractor(json).extract(sheet,execution.definition().fields(),resolved.executableBindings(),1,sheet.lastRow(),9,execution.definition().importContract()).orElseThrow();
        assertThat(result.rows()).hasSize(6);
        assertThat(result.rows().stream().map(row->row.sourceMetadata().path("sourceIdentity").asText()).toList())
                .containsExactly("SIM-SYN-001","SIM-SYN-002","SIM-SYN-003","SIM-SYN-004","SIM-SYN-005","SIM-SYN-006");
        assertThat(result.rows().getLast().rawValues().path("b_plancontent").asText()).contains("85℃").contains("平行实验2");
    }
    @Test void calculatesTheCustomerTotalFormulaAndRetainsInvalidRecipeTextForReview()throws Exception {
        var json=new ObjectMapper();var exporter=new SnapshotWorkbookExporter(json);var parser=new XlsxStructureParser(json);
        var pack=new UnifiedLabTemplateCatalog(json).compile(UnifiedLabTemplateCatalog.TEST,
                parser.parseInstance(getClass().getResourceAsStream("/templates/unified/test.xlsx"))).payload();
        var source=pack.path("snapshot").deepCopy();var sheet=LabWorkbook.sheet(source);
        LabWorkbook.cell(sheet,0,1).put("v","Live import");LabWorkbook.cell(sheet,1,1).put("v","Tester");
        LabWorkbook.cell(sheet,1,3).put("v","2026-10-24");
        int first = LabWorkbook.definition(source).path("formulaStartRow").asInt();
        int totalRow = LabWorkbook.definition(source).path("formulaTotalRow").asInt();
        int identity = LabWorkbook.findField(sheet,"sample.experimentNo")[0];
        LabWorkbook.cell(sheet,identity,2).put("v","S001");
        LabWorkbook.cell(sheet,first,1).put("v","MAT-001");LabWorkbook.cell(sheet,first,2).put("v",90);
        LabWorkbook.cell(sheet,first+1,1).put("v","MAT-002");LabWorkbook.cell(sheet,first+1,2).put("v","10g");
        String customerFormula = "=SUM("+LabWorkbook.address(first,2)+")";
        LabWorkbook.cell(sheet,totalRow,2).put("f",customerFormula).put("v",99999); // deliberately stale cache
        var bytes=exporter.export(source,json.createArrayNode(),json.createObjectNode(),null).content();
        var org=UUID.randomUUID();var version=UUID.randomUUID();var fileId=UUID.randomUUID();
        var repository=mock(TemplateRepository.class);var files=mock(FileObjectRepository.class);var storage=mock(ObjectStorage.class);
        var workspace=mock(TemplateRepository.TemplateWorkspace.class);
        when(workspace.versionId()).thenReturn(version);
        when(repository.findWorkspace(org,version)).thenReturn(Optional.of(workspace));
        when(workspace.schema()).thenReturn(pack.path("schema"));when(workspace.inlineSnapshot()).thenReturn(pack.path("snapshot"));
        when(workspace.templateCode()).thenReturn(UnifiedLabTemplateCatalog.TEST);
        when(files.find(org,fileId)).thenReturn(Optional.of(new FileObjectRepository.FileObject(fileId,org,"fixture","input.xlsx","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",bytes.length,"hash","ACTIVE")));
        when(storage.get("fixture")).thenAnswer(call->new ObjectStorage.StoredObject(new ByteArrayInputStream(bytes),bytes.length,"application/octet-stream"));
        var facade=new TemplateDataImportFacadeImpl(repository,files,storage,new GenericTabularStructureParser(),mock(StandardFieldService.class),exporter,json,parser);
        var execution=facade.prepareImport(org,version,fileId);var parsed=execution.parsed().sheets().getFirst();
        assertThat(parsed.rows().get(totalRow).get(2)).isEqualTo("90");
        var total=java.util.stream.StreamSupport.stream(parsed.layoutIr().path("cells").spliterator(),false)
                .filter(cell->cell.path("address").asText().equals(LabWorkbook.address(totalRow,2))).findFirst().orElseThrow();
        assertThat(total.path("calculationStatus").asText()).isEqualTo("VALID");
        assertThat(total.path("calculationSource").asText()).isEqualTo("RECALCULATED");
        assertThat(execution.issues()).anyMatch(issue -> com.jsd.aird.shared.lab.LabRecipeValues.INVALID.equals(issue.path("code").asText())
                && issue.path("address").asText().equals(LabWorkbook.address(first+1,2)));
        assertThat(parsed.rows().getFirst().get(1)).isEqualTo("Live import");
        var resolved=new BindingLabelResolver(json).resolve(execution.bindings(),execution.definition().fields(),execution.parsed().sheets());
        var extracted=new StructuredDataExtractor(json).extract(parsed,execution.definition().fields(),resolved.executableBindings(),1,parsed.lastRow(),9,execution.definition().importContract()).orElseThrow();
        assertThat(extracted.mappings().stream().map(mapping->mapping.fieldCode()).toList()).contains("basic.title","basic.owner","basic.date");
        assertThat(extracted.rows()).isNotEmpty();
        var experiments=mock(com.jsd.aird.rnd.application.port.ExperimentRepository.class);
        var category=UUID.randomUUID();
        when(experiments.categories(org,false)).thenReturn(List.of(new com.jsd.aird.rnd.domain.ExperimentModels.Category(category,"TEST","Test",null,true,1)));
        when(experiments.createPrepared(any(),anyString(),anyString())).thenReturn(mock(com.jsd.aird.rnd.domain.ExperimentModels.Summary.class));
        var drafts=new com.jsd.aird.rnd.application.ExperimentDraftApplicationFacade(experiments,
                new com.jsd.aird.rnd.application.ExperimentEditModelNormalizer(json),json,mock(com.jsd.aird.iam.api.AuthorizationService.class));
        drafts.createImportedDraft(new com.jsd.aird.rnd.api.ExperimentDraftFacade.ImportedDraftCommand(org,UUID.randomUUID(),"Tester","Live import",category,"EXCEL_IMPORT",null,null,null,"Tester",java.time.LocalDate.of(2026,10,24),version,"hash",pack.path("snapshot"),json.createObjectNode().set("documentSnapshot",source)));
        var created=ArgumentCaptor.forClass(com.jsd.aird.rnd.application.port.ExperimentRepository.Create.class);
        verify(experiments).createPrepared(created.capture(),anyString(),anyString());
        assertThat(created.getValue().editModel().path("sourceGroups")).hasSize(1);
        assertThat(created.getValue().editModel().path("formulaItems").get(0).path("actualQty").asInt()).isEqualTo(90);
        assertThat(created.getValue().editModel().path("templateInstance").path("issues")).anyMatch(issue -> com.jsd.aird.shared.lab.LabRecipeValues.INVALID.equals(issue.path("code").asText()));
        assertThat(LabWorkbook.cell(LabWorkbook.sheet(created.getValue().editModel().path("documentSnapshot")),totalRow,2).path("f").asText()).isEqualTo(customerFormula);
    }
    @Test void rebuildsV9LocationsForExpandedAndCompactFilesBeforeDataExtraction()throws Exception {
        var folder=System.getProperty("lab.browser.snapshots");
        org.junit.jupiter.api.Assumptions.assumeTrue(folder!=null,"Run the real Univer acceptance fixture first");
        var json=new ObjectMapper();var exporter=new SnapshotWorkbookExporter(json);
        for(var kind:List.of("test","synthesis")) {
            var source=json.readTree(java.nio.file.Path.of(folder,kind+"-expanded.json").toFile());
            var catalog=new UnifiedLabTemplateCatalog(json);var parser=new XlsxStructureParser(json);
            var code=kind.equals("test")?UnifiedLabTemplateCatalog.TEST:UnifiedLabTemplateCatalog.SYNTHESIS;
            var pack=catalog.compile(code,parser.parseInstance(getClass().getResourceAsStream("/templates/unified/"+kind+".xlsx"))).payload();
            for(boolean compact:List.of(false,true)) {
                var snapshot=compact?LabWorkbook.present(json,LabWorkbook.prepare(json,source,pack.path("snapshot"),"file")).snapshot():source;
                var bytes=exporter.export(snapshot,json.createArrayNode(),json.createObjectNode(),null).content();
                var org=UUID.randomUUID();var version=UUID.randomUUID();var fileId=UUID.randomUUID();
                var repository=mock(TemplateRepository.class);var files=mock(FileObjectRepository.class);var storage=mock(ObjectStorage.class);
                var workspace=mock(TemplateRepository.TemplateWorkspace.class);
                when(workspace.versionId()).thenReturn(version);
                when(repository.findWorkspace(org,version)).thenReturn(Optional.of(workspace));
                when(workspace.schema()).thenReturn(pack.path("schema"));when(workspace.mapping()).thenReturn(pack.path("mapping"));when(workspace.inlineSnapshot()).thenReturn(pack.path("snapshot"));
                when(workspace.templateCode()).thenReturn(code);when(workspace.name()).thenReturn(kind);when(workspace.format()).thenReturn(TemplateFormat.XLSX);
                when(files.find(org,fileId)).thenReturn(Optional.of(new FileObjectRepository.FileObject(fileId,org,"fixture","input.xlsx","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",bytes.length,"hash","ACTIVE")));
                when(storage.get("fixture")).thenAnswer(call->new ObjectStorage.StoredObject(new ByteArrayInputStream(bytes),bytes.length,"application/octet-stream"));
                var facade=new TemplateDataImportFacadeImpl(repository,files,storage,new GenericTabularStructureParser(),mock(StandardFieldService.class),exporter,json,parser);
                var execution=facade.prepareImport(org,version,fileId);
                assertThat(execution.definition().importContractVersion()).isEqualTo(9);
                assertThat(execution.parsed().sheets()).hasSize(1);
                assertThat(execution.parsed().sheets().getFirst().lastColumn()).isEqualTo(10);
                assertThat(execution.bindings().stream().filter(b->"sample.experimentNo".equals(b.fieldCode())).findFirst().orElseThrow().locator().toString()).contains(":J");
                assertThat(execution.definition().fields().stream().anyMatch(f->f.fieldCode().startsWith("LOCAL_"))).isTrue();
            }
        }
    }
}
