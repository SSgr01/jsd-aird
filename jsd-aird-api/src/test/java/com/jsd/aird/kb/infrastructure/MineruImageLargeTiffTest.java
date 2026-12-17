package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;

import java.awt.image.BufferedImage;
import java.awt.image.DataBufferByte;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Random;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.stream.FileImageOutputStream;

import org.apache.pdfbox.Loader;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.junit.jupiter.api.io.TempDir;

/** Opt-in disk-backed regression; run with -Dkb.image.large-test=true -DargLine=-Xmx128m. */
@EnabledIfSystemProperty(named = "kb.image.large-test", matches = "true")
class MineruImageLargeTiffTest {
    @TempDir Path directory;

    @Test
    void convertsSourceAndPdfLargerThanHeapWithoutReadingEitherIntoAByteArray() throws Exception {
        var source = directory.resolve("large.tif");
        var target = directory.resolve("large.pdf");
        var image = new BufferedImage(1024, 1024, BufferedImage.TYPE_3BYTE_BGR);
        var pixels = ((DataBufferByte) image.getRaster().getDataBuffer()).getData();
        new Random(42).nextBytes(pixels);
        var writer = ImageIO.getImageWritersByFormatName("TIFF").next();
        try (var output = new FileImageOutputStream(source.toFile())) {
            writer.setOutput(output);
            var parameters = writer.getDefaultWriteParam();
            parameters.setCompressionMode(ImageWriteParam.MODE_DISABLED);
            writer.prepareWriteSequence(null);
            for (var page = 0; page < 112; page++) {
                pixels[0] = (byte) page;
                writer.writeToSequence(new IIOImage(image, null, null), parameters);
            }
            writer.endWriteSequence();
        } finally {
            writer.dispose();
            image.flush();
        }
        assertThat(Files.size(source)).isGreaterThan(321047108L);
        assertThat(Files.size(source)).isGreaterThan(Runtime.getRuntime().maxMemory());
        try (var input = Files.newInputStream(source)) {
            var converted = MineruImagePdfConverter.convert(input, target);
            assertThat(converted.sourcePageCount()).isEqualTo(112);
            assertThat(converted.pdfPageCount()).isEqualTo(112);
        }
        assertThat(Files.size(target)).isGreaterThan(Runtime.getRuntime().maxMemory());
        try (var pdf = Loader.loadPDF(target.toFile())) {
            assertThat(pdf.getNumberOfPages()).isEqualTo(112);
        }
        System.out.printf("TIFF streaming regression: heap=%d sourceBytes=%d pdfBytes=%d pages=112%n",
                Runtime.getRuntime().maxMemory(), Files.size(source), Files.size(target));
    }
}
