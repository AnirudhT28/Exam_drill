"""Draft an exam map from source questions, and solve multiple-choice questions."""
import json
from collections import Counter

from spike.ingest import llm

MAP_INSTRUCTIONS = """\
Below are all the questions from several exam papers, as JSON. Each question has a key written "<paper>:<id>".

Group the questions into topics by what is being tested.

- Every question key must appear in exactly one topic, and in exactly one type within that topic.
- A type is a recurring question shape: the same setup and the same kind of asks, with different numbers.
- toolkit lists the rules or formulas the topic needs.
- usual_mistakes names the error behind each typical wrong choice.
- Use the keys exactly as given. Do not invent keys.

Questions:
"""

SOLVE_INSTRUCTIONS = """\
Answer each part of the question below. For every part, give its label and, as the answer, the text of the choice you pick, copied exactly as listed.
"""

TYPE = {
    "type": "object",
    "properties": {
        "name": {"type": "string"},
        "question_ids": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["name", "question_ids"],
    "additionalProperties": False,
}

TOPIC = {
    "type": "object",
    "properties": {
        "name": {"type": "string"},
        "question_ids": {"type": "array", "items": {"type": "string"}},
        "types": {"type": "array", "items": TYPE},
        "toolkit": {"type": "array", "items": {"type": "string"}},
        "usual_mistakes": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["name", "question_ids", "types", "toolkit", "usual_mistakes"],
    "additionalProperties": False,
}

MAP_SCHEMA = {
    "type": "object",
    "properties": {"topics": {"type": "array", "items": TOPIC}},
    "required": ["topics"],
    "additionalProperties": False,
}

SOLVE_SCHEMA = {
    "type": "object",
    "properties": {
        "answers": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"label": {"type": "string"}, "answer": {"type": "string"}},
                "required": ["label", "answer"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["answers"],
    "additionalProperties": False,
}


def _keys(papers):
    return ["%s:%s" % (p["paper"], q["id"]) for p in papers for q in p["questions"]]


def build_map(papers, ask=llm.ask, ledger=None):
    ledger = ledger if ledger is not None else llm.Ledger()
    questions = [
        {
            "key": "%s:%s" % (p["paper"], q["id"]),
            "setup": q["setup"],
            "parts": [{"label": part["label"], "prompt": part["prompt"],
                       "kind": part["kind"], "choices": part["choices"]}
                      for part in q["parts"]],
        }
        for p in papers for q in p["questions"]
    ]
    content = [{"type": "text", "text": MAP_INSTRUCTIONS + json.dumps(questions)}]
    return ask(content, MAP_SCHEMA, ledger)


def assigned_once(exam_map, papers):
    """Keys that appear in no topic, or more than once across topics."""
    counts = Counter(k for t in exam_map["topics"] for k in t["question_ids"])
    return [k for k in _keys(papers) if counts[k] != 1]


def _question_text(question):
    lines = []
    if question["setup"]:
        lines.append(question["setup"])
    for part in question["parts"]:
        lines.append("Part %s: %s" % (part["label"], part["prompt"]))
        for letter, choice in zip("ABCDEFGHIJ", part["choices"]):
            lines.append("  (%s) %s" % (letter, choice))
    return "\n".join(lines)


def solve(question, figure_pngs, ask=llm.ask, ledger=None, image_block=llm.image_block):
    ledger = ledger if ledger is not None else llm.Ledger()
    content = [image_block(path) for path in figure_pngs]
    content.append({"type": "text",
                    "text": SOLVE_INSTRUCTIONS + "\n" + _question_text(question)})
    return ask(content, SOLVE_SCHEMA, ledger)
