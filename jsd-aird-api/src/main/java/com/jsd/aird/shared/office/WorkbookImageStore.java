package com.jsd.aird.shared.office;

import java.io.InputStream;
import java.nio.file.Path;
import java.util.UUID;

public interface WorkbookImageStore {
    String URL_PREFIX = "/api/v1/files/workbook-images/";
    String PLACEHOLDER_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAV0lEQVR4nK2Syw0AIAhD2X8KluhWDOFBo4j4aWJvSF8siigpUVUA9iAADajF1W1mAzgzvTUBO8YfRmBlQpkA3rRemAPVmsb7BHCRuKG5Z+U+jlsNevkoFeZCfKNYSGv+AAAAAElFTkSuQmCC";
    String PLACEHOLDER_URL = "data:image/png;base64," + PLACEHOLDER_BASE64;

    String save(UUID organization, UUID source, String imageName, Path file);

    Image open(UUID source, String imageName);

    boolean exists(UUID organization, UUID source, String imageName);

    record Image(InputStream stream, long size, String contentType) implements AutoCloseable {
        @Override public void close() throws java.io.IOException { stream.close(); }
    }
}
