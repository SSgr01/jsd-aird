package com.jsd.aird.ops.application;

import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.office.WorkbookRowArtifacts;
import com.jsd.aird.shared.office.WorkbookRowCheckpointStore;
import com.jsd.aird.shared.resource.BoundedStreams;
import com.jsd.aird.shared.resource.IsolatedDocumentTasks;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class WorkbookRowCheckpointStorage implements WorkbookRowCheckpointStore {
    private final JdbcTemplate jdbc;
    private final ObjectStorage storage;

    public WorkbookRowCheckpointStorage(JdbcTemplate jdbc, ObjectStorage storage) {
        this.jdbc = jdbc;
        this.storage = storage;
    }

    @Override
    public IsolatedDocumentTasks.Checkpoints forOriginal(UUID organization, UUID source) {
        return (directory, sha) -> {
            var rows = Files.createDirectory(directory.resolve(WorkbookRowArtifacts.DIRECTORY));
            var known = new HashSet<String>();
            var saved = jdbc.query("""
                    SELECT batch_name,object_key FROM ops.experiment_workbook_rows
                    WHERE organization_id=? AND source_file_id=? AND workbook_sha256=?
                      AND expires_at>now()
                    """, (rs, index) -> new StoredBatch(rs.getString(1), rs.getString(2)), organization, source, sha);
            for (var batch : saved) {
                if (!WorkbookRowArtifacts.validName(batch.name())) throw new IOException("Invalid stored batch name");
                try (var input = storage.get(batch.key()).stream();
                     var out = Files.newOutputStream(rows.resolve(batch.name()))) {
                    BoundedStreams.copy(input, out, WorkbookRowArtifacts.MAX_ARTIFACT_BYTES, null);
                }
                known.add(batch.name());
            }
            return () -> {
                try (var files = Files.newDirectoryStream(rows, "*.json")) {
                    for (var file : files) {
                        var name = file.getFileName().toString();
                        if (!WorkbookRowArtifacts.validName(name) || known.contains(name)) continue;
                        persist(organization, source, sha, file, name);
                        known.add(name);
                    }
                } catch (IOException error) {
                    throw new ApiException(ApiErrorCode.SNAPSHOT_PERSIST_FAILED, "工作表批次保存失败");
                }
            };
        };
    }

    private void persist(UUID org, UUID source, String sha, Path path, String name) throws IOException {
        var key = org + "/workbook-row-checkpoints/" + source + "/" + UUID.randomUUID() + ".json";
        try (var stream = Files.newInputStream(path)) {
            storage.put(key, stream, Files.size(path), "application/json");
        }
        var old = jdbc.queryForList("""
                SELECT object_key FROM ops.experiment_workbook_rows
                WHERE organization_id=? AND source_file_id=? AND workbook_sha256=? AND batch_name=?
                """, String.class, org, source, sha, name);
        int stored = jdbc.update("""
                INSERT INTO ops.experiment_workbook_rows
                    (organization_id,source_file_id,workbook_sha256,batch_name,object_key,expires_at)
                VALUES (?,?,?,?,?,now()+interval '24 hours')
                ON CONFLICT (organization_id,source_file_id,workbook_sha256,batch_name)
                  DO UPDATE SET object_key=EXCLUDED.object_key, expires_at=EXCLUDED.expires_at
                  WHERE experiment_workbook_rows.expires_at<=now()
                """, org, source, sha, name, key);
        if (stored == 0) storage.delete(key);
        else for (var previous : old) storage.delete(previous);
    }

    @Scheduled(fixedDelay = 60000)
    @Transactional
    public void cleanExpired() {
        var keys = jdbc.queryForList("""
                SELECT object_key FROM ops.experiment_workbook_rows WHERE expires_at<=now()
                ORDER BY expires_at LIMIT 64 FOR UPDATE SKIP LOCKED
                """, String.class);
        for (var key : keys) {
            storage.delete(key);
            jdbc.update("DELETE FROM ops.experiment_workbook_rows WHERE object_key=?", key);
        }
    }

    private record StoredBatch(String name, String key) {}
}
