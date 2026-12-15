package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.kb.application.port.KnowledgeRepository.VersionRow;
import com.jsd.aird.ops.api.FileStorageFacade;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class MineruPdfOcrLayerTest {
    private final ObjectMapper mapper = new ObjectMapper();
    @TempDir Path directory;

    @Test
    void usesPhysicalPageBlocksForBothOcrAndLayout() throws Exception {
        var root = mapper.readTree("""
                {"pdf_info":[{"page_idx":0,"page_size":[300,400],
                  "preproc_blocks":[{"type":"text","bbox":[30,300,270,360],"lines":[
                    {"spans":[{"type":"text","content":"On this page","bbox":[30,300,230,315]}]}]}],
                  "para_blocks":[{"type":"text","bbox":[30,300,270,360],"lines":[
                    {"spans":[{"type":"text","content":"Continuation on next page","bbox":[30,40,250,55]}]}]}]
                }]}
                """);
        var text = MineruPdfOcrLayer.readPage(root, 0);
        assertThat(text.spans()).extracting(MineruPdfOcrLayer.TextSpan::text).containsExactly("On this page");
        try (var pdf = new PDDocument()) {
            pdf.addPage(new PDPage(new PDRectangle(300, 400)));
            var layer = new MineruPdfOcrLayer(mock(FileStorageFacade.class), mapper, "");
            var layout = layer.layout(new MineruPdfOcrLayer.CachedPage(root, 0), pdf);
            assertThat(layout.boxes()).containsExactly(new MineruPdfOcrLayer.LayoutBox(
                    "plain text", java.util.List.of(.1, .75, .9, .9)));
            pdf.getPage(0).setRotation(90);
            assertThat(layer.layout(new MineruPdfOcrLayer.CachedPage(root, 0), pdf)).isNull();
        }
    }

    @Test
    void readsOwnedOverlapPageAndAppendsInvisibleText() throws Exception {
        var organization = UUID.randomUUID();
        var firstPart = UUID.randomUUID();
        var secondPart = UUID.randomUUID();
        var metadata = """
                {"split":true,"parts":[
                  {"sourceStartPage":1,"sourceEndPage":3,"logicalStartPage":1,"logicalEndPage":3,"resultFileId":"%s"},
                  {"sourceStartPage":3,"sourceEndPage":5,"logicalStartPage":4,"logicalEndPage":5,"resultFileId":"%s"}
                ]}
                """.formatted(firstPart, secondPart);
        assertThat(MineruPdfOcrLayer.archiveFor(mapper.readTree(metadata), 3).fileId()).isEqualTo(firstPart);
        var archive = zip("""
                {"pdf_info":[
                  {"page_idx":0,"page_size":[300,400],"para_blocks":[]},
                  {"page_idx":1,"page_size":[300,400],"para_blocks":[
                    {"type":"text","lines":[{"spans":[{"type":"text","content":"Text from the original fourth page","bbox":[20,30,260,45]}]}]},
                    {"type":"table","blocks":[{"type":"table_body","lines":[{"spans":[{"type":"text","content":"Ignored table body","bbox":[20,50,260,65]}]}]}]}
                  ]}
                ]}
                """);
        var storage = mock(FileStorageFacade.class);
        when(storage.open(organization, secondPart)).thenReturn(new FileStorageFacade.StoredFile(secondPart,
                "part.zip", "application/zip", archive.length, "", new ByteArrayInputStream(archive)));
        var layer = new MineruPdfOcrLayer(storage, mapper, testFont().toString());
        var output = directory.resolve("layered.pdf");
        int before;
        try (var pdf = new PDDocument()) {
            pdf.addPage(new PDPage(new PDRectangle(300, 400)));
            assertThat(MineruPdfOcrLayer.needsOcr(pdf)).isTrue();
            before = pixels(pdf);
            assertThat(layer.reuse(organization, version(metadata), "original-sha", 4, pdf, directory)).isTrue();
            pdf.save(output.toFile());
        }
        try (var pdf = Loader.loadPDF(output.toFile())) {
            assertThat(new PDFTextStripper().getText(pdf)).contains("Text from the original fourth page")
                    .doesNotContain("Ignored table body");
            assertThat(pdf.getNumberOfPages()).isEqualTo(1);
            assertThat(pixels(pdf)).isEqualTo(before);
        }
    }

    @Test
    void rejectsChangedInputAndIncompatibleGeometry() throws Exception {
        var storage = mock(FileStorageFacade.class);
        var font = testFont();
        var layer = new MineruPdfOcrLayer(storage, mapper, font.toString());
        var text = MineruPdfOcrLayer.readPage(mapper.readTree("""
                {"pdf_info":[{"page_idx":0,"page_size":[300,400],"para_blocks":[
                  {"type":"title","lines":[{"spans":[{"type":"text","content":"Title","bbox":[20,30,100,45]}]}]}
                ]}]}
                """), 0);
        try (var pdf = new PDDocument()) {
            var page = new PDPage(new PDRectangle(300, 400));
            page.setRotation(90);
            pdf.addPage(page);
            assertThat(layer.reuse(UUID.randomUUID(), version("{}"), "reading-copy-sha", 1, pdf, directory)).isFalse();
            assertThat(MineruPdfOcrLayer.append(pdf, text, font)).isFalse();
            assertThat(new PDFTextStripper().getText(pdf)).isBlank();
        }
        verifyNoInteractions(storage);
    }

    @Test
    void rejectsSharedParagraphBoxesBeforeWritingAnyText() throws Exception {
        var text = MineruPdfOcrLayer.readPage(mapper.readTree("""
                {"pdf_info":[{"page_idx":0,"page_size":[300,400],"para_blocks":[
                  {"type":"text","lines":[{"spans":[
                    {"type":"text","content":"First sentence","bbox":[20,30,130,48]},
                    {"type":"text","content":"Another sentence","bbox":[20,30,130,48]}
                  ]}]}
                ]}]}
                """), 0);
        try (var pdf = new PDDocument()) {
            pdf.addPage(new PDPage(new PDRectangle(300, 400)));
            assertThat(MineruPdfOcrLayer.append(pdf, text, testFont())).isFalse();
            assertThat(new PDFTextStripper().getText(pdf)).isBlank();
        }
    }

    @Test
    void reflowsOnlyThisPageWhenParagraphBoxesAreShared() throws Exception {
        var layer = new MineruPdfOcrLayer(mock(FileStorageFacade.class), mapper, testFont().toString());
        var cached = new MineruPdfOcrLayer.CachedPage(mapper.readTree("""
                {"pdf_info":[{"page_idx":0,"page_size":[300,400],"preproc_blocks":[
                  {"type":"text","lines":[{"spans":[
                    {"type":"text","content":"First sentence","bbox":[20,30,130,48]},
                    {"type":"text","content":"Second sentence","bbox":[20,30,130,48]}
                  ]}]}]}]}
                """), 0);
        try (var pdf = new PDDocument()) {
            pdf.addPage(new PDPage(new PDRectangle(300,400)));
            var attempt = new MineruPdfOcrLayer.Attempt();
            assertThat(layer.restore(cached,pdf,attempt)).isTrue();
            assertThat(attempt.reflow).isTrue();
            assertThat(attempt.archive).isEqualTo("DUPLICATE_BOX");
            var output = directory.resolve("reflow.pdf");
            pdf.save(output.toFile());
            try (var saved = org.apache.pdfbox.Loader.loadPDF(output.toFile())) {
                assertThat(saved.getNumberOfPages()).isEqualTo(1);
                assertThat(new PDFTextStripper().getText(saved)).contains("First sentence","Second sentence");
            }
        }
    }

    @Test
    void normalizesOnlyVisibleCropAndRotation() throws Exception {
        try (var pdf = new PDDocument()) {
            var page = new PDPage(new PDRectangle(300,400));
            page.setCropBox(new PDRectangle(10,20,250,350));
            page.setRotation(90);
            pdf.addPage(page);
            var attempt = new MineruPdfOcrLayer.Attempt();
            MineruPdfOcrLayer.normalize(pdf,attempt);
            assertThat(attempt.normalized).isTrue();
            assertThat(MineruPdfOcrLayer.supportedGeometry(pdf)).isTrue();
            assertThat(pdf.getPage(0).getCropBox().getWidth()).isEqualTo(350f);
            assertThat(pdf.getPage(0).getCropBox().getHeight()).isEqualTo(250f);
        }
    }

    @Test
    void fallbackFontAndMissingGlyphAreHandledBeforeAnyWrite() throws Exception {
        try (var pdf = new PDDocument()) {
            pdf.addPage(new PDPage(new PDRectangle(300,400)));
            var writer = new OcrPageWriter(pdf,java.util.List.of(directory.resolve("missing.ttf"),testFont()));
            var span = new MineruPdfOcrLayer.TextSpan("Sample 1",0,0,.2,.05);
            var missing = new MineruPdfOcrLayer.TextSpan("X" + Character.toString(0x10ffff),0,.1,.2,.15);
            assertThat(writer.write(new MineruPdfOcrLayer.PageText(300,400,java.util.List.of(span,missing)),false))
                    .isEqualTo("MISSING_GLYPH_U+10ffff");
            assertThat(new PDFTextStripper().getText(pdf)).isBlank();
            assertThat(writer.write(new MineruPdfOcrLayer.PageText(300,400,java.util.List.of(span)),false)).isNull();
            assertThat(new PDFTextStripper().getText(pdf)).contains("Sample 1");
        }
    }

    @Test
    void retainsParagraphsWithoutCoordinatesOnTheirOwnPage() throws Exception {
        var layer = new MineruPdfOcrLayer(mock(FileStorageFacade.class), mapper, testFont().toString());
        var cached = new MineruPdfOcrLayer.CachedPage(mapper.readTree("""
                {"pdf_info":[{"page_idx":0,"page_size":[300,400],"preproc_blocks":[
                {"type":"text","content":"Original paragraph"}]},
                {"page_idx":1,"page_size":[300,400],"preproc_blocks":[{"type":"text","content":"Other page"}]}]}
                """),0);
        try (var pdf = new PDDocument()) {
            pdf.addPage(new PDPage(new PDRectangle(300,400)));
            var attempt = new MineruPdfOcrLayer.Attempt();
            assertThat(layer.restore(cached,pdf,attempt)).isTrue();
            assertThat(attempt.archive).isEqualTo("MISSING_BOX");
            assertThat(new PDFTextStripper().getText(pdf)).contains("Original paragraph").doesNotContain("Other page");
        }
    }

    @Test
    void readsOnlyTheRequestedPageFromContentListWithoutMiddleJson() throws Exception {
        var org = UUID.randomUUID();
        var id = UUID.randomUUID();
        var storage = mock(FileStorageFacade.class);
        var zip = zip("content_list.json", """
                [{"type":"text","page_idx":0,"text":"First page"},
                 {"type":"text","page_idx":1,"text":"Second page"}]
                """);
        when(storage.open(org,id)).thenReturn(new FileStorageFacade.StoredFile(id,"result.zip",
                "application/zip",zip.length,"",new ByteArrayInputStream(zip)));
        var layer = new MineruPdfOcrLayer(storage,mapper,testFont().toString());
        var cached = layer.cachedPage(org, version("{\"resultFileId\":\"" + id + "\"}"),"original-sha",2,directory);
        try (var pdf = new PDDocument()) {
            pdf.addPage(new PDPage());
            var attempt = new MineruPdfOcrLayer.Attempt();
            assertThat(layer.restore(cached,pdf,attempt)).isTrue();
            assertThat(attempt.archive).isEqualTo("PARSED_TEXT_ONLY");
            assertThat(new PDFTextStripper().getText(pdf)).contains("Second page").doesNotContain("First page");
        }
    }

    @Test
    void usesSinglePageParserOutputWhenArchiveIsAbsent() throws Exception {
        var parser = mock(MineruDocumentParser.class);
        when(parser.isPreciselyConfigured()).thenReturn(true);
        var layer = new MineruPdfOcrLayer(mock(FileStorageFacade.class),mapper,testFont().toString());
        var demand = new MineruTranslationOcr(parser,layer,null,mapper,true,"1");
        when(parser.parse(org.mockito.ArgumentMatchers.any(),org.mockito.ArgumentMatchers.eq("translation-page.pdf"),
                org.mockito.ArgumentMatchers.any())).thenReturn(new com.jsd.aird.kb.api.DocumentParser.ParsedDocument(
                java.util.List.of(new com.jsd.aird.kb.api.DocumentParser.TextBlock(1,"body","Text result")),
                "mineru-test",null,java.util.Map.of()));
        try (var pdf = new PDDocument()) {
            pdf.addPage(new PDPage());
            var attempt = new MineruPdfOcrLayer.Attempt();
            assertThat(demand.prepareUpload(UUID.randomUUID(),UUID.randomUUID(),pdf,directory,attempt)).isTrue();
            assertThat(attempt.reflow).isTrue();
            var file = directory.resolve("output.pdf").toFile();
            pdf.save(file);
            try (var saved = org.apache.pdfbox.Loader.loadPDF(file)) {
                assertThat(new PDFTextStripper().getText(saved)).contains("Text result");
            }
        }
    }

    private Path testFont() throws Exception {
        var path = directory.resolve("LiberationSans-Regular.ttf");
        try (var resource = PDDocument.class.getResourceAsStream("/org/apache/pdfbox/resources/ttf/LiberationSans-Regular.ttf")) {
            Files.copy(resource, path);
        }
        return path;
    }

    private static VersionRow version(String metadata) {
        var version = mock(VersionRow.class);
        when(version.sha256()).thenReturn("original-sha");
        when(version.parserVersion()).thenReturn("mineru-structured-v3");
        when(version.parserMetadataJson()).thenReturn(metadata);
        return version;
    }

    private static byte[] zip(String text) throws Exception {
        return zip("layout.json",text);
    }

    private static byte[] zip(String name, String text) throws Exception {
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            zip.putNextEntry(new ZipEntry(name));
            zip.write(text.getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        return bytes.toByteArray();
    }

    private static int pixels(PDDocument pdf) throws Exception {
        var image = new PDFRenderer(pdf).renderImage(0);
        return java.util.Arrays.hashCode(image.getRGB(0, 0, image.getWidth(), image.getHeight(), null, 0, image.getWidth()));
    }
}
