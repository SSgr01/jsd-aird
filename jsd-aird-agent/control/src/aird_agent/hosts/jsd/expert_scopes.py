"""Record types and read-only tools available to delegated company experts."""

RECORD_TYPES = {
    "project-assistant": ("PROJECT", "STAGE", "TASK", "PROJECT_DOCUMENT", "PROJECT_REFERENCE", "MEETING_MINUTES"),
    "customer-assistant": ("CUSTOMER", "CUSTOMER_CONTACT", "CUSTOMER_REQUIREMENT", "REQUIREMENT", "MEETING_MINUTES"),
    "experiment-assistant": ("EXPERIMENT", "RESEARCH_TEST", "STRUCTURED_DATA", "STRUCTURED_RECORD"),
    "quality-assistant": ("QUALITY_STANDARD", "QUALITY_RECORD", "QUALITY_COA", "QUALITY_DEFECT", "RESEARCH_TEST"),
    "production-assistant": ("PRODUCTION_ORDER", "PRODUCTION_UPLOAD", "INVENTORY_BALANCE", "INVENTORY_TRANSACTION", "RAW_MATERIAL"),
    "materials-advisor": ("EXPERIMENT", "RESEARCH_TEST", "STRUCTURED_DATA", "RAW_MATERIAL"),
    "spectrum-assistant": ("SPECTRUM",),
}

# Role defaults for a record are narrower than the sources the role may read.
CHECK_RECORD_TYPES = {
    **RECORD_TYPES,
    "experiment-assistant": ("EXPERIMENT", "RESEARCH_TEST"),
    "materials-advisor": ("EXPERIMENT", "RESEARCH_TEST"),
}
DELEGATION_RECORD_TYPES = {
    **RECORD_TYPES,
    "project-assistant": (*RECORD_TYPES["project-assistant"], "REQUIREMENT", "CUSTOMER_REQUIREMENT", "EXPERIMENT", "RESEARCH_TEST"),
    "customer-assistant": (*RECORD_TYPES["customer-assistant"], "CUSTOMER_COMMUNICATION", "PROJECT"),
    "experiment-assistant": (*RECORD_TYPES["experiment-assistant"], "DATA_IMPORT", "RESEARCH_TEST_UPLOAD", "RAW_MATERIAL"),
    "quality-assistant": (*RECORD_TYPES["quality-assistant"], "QUALITY_UPLOAD", "QUALITY_MANUAL", "EXPERIMENT", "CUSTOMER_REQUIREMENT"),
    "production-assistant": (*RECORD_TYPES["production-assistant"], "SAMPLE_DISPATCH", "SHIPMENT"),
    "materials-advisor": (*RECORD_TYPES["materials-advisor"], "RAW_MATERIAL_SOURCE", "STRUCTURED_RECORD"),
    "spectrum-assistant": (*RECORD_TYPES["spectrum-assistant"], "EXPERIMENT", "RESEARCH_TEST"),
}

RECORD_READS = ("business_search", "business_read")
LITERATURE_READS = ("knowledge_search", "document_outline", "document_read", "evidence_read", "evidence_context")
DELEGATED_CHECKS = {
    "project-assistant": ("record_validate",),
    "customer-assistant": ("record_validate",),
    "experiment-assistant": ("record_validate", "quantity_check"),
    "quality-assistant": ("record_validate", "quantity_check", "specification_compare"),
    "production-assistant": ("record_validate", "quantity_check"),
    "materials-advisor": ("record_validate", "quantity_check"),
    "spectrum-assistant": ("record_validate",),
}


def delegation_scope(expert):
    expert_id = expert["id"]
    types = DELEGATION_RECORD_TYPES.get(expert_id, ())
    tools = [*RECORD_READS] if types else []
    if expert_id == "materials-advisor":
        tools.extend(LITERATURE_READS)
    return {"record_types": list(types), "tools": [*tools, *DELEGATED_CHECKS.get(expert_id, ())]}
