package com.jsd.aird.ops.application;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.resource.BoundedStreams;
import com.jsd.aird.shared.security.ActorContext;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class ExperimentUploadSessionService {
    public static final int PART_BYTES = 8 * 1024 * 1024;
    public static final long MAX_BYTES = 512L * 1024 * 1024;
    private static final String PART_TYPE = "application/octet-stream";

    private final JdbcTemplate jdbc;
    private final ObjectStorage storage;
    private final FileObjectService files;
    private final ObjectMapper mapper;
    private final TransactionTemplate transactions;

    public ExperimentUploadSessionService(JdbcTemplate jdbc, ObjectStorage storage, FileObjectService files,
                                          ObjectMapper mapper, PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.storage = storage;
        this.files = files;
        this.mapper = mapper;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    @Transactional
    public UploadStatus start(String name, long size, List<String> hashes) {
        var actor = ActorContext.required();
        if (size > MAX_BYTES) throw new ApiException(ApiErrorCode.PAYLOAD_TOO_LARGE, "实验 Excel 原件最大 512 MiB");
        if (size <= 200L * 1024 * 1024 || name == null || name.length() > 512
                || !name.toLowerCase(Locale.ROOT).matches(".+\\.xlsx?") || hashes == null
                || hashes.size() != (size + PART_BYTES - 1) / PART_BYTES
                || hashes.stream().anyMatch(hash -> hash == null || !hash.matches("[a-f0-9]{64}"))) {
            throw new ApiException(ApiErrorCode.BAD_REQUEST, "实验 Excel 分片清单不完整");
        }
        var json = mapper.valueToTree(hashes).toString();
        var fingerprint = sha(json.getBytes(StandardCharsets.UTF_8));
        for (var expired : jdbc.query("""
                SELECT * FROM ops.experiment_upload_session
                WHERE organization_id=? AND actor_id=? AND fingerprint=? AND file_name=? AND size_bytes=?
                  AND expires_at<=now() FOR UPDATE
                """, this::row, actor.organizationId(), actor.userId(), fingerprint, name, size)) {
            removeParts(expired);
            jdbc.update("DELETE FROM ops.experiment_upload_session WHERE id=?", expired.id());
        }
        var ids = jdbc.queryForList("""
                INSERT INTO ops.experiment_upload_session
                 (id,organization_id,actor_id,file_name,content_type,size_bytes,fingerprint,part_hashes,expires_at)
                VALUES (?,?,?,?,?,?,?,?::jsonb,now()+interval '24 hours')
                ON CONFLICT (organization_id,actor_id,fingerprint,file_name,size_bytes)
                DO UPDATE SET expires_at = now()+interval '24 hours'
                RETURNING id
                """, UUID.class, UUID.randomUUID(), actor.organizationId(), actor.userId(), name,
                PART_TYPE, size, fingerprint, json);
        return status(load(ids.getFirst(), ""));
    }

    public UploadStatus get(UUID id) {
        return status(load(id, ""));
    }

    @Transactional
    public void upload(UUID id, int index, InputStream body) throws java.io.IOException {
        var s = load(id, "FOR SHARE");
        if (index < 1 || index > s.hashes().size()) throw new ApiException(ApiErrorCode.BAD_REQUEST, "分片编号无效");
        if (s.completed() != null) return;
        int expected = (int) Math.min(PART_BYTES, s.size() - (long) (index - 1) * PART_BYTES);
        var bytes = BoundedStreams.readBytes(body, expected);
        var digest = sha(bytes);
        if (bytes.length != expected || !s.hashes().get(index - 1).equals(digest)) {
            throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "分片大小或指纹不匹配");
        }
        int inserted = jdbc.update("""
                INSERT INTO ops.experiment_upload_part(session_id,part_no,sha256) VALUES (?,?,?)
                ON CONFLICT DO NOTHING
                """, id, index, digest);
        if (inserted != 0) storage.put(key(s, index), new ByteArrayInputStream(bytes), bytes.length, PART_TYPE);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public FileObjectService.StagedFile finish(UUID id) {
        var s = load(id, "");
        if (s.completed() != null) return s.completed();
        var parts = parts(id);
        if (parts.size() != s.hashes().size()) {
            var completed = load(id, "").completed();
            if (completed != null) return completed;
            throw new ApiException(ApiErrorCode.RESOURCE_CONFLICT, "仍有分片未上传");
        }
        var numbers = parts.iterator();
        var merged = new InputStream() {
            private InputStream current;
            private java.security.DigestInputStream verified;
            private int index;
            private long bytes;
            @Override public int read(byte[] buffer, int offset, int length) throws java.io.IOException {
                if (length == 0) return 0;
                while (current != null || numbers.hasNext()) {
                    if (current == null) {
                        index = numbers.next();
                        bytes = 0;
                        current = storage.get(key(s, index)).stream();
                        verified = new java.security.DigestInputStream(current, newDigest());
                    }
                    int count = verified.read(buffer, offset, length);
                    if (count >= 0) {
                        bytes += count;
                        return count;
                    }
                    long expected = Math.min(PART_BYTES, s.size() - (long) (index - 1) * PART_BYTES);
                    if (bytes != expected || !s.hashes().get(index - 1).equals(
                            HexFormat.of().formatHex(verified.getMessageDigest().digest()))) {
                        throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "暂存分片校验失败");
                    }
                    close();
                }
                return -1;
            }
            @Override public int read() throws java.io.IOException {
                var value = new byte[1];
                return read(value, 0, 1) < 0 ? -1 : value[0] & 0xff;
            }
            @Override public void close() throws java.io.IOException {
                if (current != null) {
                    var stream = current;
                    current = null;
                    stream.close();
                }
            }
        };
        try {
            var result = files.stageExperimentUpload(id, s.organization(), s.actor(), s.name(), s.mime(), merged,
                    s.size(), file -> transactions.execute(transaction -> {
                        if (load(id, "FOR UPDATE").completed() != null) return null;
                        files.insertExperimentUpload(file);
                        jdbc.update("""
                                UPDATE ops.experiment_upload_session SET staged_sha256=?, staged_name=?, staged_type=? WHERE id=?
                                """, file.sha256(), file.originalName(), file.contentType(), id);
                        return new FileObjectService.StagedFile(id, file.originalName(), file.contentType(),
                                file.size(), file.sha256(), "STAGED");
                    }));
            return result == null ? load(id, "").completed() : result;
        } catch (ApiException failure) {
            // A concurrent completion can remove its parts while this request is reading them.
            var completed = load(id, "").completed();
            if (completed != null) return completed;
            throw failure;
        }
    }

    @Scheduled(fixedDelay = 60000)
    @Transactional
    public void cleanSessions() {
        var sessions = jdbc.query("""
                SELECT * FROM ops.experiment_upload_session WHERE expires_at <= now()
                  OR (staged_sha256 IS NOT NULL AND EXISTS (
                    SELECT 1 FROM ops.experiment_upload_part p WHERE p.session_id=experiment_upload_session.id))
                ORDER BY expires_at LIMIT 16 FOR UPDATE SKIP LOCKED
                """, this::row);
        for (var s : sessions) {
            removeParts(s);
            jdbc.update("DELETE FROM ops.experiment_upload_session WHERE id=? AND expires_at <= now()", s.id());
        }
    }

    private void removeParts(Session s) {
        for (int index = 1; index <= s.hashes().size(); index++) storage.delete(key(s, index));
        jdbc.update("DELETE FROM ops.experiment_upload_part WHERE session_id=?", s.id());
    }

    private Session load(UUID id, String lock) {
        var actor = ActorContext.required();
        return jdbc.query("""
                SELECT * FROM ops.experiment_upload_session
                WHERE id=? AND organization_id=? AND actor_id=? AND expires_at>now()
                """ + lock, this::row, id, actor.organizationId(), actor.userId()).stream().findFirst()
                .orElseThrow(() -> new ApiException(ApiErrorCode.NOT_FOUND, "上传会话不存在或已过期"));
    }

    private Session row(ResultSet rs, int index) throws SQLException {
        var id = rs.getObject("id", UUID.class);
        var size = rs.getLong("size_bytes");
        var digest = rs.getString("staged_sha256");
        var completed = digest == null ? null : new FileObjectService.StagedFile(
                id, rs.getString("staged_name"), rs.getString("staged_type"), size, digest, "STAGED");
        List<String> hashes;
        try {
            hashes = mapper.readValue(rs.getString("part_hashes"), new TypeReference<>() {});
        } catch (java.io.IOException error) {
            throw new SQLException("Invalid stored upload manifest", error);
        }
        return new Session(id, rs.getObject("organization_id", UUID.class), rs.getObject("actor_id", UUID.class),
                rs.getString("file_name"), rs.getString("content_type"), size, hashes, completed);
    }

    private UploadStatus status(Session s) {
        return new UploadStatus(s.id(), s.completed() == null ? parts(s.id()) : List.of(), s.completed());
    }

    private List<Integer> parts(UUID id) {
        return jdbc.queryForList("SELECT part_no FROM ops.experiment_upload_part WHERE session_id=? ORDER BY part_no",
                Integer.class, id);
    }

    private String key(Session s, int index) {
        return s.organization() + "/experiment-upload/" + s.id() + "/" + index;
    }

    private String sha(byte[] bytes) {
        return HexFormat.of().formatHex(newDigest().digest(bytes));
    }

    private MessageDigest newDigest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private record Session(UUID id, UUID organization, UUID actor, String name, String mime, long size,
                           List<String> hashes, FileObjectService.StagedFile completed) {}
    public record UploadStatus(UUID id, List<Integer> received, FileObjectService.StagedFile completed) {}
}
