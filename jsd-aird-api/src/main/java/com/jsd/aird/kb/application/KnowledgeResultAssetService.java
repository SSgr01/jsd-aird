package com.jsd.aird.kb.application;

import java.util.UUID;

import com.jsd.aird.ops.application.port.FileStorageFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Opens parsed-result assets only after resolving their knowledge-document ownership. */
@Service
public class KnowledgeResultAssetService {

    private final JdbcTemplate jdbc;
    private final FileStorageFacade storage;

    public KnowledgeResultAssetService(JdbcTemplate jdbc, FileStorageFacade storage) {
        this.jdbc = jdbc;
        this.storage = storage;
    }

    private com.jsd.aird.iam.api.AuthorizationService authorization;
    @org.springframework.beans.factory.annotation.Autowired
    void authorization(com.jsd.aird.iam.api.AuthorizationService value) { this.authorization = value; }

    public FileStorageFacade.StoredFile open(UUID organizationId, UUID assetFileId) {
        var actor = com.jsd.aird.shared.security.ActorContext.required();
        var documents = jdbc.queryForList("SELECT DISTINCT a.document_id FROM kb.document_result_asset a"
                + " WHERE a.organization_id = ? AND a.asset_file_id = ?", UUID.class, organizationId, assetFileId);
        if (authorization != null && documents.stream().noneMatch(document -> authorization.check(
                new com.jsd.aird.iam.api.PermissionCheck(actor.organizationId(), actor.userId(), "knowledge.view",
                        "KNOWLEDGE", document, "READ")).allowed())) {
            throw new ApiException(ApiErrorCode.NOT_FOUND, "图片资产不存在或当前无权访问");
        }
        var allowed = jdbc.queryForObject("""
                SELECT count(*)
                FROM kb.document_result_asset a
                JOIN kb.document d ON d.id = a.document_id
                JOIN kb.document_version v ON v.id = a.document_version_id
                WHERE a.organization_id = ? AND a.asset_file_id = ?
                  AND d.lifecycle_status = 'ACTIVE'
                  AND v.status IN ('READY', 'PROCESSING')
                """ + com.jsd.aird.iam.api.KnowledgeVisibilitySql.currentCondition("d"), Long.class, organizationId, assetFileId);
        if (allowed == null || allowed == 0) {
            throw new ApiException(ApiErrorCode.NOT_FOUND, "图片资产不存在或当前无权访问");
        }
        return storage.open(organizationId, assetFileId);
    }

    /** The caller has authorized a publication; also bind its asset to that exact document/version. */
    public FileStorageFacade.StoredFile openForVersion(UUID organizationId, UUID documentId, UUID versionId, UUID assetFileId) {
        var actor = com.jsd.aird.shared.security.ActorContext.required();
        if (authorization != null) authorization.require(new com.jsd.aird.iam.api.PermissionCheck(
                actor.organizationId(), actor.userId(), "knowledge.view", "KNOWLEDGE", documentId, "READ"));
        var allowed = jdbc.queryForObject("""
                SELECT count(*) FROM kb.document_result_asset
                WHERE organization_id = ? AND document_id = ? AND document_version_id = ? AND asset_file_id = ?
                """, Long.class, organizationId, documentId, versionId, assetFileId);
        if (allowed == null || allowed == 0) throw new ApiException(ApiErrorCode.NOT_FOUND, "该文献版本没有对应原图");
        return storage.open(organizationId, assetFileId);
    }
}
