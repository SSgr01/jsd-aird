package com.jsd.aird.kb.infrastructure;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import com.jsd.aird.kb.application.port.KnowledgeRepository;
import com.jsd.aird.shared.observability.QueryPhases;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapperResultSetExtractor;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class JdbcKnowledgeRepository implements KnowledgeRepository {

    private static final String CURRENT_DOCUMENT_VERSIONS = """
            FROM kb.document d
            JOIN kb.document_version v ON v.document_id = d.id AND v.version_no = d.current_version_no
            """;
    private static final String DOCUMENT_ORDER = "ORDER BY d.updated_at DESC, d.id";
    private static final int SCOPED_VECTOR_EXACT_CHUNKS = 1024;
    private static final int BM25_TERM_POSTING_PROBE_LIMIT = 16384;
    private static final int CHUNK_WRITE_BATCH_ROWS = 128;
    private static final long CHUNK_WRITE_BATCH_TEXT_BYTES = 1024 * 1024;
    private static final int TERM_WRITE_BATCH_ROWS = 512;

    private final JdbcTemplate jdbc;
    @org.springframework.beans.factory.annotation.Value("${app.ai.embedding.ef-search:100}")
    private int efSearch=100;

    public JdbcKnowledgeRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public List<ResearchDocument> researchDocuments(UUID organizationId, int offset, int limit) {
        return jdbc.query("""
            SELECT d.id, d.current_publication_id, p.document_version_id, d.title
            FROM kb.document d JOIN kb.publication p ON p.id=d.current_publication_id
            JOIN kb.document_ai_grant g ON g.document_id=d.id AND g.organization_id=d.organization_id
            WHERE d.organization_id=? AND d.lifecycle_status='ACTIVE'
              AND g.status='APPROVED' AND p.status='CURRENT'
            """ + visibilityClause() + " ORDER BY d.id LIMIT ? OFFSET ?",  (rs, index) -> new ResearchDocument(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                rs.getObject(3, UUID.class), rs.getString(4)), organizationId, Math.min(501, limit), Math.max(0, offset));
    }

    @Override
    @Transactional(readOnly = true)
    public List<ResearchDocument> researchTitleMatches(UUID organizationId, List<String> titles) {
        return jdbc.query(("""
            WITH terms AS MATERIALIZED (
                SELECT term, %s AS value FROM unnest(?::text[]) AS input(term)
            ), literal_matches AS MATERIALIZED (
                SELECT d.id, d.organization_id, d.current_publication_id, d.current_version_no, d.title, d.source_info_jsonb, d.created_by, d.department_id
                FROM kb.document d
                WHERE d.organization_id = ? AND d.lifecycle_status = 'ACTIVE'
                  AND EXISTS (SELECT 1 FROM terms WHERE length(value) >= 8 AND starts_with(d.title, term))
            """ + visibilityClause() + """
            ), title_matches AS MATERIALIZED (
                SELECT * FROM literal_matches
                UNION ALL
                SELECT d.id, d.organization_id, d.current_publication_id, d.current_version_no, d.title, d.source_info_jsonb, d.created_by, d.department_id
                FROM kb.document d
                WHERE NOT EXISTS (SELECT 1 FROM literal_matches)
                  AND d.organization_id = ? AND d.lifecycle_status = 'ACTIVE'
                  AND EXISTS (SELECT 1 FROM terms WHERE length(value) >= 8 AND starts_with(%s, value))
            )
            SELECT d.id, p.id, p.document_version_id, d.title
            FROM title_matches d
            JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
            JOIN kb.document_version v ON v.id = p.document_version_id
                AND v.document_id = d.id AND v.version_no = d.current_version_no
            JOIN kb.document_ai_grant g ON g.document_id = d.id AND g.organization_id = d.organization_id
            WHERE g.status = 'APPROVED'
              AND EXISTS (SELECT 1 FROM terms WHERE length(value) >= 8 AND starts_with(%s, value))
              AND EXISTS (SELECT 1 FROM ops.file_object f
                  WHERE f.id = v.file_object_id AND f.organization_id = d.organization_id AND f.status <> 'DELETED')
              AND EXISTS (SELECT 1 FROM kb.document_chunk c
                  WHERE c.document_id = d.id AND c.document_version_id = v.id
                    AND c.review_revision_id = p.review_revision_id AND c.chunk_role = 'CHILD')
            """ + visibilityClause() + """
            ORDER BY d.id
            LIMIT 2
            """).formatted(normalizedTitle("term"), normalizedTitle("d.title"),
                normalizedTitle("coalesce(p.metadata_snapshot_jsonb->>'title', d.title)")),
            (rs, index) -> new ResearchDocument(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class),
                rs.getObject(3, UUID.class), rs.getString(4)), titles.toArray(String[]::new), organizationId, organizationId);
    }

    private static String normalizedTitle(String expression) {
        return "lower(regexp_replace(normalize(" + expression + ",NFKC),'[^a-zA-Z0-9一-龥]','','g'))";
    }

    @Override
    public Map<UUID, UUID> currentPublicationIds(UUID organizationId, java.util.Set<UUID> documentIds) {
        if (documentIds.isEmpty()) return Map.of();
        var publications = new HashMap<UUID, UUID>();
        jdbc.query("""
                SELECT id, current_publication_id FROM kb.document
                WHERE organization_id = ? AND id = ANY(?::uuid[]) AND current_publication_id IS NOT NULL
                """, rs -> {
            publications.put(rs.getObject("id", UUID.class), rs.getObject("current_publication_id", UUID.class));
        }, organizationId, documentIds.toArray(UUID[]::new));
        return publications;
    }

    @Override public void lockCategory(UUID organizationId,UUID categoryId){
        if(jdbc.query("SELECT id FROM kb.document_category WHERE organization_id=? AND id=? FOR UPDATE",(rs,n)->rs.getObject(1,UUID.class),organizationId,categoryId).isEmpty())
            throw new com.jsd.aird.shared.error.ApiException(com.jsd.aird.shared.error.ApiErrorCode.NOT_FOUND,"分类不存在");
    }

    @Override public void lockDocument(UUID organizationId, UUID documentId) {
        if(jdbc.query("SELECT id FROM kb.document WHERE organization_id=? AND id=? FOR UPDATE",(rs,n)->rs.getObject(1,UUID.class),organizationId,documentId).isEmpty())
            throw new com.jsd.aird.shared.error.ApiException(com.jsd.aird.shared.error.ApiErrorCode.NOT_FOUND,"知识文档不存在");
    }

    @Override
    public void insertDocument(NewDocument document) {
        jdbc.update("""
                INSERT INTO kb.document (id, organization_id, title, library_scope, category_id, created_by)
                VALUES (?, ?, ?, ?, ?, ?)
                """, document.id(), document.organizationId(), document.title(),
                document.scope(), document.categoryId(), document.actorId());
    }

    @Override
    public void insertVersion(NewVersion version) {
        jdbc.update("""
                INSERT INTO kb.document_version (
                    id, document_id, version_no, file_object_id, original_name,
                    content_type, size_bytes, sha256, ocr_mode, allow_agent_fallback
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, version.id(), version.documentId(), version.versionNo(), version.fileObjectId(),
                version.originalName(), version.contentType(), version.size(), version.sha256(),
                version.ocrMode(), version.allowAgentFallback());
    }

    @Override
    public Optional<DocumentRow> findDocument(UUID organizationId, UUID documentId) {
        return jdbc.query(documentQuery(CURRENT_DOCUMENT_VERSIONS, "WHERE d.organization_id = ? AND d.id = ?"), this::mapDocument,
                organizationId, documentId).stream().findFirst();
    }

    @Override
    public List<DocumentRow> listDocuments(UUID organizationId, String keyword, String status,
                                           String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                                           int page, int size) {
        return listDocuments(organizationId, keyword, status, scope, categoryId,
                lifecycleStatus, reviewStatus, null, page, size);
    }

    @Override
    public List<DocumentRow> listDocuments(UUID organizationId, String keyword, String status,
                                           String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                                           java.util.Set<UUID> allowedDocumentIds, int page, int size) {
        return listDocuments(organizationId, keyword, status, scope, categoryId, lifecycleStatus, reviewStatus,
                allowedDocumentIds, page, size, com.jsd.aird.iam.api.RecordDataScope.all());
    }

    @Override
    public List<DocumentRow> listDocuments(UUID organizationId, String keyword, String status,
                                           String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                                           java.util.Set<UUID> allowedDocumentIds, int page, int size,
                                           com.jsd.aird.iam.api.RecordDataScope dataScope) {
        return listDocuments(organizationId, keyword, status, scope, categoryId, lifecycleStatus, reviewStatus,
                null, allowedDocumentIds, page, size, dataScope);
    }

    @Override
    public List<DocumentRow> listDocuments(UUID organizationId, String keyword, String status,
                                           String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                                           Boolean translated, Set<UUID> allowedDocumentIds, int page, int size,
                                           com.jsd.aird.iam.api.RecordDataScope dataScope) {
        if (allowedDocumentIds != null && allowedDocumentIds.isEmpty()) return List.of();
        var normalizedKeyword = blankToNull(keyword);
        var normalizedStatus = blankToNull(status);
        var projectClause = documentIdClause(allowedDocumentIds);
        var args = new java.util.ArrayList<Object>(java.util.Arrays.asList(organizationId, normalizedKeyword, normalizedKeyword,
                normalizedKeyword, normalizedKeyword, normalizedStatus, normalizedStatus,
                blankToNull(scope), blankToNull(scope), categoryId, categoryId,
                blankToNull(lifecycleStatus), blankToNull(lifecycleStatus),
                blankToNull(reviewStatus), blankToNull(reviewStatus)));
        var dataScopeClause = dataScope.sqlCondition("d", args) + visibilityClause();
        // Limit the matching document/version pairs before joining display metadata.
        var sql = """
                WITH document_page AS MATERIALIZED (
                    SELECT d.id AS document_id, v.id AS version_id
                """ + CURRENT_DOCUMENT_VERSIONS + """
                WHERE d.organization_id = ?
                  AND (CAST(? AS text) IS NULL OR d.title ILIKE '%' || ? || '%' OR v.original_name ILIKE '%' || ? || '%'
                    OR EXISTS (SELECT 1 FROM kb.document_bibliography b WHERE b.organization_id=d.organization_id
                        AND b.version_id=v.id AND b.search_text ILIKE '%' || ? || '%'))
                  AND (CAST(? AS text) IS NULL OR d.status = ?)
                  AND (CAST(? AS text) IS NULL OR d.library_scope = ?)
                  AND (CAST(? AS uuid) IS NULL OR d.category_id = ?)
                  AND (CAST(? AS text) IS NULL OR d.lifecycle_status = ?)
                  AND (CAST(? AS text) IS NULL OR v.review_status = ?)
                """ + dataScopeClause + translationClause(translated) + "\n" + projectClause + DOCUMENT_ORDER + """

                    LIMIT ? OFFSET ?
                )
                """ + documentQuery("""
                FROM document_page page
                JOIN kb.document d ON d.id = page.document_id
                JOIN kb.document_version v ON v.id = page.version_id
                """, DOCUMENT_ORDER);
        if (allowedDocumentIds != null) args.addAll(allowedDocumentIds);
        args.add(size);
        args.add(Math.max(0L, (long) page - 1) * size);
        return jdbc.query(sql, this::mapDocument, args.toArray());
    }

    @Override
    public long countDocuments(UUID organizationId, String keyword, String status,
                               String scope, UUID categoryId, String lifecycleStatus, String reviewStatus) {
        return countDocuments(organizationId, keyword, status, scope, categoryId,
                lifecycleStatus, reviewStatus, null);
    }

    @Override
    public long countDocuments(UUID organizationId, String keyword, String status,
                               String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                               java.util.Set<UUID> allowedDocumentIds) {
        return countDocuments(organizationId, keyword, status, scope, categoryId, lifecycleStatus, reviewStatus,
                allowedDocumentIds, com.jsd.aird.iam.api.RecordDataScope.all());
    }

    @Override
    public long countDocuments(UUID organizationId, String keyword, String status,
                               String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                               java.util.Set<UUID> allowedDocumentIds,
                               com.jsd.aird.iam.api.RecordDataScope dataScope) {
        return countDocuments(organizationId, keyword, status, scope, categoryId, lifecycleStatus, reviewStatus,
                null, allowedDocumentIds, dataScope);
    }

    @Override
    public long countDocuments(UUID organizationId, String keyword, String status,
                               String scope, UUID categoryId, String lifecycleStatus, String reviewStatus,
                               Boolean translated, Set<UUID> allowedDocumentIds,
                               com.jsd.aird.iam.api.RecordDataScope dataScope) {
        if (allowedDocumentIds != null && allowedDocumentIds.isEmpty()) return 0;
        var normalizedKeyword = blankToNull(keyword);
        var normalizedStatus = blankToNull(status);
        var args = new java.util.ArrayList<Object>(java.util.Arrays.asList(organizationId, normalizedKeyword, normalizedKeyword,
                normalizedKeyword, normalizedKeyword, normalizedStatus, normalizedStatus,
                blankToNull(scope), blankToNull(scope), categoryId, categoryId,
                blankToNull(lifecycleStatus), blankToNull(lifecycleStatus),
                blankToNull(reviewStatus), blankToNull(reviewStatus)));
        var dataScopeClause = dataScope.sqlCondition("d", args) + visibilityClause();
        if (allowedDocumentIds != null) args.addAll(allowedDocumentIds);
        return jdbc.queryForObject("""
                SELECT count(*)
                """ + CURRENT_DOCUMENT_VERSIONS + """
                WHERE d.organization_id = ?
                  AND (CAST(? AS text) IS NULL OR d.title ILIKE '%' || ? || '%' OR v.original_name ILIKE '%' || ? || '%'
                    OR EXISTS (SELECT 1 FROM kb.document_bibliography b WHERE b.organization_id=d.organization_id
                        AND b.version_id=v.id AND b.search_text ILIKE '%' || ? || '%'))
                  AND (CAST(? AS text) IS NULL OR d.status = ?)
                  AND (CAST(? AS text) IS NULL OR d.library_scope = ?)
                  AND (CAST(? AS uuid) IS NULL OR d.category_id = ?)
                  AND (CAST(? AS text) IS NULL OR d.lifecycle_status = ?)
                  AND (CAST(? AS text) IS NULL OR v.review_status = ?)
                """ + dataScopeClause + translationClause(translated) + "\n" + documentIdClause(allowedDocumentIds), Long.class, args.toArray());
    }

    private String translationClause(Boolean translated) {
        if (translated == null) return "";
        return (translated ? " AND EXISTS " : " AND NOT EXISTS ") + """
                (SELECT 1 FROM ops.async_job j
                 WHERE j.organization_id = d.organization_id
                   AND j.job_type IN ('KB_TRANSLATE_FILE', 'KB_TRANSLATE_PDF_PAGE')
                   AND j.status = 'SUCCEEDED'
                   AND j.payload_jsonb->>'document' = d.id::text
                   AND j.payload_jsonb->>'version' = v.id::text)
                """;
    }

    private String documentIdClause(java.util.Set<UUID> allowedDocumentIds) {
        if (allowedDocumentIds == null) return "";
        return " AND d.id IN (" + String.join(",", java.util.Collections.nCopies(allowedDocumentIds.size(), "?")) + ")\n";
    }

    @Override
    public List<CategoryRow> listCategories(UUID organizationId, String scope) {
        return listCategories(organizationId, scope, com.jsd.aird.iam.api.RecordDataScope.all());
    }

    @Override
    public List<CategoryRow> listCategories(UUID organizationId, String scope,
                                            com.jsd.aird.iam.api.RecordDataScope dataScope) {
        var normalizedScope = blankToNull(scope);
        var args = new java.util.ArrayList<Object>();
        var scopeClause = dataScope.sqlCondition("d", args) + visibilityClause();
        args.add(organizationId); args.add(normalizedScope); args.add(normalizedScope);
        return jdbc.query("""
                SELECT c.id, c.scope, c.name, c.description, c.sort_order, count(d.id) AS document_count
                FROM kb.document_category c
                LEFT JOIN kb.document d ON d.category_id = c.id
                    AND d.organization_id = c.organization_id
                """ + scopeClause + "\n" + """
                WHERE c.organization_id = ? AND (CAST(? AS text) IS NULL OR c.scope = ?)
                GROUP BY c.id, c.scope, c.name, c.description, c.sort_order, c.created_at
                ORDER BY c.sort_order, c.created_at
                """, (rs, n) -> new CategoryRow(rs.getObject("id", UUID.class), rs.getString("scope"),
                        rs.getString("name"), rs.getString("description"), rs.getInt("sort_order"), rs.getLong("document_count")),
                args.toArray());
    }

    @Override
    public Optional<CategoryRow> findCategory(UUID organizationId, UUID categoryId) {
        return jdbc.query("""
                SELECT c.id, c.scope, c.name, c.description, c.sort_order, count(d.id) AS document_count
                FROM kb.document_category c
                LEFT JOIN kb.document d ON d.category_id = c.id AND d.organization_id = c.organization_id
                """ + visibilityClause() + """
                WHERE c.organization_id = ? AND c.id = ?
                GROUP BY c.id, c.scope, c.name, c.description, c.sort_order, c.created_at
                """, (rs, n) -> new CategoryRow(rs.getObject("id", UUID.class), rs.getString("scope"),
                        rs.getString("name"), rs.getString("description"), rs.getInt("sort_order"), rs.getLong("document_count")),
                organizationId, categoryId).stream().findFirst();
    }

    @Override
    public Optional<CategoryRow> findDefaultCategory(UUID organizationId, String scope) {
        return jdbc.query("""
                SELECT c.id, c.scope, c.name, c.description, c.sort_order, count(d.id) AS document_count
                FROM kb.document_category c
                LEFT JOIN kb.document d ON d.category_id = c.id AND d.organization_id = c.organization_id
                """ + visibilityClause() + """
                WHERE c.organization_id = ? AND c.scope = ? AND c.name = '未分类'
                GROUP BY c.id, c.scope, c.name, c.description, c.sort_order, c.created_at
                """, (rs, n) -> new CategoryRow(rs.getObject("id", UUID.class), rs.getString("scope"),
                        rs.getString("name"), rs.getString("description"), rs.getInt("sort_order"), rs.getLong("document_count")),
                organizationId, scope).stream().findFirst();
    }

    @Override
    public void lockCategoryName(UUID organizationId, String scope, String name) {
        var lockKey = organizationId + ":knowledge-category:" + scope + ":"
                + name.trim().toLowerCase(java.util.Locale.ROOT);
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(CAST(? AS text), 0))",
                rs -> null, lockKey);
    }

    @Override
    public boolean categoryNameExists(UUID organizationId, String scope, String name, UUID excludingCategoryId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (
                    SELECT 1 FROM kb.document_category
                    WHERE organization_id = ? AND scope = ?
                      AND lower(btrim(name)) = lower(btrim(?))
                      AND (CAST(? AS uuid) IS NULL OR id <> CAST(? AS uuid))
                )
                """, Boolean.class, organizationId, scope, name, excludingCategoryId, excludingCategoryId));
    }

    @Override
    public CategoryRow createCategory(UUID organizationId, UUID actorId, String scope, String name, String description) {
        var id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO kb.document_category (id, organization_id, scope, name, description, sort_order, created_by)
                VALUES (?, ?, ?, ?, ?, coalesce((SELECT max(sort_order) + 1 FROM kb.document_category WHERE organization_id = ? AND scope = ?), 1), ?)
                """, id, organizationId, scope, name, description, organizationId, scope, actorId);
        return findCategory(organizationId, id).orElseThrow();
    }

    @Override
    public CategoryRow renameCategory(UUID organizationId, UUID categoryId, String name, String description) {
        jdbc.update("UPDATE kb.document_category SET name = ?, description = ?, updated_at = now() WHERE organization_id = ? AND id = ?",
                name, description, organizationId, categoryId);
        return findCategory(organizationId, categoryId).orElseThrow();
    }

    @Override
    @Transactional
    public void deleteCategory(UUID organizationId, UUID categoryId, UUID replacementCategoryId) {
        if (replacementCategoryId != null) {
            jdbc.update("""
                    UPDATE kb.document SET category_id = ?
                    WHERE organization_id = ? AND category_id = ?
                    """, replacementCategoryId, organizationId, categoryId);
        } else if (jdbc.queryForObject("SELECT count(*) FROM kb.document WHERE organization_id = ? AND category_id = ?",
                Long.class, organizationId, categoryId) > 0) {
            throw new IllegalStateException("分类仍有文档，请先选择替代分类");
        }
        jdbc.update("DELETE FROM kb.document_category WHERE organization_id = ? AND id = ?", organizationId, categoryId);
    }

    @Override
    public void assignCategory(UUID organizationId, UUID documentId, UUID categoryId) {
        jdbc.update("""
                UPDATE kb.document d SET category_id = ?, library_scope = c.scope, updated_at = now()
                FROM kb.document_category c
                WHERE d.organization_id = ? AND d.id = ? AND c.organization_id = d.organization_id AND c.id = ?
                """, categoryId, organizationId, documentId, categoryId);
    }

    @Override
    public void renameDocument(UUID organizationId, UUID documentId, String title) {
        jdbc.update("UPDATE kb.document SET title = ?, updated_at = now() WHERE organization_id = ? AND id = ?",
                title, organizationId, documentId);
    }

    @Override
    public void deleteDocument(UUID organizationId, UUID documentId) {
        jdbc.update("DELETE FROM kb.document WHERE organization_id = ? AND id = ?", organizationId, documentId);
    }

    @Override
    public Optional<VersionRow> findVersion(UUID organizationId, UUID versionId) {
        return jdbc.query("""
                SELECT v.id, v.document_id, v.version_no, v.file_object_id, v.original_name,
                       v.content_type, v.size_bytes, v.sha256, v.status, v.parser_version, v.error_message,
                       v.review_status, v.review_revision, v.ocr_mode, v.allow_agent_fallback,
                       v.effective_ocr, v.parser_mode, v.parser_metadata_jsonb
                FROM kb.document_version v
                JOIN kb.document d ON d.id = v.document_id
                WHERE d.organization_id = ? AND v.id = ?
                """, (rs, rowNum) -> new VersionRow(
                rs.getObject("id", UUID.class), rs.getObject("document_id", UUID.class), rs.getInt("version_no"),
                rs.getObject("file_object_id", UUID.class), rs.getString("original_name"),
                rs.getString("content_type"), rs.getLong("size_bytes"), rs.getString("sha256"),
                rs.getString("status"), rs.getString("parser_version"), rs.getString("error_message"),
                rs.getString("review_status"), rs.getInt("review_revision"), rs.getString("ocr_mode"),
                rs.getBoolean("allow_agent_fallback"), (Boolean) rs.getObject("effective_ocr"),
                rs.getString("parser_mode"), rs.getString("parser_metadata_jsonb")
        ), organizationId, versionId).stream().findFirst();
    }

    @Override
    public List<VersionRow> listVersions(UUID organizationId, UUID documentId) {
        return jdbc.query("""
                SELECT v.id, v.document_id, v.version_no, v.file_object_id, v.original_name,
                       v.content_type, v.size_bytes, v.sha256, v.status, v.parser_version, v.error_message,
                       v.review_status, v.review_revision, v.ocr_mode, v.allow_agent_fallback,
                       v.effective_ocr, v.parser_mode, v.parser_metadata_jsonb
                FROM kb.document_version v
                JOIN kb.document d ON d.id = v.document_id
                WHERE d.organization_id = ? AND d.id = ?
                ORDER BY v.version_no DESC
                """, (rs, rowNum) -> new VersionRow(
                rs.getObject("id", UUID.class), rs.getObject("document_id", UUID.class), rs.getInt("version_no"),
                rs.getObject("file_object_id", UUID.class), rs.getString("original_name"),
                rs.getString("content_type"), rs.getLong("size_bytes"), rs.getString("sha256"),
                rs.getString("status"), rs.getString("parser_version"), rs.getString("error_message"),
                rs.getString("review_status"), rs.getInt("review_revision"), rs.getString("ocr_mode"),
                rs.getBoolean("allow_agent_fallback"), (Boolean) rs.getObject("effective_ocr"),
                rs.getString("parser_mode"), rs.getString("parser_metadata_jsonb")
        ), organizationId, documentId);
    }

    @Override
    public void updateVersionParsingPolicy(UUID organizationId, UUID versionId, String ocrMode,
                                           boolean allowAgentFallback) {
        jdbc.update("""
                UPDATE kb.document_version v
                SET ocr_mode = ?, allow_agent_fallback = ?, effective_ocr = NULL,
                    parser_mode = NULL, parser_metadata_jsonb = '{}'::jsonb, updated_at = now()
                FROM kb.document d
                WHERE d.id = v.document_id AND d.organization_id = ? AND v.id = ?
                """, ocrMode, allowAgentFallback, organizationId, versionId);
    }

    @Override
    public void updateVersionParseOutcome(UUID organizationId, UUID versionId, Boolean effectiveOcr,
                                          String parserMode, String parserMetadataJson) {
        jdbc.update("""
                UPDATE kb.document_version v
                SET effective_ocr = ?, parser_mode = ?, parser_metadata_jsonb = CAST(? AS jsonb), updated_at = now()
                FROM kb.document d
                WHERE d.id = v.document_id AND d.organization_id = ? AND v.id = ?
                """, effectiveOcr, parserMode, parserMetadataJson == null ? "{}" : parserMetadataJson,
                organizationId, versionId);
    }

    @Override
    public void updateCurrentVersion(UUID organizationId, UUID documentId, int versionNo) {
        jdbc.update("""
                UPDATE kb.document
                SET current_version_no = ?, status = 'QUEUED', scan_status = 'PENDING',
                    parse_error = NULL, updated_at = now()
                WHERE organization_id = ? AND id = ?
                """, versionNo, organizationId, documentId);
    }

    @Override
    public void updateProcessing(UUID documentId, UUID versionId) {
        jdbc.update("UPDATE kb.document SET status = 'PROCESSING', parse_error = NULL, updated_at = now() WHERE id = ?",
                documentId);
        jdbc.update("UPDATE kb.document_version SET status = 'PROCESSING', error_message = NULL, updated_at = now() WHERE id = ?",
                versionId);
    }

    @Override
    public void updateScanStatus(UUID documentId, String scanStatus) {
        jdbc.update("UPDATE kb.document SET scan_status = ?, updated_at = now() WHERE id = ?", scanStatus, documentId);
    }

    @Override
    public Optional<ChunkAnchorRow> findChunkAnchor(UUID organizationId, UUID chunkId) {
        if (chunkId == null) return Optional.empty();
        return Optional.ofNullable(findChunkAnchors(organizationId, List.of(chunkId)).get(chunkId));
    }

    @Override
    public Map<UUID, ChunkAnchorRow> findChunkAnchors(UUID organizationId, List<UUID> chunkIds) {
        if (chunkIds.isEmpty()) return Map.of();
        var anchors = new HashMap<UUID, ChunkAnchorRow>();
        jdbc.query("""
                SELECT c.id, c.page_no, c.sheet_name, c.cell_range, c.paragraph_id, c.bbox_jsonb,
                       c.start_time_ms, c.end_time_ms, c.section, c.source_anchor_jsonb,
                       c.source_anchors_jsonb, c.review_node_ids_jsonb, c.source_node_keys_jsonb
                FROM kb.document_chunk c JOIN kb.document d ON d.id = c.document_id
                WHERE d.organization_id = ? AND c.id = ANY(?::uuid[])
                """, rs -> {
            anchors.put(rs.getObject("id", UUID.class), mapChunkAnchor(rs));
        }, organizationId, chunkIds.toArray(UUID[]::new));
        return anchors;
    }

    private ChunkAnchorRow mapChunkAnchor(ResultSet rs) throws SQLException {
        return new ChunkAnchorRow((Integer) rs.getObject("page_no"), rs.getString("sheet_name"),
                rs.getString("cell_range"), rs.getString("paragraph_id"), parseDoubles(rs.getString("bbox_jsonb")),
                (Long) rs.getObject("start_time_ms"), (Long) rs.getObject("end_time_ms"), rs.getString("section"),
                rs.getString("source_anchor_jsonb"), rs.getString("source_anchors_jsonb"),
                parseUuids(rs.getString("review_node_ids_jsonb")), parseUuids(rs.getString("source_node_keys_jsonb")));
    }

    @Override
    public Map<UUID, PublishedFileVersion> findPublishedFileVersions(UUID organizationId, List<UUID> versionIds) {
        if (versionIds.isEmpty()) return Map.of();
        var versions = new HashMap<UUID, PublishedFileVersion>();
        jdbc.query("""
                SELECT v.id, d.id AS document_id, v.file_object_id, v.original_name, v.content_type,
                       v.size_bytes, v.version_no, p.published_at,
                       ARRAY(SELECT value #>> '{}' AS display_name FROM jsonb_array_elements(
                             coalesce(p.metadata_snapshot_jsonb->'tags', '[]'::jsonb)) value ORDER BY display_name) AS tags
                FROM kb.document_version v
                JOIN kb.document d ON d.id = v.document_id
                JOIN kb.publication p ON p.id = d.current_publication_id AND p.document_id = d.id
                    AND p.document_version_id = v.id AND p.organization_id = d.organization_id AND p.status = 'CURRENT'
                WHERE d.organization_id = ? AND d.lifecycle_status = 'ACTIVE' AND v.id = ANY(?::uuid[])
                """, rs -> {
            var tags = rs.getArray("tags");
            try {
                versions.put(rs.getObject("id", UUID.class), new PublishedFileVersion(
                        rs.getObject("document_id", UUID.class), rs.getObject("file_object_id", UUID.class),
                        rs.getString("original_name"), rs.getString("content_type"), rs.getLong("size_bytes"),
                        rs.getInt("version_no"), rs.getTimestamp("published_at").toInstant(),
                        Arrays.asList((String[]) tags.getArray())));
            } finally {
                tags.free();
            }
        }, organizationId, versionIds.toArray(UUID[]::new));
        return versions;
    }

    @Override
    @Transactional
    public void replaceChunks(UUID documentId, UUID versionId, UUID reviewRevisionId, List<ChunkWrite> chunks) {
        jdbc.update("DELETE FROM kb.document_chunk WHERE review_revision_id = ?", reviewRevisionId);
        insertChunks(documentId, versionId, reviewRevisionId, chunks);
    }

    private void insertChunks(UUID documentId, UUID versionId, UUID reviewRevisionId, List<ChunkWrite> chunks) {
        var parseRunId = jdbc.queryForObject(
                "SELECT parse_run_id FROM kb.document_review_revision WHERE id = ?", UUID.class, reviewRevisionId);
        var ids = new java.util.LinkedHashMap<String, UUID>();
        for (var chunk : chunks) ids.put(chunk.chunkKey(), UUID.randomUUID());
        var termWrites = new java.util.ArrayList<Object[]>();
        var chunkWrites = new java.util.ArrayList<Object[]>();
        long batchTextBytes = 0;
        for (var chunk : chunks) {
            var chunkId = ids.get(chunk.chunkKey());
            var effectiveParentId = chunk.parentKey() == null ? null : ids.get(chunk.parentKey());
            if (chunk.parentKey() != null && effectiveParentId == null) {
                throw new IllegalArgumentException("Chunk 父块键不存在：" + chunk.parentKey());
            }
            var row = new Object[]{chunkId, documentId, versionId, parseRunId, reviewRevisionId,
                    chunk.chunkNo(), chunk.pageNo(), chunk.section(),
                    chunk.content(), null, effectiveParentId, chunk.tokenLength(), chunk.analyzerVersion(),
                    null, chunk.sheetName(), chunk.cellRange(), chunk.paragraphId(),
                    chunk.bbox() == null || chunk.bbox().isEmpty() ? null : chunk.bbox().toString(),
                    chunk.startTimeMs(), chunk.endTimeMs(), chunk.chunkRole(), jsonStrings(chunk.headingPath()),
                    jsonUuids(chunk.reviewNodeIds()), jsonUuids(chunk.sourceNodeKeys()), chunk.sourceAnchorJson(),
                    chunk.sourceAnchorsJson(), chunk.relationsJson(), chunk.modelTokenLength()};
            long rowTextBytes = estimatedUtf8TextBytes(row);
            if (!chunkWrites.isEmpty() && (chunkWrites.size() == CHUNK_WRITE_BATCH_ROWS
                    || batchTextBytes + rowTextBytes > CHUNK_WRITE_BATCH_TEXT_BYTES)) {
                insertChunkBatch(chunkWrites);
                chunkWrites.clear();
                batchTextBytes = 0;
            }
            chunkWrites.add(row);
            batchTextBytes += rowTextBytes;
        }
        insertChunkBatch(chunkWrites);
        UUID embeddingOrganization = chunks.stream().anyMatch(c -> "CHILD".equals(c.chunkRole()) && c.vector() != null)
                ? jdbc.queryForObject("SELECT organization_id FROM kb.document WHERE id=?", UUID.class, documentId) : null;
        for (var chunk : chunks) {
            var chunkId = ids.get(chunk.chunkKey());
            if (!"CHILD".equals(chunk.chunkRole())) continue;
            if(chunk.vector()!=null) {
                jdbc.update("INSERT INTO kb.document_chunk_embedding(organization_id,chunk_id,embedding_model,embedding_dimension,embedding) VALUES (?,?,?,vector_dims(?::halfvec),?::halfvec)",embeddingOrganization,chunkId,chunk.embeddingModel(),chunk.vector(),chunk.vector());
            }
            var frequencies = new java.util.LinkedHashMap<String, Integer>();
            for (var term : chunk.terms() == null ? List.<TermFrequency>of() : chunk.terms()) {
                if (com.jsd.aird.kb.domain.LexicalAnalyzer.indexableTerm(term.term())) {
                    frequencies.put(term.term(), term.frequency());
                }
            }
            for (var term : frequencies.entrySet()) {
                termWrites.add(new Object[]{chunkId, term.getKey(), term.getValue()});
                if (termWrites.size() >= TERM_WRITE_BATCH_ROWS) {
                    insertTermBatch(termWrites);
                    termWrites.clear();
                }
            }
        }
        insertTermBatch(termWrites);
    }

    private static long estimatedUtf8TextBytes(Object[] row) {
        // Three bytes per UTF-16 code unit also bounds supplementary characters.
        long bytes = 0;
        for (Object value : row) {
            if (value instanceof String text) bytes += 3L * text.length();
        }
        return bytes;
    }

    private void insertChunkBatch(List<Object[]> rows) {
        if (rows.isEmpty()) return;
        var args = new java.util.ArrayList<Object>();
        for (var row : rows) java.util.Collections.addAll(args, row);
        String values = String.join(",", java.util.Collections.nCopies(rows.size(), "(?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS vector), ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?, ?, CAST(? AS jsonb), CAST(? AS jsonb), CAST(? AS jsonb), CAST(? AS jsonb), CAST(? AS jsonb), CAST(? AS jsonb), ?)"));
        jdbc.update("""
                INSERT INTO kb.document_chunk (
                        id, document_id, document_version_id, parse_run_id, review_revision_id,
                        chunk_no, page_no, section, content, embedding,
                        parent_chunk_id, token_length, analyzer_version, embedding_model, sheet_name, cell_range,
                        paragraph_id, bbox_jsonb, start_time_ms, end_time_ms, chunk_role, heading_path_jsonb,
                        review_node_ids_jsonb, source_node_keys_jsonb, source_anchor_jsonb,
                        source_anchors_jsonb, relations_jsonb, model_token_length) VALUES
                """ + values, args.toArray());
    }

    private void insertTermBatch(List<Object[]> terms) {
        if (terms.isEmpty()) return;
        var chunkIds = new UUID[terms.size()];
        var names = new String[terms.size()];
        var frequencies = new Integer[terms.size()];
        for (int index = 0; index < terms.size(); index++) {
            var term = terms.get(index);
            chunkIds[index] = (UUID) term[0];
            names[index] = (String) term[1];
            frequencies[index] = (Integer) term[2];
        }
        jdbc.update("""
                INSERT INTO kb.chunk_term (chunk_id, term, term_frequency)
                SELECT chunk_id, term, term_frequency
                FROM unnest(?::uuid[], ?::text[], ?::int[]) AS posting(chunk_id, term, term_frequency)
                """, chunkIds, names, frequencies);
    }

    @Override
    @Transactional
    public void rebuildTermStats(UUID organizationId) {
        // Explicit maintenance only. Live BM25 queries calculate their own scoped statistics.
        // Serialize maintenance for one organization and commit DELETE/INSERT atomically.
        jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(CAST(? AS text), 192837))", organizationId.toString());
        jdbc.update("DELETE FROM kb.term_stat WHERE organization_id = ?", organizationId);
        jdbc.update("""
                WITH corpus AS (
                    SELECT c.analyzer_version, count(*)::int AS document_count,
                           coalesce(avg(c.token_length), 0)::double precision AS average_document_length
                    FROM kb.document_chunk c
                    JOIN kb.document d ON d.id = c.document_id
                    JOIN kb.document_version v ON v.id = c.document_version_id
                    JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id AND f.status <> 'DELETED'
                    JOIN kb.publication p ON p.id = d.current_publication_id
                        AND p.document_version_id = c.document_version_id AND p.review_revision_id = c.review_revision_id
                        AND p.status = 'CURRENT'
                    WHERE d.organization_id = ? AND d.lifecycle_status = 'ACTIVE' AND c.chunk_role = 'CHILD'
                    GROUP BY c.analyzer_version
                ), stats AS (
                    SELECT c.analyzer_version, t.term, count(DISTINCT t.chunk_id)::int AS document_frequency
                    FROM kb.chunk_term t
                    JOIN kb.document_chunk c ON c.id = t.chunk_id
                    JOIN kb.document d ON d.id = c.document_id
                    JOIN kb.document_version v ON v.id = c.document_version_id
                    JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id AND f.status <> 'DELETED'
                    JOIN kb.publication p ON p.id = d.current_publication_id
                        AND p.document_version_id = c.document_version_id AND p.review_revision_id = c.review_revision_id
                        AND p.status = 'CURRENT'
                    WHERE d.organization_id = ? AND d.lifecycle_status = 'ACTIVE' AND c.chunk_role = 'CHILD'
                    GROUP BY c.analyzer_version, t.term
                )
                INSERT INTO kb.term_stat (organization_id, term, document_frequency, document_count,
                                          average_document_length, analyzer_version)
                SELECT ?, stats.term, stats.document_frequency, corpus.document_count,
                       corpus.average_document_length, stats.analyzer_version
                FROM stats JOIN corpus USING (analyzer_version)
                """, organizationId, organizationId, organizationId);
    }

    @Override
    public void startProcessingStep(UUID organizationId, UUID documentId, UUID versionId, UUID ownerId,
                                    String stepKey, String provider, String model, String inputSha256) {
        var reviewStep = isReviewStep(stepKey);
        var parseRunId = reviewStep ? null : ownerId;
        var reviewRevisionId = reviewStep ? ownerId : null;
        jdbc.update("""
                INSERT INTO kb.document_processing_step (
                    id, organization_id, document_id, document_version_id, parse_run_id, review_revision_id,
                    step_key, status, progress,
                    attempt, provider, model, input_sha256, started_at, updated_at
                ) SELECT ?, ?, ?, ?, ?, ?, ?, 'RUNNING', 0, 0, ?, ?, ?, now(), now()
                WHERE NOT EXISTS (
                    SELECT 1 FROM kb.document_processing_step existing
                    WHERE existing.organization_id = ? AND existing.document_version_id = ?
                      AND existing.step_key = ? AND existing.parse_run_id IS NOT DISTINCT FROM ?
                      AND existing.review_revision_id IS NOT DISTINCT FROM ?
                )
                ON CONFLICT DO NOTHING
                """, UUID.randomUUID(), organizationId, documentId, versionId, parseRunId, reviewRevisionId, stepKey,
                provider, model, inputSha256, organizationId, versionId, stepKey, parseRunId, reviewRevisionId);
        jdbc.update("""
                UPDATE kb.document_processing_step
                SET status = 'RUNNING', progress = 0, attempt = attempt + 1, provider = ?, model = ?,
                    input_sha256 = ?, error_message = NULL, started_at = now(), finished_at = NULL, updated_at = now()
                WHERE organization_id = ? AND document_version_id = ? AND step_key = ?
                  AND parse_run_id IS NOT DISTINCT FROM ? AND review_revision_id IS NOT DISTINCT FROM ?
                """, provider, model, inputSha256, organizationId, versionId, stepKey,
                parseRunId, reviewRevisionId);
    }

    @Override
    public void finishProcessingStep(UUID organizationId, UUID versionId, UUID ownerId, String stepKey,
                                     String status, String outputSha256, String errorMessage) {
        var reviewStep = isReviewStep(stepKey);
        var parseRunId = reviewStep ? null : ownerId;
        var reviewRevisionId = reviewStep ? ownerId : null;
        jdbc.update("""
                UPDATE kb.document_processing_step
                SET status = ?, progress = CASE WHEN ? = 'SUCCEEDED' THEN 100 ELSE progress END,
                    output_sha256 = ?, error_message = ?, finished_at = now(), updated_at = now()
                WHERE organization_id = ? AND document_version_id = ? AND step_key = ?
                  AND parse_run_id IS NOT DISTINCT FROM ? AND review_revision_id IS NOT DISTINCT FROM ?
                """, status, status, outputSha256, errorMessage == null ? null : truncate(errorMessage),
                organizationId, versionId, stepKey, parseRunId, reviewRevisionId);
    }

    @Override
    public void attachProcessingSteps(UUID organizationId, UUID versionId, UUID parseRunId) {
        jdbc.update("""
                WITH latest AS MATERIALIZED (
                    SELECT DISTINCT ON (step_key) id
                    FROM kb.document_processing_step
                    WHERE organization_id = ? AND document_version_id = ?
                      AND parse_run_id IS NULL AND review_revision_id IS NULL
                    ORDER BY step_key, updated_at DESC, id DESC
                )
                UPDATE kb.document_processing_step legacy SET parse_run_id = ?, updated_at = now()
                FROM latest
                WHERE legacy.id = latest.id AND legacy.parse_run_id IS NULL AND legacy.review_revision_id IS NULL
                  AND NOT EXISTS (
                      SELECT 1 FROM kb.document_processing_step current_run
                      WHERE current_run.organization_id = legacy.organization_id
                        AND current_run.document_version_id = legacy.document_version_id
                        AND current_run.parse_run_id = ? AND current_run.review_revision_id IS NULL
                        AND current_run.step_key = legacy.step_key
                  )
                """, organizationId, versionId, parseRunId, parseRunId);
    }

    @Override
    public void markReady(UUID documentId, UUID versionId, String parserVersion, String textSha256) {
        jdbc.update("""
                UPDATE kb.document_version
                SET status = 'READY', parser_version = ?, extracted_text_sha256 = ?, error_message = NULL, updated_at = now()
                WHERE id = ?
                """, parserVersion, textSha256, versionId);
        jdbc.update("""
                UPDATE kb.document
                SET status = 'READY', parse_error = NULL, updated_at = now()
                WHERE id = ?
                """, documentId);
    }

    @Override
    public void markFailed(UUID documentId, UUID versionId, String status, String error) {
        jdbc.update("""
                UPDATE kb.document_version
                SET status = ?, error_message = ?,
                    review_reason = CASE WHEN review_reason = 'REPARSE_QUEUED' THEN NULL ELSE review_reason END,
                    updated_at = now()
                WHERE id = ?
                """,
                status, truncate(error), versionId);
        jdbc.update("UPDATE kb.document SET status = ?, parse_error = ?, updated_at = now() WHERE id = ?",
                status, truncate(error), documentId);
    }

    @Override
    public boolean isAiApproved(UUID organizationId, UUID documentId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM kb.document_ai_grant
                              WHERE organization_id = ? AND document_id = ? AND status = 'APPROVED')
                """, Boolean.class, organizationId, documentId));
    }

    @Override
    public List<ChunkEmbeddingRow> chunksForEmbedding(UUID organizationId, UUID documentId, UUID reviewRevisionId) {
        return jdbc.query("""
                SELECT c.id, c.content FROM kb.document_chunk c
                JOIN kb.document d ON d.id = c.document_id
                WHERE d.organization_id = ? AND c.document_id = ? AND c.review_revision_id = ?
                  AND c.chunk_role = 'CHILD'
                ORDER BY c.chunk_no
                """, (rs, ignored) -> new ChunkEmbeddingRow(rs.getObject("id", UUID.class), rs.getString("content")),
                organizationId, documentId, reviewRevisionId);
    }

    @Override
    public List<ChunkEmbeddingRow> chunksForEmbedding(UUID org,UUID doc,UUID revision,String model,int dimension) {
        return jdbc.query("""
            SELECT c.id,c.content FROM kb.document_chunk c JOIN kb.document d ON d.id=c.document_id
            WHERE d.organization_id=? AND d.id=? AND c.review_revision_id=? AND c.chunk_role='CHILD'
            AND NOT EXISTS(SELECT 1 FROM kb.document_chunk_embedding e WHERE e.chunk_id=c.id AND e.organization_id=d.organization_id
              AND e.embedding_model=? AND e.embedding_dimension=?) ORDER BY c.chunk_no
            """,(rs,n)->new ChunkEmbeddingRow(rs.getObject(1,UUID.class),rs.getString(2)),org,doc,revision,model,dimension);
    }

    @Override
    @Transactional
    public void updateChunkEmbedding(UUID organizationId, UUID chunkId, String vector, String embeddingModel) {
        jdbc.queryForList("SELECT d.id FROM kb.document d JOIN kb.document_chunk c ON c.document_id=d.id WHERE d.organization_id=? AND c.id=? FOR UPDATE OF d",UUID.class,organizationId,chunkId);
        jdbc.update("""
            INSERT INTO kb.document_chunk_embedding(organization_id,chunk_id,embedding_model,embedding_dimension,embedding)
            SELECT d.organization_id,c.id,?,vector_dims(CAST(? AS halfvec)),CAST(? AS halfvec)
            FROM kb.document_chunk c JOIN kb.document d ON d.id=c.document_id
            JOIN kb.publication p ON p.id=d.current_publication_id AND p.review_revision_id=c.review_revision_id AND p.document_version_id=c.document_version_id
            WHERE d.organization_id=? AND c.id=? AND d.lifecycle_status='ACTIVE'
              AND EXISTS(SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id=d.id AND g.organization_id=d.organization_id AND g.status='APPROVED')
            ON CONFLICT(chunk_id,embedding_model,embedding_dimension) DO UPDATE SET embedding=excluded.embedding,updated_at=now()
            """,embeddingModel,vector,vector,organizationId,chunkId);
    }

    @Override
    @Transactional
    public void clearDocumentEmbeddings(UUID organizationId, UUID documentId) {
        jdbc.queryForList("SELECT id FROM kb.document WHERE organization_id=? AND id=? FOR UPDATE",UUID.class,organizationId,documentId);
        jdbc.update("DELETE FROM kb.document_chunk_embedding e USING kb.document_chunk c WHERE e.chunk_id=c.id AND e.organization_id=? AND c.document_id=?",organizationId,documentId);
        jdbc.update("""
                UPDATE kb.document_chunk c SET embedding = NULL, embedding_model = NULL
                FROM kb.document d WHERE d.id = c.document_id AND d.organization_id = ? AND d.id = ?
                """, organizationId, documentId);
    }

    @Override
    public void cancelPendingVectorJobs(UUID organizationId, UUID documentId) {
        jdbc.update("""
                UPDATE ops.async_job SET status = 'CANCELLED', lease_owner = NULL, lease_expires_at = NULL,
                    finished_at = now(), updated_at = now()
                WHERE organization_id = ? AND job_type = 'KB_BUILD_KNOWLEDGE_VECTOR' AND status = 'READY'
                  AND payload_jsonb->>'documentId' = ?
                """, organizationId, documentId.toString());
    }

    @Override
    public List<SearchRow> fullTextSearch(UUID organizationId, String query, boolean aiOnly, int limit) {
        return fullTextSearch(organizationId, query, aiOnly, List.of(), limit);
    }

    @Override
    @Transactional(readOnly = true)
    public List<SearchRow> searchPublishedMetadata(UUID org, List<String> queries, boolean aiOnly,
                                                   List<UUID> categories, java.util.Set<UUID> allowed, int limit) {
        return publishedDiscovery(org, queries, aiOnly, categories, allowed, limit, false, true);
    }

    @Override
    @Transactional(readOnly = true)
    public List<SearchRow> searchPublishedTitles(UUID org, List<String> queries, Set<UUID> allowed, int limit) {
        return publishedDiscovery(org, queries, true, List.of(), allowed, limit, false, false);
    }

    @Override
    public List<SearchRow> searchPublishedTags(UUID org, List<String> queries, boolean aiOnly,
                                               List<UUID> categories, java.util.Set<UUID> allowed, int limit) {
        return publishedDiscovery(org, queries, aiOnly, categories, allowed, limit, true, false);
    }

    private List<SearchRow> publishedDiscovery(UUID organizationId, List<String> queries, boolean aiOnly,
                                               List<UUID> categoryIds, java.util.Set<UUID> allowedDocumentIds,
                                               int limit, boolean tags, boolean includeBibliography) {
        var terms = queries == null ? List.<String>of() : queries.stream().filter(v -> v != null && !v.isBlank())
                .map(String::strip).distinct().limit(16).toList();
        if (terms.isEmpty() || allowedDocumentIds != null && allowedDocumentIds.isEmpty()) return List.of();
        var aiClause = aiOnly ? "AND EXISTS (SELECT 1 FROM kb.document_ai_grant g"
                + " WHERE g.organization_id=d.organization_id AND g.document_id=d.id AND g.status='APPROVED')" : "";
        var match = tags ? """
                EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(p.metadata_snapshot_jsonb->'tags','[]'::jsonb)) AS tag(name)
                  WHERE lower(regexp_replace(normalize(tag.name,NFKC),'[^a-zA-Z0-9一-龥]','','g'))=search_terms.normalized
                    OR (tag.name ~ '[一-龥]' AND length(tag.name)>=2 AND position(lower(regexp_replace(normalize(tag.name,NFKC),
                          '[^a-zA-Z0-9一-龥]','','g')) in search_terms.normalized)>0)
                    OR position(' ' || lower(tag.name) || ' ' in
                         (' ' || regexp_replace(lower(normalize(search_terms.raw,NFKC)),'[^a-zA-Z0-9一-龥]+',' ','g') || ' '))>0)
                """ : """
                search_terms.normalized=lower(regexp_replace(normalize(coalesce(p.metadata_snapshot_jsonb->>'title',d.title),NFKC),'[^a-zA-Z0-9一-龥]','','g'))
                OR search_terms.normalized=lower(regexp_replace(normalize(v.original_name,NFKC),'[^a-zA-Z0-9一-龥]','','g'))
                OR search_terms.normalized=lower(regexp_replace(regexp_replace(normalize(v.original_name,NFKC),'\\.[^.]+$',''),'[^a-zA-Z0-9一-龥]','','g'))
                OR (length(search_terms.normalized)>=8 AND (
                    starts_with(%s,search_terms.normalized) OR starts_with(%s,search_terms.normalized)))
                """.formatted(normalizedTitle("coalesce(p.metadata_snapshot_jsonb->>'title',d.title)"),
                    normalizedTitle("v.original_name"));
        var bibliography = includeBibliography ? """
                , bibliography_matches AS MATERIALIZED (
                    SELECT DISTINCT b.version_id
                    FROM search_terms
                    JOIN kb.document_bibliography b
                      ON b.search_normalized LIKE '%' || search_terms.normalized || '%'
                    WHERE b.organization_id=?
                )
                """ : "";
        var bibliographyMatch = includeBibliography ? " OR v.id IN (SELECT version_id FROM bibliography_matches)" : "";
        var sql = """
                WITH search_terms AS MATERIALIZED (
                    SELECT DISTINCT term AS raw,lower(regexp_replace(normalize(term,NFKC),'[^a-zA-Z0-9一-龥]','','g')) AS normalized
                    FROM unnest(?::text[]) AS input(term)
                    WHERE length(regexp_replace(normalize(term,NFKC),'[^a-zA-Z0-9一-龥]','','g'))>=2
                )
                """ + bibliography + """
                , matched_documents AS MATERIALIZED (
                    SELECT d.id AS document_id,v.id AS document_version_id,p.review_revision_id,v.file_object_id,
                      coalesce(p.metadata_snapshot_jsonb->>'title',d.title) AS title,v.original_name
                    FROM kb.document d
                    JOIN kb.document_version v ON v.document_id=d.id AND v.version_no=d.current_version_no
                    JOIN kb.publication p ON p.id=d.current_publication_id AND p.document_version_id=v.id AND p.status='CURRENT'
                    WHERE (EXISTS (SELECT 1 FROM search_terms WHERE (
                """ + match + "))" + bibliographyMatch + ") AND d.organization_id=? AND d.lifecycle_status='ACTIVE' "
                + aiClause + categoryClause(categoryIds) + documentClause(allowedDocumentIds) + """
                )
                SELECT hit.id,p.document_id,p.document_version_id,p.title,p.original_name,
                       hit.page_no,hit.section,hit.content,hit.chunk_no,10.0 AS score
                FROM matched_documents p
                JOIN ops.file_object f ON f.id=p.file_object_id AND f.organization_id=? AND f.status<>'DELETED'
                CROSS JOIN LATERAL (
                    SELECT c.id,c.page_no,c.section,c.content,c.chunk_no
                    FROM kb.document_chunk c
                    WHERE c.document_id=p.document_id AND c.document_version_id=p.document_version_id
                      AND c.review_revision_id=p.review_revision_id AND c.chunk_role='CHILD'
                    ORDER BY c.chunk_no,c.id LIMIT 1
                ) hit
                ORDER BY score DESC,hit.chunk_no,hit.id LIMIT ?
                """;
        var args = new java.util.ArrayList<Object>();
        args.add(terms.toArray(String[]::new));
        if (includeBibliography) args.add(organizationId);
        args.add(organizationId);
        if (categoryIds != null) args.addAll(categoryIds);
        if (allowedDocumentIds != null) args.addAll(allowedDocumentIds);
        args.add(organizationId);
        args.add(Math.min(100,Math.max(1,limit)));
        return jdbc.query(sql,this::mapSearch,args.toArray());
    }

    @Override
    public List<SearchRow> fullTextSearch(UUID organizationId, String query, boolean aiOnly,
                                          List<UUID> categoryIds, int limit) {
        return fullTextSearch(organizationId, query, aiOnly, categoryIds, null, limit);
    }

    @Override
    public List<SearchRow> fullTextSearch(UUID organizationId, String query, boolean aiOnly,
                                          List<UUID> categoryIds, java.util.Set<UUID> allowedDocumentIds, int limit) {
        if (allowedDocumentIds != null && allowedDocumentIds.isEmpty()) return List.of();
        var aiClause = aiOnly ? "AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id = d.id AND g.status = 'APPROVED')" : "";
        var sql = """
                SELECT c.id, c.document_id, c.document_version_id,
                       coalesce(p.metadata_snapshot_jsonb->>'title', d.title) AS title, v.original_name,
                       c.page_no, c.section, c.content, c.chunk_no,
                       GREATEST(ts_rank_cd(c.search_vector, plainto_tsquery('simple', ?)),
                                similarity(c.content, ?),
                                CASE WHEN c.content ILIKE '%' || ? || '%' THEN 0.8 ELSE 0 END) AS score
                FROM kb.document_chunk c
                JOIN kb.document d ON d.id = c.document_id
                JOIN kb.document_version v ON v.id = c.document_version_id
                JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id AND f.status <> 'DELETED'
                JOIN kb.publication p ON p.id = d.current_publication_id
                    AND p.document_version_id = c.document_version_id AND p.review_revision_id = c.review_revision_id
                    AND p.status = 'CURRENT'
                WHERE d.organization_id = ? AND d.lifecycle_status = 'ACTIVE' AND c.chunk_role = 'CHILD'
                """ + aiClause + """
                """ + categoryClause(categoryIds) + """
                """ + documentClause(allowedDocumentIds) + """
                  AND (c.search_vector @@ plainto_tsquery('simple', ?)
                       OR c.content ILIKE '%' || ? || '%')
                ORDER BY score DESC, c.created_at DESC LIMIT ?
                """;
        var args = new java.util.ArrayList<Object>();
        args.add(query); args.add(query); args.add(query); args.add(organizationId);
        if (categoryIds != null) args.addAll(categoryIds);
        if (allowedDocumentIds != null) args.addAll(allowedDocumentIds);
        args.add(query); args.add(query);
        args.add(limit);
        return jdbc.query(sql, this::mapSearch, args.toArray());
    }

    @Override
    public List<SearchRow> phraseSearch(UUID organizationId, List<String> phrases, boolean aiOnly,
                                       List<UUID> categoryIds, int limit) {
        var values = phrases == null ? List.<String>of() : phrases.stream()
                .filter(org.springframework.util.StringUtils::hasText).map(String::strip).distinct().limit(48).toList();
        if (values.isEmpty()) return List.of();
        var aiClause = aiOnly
                ? "AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id = d.id AND g.status = 'APPROVED')"
                : "";
        var sql = """
                WITH phrases AS (
                    SELECT DISTINCT phrase FROM unnest(?::text[]) AS p(phrase)
                    WHERE length(phrase) >= 2
                ), ranked AS (
                    SELECT c.id, c.document_id, c.document_version_id,
                           coalesce(published.metadata_snapshot_jsonb->>'title', d.title) AS title, v.original_name,
                           c.page_no, c.section, c.content, c.chunk_no,
                           max(GREATEST(similarity(lower(c.content), lower(phrases.phrase)),
                               CASE WHEN c.content ILIKE '%' || phrases.phrase || '%' THEN 0.9 ELSE 0 END)) AS score
                    FROM kb.document_chunk c
                    JOIN kb.document d ON d.id = c.document_id
                    JOIN kb.document_version v ON v.id = c.document_version_id
                    JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id AND f.status <> 'DELETED'
                    JOIN kb.publication published ON published.id = d.current_publication_id
                        AND published.document_version_id = c.document_version_id
                        AND published.review_revision_id = c.review_revision_id AND published.status = 'CURRENT'
                    JOIN phrases ON c.content ILIKE '%' || phrases.phrase || '%'
                        OR similarity(lower(c.content), lower(phrases.phrase)) >= 0.18
                    WHERE d.organization_id = ? AND d.lifecycle_status = 'ACTIVE' AND c.chunk_role = 'CHILD'
                """ + aiClause + categoryClause(categoryIds) + visibilityClause() + """
                    GROUP BY c.id, c.document_id, c.document_version_id,
                             coalesce(published.metadata_snapshot_jsonb->>'title', d.title), v.original_name,
                             c.page_no, c.section, c.content, c.chunk_no
                )
                SELECT id, document_id, document_version_id, title, original_name, page_no, section, content, score, chunk_no
                FROM ranked ORDER BY score DESC LIMIT ?
                """;
        var args = new java.util.ArrayList<Object>();
        args.add(values.toArray(String[]::new));
        args.add(organizationId);
        if (categoryIds != null) args.addAll(categoryIds);
        args.add(limit);
        return jdbc.query(sql, this::mapSearch, args.toArray());
    }

    @Override
    public List<SearchRow> bm25Search(UUID organizationId, List<AnalyzedTerm> terms, boolean aiOnly,
                                      List<UUID> categoryIds, int limit) {
        return bm25Search(organizationId, terms, aiOnly, categoryIds, null, limit);
    }

    @Override
    public List<SearchRow> bm25Search(UUID organizationId, List<AnalyzedTerm> terms, boolean aiOnly,
                                      List<UUID> categoryIds, java.util.Set<UUID> allowedDocumentIds, int limit) {
        if (terms == null || terms.isEmpty()) return List.of();
        if (allowedDocumentIds != null && allowedDocumentIds.isEmpty()) return List.of();
        var aiClause = aiOnly ? "AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id = d.id AND g.status = 'APPROVED')" : "";
        var sql = """
                WITH query_terms AS (
                    SELECT DISTINCT * FROM unnest(?::int[], ?::text[], ?::text[])
                        AS q(family_ordinal, analyzer_version, term)
                ), eligible_chunks AS (
                    SELECT c.id, c.document_id, c.document_version_id, c.analyzer_version, c.token_length,
                           coalesce(p.metadata_snapshot_jsonb->>'title', d.title) AS title, v.original_name,
                           c.page_no, c.section, c.content, c.chunk_no
                    FROM kb.document_chunk c
                    JOIN kb.document d ON d.id = c.document_id
                    JOIN kb.document_version v ON v.id = c.document_version_id
                    JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id AND f.status <> 'DELETED'
                    JOIN kb.publication p ON p.id = d.current_publication_id
                        AND p.document_version_id = c.document_version_id AND p.review_revision_id = c.review_revision_id
                        AND p.status = 'CURRENT'
                    WHERE d.organization_id = ? AND d.lifecycle_status = 'ACTIVE' AND c.chunk_role = 'CHILD'
                """ + aiClause + categoryClause(categoryIds) + documentClause(allowedDocumentIds) + """
                ), corpus AS (
                    SELECT analyzer_version, count(*)::double precision AS document_count,
                           avg(token_length)::double precision AS average_document_length
                    FROM eligible_chunks GROUP BY analyzer_version
                ), family_matches AS (
                    SELECT q.family_ordinal, q.analyzer_version, c.id AS chunk_id,
                           sum(t.term_frequency)::double precision AS family_tf
                    FROM eligible_chunks c
                    JOIN kb.chunk_term t ON t.chunk_id = c.id
                    JOIN query_terms q ON q.term = t.term AND q.analyzer_version = c.analyzer_version
                    GROUP BY q.family_ordinal, q.analyzer_version, c.id
                ), family_stats AS (
                    SELECT family_ordinal, analyzer_version,
                           count(DISTINCT chunk_id)::double precision AS document_frequency
                    FROM family_matches GROUP BY family_ordinal, analyzer_version
                ), version_scores AS (
                    SELECT m.analyzer_version, m.chunk_id,
                           sum(
                               ln(((stats.document_count - s.document_frequency + 0.5) /
                                  (s.document_frequency + 0.5)) + 1)
                               * ((m.family_tf * 2.2) /
                                  (m.family_tf + 1.2 * (1 - 0.75 + 0.75 * c.token_length /
                                  nullif(stats.average_document_length, 0))))
                           ) AS score
                    FROM family_matches m
                    JOIN family_stats s USING (family_ordinal, analyzer_version)
                    JOIN corpus stats USING (analyzer_version)
                    JOIN eligible_chunks c ON c.id = m.chunk_id
                    GROUP BY m.analyzer_version, m.chunk_id
                ), version_ranked AS (
                    SELECT analyzer_version, chunk_id,
                           row_number() OVER (PARTITION BY analyzer_version ORDER BY score DESC, chunk_id) AS version_rank
                    FROM version_scores
                ), compatibility_ranked AS (
                    SELECT chunk_id, (1.0 / (60.0 + version_rank))::double precision AS score,
                           row_number() OVER (ORDER BY version_rank, analyzer_version DESC, chunk_id) AS rank_no
                    FROM version_ranked WHERE version_rank <= ?
                )
                SELECT c.id, c.document_id, c.document_version_id, c.title, c.original_name,
                       c.page_no, c.section, c.content, r.score, c.chunk_no
                FROM compatibility_ranked r JOIN eligible_chunks c ON c.id = r.chunk_id
                ORDER BY r.rank_no LIMIT ?
                """;
        var args = new java.util.ArrayList<Object>();
        args.add(terms.stream().map(AnalyzedTerm::familyOrdinal).toArray(Integer[]::new));
        args.add(terms.stream().map(AnalyzedTerm::analyzerVersion).toArray(String[]::new));
        args.add(terms.stream().map(AnalyzedTerm::term).toArray(String[]::new));
        args.add(organizationId);
        if (categoryIds != null) args.addAll(categoryIds);
        if (allowedDocumentIds != null) args.addAll(allowedDocumentIds);
        args.add(limit);
        args.add(limit);
        return jdbc.query(sql, this::mapSearch, args.toArray());
    }

    @Override
    public List<TermDiscrimination> termDiscrimination(UUID organizationId, List<AnalyzedTerm> terms,
                                                       List<UUID> categoryIds,
                                                       java.util.Set<UUID> allowedDocumentIds) {
        if (terms == null || terms.isEmpty()) return List.of();
        if (allowedDocumentIds != null && allowedDocumentIds.isEmpty()) return List.of();
        var sql = """
                WITH query_terms AS (
                    SELECT DISTINCT * FROM unnest(?::int[], ?::text[], ?::text[])
                        AS q(family_ordinal, analyzer_version, term)
                ), eligible_chunks AS (
                    SELECT c.id, c.analyzer_version
                    FROM kb.document_chunk c
                    JOIN kb.document d ON d.id = c.document_id
                    JOIN kb.document_version v ON v.id = c.document_version_id
                    JOIN ops.file_object f ON f.id = v.file_object_id
                        AND f.organization_id = d.organization_id AND f.status <> 'DELETED'
                    JOIN kb.publication p ON p.id = d.current_publication_id
                        AND p.document_version_id = c.document_version_id
                        AND p.review_revision_id = c.review_revision_id AND p.status = 'CURRENT'
                    WHERE d.organization_id = ? AND d.lifecycle_status = 'ACTIVE' AND c.chunk_role = 'CHILD'
                """ + categoryClause(categoryIds) + documentClause(allowedDocumentIds) + """
                ), corpus AS (
                    SELECT analyzer_version, count(*)::double precision AS document_count
                    FROM eligible_chunks GROUP BY analyzer_version
                ), family_matches AS (
                    SELECT q.family_ordinal, c.analyzer_version,
                           count(DISTINCT c.id)::double precision AS document_frequency
                    FROM eligible_chunks c
                    JOIN kb.chunk_term t ON t.chunk_id = c.id
                    JOIN query_terms q ON q.term = t.term AND q.analyzer_version = c.analyzer_version
                    GROUP BY q.family_ordinal, c.analyzer_version
                )
                SELECT m.family_ordinal,
                       max(ln(((c.document_count - m.document_frequency + 0.5) /
                               (m.document_frequency + 0.5)) + 1)) AS inverse_document_frequency
                FROM family_matches m JOIN corpus c USING (analyzer_version)
                GROUP BY m.family_ordinal
                """;
        var args = new java.util.ArrayList<Object>();
        args.add(terms.stream().map(AnalyzedTerm::familyOrdinal).toArray(Integer[]::new));
        args.add(terms.stream().map(AnalyzedTerm::analyzerVersion).toArray(String[]::new));
        args.add(terms.stream().map(AnalyzedTerm::term).toArray(String[]::new));
        args.add(organizationId);
        if (categoryIds != null) args.addAll(categoryIds);
        if (allowedDocumentIds != null) args.addAll(allowedDocumentIds);
        return jdbc.query(sql, (rs, ignored) -> new TermDiscrimination(rs.getInt("family_ordinal"),
                rs.getDouble("inverse_document_frequency")), args.toArray());
    }

    @Override
    public List<SearchRow> vectorSearch(UUID organizationId, String vector, boolean aiOnly, int limit) {
        return vectorSearch(organizationId, vector, aiOnly, List.of(), limit, 0);
    }

    @Override
    public List<SearchRow> vectorSearch(UUID organizationId, String vector, boolean aiOnly,
                                       List<UUID> categoryIds, int limit) {
        return vectorSearch(organizationId, vector, aiOnly, categoryIds, limit, 0);
    }

    @Override
    public List<SearchRow> vectorSearch(UUID organizationId, String vector, boolean aiOnly,
                                       List<UUID> categoryIds, int limit, int dimension) {
        return vectorSearch(organizationId, vector, aiOnly, categoryIds, null, limit, dimension);
    }

    @Override
    public List<SearchRow> vectorSearch(UUID organizationId, String vector, boolean aiOnly,
                                       List<UUID> categoryIds, java.util.Set<UUID> documentIds, int limit, int dimension) {
        return vectorSearch(organizationId, vector, aiOnly, categoryIds, documentIds, limit, dimension, null);
    }

    @Override
    public List<SearchRow> vectorSearch(UUID organizationId, String vector, boolean aiOnly,
            List<UUID> categoryIds, java.util.Set<UUID> documentIds, int limit, int dimension, String model) {
        if (model == null || model.isBlank()) return List.of();
        if (documentIds != null && documentIds.isEmpty()) return List.of();
        var aiClause = aiOnly ? "AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id = d.id AND g.status = 'APPROVED')" : "";
        String vectorType=com.jsd.aird.shared.retrieval.HalfVectorSearch.type(dimension);
        var dimensionClause = " AND e.embedding_dimension = "+dimension+"\n";
        var sql = """
                SELECT c.id, c.document_id, c.document_version_id,
                       coalesce(p.metadata_snapshot_jsonb->>'title', d.title) AS title, v.original_name,
                       c.page_no, c.section, c.content, c.chunk_no,
                       (1 - (e.embedding::%s <=> CAST(? AS %s))) AS score
                FROM kb.document_chunk_embedding e JOIN kb.document_chunk c ON c.id=e.chunk_id
                JOIN kb.document d ON d.id = c.document_id
                JOIN kb.document_version v ON v.id = c.document_version_id
                JOIN ops.file_object f ON f.id = v.file_object_id AND f.organization_id = d.organization_id AND f.status <> 'DELETED'
                JOIN kb.publication p ON p.id = d.current_publication_id
                    AND p.document_version_id = c.document_version_id AND p.review_revision_id = c.review_revision_id
                    AND p.status = 'CURRENT'
                WHERE d.organization_id = ? AND e.organization_id=d.organization_id AND d.lifecycle_status = 'ACTIVE'
                """ + aiClause + categoryClause(categoryIds) + documentClause(documentIds) + " AND c.chunk_role = 'CHILD' AND e.embedding IS NOT NULL\n"
                + " AND e.embedding_model = ?\n" + dimensionClause
                + "ORDER BY e.embedding::%s <=> CAST(? AS %s) LIMIT ?";
        var args = new java.util.ArrayList<Object>();
        args.add(vector); args.add(organizationId);
        if (categoryIds != null) args.addAll(categoryIds);
        if (documentIds != null) args.addAll(documentIds);
        args.add(model);

        args.add(vector); args.add(limit);
        return com.jsd.aird.shared.retrieval.HalfVectorSearch.query(jdbc,efSearch,()->jdbc.query(sql.formatted(vectorType,vectorType,vectorType,vectorType), this::mapSearch, args.toArray()));
    }

    @Override
    @Transactional(readOnly = true)
    public List<RankedChunk> batchBm25Rank(UUID organizationId, List<AnalyzedQuery> queries,
                                           boolean aiOnly, List<UUID> categoryIds, int limit) {
        return batchBm25Rank(organizationId, queries, aiOnly, categoryIds, null, limit);
    }

    @Override
    @Transactional(readOnly = true)
    public List<RankedChunk> batchBm25Rank(UUID organizationId, List<AnalyzedQuery> queries,
            boolean aiOnly, List<UUID> categoryIds, java.util.Set<UUID> documentIds, int limit) {
        if (documentIds != null && documentIds.isEmpty()) return List.of();
        var safeQueries = queries == null ? List.<AnalyzedQuery>of() : queries.stream()
                .filter(query -> query != null && query.terms() != null && !query.terms().isEmpty()).toList();
        if (safeQueries.isEmpty()) return List.of();
        var ordinals = new java.util.ArrayList<Integer>();
        var families = new java.util.ArrayList<Integer>();
        var versions = new java.util.ArrayList<String>();
        var terms = new java.util.ArrayList<String>();
        for (var query : safeQueries) {
            for (var term : query.terms()) {
                ordinals.add(query.ordinal());
                families.add(term.familyOrdinal());
                versions.add(term.analyzerVersion());
                terms.add(term.term());
            }
        }
        if (terms.isEmpty()) return List.of();
        var aiClause = aiOnly
                ? "AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id = d.id AND g.status = 'APPROVED')"
                : "";
        var scopedPostings = documentIds == null ? "" : """
                , eligible_chunks AS MATERIALIZED (
                    SELECT c.id, c.token_length, c.analyzer_version
                    FROM eligible_documents d
                    JOIN LATERAL (
                        SELECT c.id, c.token_length, c.analyzer_version
                        FROM kb.document_chunk c
                        WHERE c.document_id = d.id AND c.document_version_id = d.document_version_id
                          AND c.review_revision_id = d.review_revision_id AND c.chunk_role = 'CHILD'
                        OFFSET 0
                    ) c ON true
                ), posting_budget AS MATERIALIZED (
                    SELECT least(%d, count(*) / 2) AS max_complete
                    FROM eligible_chunks
                    HAVING count(*) > 0
                ), posting_probe AS MATERIALIZED (
                    SELECT t.term, t.chunk_id, t.term_frequency
                    FROM (SELECT DISTINCT term FROM query_terms) q
                    CROSS JOIN LATERAL (
                        SELECT p.term, p.chunk_id, p.term_frequency
                        FROM kb.chunk_term p
                        WHERE p.term = q.term
                        LIMIT (SELECT coalesce(max(max_complete) + 1, 0) FROM posting_budget)
                    ) t
                ), common_terms AS MATERIALIZED (
                    SELECT term FROM posting_probe GROUP BY term
                    HAVING count(*) > (SELECT max_complete FROM posting_budget)
                ), scoped_postings AS (
                    SELECT p.term, c.id, c.token_length, c.analyzer_version, p.term_frequency
                    FROM posting_probe p JOIN eligible_chunks c ON c.id = p.chunk_id
                    WHERE NOT EXISTS (SELECT 1 FROM common_terms f WHERE f.term = p.term)
                    UNION ALL
                    SELECT f.term, c.id, c.token_length, c.analyzer_version, p.term_frequency
                    FROM common_terms f
                    JOIN (SELECT DISTINCT term, analyzer_version FROM query_terms) q ON q.term = f.term
                    JOIN eligible_chunks c ON c.analyzer_version = q.analyzer_version
                    CROSS JOIN LATERAL (
                        SELECT t.term_frequency FROM kb.chunk_term t
                        WHERE t.term = f.term AND t.chunk_id = c.id
                        OFFSET 0
                    ) p
                )
                """.formatted(BM25_TERM_POSTING_PROBE_LIMIT);
        // Keep the probe complete for rare terms. Common terms use scoped index lookups for exact scoring.
        var matchFrom = documentIds == null ? """
                    FROM matching_terms q
                    JOIN LATERAL (
                        SELECT c.id, c.token_length
                        FROM kb.document_chunk c
                        JOIN eligible_documents d ON c.document_id = d.id
                            AND c.document_version_id = d.document_version_id AND c.review_revision_id = d.review_revision_id
                        WHERE q.chunk_id = c.id
                            AND q.analyzer_version = c.analyzer_version AND c.chunk_role = 'CHILD'
                        OFFSET 0
                    ) c ON true
                """ : """
                    FROM scoped_postings c
                    JOIN query_terms q ON q.term = c.term AND q.analyzer_version = c.analyzer_version
                """;
        var frequency = documentIds == null ? "q.term_frequency" : "c.term_frequency";
        // A scoped search reuses the same authorized window and corpus across all matching terms.
        // Keep predicate pushdown for the unscoped path, where the window can be the entire library.
        var documentsPlan = documentIds == null ? "NOT MATERIALIZED" : "MATERIALIZED";
        var corpusPlan = documentIds == null ? "" : "MATERIALIZED";
        var sql = """
                WITH query_terms AS (
                    SELECT DISTINCT * FROM unnest(?::int[], ?::int[], ?::text[], ?::text[])
                        AS q(query_ordinal, family_ordinal, analyzer_version, term)
                ), matching_terms AS NOT MATERIALIZED (
                    SELECT q.*, t.chunk_id, t.term_frequency
                    FROM query_terms q JOIN kb.chunk_term t ON t.term = q.term
                ), eligible_documents AS %s (
                    SELECT d.id, p.document_version_id, p.review_revision_id
                    FROM kb.document d
                    JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
                    JOIN kb.document_version v ON v.id = p.document_version_id
                    JOIN ops.file_object f ON f.id = v.file_object_id
                        AND f.organization_id = d.organization_id AND f.status <> 'DELETED'
                    WHERE d.organization_id = ? AND d.lifecycle_status = 'ACTIVE'
                """.formatted(documentsPlan) + aiClause + categoryClause(categoryIds) + documentClause(documentIds) + """
                )
                """ + scopedPostings + """
                , corpus AS %s (
                    SELECT s.analyzer_version, sum(s.chunk_count)::double precision AS document_count,
                           (sum(s.total_token_length) / sum(s.chunk_count))::double precision AS average_document_length
                    FROM eligible_documents d
                    JOIN kb.bm25_revision_stat s ON s.review_revision_id = d.review_revision_id
                        AND s.document_id = d.id AND s.document_version_id = d.document_version_id
                    WHERE s.chunk_count > 0
                    GROUP BY s.analyzer_version
                ), family_matches AS (
                    SELECT q.query_ordinal, q.family_ordinal, q.analyzer_version, c.id AS chunk_id,
                           sum(%s)::double precision AS family_tf,
                           max(c.token_length) AS token_length
                """.formatted(corpusPlan, frequency) + matchFrom + """
                    GROUP BY q.query_ordinal, q.family_ordinal, q.analyzer_version, c.id
                ), family_stats AS (
                    SELECT *, count(*) OVER (
                        PARTITION BY query_ordinal, family_ordinal, analyzer_version
                    )::double precision AS document_frequency
                    FROM family_matches
                ), version_scores AS (
                    SELECT m.query_ordinal, m.analyzer_version, m.chunk_id,
                           sum(
                               ln(((c.document_count - m.document_frequency + 0.5) /
                                  (m.document_frequency + 0.5)) + 1)
                               * ((m.family_tf * 2.2) /
                                  (m.family_tf + 1.2 * (1 - 0.75 + 0.75 * m.token_length /
                                  nullif(c.average_document_length, 0))))
                           ) AS score
                    FROM family_stats m
                    JOIN corpus c USING (analyzer_version)
                    GROUP BY m.query_ordinal, m.analyzer_version, m.chunk_id
                ), version_ranked AS (
                    SELECT query_ordinal, analyzer_version, chunk_id, score,
                           row_number() OVER (PARTITION BY query_ordinal, analyzer_version
                                              ORDER BY score DESC, chunk_id) AS version_rank
                    FROM version_scores
                ), compatibility_ranked AS (
                    SELECT query_ordinal, chunk_id,
                           (1.0 / (60.0 + version_rank))::double precision AS score,
                           row_number() OVER (PARTITION BY query_ordinal
                                              ORDER BY version_rank, analyzer_version DESC, chunk_id) AS rank_no
                    FROM version_ranked WHERE version_rank <= ?
                )
                SELECT query_ordinal, chunk_id, score, rank_no
                FROM compatibility_ranked WHERE rank_no <= ?
                ORDER BY query_ordinal, rank_no
                """;
        var args = new java.util.ArrayList<Object>();
        args.add(ordinals.toArray(Integer[]::new));
        args.add(families.toArray(Integer[]::new));
        args.add(versions.toArray(String[]::new));
        args.add(terms.toArray(String[]::new));
        args.add(organizationId);
        if (categoryIds != null) args.addAll(categoryIds);
        if (documentIds != null) args.addAll(documentIds);
        args.add(limit);
        args.add(limit);
        var extractor = new RowMapperResultSetExtractor<RankedChunk>((rs, ignored) ->
                new RankedChunk(rs.getInt("query_ordinal"), rs.getObject("chunk_id", UUID.class),
                        rs.getDouble("score"), rs.getInt("rank_no")));
        return jdbc.query(sql, rs -> {
            var phases = QueryPhases.current();
            long start = System.nanoTime();
            try { return extractor.extractData(rs); }
            finally { if (phases != null) phases.read(System.nanoTime() - start); }
        }, args.toArray());
    }

    @Override
    @Transactional(readOnly = true)
    public List<RankedChunk> batchVectorRank(UUID organizationId, List<VectorQuery> queries,
                                            boolean aiOnly, List<UUID> categoryIds, int limit, int dimension) {
        return batchVectorRank(organizationId, queries, aiOnly, categoryIds, null, limit, dimension);
    }

    @Override
    @Transactional(readOnly = true)
    public List<RankedChunk> batchVectorRank(UUID organizationId, List<VectorQuery> queries,
            boolean aiOnly, List<UUID> categoryIds, java.util.Set<UUID> documentIds, int limit, int dimension) {
        if (documentIds != null && documentIds.isEmpty()) return List.of();
        var safeQueries = queries == null ? List.<VectorQuery>of() : queries.stream()
                .filter(query -> query != null && org.springframework.util.StringUtils.hasText(query.vector())
                        && org.springframework.util.StringUtils.hasText(query.model())).toList();
        if (safeQueries.isEmpty()) return List.of();
        var aiClause = aiOnly
                ? "AND EXISTS (SELECT 1 FROM kb.document_ai_grant g WHERE g.document_id = d.id AND g.status = 'APPROVED')"
                : "";
        String type=com.jsd.aird.shared.retrieval.HalfVectorSearch.type(dimension);
        var scopeArgs = new java.util.ArrayList<Object>();
        scopeArgs.add(organizationId);
        if (categoryIds != null) scopeArgs.addAll(categoryIds);
        if (documentIds != null) scopeArgs.addAll(documentIds);
        var eligibleDocuments = """
                WITH eligible_documents AS NOT MATERIALIZED (
                    SELECT d.organization_id, d.id AS document_id, p.document_version_id, p.review_revision_id
                    FROM kb.document d
                    JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
                    JOIN kb.document_version v ON v.id = p.document_version_id
                    JOIN ops.file_object f ON f.id = v.file_object_id
                        AND f.organization_id = d.organization_id AND f.status <> 'DELETED'
                    WHERE d.organization_id = ? AND d.lifecycle_status = 'ACTIVE'
                """ + aiClause + categoryClause(categoryIds) + documentClause(documentIds) + """
                )
                """;
        var eligibleChunks = """
                FROM eligible_documents eligible
                JOIN LATERAL (
                    SELECT c.id FROM kb.document_chunk c
                    WHERE c.document_id = eligible.document_id
                      AND c.document_version_id = eligible.document_version_id
                      AND c.review_revision_id = eligible.review_revision_id
                      AND c.chunk_role = 'CHILD'
                    OFFSET 0
                ) c ON true
                """;
        boolean exactScope = false;
        if (documentIds != null) {
            var oversized = jdbc.queryForObject(eligibleDocuments + """
                    SELECT EXISTS (SELECT 1
                    """ + eligibleChunks + """
                        OFFSET %d LIMIT 1
                    )
                    """.formatted(SCOPED_VECTOR_EXACT_CHUNKS), Boolean.class, scopeArgs.toArray());
            exactScope = Boolean.FALSE.equals(oversized);
        }
        var exact = """
                        SELECT c.id AS chunk_id, 1 - (e.embedding <=> q.embedding) AS score
                """ + eligibleChunks + """
                        JOIN LATERAL (
                            SELECT e.embedding::%1$s AS embedding FROM kb.document_chunk_embedding e
                            WHERE e.chunk_id = c.id AND e.organization_id = eligible.organization_id
                              AND e.embedding_model = q.embedding_model
                              AND e.embedding_dimension = %2$d AND e.embedding IS NOT NULL
                            OFFSET 0
                        ) e ON true
                        ORDER BY e.embedding <=> q.embedding, c.id
                        LIMIT ?
                """;
        var approximate = """
                            SELECT e.chunk_id, (1 - (e.embedding::%1$s <=> q.embedding)) AS score
                            FROM kb.document_chunk_embedding e
                            WHERE e.organization_id = ?
                              AND e.embedding IS NOT NULL
                              AND e.embedding_model = q.embedding_model
                              AND e.embedding_dimension = %2$d
                              AND EXISTS (
                                  SELECT 1 FROM kb.document_chunk c
                                  JOIN eligible_documents eligible ON c.document_id=eligible.document_id
                                      AND c.document_version_id=eligible.document_version_id
                                      AND c.review_revision_id=eligible.review_revision_id
                                  WHERE c.id=e.chunk_id AND c.chunk_role = 'CHILD'
                                  OFFSET 0
                              )
                            ORDER BY e.embedding::%1$s <=> q.embedding
                            LIMIT ?
                """;
        // Keep the existing fallback for callers that search without a fixed document scope.
        var nearest = exactScope ? exact : documentIds != null ? approximate : """
                        WITH nearest AS MATERIALIZED (
                """ + approximate + """
                        ), enough AS MATERIALIZED (
                            SELECT count(*) >= ? AS available FROM nearest
                        )
                        SELECT chunk_id, score FROM nearest WHERE (SELECT available FROM enough)
                        UNION ALL
                        (
                            SELECT e.chunk_id, (1 - (e.embedding::%1$s <=> q.embedding)) AS score
                            FROM eligible_documents eligible
                            JOIN kb.document_chunk c ON c.document_id=eligible.document_id
                                AND c.document_version_id=eligible.document_version_id
                                AND c.review_revision_id=eligible.review_revision_id
                            JOIN kb.document_chunk_embedding e ON e.chunk_id=c.id
                                AND e.organization_id=eligible.organization_id
                            WHERE NOT (SELECT available FROM enough)
                              AND c.chunk_role = 'CHILD' AND e.embedding IS NOT NULL
                              AND e.embedding_model = q.embedding_model AND e.embedding_dimension = %2$d
                            ORDER BY e.embedding::%1$s <=> q.embedding, e.chunk_id
                            LIMIT ?
                        )
                """;
        var sql = eligibleDocuments + """
                , query_vectors AS MATERIALIZED (
                    SELECT query_ordinal, CAST(vector_text AS %1$s) AS embedding, embedding_model
                    FROM unnest(?::int[], ?::text[], ?::text[]) AS q(query_ordinal, vector_text, embedding_model)
                ), scored AS (
                    SELECT q.query_ordinal, hit.chunk_id, hit.score
                    FROM query_vectors q
                    CROSS JOIN LATERAL (
                """ + nearest + """
                    ) hit
                ), ranked AS (
                    SELECT query_ordinal, chunk_id, score,
                           row_number() OVER (PARTITION BY query_ordinal ORDER BY score DESC, chunk_id) AS rank_no
                    FROM scored
                )
                SELECT query_ordinal, chunk_id, score, rank_no
                FROM ranked ORDER BY query_ordinal, rank_no
                """;
        var args = new java.util.ArrayList<>(scopeArgs);
        args.add(safeQueries.stream().map(VectorQuery::ordinal).toArray(Integer[]::new));
        args.add(safeQueries.stream().map(VectorQuery::vector).toArray(String[]::new));
        args.add(safeQueries.stream().map(VectorQuery::model).toArray(String[]::new));
        if (!exactScope) args.add(organizationId);
        if (documentIds == null) {
            args.add(limit);
            args.add(limit);
        }
        args.add(limit);
        java.util.function.Supplier<List<RankedChunk>> rank = () -> jdbc.query(sql.formatted(type, dimension),
            (rs, ignored) -> new RankedChunk(rs.getInt("query_ordinal"), rs.getObject("chunk_id", UUID.class),
                rs.getDouble("score"), rs.getInt("rank_no")), args.toArray());
        return exactScope ? rank.get() : com.jsd.aird.shared.retrieval.HalfVectorSearch.query(jdbc, efSearch, rank);
    }

    @Override
    public List<SearchRow> loadSearchRows(UUID organizationId, List<UUID> chunkIds) {
        var ids = chunkIds == null ? List.<UUID>of() : chunkIds.stream().filter(java.util.Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return List.of();
        var placeholders = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        var sql = """
                SELECT c.id, c.document_id, c.document_version_id,
                       coalesce(p.metadata_snapshot_jsonb->>'title', d.title) AS title, v.original_name,
                       c.page_no, c.section, c.content, c.chunk_no, 0::double precision AS score,
                       c.sheet_name, c.cell_range, c.paragraph_id, c.bbox_jsonb,
                       c.start_time_ms, c.end_time_ms, c.source_anchor_jsonb,
                       c.source_anchors_jsonb, c.review_node_ids_jsonb, c.source_node_keys_jsonb
                FROM kb.document_chunk c
                JOIN kb.document d ON d.id = c.document_id
                JOIN kb.document_version v ON v.id = c.document_version_id
                JOIN ops.file_object f ON f.id = v.file_object_id
                    AND f.organization_id = d.organization_id AND f.status <> 'DELETED'
                JOIN kb.publication p ON p.id = d.current_publication_id
                    AND p.document_version_id = c.document_version_id
                    AND p.review_revision_id = c.review_revision_id AND p.status = 'CURRENT'
                WHERE d.organization_id = ? AND d.lifecycle_status = 'ACTIVE'
                  AND c.chunk_role = 'CHILD' AND c.id IN (
                """ + placeholders + ")";
        var args = new java.util.ArrayList<Object>();
        args.add(organizationId);
        args.addAll(ids);
        return jdbc.query(sql + visibilityClause(), this::mapHydratedSearch, args.toArray());
    }

    @Override
    public List<ParentChunk> loadParents(UUID organizationId, List<ChunkPublication> children) {
        if(children==null||children.isEmpty()) return List.of();
        if(children.size()>100) throw new IllegalArgumentException("Parent batch exceeds limit");
        var values=String.join(",",java.util.Collections.nCopies(children.size(),"(?::uuid,?::uuid)"));
        var sql="WITH wanted(child_id,publication_id) AS (VALUES "+values+") " + """
            SELECT c.id AS child_id, parent.id AS parent_id, parent.document_id, parent.document_version_id,
                   p.id AS publication_id, p.review_revision_id, v.original_name, parent.content, c.content AS child_content
            FROM wanted w JOIN kb.document_chunk c ON c.id=w.child_id AND c.chunk_role='CHILD'
            JOIN kb.document_chunk parent ON parent.id=c.parent_chunk_id AND parent.chunk_role='PARENT'
                AND parent.document_id=c.document_id AND parent.document_version_id=c.document_version_id
                AND parent.review_revision_id=c.review_revision_id
            JOIN kb.publication p ON p.id=w.publication_id AND p.document_id=c.document_id
                AND p.document_version_id=c.document_version_id AND p.review_revision_id=c.review_revision_id
            JOIN kb.document d ON d.id=c.document_id AND d.organization_id=? AND d.lifecycle_status='ACTIVE'
            JOIN kb.document_version v ON v.id=p.document_version_id
            JOIN ops.file_object f ON f.id=v.file_object_id AND f.organization_id=d.organization_id AND f.status<>'DELETED'
            """;
        var args=new java.util.ArrayList<Object>();
        children.forEach(c->{args.add(c.chunkId());args.add(c.publicationId());});args.add(organizationId);
        return jdbc.query(sql + " WHERE true " + visibilityClause(),this::mapParent,args.toArray());
    }

    @Override
    public Optional<ParentChunk> parentAtPublication(UUID organizationId, UUID parentId, UUID publicationId) {
        return jdbc.query("""
            SELECT NULL::uuid AS child_id, parent.id AS parent_id, parent.document_id, parent.document_version_id,
                   p.id AS publication_id,p.review_revision_id,v.original_name,parent.content,NULL::text AS child_content
            FROM kb.document_chunk parent
            JOIN kb.publication p ON p.id=? AND p.document_id=parent.document_id
                AND p.document_version_id=parent.document_version_id AND p.review_revision_id=parent.review_revision_id
            JOIN kb.document d ON d.id=parent.document_id AND d.organization_id=? AND d.lifecycle_status='ACTIVE'
            JOIN kb.document_version v ON v.id=p.document_version_id
            JOIN ops.file_object f ON f.id=v.file_object_id AND f.organization_id=d.organization_id AND f.status<>'DELETED'
            WHERE parent.id=? AND parent.chunk_role='PARENT'
            """ + visibilityClause(),this::mapParent,publicationId,organizationId,parentId).stream().findFirst();
    }
    private ParentChunk mapParent(java.sql.ResultSet rs,int ignored) throws java.sql.SQLException {
        return new ParentChunk(rs.getObject("child_id",UUID.class),rs.getObject("parent_id",UUID.class),
            rs.getObject("document_id",UUID.class),rs.getObject("document_version_id",UUID.class),
            rs.getObject("publication_id",UUID.class),rs.getObject("review_revision_id",UUID.class),
            rs.getString("original_name"),rs.getString("content"),rs.getString("child_content"));
    }

    private String documentQuery(String from, String suffix) {
        return """
                SELECT d.id, d.organization_id, d.title, d.status, d.scan_status,
                       coalesce(g.status, 'PENDING') AS ai_status, d.current_version_no, v.id AS current_version_id,
                       v.original_name, v.content_type, v.size_bytes, v.sha256,
                       d.parse_error, d.created_at, d.updated_at, d.library_scope,
                       d.category_id, c.name AS category_name, d.lifecycle_status,
                       v.review_status, latest_rr.status AS review_revision_status,
                       v.review_revision, d.current_publication_id,
                       p.publication_no AS current_publication_no
                """ + from + """
                LEFT JOIN kb.document_category c ON c.id = d.category_id
                LEFT JOIN kb.publication p ON p.id = d.current_publication_id AND p.status = 'CURRENT'
                LEFT JOIN kb.document_ai_grant g ON g.document_id = d.id
                LEFT JOIN LATERAL (
                    SELECT rr.status
                    FROM kb.document_review_revision rr
                    WHERE rr.organization_id = d.organization_id AND rr.document_version_id = v.id
                    ORDER BY rr.revision_no DESC
                    LIMIT 1
                ) latest_rr ON true
                """ + suffix;
    }

    private DocumentRow mapDocument(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
        return new DocumentRow(
                rs.getObject("id", UUID.class), rs.getObject("organization_id", UUID.class), rs.getString("title"),
                rs.getString("status"), rs.getString("scan_status"),
                rs.getString("ai_status"), rs.getInt("current_version_no"),
                rs.getObject("current_version_id", UUID.class), rs.getString("original_name"),
                rs.getString("content_type"), rs.getLong("size_bytes"), rs.getString("sha256"),
                rs.getString("parse_error"), instant(rs.getTimestamp("created_at")), instant(rs.getTimestamp("updated_at")),
                rs.getString("library_scope"), rs.getObject("category_id", UUID.class), rs.getString("category_name"),
                rs.getString("lifecycle_status"), rs.getString("review_status"),
                rs.getString("review_revision_status"), rs.getInt("review_revision"),
                rs.getObject("current_publication_id", UUID.class),
                rs.getObject("current_publication_no") == null ? null : rs.getInt("current_publication_no")
        );
    }

    private SearchRow mapSearch(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
        return new SearchRow(
                rs.getObject("id", UUID.class), rs.getObject("document_id", UUID.class),
                rs.getObject("document_version_id", UUID.class), rs.getString("title"),
                rs.getString("original_name"), (Integer) rs.getObject("page_no"), rs.getString("section"),
                rs.getString("content"), rs.getDouble("score"), rs.getInt("chunk_no")
        );
    }

    private SearchRow mapHydratedSearch(java.sql.ResultSet rs, int rowNum) throws java.sql.SQLException {
        var provenance = new ChunkAnchorRow((Integer) rs.getObject("page_no"), rs.getString("sheet_name"),
                rs.getString("cell_range"), rs.getString("paragraph_id"), parseDoubles(rs.getString("bbox_jsonb")),
                (Long) rs.getObject("start_time_ms"), (Long) rs.getObject("end_time_ms"), rs.getString("section"),
                rs.getString("source_anchor_jsonb"), rs.getString("source_anchors_jsonb"),
                parseUuids(rs.getString("review_node_ids_jsonb")), parseUuids(rs.getString("source_node_keys_jsonb")));
        return new SearchRow(rs.getObject("id", UUID.class), rs.getObject("document_id", UUID.class),
                rs.getObject("document_version_id", UUID.class), rs.getString("title"), rs.getString("original_name"),
                (Integer) rs.getObject("page_no"), rs.getString("section"), rs.getString("content"),
                rs.getDouble("score"), rs.getInt("chunk_no"), provenance);
    }

    private java.time.Instant instant(Timestamp value) {
        return value == null ? null : value.toInstant();
    }

    private List<Double> parseDoubles(String json) {
        if (json == null || json.isBlank()) return List.of();
        try {
            var value = json.replace("[", "").replace("]", "").trim();
            if (value.isBlank()) return List.of();
            return java.util.Arrays.stream(value.split(",")).map(String::trim).map(Double::parseDouble).toList();
        } catch (RuntimeException exception) { return List.of(); }
    }

    private String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private List<UUID> parseUuids(String json) {
        if (json == null || json.isBlank()) return List.of();
        try {
            return java.util.Arrays.stream(json.replace("[", "").replace("]", "").replace("\"", "")
                            .split(","))
                    .map(String::trim).filter(value -> !value.isBlank()).map(UUID::fromString).toList();
        } catch (RuntimeException exception) { return List.of(); }
    }

    private String jsonUuids(List<UUID> values) {
        if (values == null || values.isEmpty()) return "[]";
        return values.stream().map(value -> "\"" + value + "\"")
                .reduce((left, right) -> left + "," + right).map(value -> "[" + value + "]").orElse("[]");
    }

    private String jsonStrings(List<String> values) {
        var array = com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.arrayNode();
        if (values != null) values.forEach(array::add);
        return array.toString();
    }

    private String categoryClause(List<UUID> categoryIds) {
        if (categoryIds == null || categoryIds.isEmpty()) return "";
        var placeholders = String.join(",", java.util.Collections.nCopies(categoryIds.size(), "?"));
        return " AND coalesce(nullif(p.metadata_snapshot_jsonb->>'categoryId', '')::uuid,"
                + " nullif(p.metadata_snapshot_jsonb->>'category_id', '')::uuid, d.category_id) IN ("
                + placeholders + ")\n";
    }

    private com.jsd.aird.iam.api.AuthorizationService authorization;
    @org.springframework.beans.factory.annotation.Autowired
    void authorization(com.jsd.aird.iam.api.AuthorizationService value) { this.authorization = value; }

    private String visibilityClause() {
        var audience = com.jsd.aird.iam.api.KnowledgeVisibilitySql.currentCondition("d");
        var actor = com.jsd.aird.shared.security.ActorContext.current();
        if (actor == null || authorization == null) return audience;
        return " AND " + com.jsd.aird.iam.api.KnowledgeVisibilitySql.readable("d", actor, authorization) + "\n";
    }

    private String documentClause(java.util.Set<UUID> documentIds) {
        if (documentIds == null) return visibilityClause();
        var placeholders = String.join(",", java.util.Collections.nCopies(documentIds.size(), "?"));
        return visibilityClause() + " AND d.id IN (" + placeholders + ")\n";
    }

    private boolean isReviewStep(String stepKey) {
        return "CHUNK".equals(stepKey) || "BM25_INDEX".equals(stepKey) || "VECTOR_INDEX".equals(stepKey) || stepKey.startsWith("VECTOR_INDEX:");
    }

    private String truncate(String value) {
        if (value == null) return "处理失败";
        return value.length() <= 2000 ? value : value.substring(0, 2000);
    }
}
