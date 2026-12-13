package com.jsd.aird.shared.business;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.List;
import java.util.Set;

/** Domain-owned reads. Paging is internal; authorization precedes model-visible paging. */
public interface BusinessReadPort {
    Set<String> resourceTypes();
    Set<String> filters(String type);
    default Set<String> requiredFilters(String type) { return Set.of(); }
    Page references(String type, ObjectNode filters, int page, int size);
    BusinessRecordView read(ObjectNode reference);
    /** Version-bound visual page; metadata alone does not imply the image was read. */
    default BusinessRecordView imagePage(ObjectNode reference, int page) {
        throw new com.jsd.aird.shared.error.ApiException(com.jsd.aird.shared.error.ApiErrorCode.BAD_REQUEST, "该业务对象不支持按页看图");
    }
    default FileContent imagePageFile(ObjectNode reference, int page) {
        throw new com.jsd.aird.shared.error.ApiException(com.jsd.aird.shared.error.ApiErrorCode.BAD_REQUEST, "该业务对象不支持按页看图");
    }
    default FileContent file(ObjectNode reference) {
        throw new com.jsd.aird.shared.error.ApiException(com.jsd.aird.shared.error.ApiErrorCode.BAD_REQUEST, "该业务对象没有可读取的原文件");
    }
    default FileContent file(ObjectNode reference, java.util.UUID fileId) {
        if (fileId != null) throw new com.jsd.aird.shared.error.ApiException(com.jsd.aird.shared.error.ApiErrorCode.BAD_REQUEST, "该业务类型不支持选择文件");
        return file(reference);
    }

    record FileContent(String name, String contentType, byte[] bytes, String sha256) { }

    record Page(List<ObjectNode> references, boolean more, java.util.Map<java.util.UUID,BusinessRecordView> records) {
        public Page(List<ObjectNode> references, boolean more) { this(references, more, java.util.Map.of()); }
        public Page { references = List.copyOf(references); records = java.util.Map.copyOf(records); }
    }
}
