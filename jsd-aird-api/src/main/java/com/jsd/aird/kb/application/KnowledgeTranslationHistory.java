package com.jsd.aird.kb.application;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.iam.api.RecordDataScope;
import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class KnowledgeTranslationHistory {
    private final JdbcTemplate jdbc;
    private final AuthorizationService authorization;
    private final KnowledgeFileTranslationService files;
    private final KnowledgePdfTranslationService pdf;

    public KnowledgeTranslationHistory(JdbcTemplate jdbc, AuthorizationService authorization,
            KnowledgeFileTranslationService files, KnowledgePdfTranslationService pdf) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        this.files = files;
        this.pdf = pdf;
    }

    public List<Entry> forVersions(List<UUID> versions) {
        if (versions.isEmpty()) return List.of();
        if (versions.size() > 100) throw new ApiException(ApiErrorCode.BAD_REQUEST, "最多查询 100 个文件版本");
        var actor = ActorContext.required();
        var scope = authorization.resolveScope(new PermissionCheck(actor.organizationId(), actor.userId(),
                "knowledge.view", "KNOWLEDGE", null, "READ"));
        if (!scope.allowed()) throw new ApiException(ApiErrorCode.PERMISSION_DENIED);

        var ids = versions.stream().distinct().toList();
        var args = new ArrayList<Object>();
        args.add(actor.organizationId());
        args.addAll(ids);
        var placeholders = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        var dataScope = new RecordDataScope(scope.scopeType(), actor.userId(), scope.targetIds()).sqlCondition("d", args)
                + com.jsd.aird.iam.api.KnowledgeVisibilitySql.currentCondition("d");
        args.add(actor.userId());
        args.add(pdf.revision());
        args.add("kb-pdf-translation:" + pdf.revision() + ":%");

        var records = jdbc.query("""
                WITH sources AS MATERIALIZED (
                    SELECT d.organization_id, d.id AS document_id, v.id AS version_id, v.original_name,
                           lower(v.content_type) = 'application/pdf' AS pdf, published.id AS publication_id
                    FROM kb.document_version v
                    JOIN kb.document d ON d.id = v.document_id AND d.current_version_no = v.version_no
                    JOIN kb.document_ai_grant g ON g.document_id = d.id AND g.status = 'APPROVED'
                    LEFT JOIN LATERAL (
                        SELECT p.id FROM kb.publication p
                        WHERE p.organization_id = d.organization_id AND p.document_id = d.id AND p.document_version_id = v.id
                        ORDER BY p.publication_no DESC LIMIT 1
                    ) published ON true
                    WHERE d.organization_id = ? AND v.id IN (%s) AND d.lifecycle_status = 'ACTIVE' %s
                ), batches AS MATERIALIZED (
                    SELECT b.*, s.original_name FROM sources s JOIN kb.pdf_translation_batch b
                      ON b.organization_id = s.organization_id AND b.document_id = s.document_id AND b.version_id = s.version_id
                    WHERE s.pdf AND b.user_id = ? AND b.revision = ?
                ), jobs AS (
                    SELECT DISTINCT ON (s.version_id, split_part(j.idempotency_key, ':', 2))
                           s.version_id, s.original_name, s.publication_id, false AS pdf,
                           j.payload_jsonb->>'sourceLanguage' AS source_language,
                           j.payload_jsonb->>'targetLanguage' AS target_language,
                           NULL::uuid AS batch_id, NULL::integer AS first_page, NULL::integer AS last_page,
                           j.status, j.progress, j.idempotency_key, j.updated_at
                    FROM sources s JOIN ops.async_job j ON j.organization_id = s.organization_id
                      AND j.payload_jsonb->>'version' = s.version_id::text
                      AND j.payload_jsonb->>'document' = s.document_id::text
                      AND j.payload_jsonb->>'publication' = s.publication_id::text
                    WHERE NOT s.pdf AND j.job_type = 'KB_TRANSLATE_FILE' AND j.idempotency_key LIKE 'kb-file-translation:%%'
                    ORDER BY s.version_id, split_part(j.idempotency_key, ':', 2), j.created_at DESC, j.id DESC
                ), pages AS (
                    SELECT DISTINCT ON (s.version_id, src.language, src.target, src.page)
                           s.version_id, s.original_name, s.publication_id, true AS pdf,
                           src.language AS source_language, src.target AS target_language,
                           NULL::uuid AS batch_id, src.page AS first_page, src.page AS last_page,
                           j.status, j.progress, NULL::text AS idempotency_key, j.updated_at
                    FROM sources s JOIN ops.async_job j ON j.organization_id = s.organization_id
                      AND j.payload_jsonb->>'version' = s.version_id::text AND j.payload_jsonb->>'document' = s.document_id::text
                    CROSS JOIN LATERAL (
                        SELECT j.payload_jsonb->>'sourceLanguage' AS language, j.payload_jsonb->>'targetLanguage' AS target,
                               CASE WHEN j.job_type = 'KB_TRANSLATE_PDF_PAGE' THEN (j.payload_jsonb->>'page')::integer END AS page
                    ) src
                    WHERE s.pdf AND j.job_type = 'KB_TRANSLATE_PDF_PAGE' AND j.idempotency_key LIKE ?
                      AND NOT EXISTS (SELECT 1 FROM batches b WHERE b.version_id = s.version_id
                        AND b.source_language = src.language AND b.target_language = src.target
                        AND (b.next_page <= b.last_page OR b.failed_pages = 0)
                        AND src.page BETWEEN b.first_page AND b.last_page)
                    ORDER BY s.version_id, src.language, src.target, src.page, j.created_at DESC, j.id DESC
                )
                SELECT * FROM jobs
                UNION ALL SELECT * FROM pages
                UNION ALL SELECT version_id, original_name, NULL, true, source_language, target_language,
                    id, first_page, last_page,
                    CASE WHEN next_page <= last_page THEN 'RUNNING' WHEN failed_pages > 0 THEN 'FAILED' ELSE 'SUCCEEDED' END,
                    (100::bigint * translated_pages / (last_page::bigint - first_page + 1))::integer, NULL, submitted_at
                FROM batches
                ORDER BY updated_at DESC
                """.formatted(placeholders, dataScope), (rs, row) -> new Result(
                new Entry(rs.getObject("version_id", UUID.class), rs.getBoolean("pdf"), rs.getString("source_language"),
                        rs.getString("target_language"), rs.getObject("batch_id", UUID.class),
                        rs.getObject("first_page", Integer.class), rs.getObject("last_page", Integer.class),
                        rs.getString("status"), rs.getInt("progress")), rs.getString("idempotency_key"),
                rs.getObject("publication_id", UUID.class), rs.getString("original_name")), args.toArray());
        return records.stream().filter(this::current).map(Result::entry).toList();
    }

    private boolean current(Result record) {
        var entry = record.entry();
        return entry.pdf() || files.isCurrentJob(record.key(), entry.versionId(), record.publication(), record.originalName(),
                new Languages(entry.sourceLanguage(), entry.targetLanguage()));
    }

    public record Entry(UUID versionId, boolean pdf, String sourceLanguage, String targetLanguage, UUID batchId,
                        Integer firstPage, Integer lastPage, String status, int progress) { }

    private record Result(Entry entry, String key, UUID publication, String originalName) { }
}
