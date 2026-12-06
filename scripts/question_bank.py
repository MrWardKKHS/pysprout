"""Question-bank source management and runtime file generation."""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "question-bank" / "source"
PUBLIC = ROOT / "question-bank" / "questions.json"
PRIVATE = ROOT / "question-bank" / "private.json"
CATEGORIES = {"Numbers", "Choices", "Repetition", "Text", "Collections", "Grids", "Number patterns"}
ID_PATTERN = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def source_questions() -> list[dict]:
    if not SOURCE.exists():
        return []
    return [read_json(path) for path in sorted(SOURCE.glob("*.json"))]


def validate_question(question: dict) -> list[str]:
    errors: list[str] = []
    required_text = ("id", "title", "category", "story", "input", "output", "hint", "solution")
    for field in required_text:
        if not isinstance(question.get(field), str) or not question[field].strip():
            errors.append(f"{field} is required")
    question_id = question.get("id", "")
    if question_id and not ID_PATTERN.fullmatch(question_id):
        errors.append("id must contain lowercase words joined by hyphens")
    if question.get("category") not in CATEGORIES:
        errors.append("category must be one of the approved broad categories")
    if not isinstance(question.get("version"), int) or question.get("version", 0) < 1:
        errors.append("version must be a positive whole number")
    if question.get("xp") not in {50, 75, 100, 125, 150}:
        errors.append("xp must use a supported band: 50, 75, 100, 125, or 150")
    limits = question.get("limits", {})
    if not isinstance(limits, dict) or limits.get("timeSeconds", 0) <= 0 or limits.get("memoryMb", 0) <= 0:
        errors.append("time and memory limits must be positive")
    things = question.get("thingsToKnow")
    if not isinstance(things, list) or not things or not all(isinstance(item, str) and item.strip() for item in things):
        errors.append("add at least one beginner-friendly Things to know item")
    elif any(
        re.search(
            r"(?:\b(?:input|int|float|range|len|lower|upper|replace|isupper)\s*\(|==|!=|//|\b(?:for|while) loop\b|\brunning total\b|\bcounter (?:starts|increases)\b)",
            item,
            re.IGNORECASE,
        )
        for item in things
    ):
        errors.append("Things to know must not reveal Python syntax or the solution strategy")
    concepts = question.get("concepts")
    if not isinstance(concepts, list) or not concepts or not all(isinstance(item, str) and item.strip() for item in concepts):
        errors.append("add at least one private internal concept")
    examples = question.get("examples")
    if not isinstance(examples, list) or len(examples) < 2:
        errors.append("at least two visible examples are required")
    else:
        for index, example in enumerate(examples, 1):
            if not all(isinstance(example.get(field), str) and example[field].strip() for field in ("input", "output", "explanation")):
                errors.append(f"visible example {index} needs input, output, and explanation")
    hidden = question.get("hiddenTests")
    if not isinstance(hidden, list) or len(hidden) < 3:
        errors.append("at least three hidden tests are required")
    else:
        for index, test in enumerate(hidden, 1):
            if set(test) != {"input", "output"}:
                errors.append(f"hidden test {index} may contain only input and output")
            if not all(isinstance(test.get(field), str) and test[field].strip() for field in ("input", "output")):
                errors.append(f"hidden test {index} needs input and output")
    if ".split(" in question.get("solution", ""):
        errors.append("the reference solution must not require split input")
    public_words = " ".join(str(question.get(field, "")) for field in ("title", "story", "input", "output"))
    if re.search(r"\b(?:from 1 to n|given n|for each i)\b", public_words, re.IGNORECASE):
        errors.append("replace abstract pronumerals with concrete language")
    return errors


def validate_bank(questions: list[dict]) -> list[str]:
    errors: list[str] = []
    seen: set[str] = set()
    seen_titles: set[str] = set()
    for question in questions:
        question_id = question.get("id", "(missing id)")
        if question_id in seen:
            errors.append(f"{question_id}: duplicate id")
        seen.add(question_id)
        title_key = str(question.get("title", "")).strip().casefold()
        if title_key in seen_titles:
            errors.append(f"{question_id}: duplicate public title")
        seen_titles.add(title_key)
        errors.extend(f"{question_id}: {error}" for error in validate_question(question))
    return errors


def public_record(question: dict) -> dict:
    fields = ("id", "version", "title", "category", "story", "input", "output", "thingsToKnow", "examples", "xp", "limits")
    return {field: question[field] for field in fields}


def private_record(question: dict) -> dict:
    tests = [
        {"visibility": "visible", "input": example["input"], "expectedOutput": example["output"]}
        for example in question["examples"]
    ]
    tests.extend(
        {"visibility": "hidden", "input": test["input"], "expectedOutput": test["output"]}
        for test in question["hiddenTests"]
    )
    return {
        "concepts": question["concepts"],
        "hint": question["hint"],
        "solution": question["solution"],
        "tests": tests,
    }


def build() -> int:
    questions = source_questions()
    errors = validate_bank(questions)
    if errors:
        print("\n".join(errors))
        return 1
    ordered = sorted(questions, key=lambda item: (item.get("order", 999999), item["id"]))
    write_json(PUBLIC, [public_record(question) for question in ordered])
    write_json(PRIVATE, {question["id"]: private_record(question) for question in ordered})
    print(f"Built {len(ordered)} questions")
    return 0


def migrate() -> int:
    SOURCE.mkdir(parents=True, exist_ok=True)
    if any(SOURCE.glob("*.json")):
        print("Source directory is not empty; migration was not run")
        return 1
    public = read_json(PUBLIC)
    private = read_json(PRIVATE)
    for order, student_question in enumerate(public, 1):
        question_id = student_question["id"]
        secret = private[question_id]
        visible = [test for test in secret["tests"] if test["visibility"] == "visible"]
        hidden = [test for test in secret["tests"] if test["visibility"] == "hidden"]
        question = {
            **student_question,
            "order": order,
            "concepts": secret["concepts"],
            "hint": secret["hint"],
            "solution": secret["solution"],
            "hiddenTests": [{"input": test["input"], "output": test["expectedOutput"]} for test in hidden],
        }
        for example, test in zip(question["examples"], visible):
            if example["input"].strip() != test["input"].strip() or example["output"].strip() != test["expectedOutput"].strip():
                raise ValueError(f"Visible tests do not match examples for {question_id}")
        write_json(SOURCE / f"{question_id}.json", question)
    print(f"Migrated {len(public)} questions")
    return build()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("migrate", "validate", "build"))
    args = parser.parse_args()
    if args.command == "migrate":
        return migrate()
    questions = source_questions()
    errors = validate_bank(questions)
    if errors:
        print("\n".join(errors))
        return 1
    if args.command == "validate":
        print(f"Validated {len(questions)} questions")
        return 0
    return build()


if __name__ == "__main__":
    raise SystemExit(main())
