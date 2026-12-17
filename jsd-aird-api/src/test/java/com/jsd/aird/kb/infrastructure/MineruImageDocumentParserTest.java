package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.plugins.tiff.BaselineTIFFTagSet;
import javax.imageio.plugins.tiff.TIFFDirectory;
import javax.imageio.plugins.tiff.TIFFField;
import javax.imageio.plugins.tiff.TIFFTag;
import javax.imageio.stream.FileImageOutputStream;

import com.jsd.aird.kb.api.DocumentParser;
import com.jsd.aird.kb.api.OcrMode;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.graphics.image.LosslessFactory;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class MineruImageDocumentParserTest {
    @TempDir Path directory;

    @Test
    void preservesBlankFirstPageAndLaterPagesInOrder() throws Exception {
        var source = tiff(List.of(image(100, 60, Color.WHITE), image(80, 120, Color.RED),
                image(140, 80, Color.BLUE)), false);
        var pdf = directory.resolve("converted.pdf");
        try (var input = Files.newInputStream(source)) {
            var counts = MineruImagePdfConverter.convert(input, pdf);
            assertThat(counts.sourcePageCount()).isEqualTo(3);
            assertThat(counts.pdfPageCount()).isEqualTo(3);
        }
        try (var document = Loader.loadPDF(pdf.toFile())) {
            assertThat(document.getNumberOfPages()).isEqualTo(3);
            var renderer = new PDFRenderer(document);
            for (var index = 0; index < 3; index++) {
                var rendered = renderer.renderImageWithDPI(index, 150);
                var expected = List.of(Color.WHITE, Color.RED, Color.BLUE).get(index);
                assertThat(rendered.getRGB(rendered.getWidth() / 2, rendered.getHeight() / 2))
                        .isEqualTo(expected.getRGB());
            }
            assertThat(document.getPage(1).getMediaBox().getHeight())
                    .isGreaterThan(document.getPage(1).getMediaBox().getWidth());
        }
    }

    @Test
    void preservesBlackAndWhiteAndGrayscaleTiffPages() throws Exception {
        var images = new java.util.ArrayList<BufferedImage>();
        for (var type : new int[]{BufferedImage.TYPE_BYTE_BINARY, BufferedImage.TYPE_BYTE_GRAY}) {
            var image = new BufferedImage(100, 60, type);
            var graphics = image.createGraphics();
            try {
                graphics.setColor(Color.WHITE);
                graphics.fillRect(0, 0, 100, 60);
                graphics.setColor(Color.BLACK);
                graphics.fillRect(0, 0, 50, 60);
            } finally {
                graphics.dispose();
            }
            images.add(image);
        }
        var source = tiff(images, false);
        var target = directory.resolve("scanned.pdf");
        try (var input = Files.newInputStream(source)) {
            MineruImagePdfConverter.convert(input, target);
        }
        try (var pdf = Loader.loadPDF(target.toFile())) {
            var renderer = new PDFRenderer(pdf);
            for (var page = 0; page < 2; page++) {
                var image = renderer.renderImageWithDPI(page, 150);
                assertThat(image.getRGB(20, 20)).isEqualTo(Color.BLACK.getRGB());
                assertThat(image.getRGB(80, 20)).isEqualTo(Color.WHITE.getRGB());
            }
        }
    }

    @Test
    void appliesTiffOrientationForEachPage() throws Exception {
        var source = tiff(List.of(image(100, 60, Color.RED), image(100, 60, Color.BLUE)), true);
        var pdf = directory.resolve("oriented.pdf");
        try (var input = Files.newInputStream(source)) {
            MineruImagePdfConverter.convert(input, pdf);
        }
        try (var document = Loader.loadPDF(pdf.toFile())) {
            assertThat(document.getPage(0).getMediaBox().getWidth()).isGreaterThan(
                    document.getPage(0).getMediaBox().getHeight());
            assertThat(document.getPage(1).getMediaBox().getWidth()).isLessThan(
                    document.getPage(1).getMediaBox().getHeight());
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"png", "jpeg", "bmp", "gif"})
    void retainsSinglePageConversionForOtherImages(String format) throws Exception {
        var source = new ByteArrayOutputStream();
        assertThat(ImageIO.write(image(100, 60, Color.RED), format, source)).isTrue();
        var pdf = MineruImagePdfConverter.convert(source.toByteArray());
        try (var document = Loader.loadPDF(pdf)) {
            assertThat(document.getNumberOfPages()).isEqualTo(1);
            var rendered = new PDFRenderer(document).renderImageWithDPI(0, 150);
            // Compare against the previous ImageIO.read + LosslessFactory path, including palette images.
            var decoded = ImageIO.read(new ByteArrayInputStream(source.toByteArray()));
            try (var previous = new PDDocument()) {
                var width = decoded.getWidth() * 72f / 150f;
                var height = decoded.getHeight() * 72f / 150f;
                var page = new PDPage(new PDRectangle(width, height));
                previous.addPage(page);
                try (var content = new PDPageContentStream(previous, page)) {
                    content.drawImage(LosslessFactory.createFromImage(previous, decoded), 0, 0, width, height);
                }
                var baseline = new PDFRenderer(previous).renderImageWithDPI(0, 150);
                assertThat(rendered.getWidth()).isEqualTo(baseline.getWidth());
                assertThat(rendered.getHeight()).isEqualTo(baseline.getHeight());
                assertThat(rendered.getRGB(30, 30)).isEqualTo(baseline.getRGB(30, 30));
            }
        }
    }

    @Test
    void preservesJpegExifOrientationEvenAfterLargeMetadataSegments() throws Exception {
        var jpeg = new ByteArrayOutputStream();
        ImageIO.write(image(100, 60, Color.RED), "jpeg", jpeg);
        var source = new ByteArrayOutputStream();
        source.write(new byte[]{(byte) 0xff, (byte) 0xd8});
        for (var index = 0; index < 2; index++) {
            source.write(new byte[]{(byte) 0xff, (byte) 0xe2, (byte) 0xea, 0x62});
            source.write(new byte[60000]);
        }
        var exif = ByteBuffer.allocate(32).order(ByteOrder.LITTLE_ENDIAN);
        exif.put(new byte[]{'E', 'x', 'i', 'f', 0, 0, 'I', 'I'});
        exif.putShort((short) 42).putInt(8).putShort((short) 1);
        exif.putShort((short) 274).putShort((short) 3).putInt(1).putShort((short) 6);
        source.write(new byte[]{(byte) 0xff, (byte) 0xe1, 0, 34});
        source.write(exif.array());
        source.write(jpeg.toByteArray(), 2, jpeg.size() - 2);
        try (var pdf = Loader.loadPDF(MineruImagePdfConverter.convert(source.toByteArray()))) {
            assertThat(pdf.getNumberOfPages()).isEqualTo(1);
            assertThat(pdf.getPage(0).getMediaBox().getHeight())
                    .isGreaterThan(pdf.getPage(0).getMediaBox().getWidth());
        }
    }

    @Test
    void sendsCompletePdfAndPreservesContextAndResultMetadata() throws Exception {
        var source = tiff(List.of(image(100, 60, Color.WHITE), image(100, 60, Color.BLUE)), false);
        var delegate = mock(DocumentParser.class);
        var context = new DocumentParser.ParseContext(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(),
                "image/tiff", Files.size(source), OcrMode.AUTO, true, UUID.randomUUID(), UUID.randomUUID(), "advanced");
        when(delegate.parse(any(InputStream.class), eq("scan.pdf"), any(DocumentParser.ParseContext.class)))
                .thenAnswer(call -> {
                    var bytes = ((InputStream) call.getArgument(0)).readAllBytes();
                    try (var pdf = Loader.loadPDF(bytes)) {
                        assertThat(pdf.getNumberOfPages()).isEqualTo(2);
                    }
                    var actual = (DocumentParser.ParseContext) call.getArgument(2);
                    assertThat(actual).isEqualTo(new DocumentParser.ParseContext(context.organizationId(),
                            context.actorId(), context.sourceFileId(), "application/pdf", bytes.length,
                            OcrMode.ON, false, context.documentId(), context.documentVersionId(), context.tier()));
                    return parsed(Map.of("pageCount", 2, "resultFileId", "archive"));
                });
        try (var input = Files.newInputStream(source)) {
            var result = new MineruImageDocumentParser(delegate).parse(input, "scan.TIF", context);
            assertThat(result.metadata()).containsEntry("sourcePageCount", 2)
                    .containsEntry("convertedPdfPageCount", 2)
                    .containsEntry("imagePdfConversion", "MINERU_MULTI_PAGE_PDF")
                    .containsEntry("resultFileId", "archive");
            assertThat(result.blocks()).extracting(DocumentParser.TextBlock::pageNo).containsExactly(2);
            assertThat(result.providerTaskId()).isEqualTo("task");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"1", "3", "missing", "invalid"})
    void rejectsMissingOrMismatchedMineruPageCounts(String reported) throws Exception {
        var source = tiff(List.of(image(80, 60, Color.WHITE), image(80, 60, Color.BLUE)), false);
        var delegate = mock(DocumentParser.class);
        when(delegate.parse(any(InputStream.class), any(String.class), any(DocumentParser.ParseContext.class)))
                .thenReturn(parsed("missing".equals(reported) ? Map.of() : Map.of("pageCount", reported)));
        try (var input = Files.newInputStream(source)) {
            assertThatThrownBy(() -> new MineruImageDocumentParser(delegate).parse(input, "scan.tiff"))
                    .isInstanceOf(MineruException.class).hasMessageContaining("页数");
        }
    }

    @Test
    void retainsSingleImageParserCompatibilityWithoutProviderPageMetadata() throws Exception {
        var source = new ByteArrayOutputStream();
        ImageIO.write(image(80, 60, Color.RED), "png", source);
        var delegate = mock(DocumentParser.class);
        when(delegate.parse(any(InputStream.class), any(String.class), any(DocumentParser.ParseContext.class)))
                .thenReturn(parsed(Map.of()));
        var result = new MineruImageDocumentParser(delegate)
                .parse(new ByteArrayInputStream(source.toByteArray()), "scan.png");
        assertThat(result.metadata()).containsEntry("imagePdfConversion", "MINERU_SINGLE_PAGE_PDF");
    }

    @Test
    void neverSubmitsFirstPageWhenLaterTiffDirectoryIsBroken() throws Exception {
        var source = tiff(List.of(image(80, 60, Color.WHITE), image(80, 60, Color.BLUE)), false);
        var bytes = Files.readAllBytes(source);
        var buffer = ByteBuffer.wrap(bytes).order(bytes[0] == 'I' ? ByteOrder.LITTLE_ENDIAN : ByteOrder.BIG_ENDIAN);
        var ifd = buffer.getInt(4);
        var count = Short.toUnsignedInt(buffer.getShort(ifd));
        buffer.putInt(ifd + 2 + count * 12, bytes.length + 1024);
        var delegate = mock(DocumentParser.class);
        assertThatThrownBy(() -> new MineruImageDocumentParser(delegate)
                .parse(new ByteArrayInputStream(bytes), "broken.tif"))
                .isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(delegate);
    }

    private DocumentParser.ParsedDocument parsed(Map<String, Object> metadata) {
        return new DocumentParser.ParsedDocument(List.of(new DocumentParser.TextBlock(2, "", "正文")),
                "test", "task", metadata);
    }

    private Path tiff(List<BufferedImage> images, boolean rotateSecond) throws IOException {
        var path = directory.resolve(UUID.randomUUID() + ".tif");
        var writer = ImageIO.getImageWritersByFormatName("TIFF").next();
        try (var output = new FileImageOutputStream(path.toFile())) {
            writer.setOutput(output);
            writer.prepareWriteSequence(null);
            for (var index = 0; index < images.size(); index++) {
                var image = images.get(index);
                var metadata = writer.getDefaultImageMetadata(javax.imageio.ImageTypeSpecifier.createFromRenderedImage(image),
                        writer.getDefaultWriteParam());
                if (rotateSecond && index == 1) {
                    var directory = TIFFDirectory.createFromMetadata(metadata);
                    directory.addTIFFField(new TIFFField(BaselineTIFFTagSet.getInstance()
                            .getTag(BaselineTIFFTagSet.TAG_ORIENTATION), TIFFTag.TIFF_SHORT, 1, new char[]{6}));
                    metadata = directory.getAsMetadata();
                }
                writer.writeToSequence(new IIOImage(image, null, metadata), writer.getDefaultWriteParam());
            }
            writer.endWriteSequence();
        } finally {
            writer.dispose();
        }
        return path;
    }

    private BufferedImage image(int width, int height, Color color) {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        var graphics = image.createGraphics();
        try {
            graphics.setColor(color);
            graphics.fillRect(0, 0, width, height);
        } finally {
            graphics.dispose();
        }
        return image;
    }
}
