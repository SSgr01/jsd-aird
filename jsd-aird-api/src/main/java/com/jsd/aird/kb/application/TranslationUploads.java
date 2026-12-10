package com.jsd.aird.kb.application;

import java.io.InputStream;
import java.util.Optional;
import java.util.UUID;

import com.jsd.aird.iam.api.AuthorizationService;
import com.jsd.aird.iam.api.PermissionCheck;
import com.jsd.aird.kb.application.port.KnowledgeRepository.VersionRow;
import com.jsd.aird.ops.api.FileReadPolicy;
import com.jsd.aird.ops.api.FileStorageFacade;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.security.ActorContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class TranslationUploads implements FileReadPolicy {
    private final JdbcTemplate jdbc;
    private final org.springframework.beans.factory.ObjectProvider<FileStorageFacade> files;
    private final AuthorizationService authorization;

    public TranslationUploads(JdbcTemplate jdbc, org.springframework.beans.factory.ObjectProvider<FileStorageFacade> files,
            AuthorizationService authorization) {
        this.jdbc = jdbc;
        this.files = files;
        this.authorization = authorization;
    }

    public UUID stage(String name, String type, InputStream stream) {
        var actor = ActorContext.required();
        requireAi(actor.organizationId(), actor.userId());
        var file = files.getObject().stageFile(name, type, "TRANSLATION", stream);
        jdbc.update("""
                INSERT INTO kb.translation_upload
                    (id, organization_id, user_id, original_name, content_type, size_bytes, sha256)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, file.fileId(), actor.organizationId(), actor.userId(), file.originalName(), file.contentType(),
                file.size(), file.sha256());
        return file.fileId();
    }

    public Optional<UUID> find(String name, String sha256) {
        var actor = ActorContext.required();
        requireAi(actor.organizationId(), actor.userId());
        return jdbc.queryForList("""
                SELECT u.id FROM kb.translation_upload u JOIN ops.file_object f ON f.id=u.id
                WHERE u.organization_id=? AND u.user_id=? AND u.sha256=? AND u.original_name=?
                  AND f.status<>'DELETED'
                ORDER BY f.created_at, u.id LIMIT 1
                """, UUID.class, actor.organizationId(), actor.userId(), sha256, name).stream().findFirst();
    }

    @Transactional
    public UUID stageOnce(FileStorageFacade.StoredFile source) {
        var actor = ActorContext.required();
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?,0))", String.class,
                "translation:" + actor.organizationId() + ":" + actor.userId() + ":" + source.sha256());
        return find(source.originalName(), source.sha256()).orElseGet(() ->
                stage(source.originalName(), source.contentType(), source.stream()));
    }

    VersionRow version(UUID organization, UUID user, UUID id) {
        requireAi(organization, user);
        return jdbc.query("""
                SELECT u.* FROM kb.translation_upload u JOIN ops.file_object f ON f.id=u.id
                WHERE u.organization_id=? AND u.user_id=? AND u.id=? AND f.status<>'DELETED'
                """, (rs, row) -> new VersionRow(id, null, 1, id, rs.getString("original_name"),
                rs.getString("content_type"), rs.getLong("size_bytes"), rs.getString("sha256"),
                "READY", null, null, null, 0, null, false, null, null, null), organization, user, id)
                .stream().findFirst().orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "上传文件已过期或不可用"));
    }

    public UUID requireOwned(UUID id) {
        var actor = ActorContext.required();
        return version(actor.organizationId(), actor.userId(), id).id();
    }

    @Override
    public void requireRead(UUID organization, UUID actor, UUID file) {
        // Internal workers verify the job's original actor through version() before opening the file.
        if (actor != null && !jdbc.queryForList("""
                SELECT id FROM kb.translation_upload WHERE organization_id=? AND id=? AND user_id<>?
                """, UUID.class, organization, file, actor).isEmpty()) {
            throw new ApiException(ApiErrorCode.NOT_FOUND);
        }
    }

    private void requireAi(UUID organization, UUID user) {
        authorization.require(new PermissionCheck(organization, user, "ai.use", "AI", null, "USE"));
    }
}
