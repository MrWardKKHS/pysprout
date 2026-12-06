"""Run every reference solution against every visible and hidden test."""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT))

from judge import server


def main() -> int:
    failures: list[str] = []
    tests_run = 0
    for question_id, question in server.PRIVATE_QUESTIONS.items():
        for index, test in enumerate(question["tests"], 1):
            tests_run += 1
            result = server.run_case(question["solution"], test["input"])
            passed = (
                result["verdict"] == "passed"
                and server.normalize(result["stdout"])
                == server.normalize(test["expectedOutput"])
            )
            if not passed:
                failures.append(
                    f"{question_id}, test {index}: {result['verdict']}"
                )

    if failures:
        print("\n".join(failures))
        return 1
    print(f"Checked {tests_run} judge tests across {len(server.PRIVATE_QUESTIONS)} questions")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
