"""Localhost-only authoring API for the PySprout Question Workshop."""
from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse
import argparse
import json
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT))

import question_bank as bank
from judge import server as judge

HOST_ORIGINS = {"http://localhost:3000", "http://127.0.0.1:3000"}


def execute_checks(question: dict) -> list[str]:
    errors = bank.validate_question(question)
    if errors:
        return errors
    tests = [
        *({"input": item["input"], "output": item["output"]} for item in question["examples"]),
        *question["hiddenTests"],
    ]
    for index, test in enumerate(tests, 1):
        result = judge.run_case(question["solution"], test["input"])
        if result["verdict"] != "passed":
            errors.append(f"reference solution failed test {index}: {judge.friendly_message(result['verdict'], result['stderr'])}")
        elif judge.normalize(result["stdout"]) != judge.normalize(test["output"]):
            errors.append(f"reference solution produced the wrong output for test {index}")
    return errors


class Handler(BaseHTTPRequestHandler):
    def allowed(self) -> bool:
        return self.client_address[0] in {"127.0.0.1", "::1"} and self.headers.get("Origin") in HOST_ORIGINS

    def send_json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        origin = self.headers.get("Origin")
        if origin in HOST_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Headers", "content-type")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        if not self.allowed():
            self.send_json({"error": "Question Workshop is available only on this computer"}, 403)
            return
        self.send_json({}, 204)

    def do_GET(self):
        if not self.allowed():
            self.send_json({"error": "Question Workshop is available only on this computer"}, 403)
            return
        path = urlparse(self.path).path
        questions = bank.source_questions()
        if path == "/health":
            self.send_json({"ok": True, "questions": len(questions)})
        elif path == "/questions":
            self.send_json([
                {"id": item["id"], "title": item["title"], "category": item["category"], "version": item["version"], "order": item.get("order", 0)}
                for item in sorted(questions, key=lambda value: value.get("order", 999999))
            ])
        elif path.startswith("/questions/"):
            question_id = unquote(path.removeprefix("/questions/"))
            target = bank.SOURCE / f"{question_id}.json"
            if not bank.ID_PATTERN.fullmatch(question_id) or not target.exists():
                self.send_json({"error": "Question not found"}, 404)
            else:
                self.send_json(bank.read_json(target))
        else:
            self.send_json({"error": "Not found"}, 404)

    def read_body(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length > 200_000:
            raise ValueError("Question is too large")
        return json.loads(self.rfile.read(length))

    def do_POST(self):
        if not self.allowed():
            self.send_json({"error": "Question Workshop is available only on this computer"}, 403)
            return
        try:
            question = self.read_body()
            errors = execute_checks(question)
            if self.path == "/validate":
                self.send_json({"valid": not errors, "errors": errors})
                return
            if self.path != "/questions":
                self.send_json({"error": "Not found"}, 404)
                return
            target = bank.SOURCE / f"{question.get('id', '')}.json"
            if target.exists():
                self.send_json({"error": "That question ID already exists"}, 409)
                return
            if errors:
                self.send_json({"error": "Question did not pass validation", "errors": errors}, 422)
                return
            question["version"] = 1
            question["order"] = max((item.get("order", 0) for item in bank.source_questions()), default=0) + 1
            bank.write_json(target, question)
            if bank.build():
                raise RuntimeError("The runtime bank could not be rebuilt")
            self.send_json(question, 201)
        except Exception as error:
            self.send_json({"error": str(error)}, 400)

    def do_PUT(self):
        if not self.allowed():
            self.send_json({"error": "Question Workshop is available only on this computer"}, 403)
            return
        try:
            path = urlparse(self.path).path
            question_id = unquote(path.removeprefix("/questions/"))
            target = bank.SOURCE / f"{question_id}.json"
            if not path.startswith("/questions/") or not bank.ID_PATTERN.fullmatch(question_id) or not target.exists():
                self.send_json({"error": "Question not found"}, 404)
                return
            question = self.read_body()
            if question.get("id") != question_id:
                self.send_json({"error": "A published question ID cannot be changed. Duplicate it instead."}, 422)
                return
            errors = execute_checks(question)
            if errors:
                self.send_json({"error": "Question did not pass validation", "errors": errors}, 422)
                return
            previous = bank.read_json(target)
            question["version"] = previous["version"] + 1
            question["order"] = previous.get("order", question.get("order", 0))
            bank.write_json(target, question)
            if bank.build():
                raise RuntimeError("The runtime bank could not be rebuilt")
            self.send_json(question)
        except Exception as error:
            self.send_json({"error": str(error)}, 400)

    def do_DELETE(self):
        if not self.allowed():
            self.send_json({"error": "Question Workshop is available only on this computer"}, 403)
            return
        path = urlparse(self.path).path
        question_id = unquote(path.removeprefix("/questions/"))
        target = bank.SOURCE / f"{question_id}.json"
        if not path.startswith("/questions/") or not bank.ID_PATTERN.fullmatch(question_id) or not target.exists():
            self.send_json({"error": "Question not found"}, 404)
            return
        target.unlink()
        if bank.build():
            self.send_json({"error": "The runtime bank could not be rebuilt"}, 500)
            return
        self.send_json({"deleted": question_id})

    def log_message(self, message, *args):
        print("[workshop]", message % args)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8790)
    args = parser.parse_args()
    print(f"Question Workshop listening on http://127.0.0.1:{args.port}")
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
