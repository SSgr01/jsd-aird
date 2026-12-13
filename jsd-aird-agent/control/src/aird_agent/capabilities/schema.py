"""Shared JSON tool declarations, independent of domain capability packs."""

def schema(properties=None, required=None):
    return {
        "type": "object",
        "properties": properties or {},
        "required": required or [],
        "additionalProperties": False,
    }


STRING = {"type": "string", "maxLength": 12000}
INTEGER = {"type": "integer", "minimum": 0}
EVIDENCE_ID = {"type": "string", "pattern": "^e[0-9a-f]{24}$"}
QUOTE_ID = {"type": "string", "pattern": "^q[0-9a-f]{24}$"}
QUOTE_REF = schema({"evidence_id": EVIDENCE_ID, "quote_id": QUOTE_ID}, ["evidence_id", "quote_id"])


def tool(name, description, properties=None, required=None):
    return {"name": name, "description": description, "parameters": schema(properties, required)}


def model_tool_parameters(value):
    """Project the schema for model providers that reject array uniqueness constraints."""
    if isinstance(value, list):
        return [model_tool_parameters(item) for item in value]
    if not isinstance(value, dict):
        return value
    return {
        key: model_tool_parameters(item)
        for key, item in value.items()
        if key != "uniqueItems" or value.get("type") != "array"
    }
