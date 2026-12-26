"""Local validation for one Committed grading JSON file. No web calls."""
import json
import math
import sys
from pathlib import Path


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key")
        result[key] = value
    return result


def bad_number(_value):
    raise ValueError("Invalid number")


def main(path):
    from jsonschema import Draft202012Validator

    if path.stat().st_size > 65536:
        raise ValueError("Maximum size is 64 KiB")
    schema = Path(__file__).resolve().parents[1] / "references" / "schema.json"
    spec = json.loads(schema.read_text("utf8"))
    Draft202012Validator.check_schema(spec)
    data = json.loads(path.read_text("utf-8-sig"), object_pairs_hook=unique, parse_constant=bad_number)
    invalid = list(Draft202012Validator(spec).iter_errors(data))
    if invalid:
        for err in invalid[:10]:
            print(f"Invalid {err.json_path} ({err.validator})")
        return 1
    review = []
    seen = set()

    def check(parts, total, where, depth):
        if depth > 4 or not parts:
            review.append(f"{where} needs between one and four levels of components")
            return
        weight = sum(c["weight"] or 0 for c in parts)
        if not total or not math.isfinite(weight) or abs(weight - total) >= 0.000001:
            review.append(f"{where} has an incomplete or conflicting total")
        for i, part in enumerate(parts):
            key = part["id"]
            here = f"{where}[{i}]"
            if key in seen:
                review.append(f"Duplicate component at {here}")
            seen.add(key)
            method = part["method"]
            if not method or not part["evidence"] or part["weight"] is None:
                review.append(f"{here} needs its source, method and weight")
            if (part["weight"] == 0) != (method == "exclude"):
                review.append(f"Check the exclusion at {here}")
            if method == "weighted":
                if part.get("count") or part.get("pointsEach") or part.get("dropLowest"):
                    review.append(f"Move item rules to the children at {here}")
                check(part.get("children", []), 100, here + ".children", depth + 1)
            elif part.get("children"):
                review.append(f"Check the nested method at {here}")
            if method == "single" and part.get("count") not in (None, 1):
                review.append(f"Only one item can use single at {here}")
            drop = part.get("dropLowest", 0)
            if drop and (method != "equal" or drop >= (part.get("count") or 0)):
                review.append(f"Check the drop rule at {here}")

    if any(not data["course"].get(k) for k in ("code", "term", "year", "evidence")):
        review.append("Check the course offering and evidence")
    if not data["basis"] or (data["basis"] == "percent" and data["total"] != 100):
        review.append("Check the course units and total")
    check(data["components"], data["total"], "components", 1)
    if len(seen) > 80:
        review.append("Use at most 80 components")
    bands = (data["cutoffs"] or {}).get("bands", [])
    if (len({b["label"].lower() for b in bands}) != len(bands) or
            any(a["min"] <= b["min"] for a, b in zip(bands, bands[1:]))):
        review.append("Check letter labels and order of cutoffs")
    if data["issues"] or any(p["impact"] == "unsupported" or not p["evidence"] for p in data["policies"]):
        review.append("Keep unresolved issues or policies visible for the user")
    if review:
        print("Valid structure. Manual review required.")
        print("\n".join(review))
        return 2
    print("Valid structure and totals. Confirm evidence and match assignments in Committed.")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python scripts/validate.py result.json")
    try:
        sys.exit(main(Path(sys.argv[1])))
    except ImportError:
        sys.exit("Python jsonschema is unavailable. Check the bundled schema manually and validate in Committed.")
    except (ValueError, RecursionError, OSError, OverflowError):
        sys.exit("Cannot validate this file. Check size, UTF-8 JSON, duplicate keys, numbers and nesting.")
