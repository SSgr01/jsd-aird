import argparse
import json
import os
import sys
from importlib import import_module
from pathlib import Path


OPERATIONS = {
    "figure": "figure",
    "method-validation": "method_validation",
    "molecule": "molecule",
    "statistics": "statistics_analysis",
    "run-sheet": "run_sheet",
    "report-consistency": "report_consistency",
}


def main():
    parser = argparse.ArgumentParser(description="Offline research workflows for the AI workbench")
    parser.add_argument("operation", choices=OPERATIONS)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path, help="JSON report path")
    parser.add_argument("--figure", type=Path, help="PNG, SVG or PDF path for the figure operation")
    args = parser.parse_args()
    if (args.operation == "figure") != bool(args.figure):
        parser.error("--figure is required for the figure operation only")
    paths = [args.input.resolve(), args.output.resolve()]
    if args.figure:
        paths.append(args.figure.resolve())
    if len(set(paths)) != len(paths):
        parser.error("input, report and figure must have distinct paths")
    try:
        payload = json.loads(args.input.read_text(encoding="utf-8-sig"))
        if not isinstance(payload, dict):
            raise ValueError("input must be a JSON object")
        operation = import_module(OPERATIONS[args.operation]).run
        result = operation(payload, args.figure) if args.figure else operation(payload)
        encoded = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
        args.output.write_text(encoded, encoding="utf-8")
        print(json.dumps({"operation": args.operation, "report": os.fspath(args.output),
                          "figure": os.fspath(args.figure) if args.figure else None}, ensure_ascii=False))
    except (KeyError, TypeError, ValueError, OSError, ArithmeticError) as exc:
        print(f"Invalid research input or output: {exc}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
