package com.jsd.aird.ops.api;

import java.io.InputStream;
import java.nio.file.Path;
import java.util.Optional;
import java.util.UUID;

public interface WorkbookWorkingCopyStore {
    Optional<InputStream> open(UUID organization, String sourceSha256);

    void save(UUID organization, String sourceSha256, Path workbook);
}
