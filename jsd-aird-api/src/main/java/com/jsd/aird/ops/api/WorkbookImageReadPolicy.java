package com.jsd.aird.ops.api;

import java.util.UUID;

public interface WorkbookImageReadPolicy {
    boolean canRead(UUID organization, UUID actor, UUID sourceFile);
}
