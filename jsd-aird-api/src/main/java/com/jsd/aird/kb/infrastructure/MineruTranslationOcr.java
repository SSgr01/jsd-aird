package com.jsd.aird.kb.infrastructure;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.kb.api.DocumentParser.ParseContext;
import com.jsd.aird.kb.api.OcrMode;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
public class MineruTranslationOcr {
    private static final String WHERE_PAGE = """
            WHERE organization_id = ? AND version_id = ? AND source_sha256 = ?
              AND page_number = ? AND revision = ?
            """;
    private final MineruDocumentParser parser;
    private final MineruPdfOcrLayer layer;
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final boolean enabled;
    private final String revision;

    public MineruTranslationOcr(MineruDocumentParser parser, MineruPdfOcrLayer layer, JdbcTemplate jdbc,
            ObjectMapper mapper, @Value("${JSD_PDF_TRANSLATION_MINERU_ON_DEMAND:true}") boolean enabled,
            @Value("${JSD_PDF_TRANSLATION_OCR_REVISION:1}") String revision) {
        if (!revision.matches("[a-zA-Z0-9-]{1,32}")) throw new IllegalArgumentException("Invalid translation OCR revision");
        this.parser = parser;
        this.layer = layer;
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.enabled = enabled;
        this.revision = revision;
    }

    public boolean prepare(UUID organization, UUID actor, UUID version, String fingerprint, int pageNumber,
            PDDocument single, Path directory) throws Exception {
        return prepare(organization,actor,version,fingerprint,pageNumber,single,directory,new MineruPdfOcrLayer.Attempt());
    }

    public boolean prepare(UUID organization, UUID actor, UUID version, String fingerprint, int pageNumber,
            PDDocument single, Path directory, MineruPdfOcrLayer.Attempt attempt) throws Exception {
        if (!available(attempt)) return false;
        var cached = jdbc.query("""
                SELECT page_text::text FROM kb.pdf_translation_ocr
                """ + WHERE_PAGE, (rs, row) -> rs.getString(1), organization, version, fingerprint, pageNumber, revision);
        if (!cached.isEmpty() && cached.getFirst() != null) {
            return layer.apply(single, mapper.readValue(cached.getFirst(), MineruPdfOcrLayer.PageText.class), attempt, false);
        }
        if (!parser.isPreciselyConfigured()) {
            attempt.demand = "MINERU_NOT_CONFIGURED";
            return false;
        }
        var owner = UUID.randomUUID();
        int claimed = jdbc.update("""
                INSERT INTO kb.pdf_translation_ocr AS entry
                    (organization_id, version_id, source_sha256, page_number, revision, owner, lease_until)
                VALUES (?, ?, ?, ?, ?, ?, now() + interval '20 minutes')
                ON CONFLICT (organization_id, version_id, source_sha256, page_number, revision)
                DO UPDATE SET owner = excluded.owner, lease_until = excluded.lease_until
                WHERE entry.page_text IS NULL AND entry.lease_until <= now()
                """, organization, version, fingerprint, pageNumber, revision, owner);
        if (claimed == 0) throw new ApiException(ApiErrorCode.SERVER_BUSY, "此页正在识别文字，稍后可复用");
        boolean saved = false;
        try {
            var pageText = recognize(organization, actor, single, directory);
            if (pageText == null) {
                attempt.demand = "NO_PAGE_TEXT";
                return false;
            }
            saved = jdbc.update("""
                    UPDATE kb.pdf_translation_ocr SET page_text = CAST(? AS jsonb)
                    """ + WHERE_PAGE + " AND owner = ?", mapper.writeValueAsString(pageText),
                    organization, version, fingerprint, pageNumber, revision, owner) == 1;
            if (!saved) throw new ApiException(ApiErrorCode.SERVER_BUSY, "此页 OCR 任务已变更");
            return layer.apply(single, pageText, attempt, false);
        } finally {
            if (!saved) jdbc.update("DELETE FROM kb.pdf_translation_ocr " + WHERE_PAGE + " AND owner = ?",
                    organization, version, fingerprint, pageNumber, revision, owner);
        }
    }

    public boolean prepareUpload(UUID organization, UUID actor, PDDocument single, Path directory) throws Exception {
        return prepareUpload(organization,actor,single,directory,new MineruPdfOcrLayer.Attempt());
    }

    private boolean available(MineruPdfOcrLayer.Attempt attempt) {
        if (!enabled) attempt.demand = "DISABLED";
        else if (!layer.configured()) attempt.demand = "OCR_FONT_UNAVAILABLE";
        else return true;
        return false;
    }

    public boolean prepareUpload(UUID organization, UUID actor, PDDocument single, Path directory,
            MineruPdfOcrLayer.Attempt attempt) throws Exception {
        if (!available(attempt)) return false;
        if (!parser.isPreciselyConfigured()) {
            attempt.demand = "MINERU_NOT_CONFIGURED";
            return false;
        }
        var text = recognize(organization, actor, single, directory);
        return layer.apply(single, text, attempt, false);
    }

    private MineruPdfOcrLayer.PageText recognize(UUID organization, UUID actor, PDDocument single, Path directory)
            throws Exception {
        var input = directory.resolve("mineru-input.pdf");
        single.save(input.toFile());
        try (var stream = Files.newInputStream(input)) {
            var context = new ParseContext(organization, actor, null, "application/pdf", Files.size(input),
                    OcrMode.ON, false);
            var parsed = parser.parse(stream, "translation-page.pdf", context);
            var archive = parsed.metadata().get("resultFileId");
            if (archive != null) {
                try {
                    var page = layer.archivedPage(organization,
                            new MineruPdfOcrLayer.ArchivePage(UUID.fromString(archive.toString()), 0), directory);
                    if (page != null) return page;
                } catch (IOException | MineruException | IllegalArgumentException invalid) {
                    org.slf4j.LoggerFactory.getLogger(getClass()).warn("MinerU single-page archive unavailable: {}",
                            invalid.getClass().getSimpleName());
                }
            }
            return MineruPdfOcrLayer.parsedText(parsed.blocks(), 1);
        } catch (MineruException | IOException error) {
            throw new ApiException(ApiErrorCode.AI_PROVIDER_UNAVAILABLE, "MinerU 未能识别此页文字");
        }
    }
}
