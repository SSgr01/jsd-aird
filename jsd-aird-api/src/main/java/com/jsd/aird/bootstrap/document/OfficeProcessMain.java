package com.jsd.aird.bootstrap.document;

import com.jsd.aird.tpl.infrastructure.DocxStructureParser;
import com.jsd.aird.tpl.infrastructure.XlsxStructureParser;
import com.jsd.aird.tpl.infrastructure.GenericTabularStructureParser;
import com.jsd.aird.tpl.infrastructure.WordOoxmlPatchService;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.resource.IsolatedDocumentTasks.NormalizationFailure;
import com.jsd.aird.tpl.application.TemplateFileNormalizationService;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ArrayNode;
import java.nio.file.*;

/** Composition-root CLI for pure document computation, with no application context or credentials. */
public final class OfficeProcessMain {
    private OfficeProcessMain(){ }
    public static void main(String[] args)throws Exception{
        try{execute(args);}catch(OutOfMemoryError exhausted){System.exit(75);}
    }
    private static void execute(String[] args)throws Exception{
        if(args.length!=4)throw new IllegalArgumentException("Invalid office invocation");
        var json=new ObjectMapper().findAndRegisterModules();var source=Path.of(args[1]);var argument=json.readTree(Path.of(args[2]).toFile());var output=Path.of(args[3]);
        switch(args[0]){
            case "business-pdf"->{
                var blocks=new java.util.ArrayList<com.jsd.aird.kb.api.DocumentParser.TextBlock>();
                try(var document=org.apache.pdfbox.Loader.loadPDF(source.toFile())){
                    var stripper=new org.apache.pdfbox.text.PDFTextStripper();long characters=0;
                    for(int page=1;page<=document.getNumberOfPages();page++){
                        stripper.setStartPage(page);stripper.setEndPage(page);String text=stripper.getText(document);
                        characters+=text.length();if(characters>8*1024*1024)throw new IllegalStateException("PDF text exceeds read limit");
                        if(!text.isBlank())blocks.add(new com.jsd.aird.kb.api.DocumentParser.TextBlock(page,"page",text));
                    }
                }
                json.writeValue(output.toFile(),new com.jsd.aird.kb.api.DocumentParser.ParsedDocument(blocks,"pdfbox-text-v1"));
            }
            case "word-observations"->{
                var result=json.createArrayNode();
                try(var input=Files.newInputStream(source);var document=new org.apache.poi.xwpf.usermodel.XWPFDocument(input)){
                    for(int i=0;i<document.getParagraphs().size();i++)observations(result,document.getParagraphs().get(i).getText(),"段落 "+(i+1));
                    for(int t=0;t<document.getTables().size();t++){var table=document.getTables().get(t);for(int r=0;r<table.getRows().size();r++){
                        var row=table.getRow(r);String location="表格 "+(t+1)+" 行 "+(r+1);
                        if(row.getTableCells().size()>=2){var label=row.getCell(0).getText().trim();var value=row.getCell(1).getText().trim();if(!label.isBlank()&&!value.isBlank())result.addObject().put("label",label).put("value",value).put("location",location);}
                        for(var cell:row.getTableCells())observations(result,cell.getText(),location);
                    }}
                }json.writeValue(output.toFile(),result);
            }
            case "inventory-cells"->{
                try(var input=Files.newInputStream(source);var workbook=new org.apache.poi.xssf.usermodel.XSSFWorkbook(input);var generator=json.getFactory().createGenerator(output.toFile(),com.fasterxml.jackson.core.JsonEncoding.UTF8)){
                    var sheet=workbook.getSheetAt(0);var formatter=new org.apache.poi.ss.usermodel.DataFormatter();
                    generator.writeStartArray();generator.writeStartArray();generator.writeEndArray();
                    for(int i=1;i<=sheet.getLastRowNum();i++){var row=sheet.getRow(i);generator.writeStartArray();for(int column=0;column<4;column++)generator.writeString(row==null?"":formatter.formatCellValue(row.getCell(column)));generator.writeEndArray();}
                    generator.writeEndArray();
                }
            }
            case "normalize", "normalize-xls" -> {
                var service = new TemplateFileNormalizationService(null, argument.path("executable").asText("soffice"),
                        java.time.Duration.ofMillis(argument.path("timeout").asLong(90000)));
                try {
                    if ("normalize-xls".equals(args[0])) service.normalizeXlsFile(source, output);
                    else {
                        var result = service.normalize(argument.path("name").asText(), argument.path("contentType").asText(),
                                Files.readAllBytes(source), argument.path("lenient").asBoolean());
                        json.writeValue(output.toFile(), result);
                    }
                } catch (ApiException error) {
                    json.writeValue(output.resolveSibling("normalization-failure.json").toFile(),
                            new NormalizationFailure(error.errorCode(), error.getMessage()));
                }
            }
            case "xlsx"->{try(var input=Files.newInputStream(source)){json.writeValue(output.toFile(),new XlsxStructureParser(json).parse(input));}}
            case "xlsx-snapshot"->{try(var input=Files.newInputStream(source)){json.writeValue(output.toFile(),new XlsxStructureParser(json).parseSnapshot(input));}}
            case "experiment-xlsx" -> {
                try {
                    var parsed = new XlsxStructureParser(json)
                            .parseExperimentFile(source, output.resolveSibling("media"), argument.path("facts").asBoolean());
                    json.writeValue(output.toFile(), parsed);
                } catch (ApiException error) {
                    json.writeValue(output.resolveSibling("normalization-failure.json").toFile(),
                            new NormalizationFailure(error.errorCode(), error.getMessage()));
                }
            }
            case "recover-experiment-images" -> recoverImages(source, output.resolveSibling("media"), argument);
            case "tabular"->{try(var input=Files.newInputStream(source)){json.writeValue(output.toFile(),new GenericTabularStructureParser().parse(input,argument.asText()));}}
            case "experiment-tabular" -> {
                try (var input = Files.newInputStream(source)) {
                    json.writeValue(output.toFile(), new GenericTabularStructureParser().parseExperiment(input, argument.asText()));
                } catch (ApiException error) {
                    json.writeValue(output.resolveSibling("normalization-failure.json").toFile(),
                            new NormalizationFailure(error.errorCode(), error.getMessage()));
                }
            }
            case "knowledge-office"->{try(var input=Files.newInputStream(source)){json.writeValue(output.toFile(),new com.jsd.aird.kb.infrastructure.OfficeDocumentParser().parse(input,argument.asText()));}}
            case "docx-workbook"->json.writeValue(output.toFile(),new com.jsd.aird.mfg.upload.infrastructure.DocxTableWorkbookConverter(json).convert(Files.readAllBytes(source),argument.asText()));
            case "parse"->{try(var input=Files.newInputStream(source)){json.writeValue(output.toFile(),new DocxStructureParser(json).parse(input));}}
            case "patch"->Files.write(output,new WordOoxmlPatchService().apply(Files.readAllBytes(source),(ArrayNode)argument));
            case "snapshot"->Files.write(output,new WordOoxmlPatchService().applySnapshot(Files.readAllBytes(source),argument));
            default->throw new IllegalArgumentException("Unknown office computation");
        }
    }

    private static void recoverImages(Path source, Path media, JsonNode names) throws Exception {
        var wanted = new java.util.HashSet<String>();
        names.forEach(node -> {
            if (node.asText().matches("[a-f0-9]{64}\\.(png|jpg|jpeg|gif|bmp)")) wanted.add(node.asText());
        });
        Files.createDirectory(media);
        try (var workbook = new org.apache.poi.openxml4j.util.ZipSecureFile(source.toFile())) {
            var entries = workbook.getEntries();
            while (!wanted.isEmpty() && entries.hasMoreElements()) {
                var entry = entries.nextElement();
                if (entry.isDirectory() || !entry.getName().startsWith("xl/media/")) continue;
                var filename = entry.getName();
                var extension = filename.substring(filename.lastIndexOf('.') + 1).toLowerCase(java.util.Locale.ROOT);
                if (!extension.matches("png|jpg|jpeg|gif|bmp")) continue;
                var path = Files.createTempFile(media, "picture-", ".tmp");
                var digest = java.security.MessageDigest.getInstance("SHA-256");
                try {
                    try (var stream = workbook.getInputStream(entry); var out = Files.newOutputStream(path)) {
                        com.jsd.aird.shared.resource.BoundedStreams.copy(stream, out, 128L * 1024 * 1024, digest);
                    }
                    var hash = java.util.HexFormat.of().formatHex(digest.digest());
                    var name = hash + "." + extension;
                    if (wanted.remove(name)) Files.copy(path, media.resolve(name));
                    if (extension.equals("jpeg") || extension.equals("jpg")) {
                        var alternate = hash + (extension.equals("jpeg") ? ".jpg" : ".jpeg");
                        if (wanted.remove(alternate)) Files.copy(path, media.resolve(alternate));
                    }
                } catch (java.io.IOException | ApiException ignored) {
                    // A damaged or oversized image remains on the missing-image list.
                } finally { Files.deleteIfExists(path); }
            }
        }
    }
    private static void observations(ArrayNode result,String text,String location){
        if(text==null)return;
        for(String line:text.split("\\R")){int colon=line.indexOf('：');if(colon<0)colon=line.indexOf(':');if(colon<=0 || colon>=line.length()-1)continue;
            String label=line.substring(0,colon).trim(),value=line.substring(colon+1).trim();if(!label.isBlank()&&!value.isBlank())result.addObject().put("label",label).put("value",value).put("location",location);}
    }
}
