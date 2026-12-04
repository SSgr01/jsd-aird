package com.jsd.aird.kb.infrastructure;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.awt.Color;
import java.awt.image.BufferedImage;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import javax.imageio.ImageIO;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.kb.application.port.KnowledgeRepository.VersionRow;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class KnowledgeMediaTranslationTest {
    @TempDir Path directory;

    @Test
    void usesCachedMineruCoordinatesWithoutRequestingOcrAgain() throws Exception {
        var model = mock(KnowledgeTranslationModel.class);
        var archive = mock(MineruPdfOcrLayer.class);
        var parser = mock(MineruImageDocumentParser.class);
        var organization = UUID.randomUUID();
        var version = mock(VersionRow.class);
        var middle = new ObjectMapper().readTree("""
                {"pdf_info":[{"page_idx":0,"page_size":[300,200],"preproc_blocks":[
                  {"type":"title","lines":[{"spans":[{"type":"text","content":"Source label","bbox":[25,45,220,92]}]}]}
                ]}]}
                """);
        when(archive.cachedPage(organization, version, "hash", 1, directory))
                .thenReturn(new MineruPdfOcrLayer.CachedPage(middle, 0));
        when(model.translate(anyList(), eq(Languages.DEFAULT))).thenReturn(List.of("Translated label"));
        var image = new BufferedImage(300, 200, BufferedImage.TYPE_INT_RGB);
        var graphics = image.createGraphics();
        try {
            graphics.setColor(Color.GRAY);
            graphics.fillRect(0, 0, 300, 200);
        } finally {
            graphics.dispose();
        }
        var source = directory.resolve("source.png");
        ImageIO.write(image, "png", source.toFile());
        var media = new KnowledgeMediaTranslation(model, archive, parser, null, "ffmpeg");
        var output = media.image(source, organization, UUID.randomUUID(), version, "hash", List.of(), Languages.DEFAULT, ignored -> {});
        verifyNoInteractions(parser);
        assertThat(output.cachedFrames()).isEqualTo(1);
        assertThat(output.recognizedFrames()).isZero();
        var translated = ImageIO.read(output.output().toFile());
        assertThat(translated.getRGB(25, 45)).isEqualTo(Color.WHITE.getRGB());
        assertThat(translated.getRGB(0, 0)).isEqualTo(Color.GRAY.getRGB());
    }

    @Test
    void writesTranscriptTranslationAsPlainTextInParagraphOrder() throws Exception {
        var model = mock(KnowledgeTranslationModel.class);
        var source = List.of("Storage temperature: 25 degrees Celsius.", "Sample passed inspection.");
        when(model.translate(source, Languages.DEFAULT)).thenReturn(List.of("储存温度为25摄氏度。", "样品检验合格。"));
        var media = new KnowledgeMediaTranslation(model, null, null, null, "ffmpeg");

        var output = media.audio(directory, source, Languages.DEFAULT, ignored -> {});

        assertThat(output.getFileName().toString()).isEqualTo("translated.txt");
        assertThat(Files.readString(output)).isEqualTo("储存温度为25摄氏度。\n\n样品检验合格。\n");
    }
}
