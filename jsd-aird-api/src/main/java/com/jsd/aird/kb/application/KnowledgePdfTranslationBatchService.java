package com.jsd.aird.kb.application;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.UUID;

import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Source;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class KnowledgePdfTranslationBatchService {
    private static final int PAGE_PRIORITY = 30;
    private static final int LONG_DOCUMENT_CONFIRMATION_PAGES = 100;
    private final KnowledgePdfTranslationService translations;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public KnowledgePdfTranslationBatchService(KnowledgePdfTranslationService translations, JdbcTemplate jdbc,
            TransactionTemplate transactions) {
        this.translations = translations;
        this.jdbc = jdbc;
        this.transactions = transactions;
    }

    public Submission request(UUID document, UUID version, Languages languages, Integer firstPage, Integer lastPage,
            boolean confirmed) {
        return request(document, version, languages, firstPage, lastPage, confirmed, false);
    }

    public Submission request(UUID document, UUID version, Languages languages, Integer firstPage, Integer lastPage,
            boolean confirmed, boolean regenerate) {
        if ((firstPage == null) != (lastPage == null)
                || (firstPage != null && (firstPage < 1 || lastPage < firstPage))) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "请输入有效的起止页码");
        }
        var source = source(document, version, languages);
        int pageCount = translations.pageCount(source);
        int first = firstPage == null ? 1 : firstPage;
        int last = lastPage == null ? pageCount : lastPage;
        if (first > last || last > pageCount) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "页码超出 PDF 范围");
        }
        if (firstPage == null && !confirmed && pageCount >= LONG_DOCUMENT_CONFIRMATION_PAGES) {
            int cachedPages = regenerate ? 0 : Math.min(pageCount, translations.countCachedPages(source));
            if (pageCount - cachedPages >= LONG_DOCUMENT_CONFIRMATION_PAGES) {
                return new Submission(null, new Confirmation(pageCount, cachedPages));
            }
        }
        var sourceColumn = document == null ? "upload_id" : "document_id, version_id";
        var sourceValues = document == null ? "?" : "?, ?";
        var args = new java.util.ArrayList<Object>(java.util.List.of(UUID.randomUUID(), source.organization(), source.user()));
        if (document != null) args.add(document);
        args.addAll(java.util.List.of(version, translations.revision(), source.sourceLanguage(), source.targetLanguage(),
                first, last, first, regenerate));
        var batch = jdbc.queryForObject("""
                INSERT INTO kb.pdf_translation_batch AS batch
                    (id, organization_id, user_id, %s, revision,
                     source_language, target_language, first_page, last_page, next_page, regenerate)
                VALUES (?, ?, ?, %s, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (organization_id, user_id, %s, revision,
                             source_language, target_language, first_page, last_page)
                DO UPDATE SET submitted_at = now(),
                    regenerate = CASE WHEN batch.next_page > batch.last_page THEN excluded.regenerate ELSE batch.regenerate END,
                    next_page = CASE WHEN batch.next_page > batch.last_page AND (batch.failed_pages > 0 OR excluded.regenerate)
                                THEN batch.first_page ELSE batch.next_page END,
                    translated_pages = CASE WHEN batch.next_page > batch.last_page AND (batch.failed_pages > 0 OR excluded.regenerate)
                                       THEN 0 ELSE batch.translated_pages END,
                    failed_pages = CASE WHEN batch.next_page > batch.last_page THEN 0 ELSE batch.failed_pages END,
                    next_check_at = least(batch.next_check_at, now())
                RETURNING *
                """.formatted(sourceColumn, sourceValues, sourceColumn), (rs, row) -> read(rs).view(), args.toArray());
        return new Submission(batch, null);
    }

    public View latest(UUID document, UUID version, Languages languages) {
        var source = source(document, version, languages);
        translations.requireTranslatable(source);
        return jdbc.query("""
                SELECT * FROM kb.pdf_translation_batch
                WHERE organization_id = ? AND user_id = ? AND document_id = ? AND version_id = ?
                  AND revision = ? AND source_language = ? AND target_language = ?
                ORDER BY submitted_at DESC, id DESC LIMIT 1
                """, (rs, row) -> read(rs).view(), source.organization(), source.user(), document, version,
                translations.revision(), source.sourceLanguage(), source.targetLanguage()).stream().findFirst().orElse(null);
    }

    public View find(UUID document, UUID version, Languages languages, UUID batchId) {
        var source = source(document, version, languages);
        translations.requireTranslatable(source);
        return jdbc.query("""
                SELECT * FROM kb.pdf_translation_batch
                WHERE id = ? AND organization_id = ? AND user_id = ?
                  AND document_id IS NOT DISTINCT FROM CAST(? AS uuid) AND coalesce(version_id, upload_id) = ?
                  AND revision = ? AND source_language = ? AND target_language = ?
                """, (rs, row) -> read(rs).view(), batchId, source.organization(), source.user(), document, version,
                translations.revision(), source.sourceLanguage(), source.targetLanguage()).stream().findFirst()
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "翻译任务不存在"));
    }

    public boolean advanceNext() {
        return Boolean.TRUE.equals(transactions.execute(transaction -> {
            var batches = jdbc.query("""
                    SELECT * FROM kb.pdf_translation_batch
                    WHERE revision = ? AND next_page <= last_page AND next_check_at <= now()
                    ORDER BY next_check_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
                    """, (rs, row) -> read(rs), translations.revision());
            if (batches.isEmpty()) return false;
            advance(batches.getFirst());
            return true;
        }));
    }

    private void advance(Batch batch) {
        var source = batch.source();
        KnowledgePdfTranslationService.View page;
        try {
            page = translations.status(source);
            if (batch.regenerate() && !batch.waiting() && "TRANSLATED".equals(page.status())) {
                page = translations.request(source, PAGE_PRIORITY, true);
            } else if (("AVAILABLE".equals(page.status()) || "FAILED".equals(page.status())) && !batch.waiting()) {
                page = translations.request(source, PAGE_PRIORITY);
            }
        } catch (ApiException error) {
            if (error.errorCode() != ApiErrorCode.NOT_FOUND && error.errorCode() != ApiErrorCode.OPERATION_FORBIDDEN
                    && error.errorCode() != ApiErrorCode.PERMISSION_DENIED
                    && error.errorCode() != ApiErrorCode.AI_PROVIDER_UNAVAILABLE) throw error;
            page = new KnowledgePdfTranslationService.View("UNAVAILABLE", null);
        }
        switch (page.status()) {
            case "TRANSLATED" -> save(batch, batch.nextPage() + 1, false, 1, 0, 0);
            case "FAILED" -> save(batch, batch.nextPage() + 1, false, 0, 1, 0);
            case "UNAVAILABLE" -> save(batch, (long) batch.lastPage() + 1, false, 0,
                    (int) (batch.lastPage() - batch.nextPage() + 1), 0);
            case "AVAILABLE" -> save(batch, batch.nextPage(), false, 0, 0, 2);
            default -> save(batch, batch.nextPage(), true, 0, 0, 2);
        }
    }

    private void save(Batch batch, long nextPage, boolean waiting, int translated, int failed, int delaySeconds) {
        jdbc.update("""
                UPDATE kb.pdf_translation_batch
                SET next_page = ?, waiting_for_page = ?, translated_pages = translated_pages + ?,
                    failed_pages = failed_pages + ?, next_check_at = now() + (? * interval '1 second')
                WHERE id = ?
                """, nextPage, waiting, translated, failed, delaySeconds, batch.id());
    }

    private static Source source(UUID document, UUID version, Languages languages) {
        var actor = ActorContext.required();
        return new Source(actor.organizationId(), actor.userId(), document, version, 1, languages);
    }

    private static Batch read(ResultSet rs) throws SQLException {
        long nextPage = rs.getLong("next_page");
        var document = rs.getObject("document_id", UUID.class);
        return new Batch(rs.getObject("id", UUID.class), new Source(rs.getObject("organization_id", UUID.class),
                rs.getObject("user_id", UUID.class), document,
                rs.getObject(document == null ? "upload_id" : "version_id", UUID.class), (int) Math.min(Integer.MAX_VALUE, nextPage),
                rs.getString("source_language"), rs.getString("target_language")),
                rs.getInt("first_page"), rs.getInt("last_page"), nextPage, rs.getBoolean("waiting_for_page"),
                rs.getInt("translated_pages"), rs.getInt("failed_pages"), rs.getBoolean("regenerate"));
    }

    public record View(UUID id, int firstPage, int lastPage, int translatedPages, int failedPages, boolean processing) { }
    public record Submission(View batch, Confirmation confirmation) { }
    public record Confirmation(int totalPages, int cachedPages) { }

    private record Batch(UUID id, Source source, int firstPage, int lastPage, long nextPage, boolean waiting,
            int translatedPages, int failedPages, boolean regenerate) {
        View view() {
            return new View(id, firstPage, lastPage, translatedPages, failedPages, nextPage <= lastPage);
        }
    }
}
