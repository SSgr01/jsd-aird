package com.jsd.aird.ops.application;

import com.jsd.aird.ops.api.WorkbookImageReadPolicy;
import com.jsd.aird.ops.application.port.ObjectStorage;
import com.jsd.aird.shared.error.ApiErrorCode;
import com.jsd.aird.shared.error.ApiException;
import com.jsd.aird.shared.office.WorkbookImageStore;
import com.jsd.aird.shared.security.ActorContext;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class WorkbookImageStorage implements WorkbookImageStore {
    private final ObjectStorage storage;
    private final List<WorkbookImageReadPolicy> policies;
    private final org.springframework.jdbc.core.JdbcTemplate jdbc;

    public WorkbookImageStorage(ObjectStorage storage, List<WorkbookImageReadPolicy> policies,
                                org.springframework.jdbc.core.JdbcTemplate jdbc) {
        this.storage = storage;
        this.policies = List.copyOf(policies);
        this.jdbc = jdbc;
    }

    @Override
    public String save(UUID organization, UUID source, String imageName, Path file) {
        var key = key(organization, source, imageName);
        if (exists(organization, source, imageName)) return URL_PREFIX + source + "/" + imageName;
        try (var input = Files.newInputStream(file)) {
            validateImage(file);
            storage.put(key, input, Files.size(file), type(imageName));
            jdbc.update("""
                    INSERT INTO ops.experiment_workbook_image(organization_id,source_file_id,image_name)
                    VALUES (?,?,?) ON CONFLICT DO NOTHING
                    """, organization, source, imageName);
            return URL_PREFIX + source + "/" + imageName;
        } catch (java.io.IOException error) {
            throw new ApiException(ApiErrorCode.SNAPSHOT_PERSIST_FAILED, "实验图片保存失败");
        }
    }

    private void validateImage(Path file) throws java.io.IOException {
        try (var stream = javax.imageio.ImageIO.createImageInputStream(file.toFile())) {
            var readers = javax.imageio.ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) throw new java.io.IOException("无法识别图片格式");
            var reader = readers.next();
            try {
                reader.setInput(stream);
                var width = reader.getWidth(0);
                var height = reader.getHeight(0);
                if (width <= 0 || height <= 0 || (long) width * height > 40_000_000)
                    throw new java.io.IOException("图片尺寸超限");
            } finally {
                reader.dispose();
            }
        }
    }

    @Override
    public Image open(UUID source, String imageName) {
        var actor = ActorContext.required();
        var key = key(actor.organizationId(), source, imageName);
        if (policies.stream().noneMatch(policy -> policy.canRead(actor.organizationId(), actor.userId(), source))) {
            throw new ApiException(ApiErrorCode.PERMISSION_DENIED);
        }
        if (!exists(actor.organizationId(), source, imageName)) throw new ApiException(ApiErrorCode.NOT_FOUND, "实验图片尚未就绪");
        var stored = storage.get(key);
        return new Image(stored.stream(), stored.size(), type(imageName));
    }

    @Override
    public boolean exists(UUID organization, UUID source, String imageName) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM ops.experiment_workbook_image
                              WHERE organization_id=? AND source_file_id=? AND image_name=?)
                """, Boolean.class, organization, source, imageName));
    }

    private String key(UUID organization, UUID source, String imageName) {
        if (!imageName.matches("[a-f0-9]{64}\\.(png|jpg|jpeg|gif|bmp)"))
            throw new ApiException(ApiErrorCode.NOT_FOUND, "实验图片不存在");
        return organization + "/workbook-images/" + source + "/" + imageName;
    }

    private String type(String name) {
        var extension = name.substring(name.lastIndexOf('.') + 1);
        return "image/" + ("jpg".equals(extension) ? "jpeg" : extension);
    }
}
