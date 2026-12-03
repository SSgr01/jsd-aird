package com.jsd.aird.ops.application;

import com.jsd.aird.ops.api.WorkbookWorkingCopyStore;
import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class WorkbookWorkingCopyStorage implements WorkbookWorkingCopyStore {
    private final JdbcTemplate jdbc;
    private final ObjectStorage storage;

    public WorkbookWorkingCopyStorage(JdbcTemplate jdbc, ObjectStorage storage) {
        this.jdbc = jdbc;
        this.storage = storage;
    }

    @Override
    public Optional<InputStream> open(UUID organization, String sourceSha256) {
        return jdbc.queryForList("""
                SELECT object_key FROM ops.experiment_workbook_copy WHERE organization_id=? AND source_sha256=?
                """, String.class, organization, sourceSha256).stream().findFirst()
                .map(key -> storage.get(key).stream());
    }

    @Override
    public void save(UUID organization, String sourceSha256, Path workbook) {
        if (!sourceSha256.matches("[a-f0-9]{64}")) throw new ApiException(ApiErrorCode.VALIDATION_ERROR, "原件指纹无效");
        var key = organization + "/workbook-copies/" + UUID.randomUUID() + ".xlsx";
        try (var input = Files.newInputStream(workbook)) {
            storage.put(key, input, Files.size(workbook), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        } catch (java.io.IOException error) {
            throw new ApiException(ApiErrorCode.SNAPSHOT_PERSIST_FAILED, "XLSX 工作副本保存失败");
        }
        int inserted = jdbc.update("""
                INSERT INTO ops.experiment_workbook_copy(organization_id,source_sha256,object_key) VALUES (?,?,?)
                ON CONFLICT DO NOTHING
                """, organization, sourceSha256, key);
        if (inserted == 0) storage.delete(key);
    }
}
