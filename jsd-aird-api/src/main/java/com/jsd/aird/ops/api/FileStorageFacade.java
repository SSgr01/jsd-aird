package com.jsd.aird.ops.api;

import java.io.InputStream;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;

/** Public file boundary for business modules. Object keys never cross this boundary. */
public interface FileStorageFacade {

    StagedFile stageFile(String originalName, String contentType, String kind, InputStream source);

    /** Stores a server-produced artifact without making it look like a user upload. */
    StagedFile stageDerived(UUID organizationId, UUID actorId, String originalName,
                            String contentType, String kind, InputStream source);

    StoredFile open(UUID organizationId, UUID fileId);

    record Slice(long offset, long length) {}
    interface Selection {
        // A null slice means the caller already completed a response without a body.
        Slice select(String hash, long size, String name);
    }

    default Optional<StoredFile> openIfChanged(UUID organizationId, UUID fileId,
            Selection selection) {
        return Optional.of(open(organizationId, fileId));
    }

    default Optional<String> presignedUrl(UUID organizationId, UUID fileId, Duration expiry) {
        return Optional.empty();
    }

    void activate(UUID fileId);

    record StagedFile(UUID fileId, String originalName, String contentType, long size, String sha256, String status) {
    }

    record StoredFile(
            UUID fileId,
            String originalName,
            String contentType,
            long size,
            String sha256,
            InputStream stream
    ) implements AutoCloseable {
        @Override
        public void close() throws Exception {
            stream.close();
        }
    }
}
