package com.jsd.aird.shared.office;

import com.jsd.aird.shared.resource.IsolatedDocumentTasks;
import java.util.UUID;

public interface WorkbookRowCheckpointStore {
    IsolatedDocumentTasks.Checkpoints forOriginal(UUID organization, UUID source);
}
