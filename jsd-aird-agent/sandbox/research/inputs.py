from math import isfinite


def number(value, field):
    if type(value) not in (int, float) or not isfinite(value):
        raise ValueError(f"{field} must be a finite number")
    return value


def label(value, field):
    if not isinstance(value, str) or not value.strip() or any(ord(char) < 32 for char in value):
        raise ValueError(f"{field} must be nonempty text without control characters")
    return value.strip()


def records(value, field, limit=5000):
    if not isinstance(value, list) or not 1 <= len(value) <= limit or not all(isinstance(row, dict) for row in value):
        raise ValueError(f"{field} must contain between 1 and {limit} objects")
    return value
