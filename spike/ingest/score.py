"""Reference loading and totals for the ingestion test."""
import json


def load_reference(path):
    with open(path) as f:
        return json.load(f)


def reference_totals(reference):
    totals = {}
    for name, questions in reference["papers"].items():
        totals[name] = {
            "questions": len(questions),
            "parts": sum(q["parts"] for q in questions),
            "figures": sum(q["figures"] for q in questions),
        }
    return totals
