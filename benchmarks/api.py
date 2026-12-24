"""Loopback-only benchmark control API for the GUI."""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Lock, Thread
from urllib.parse import parse_qs, urlparse

from benchmarks.engine import discover_files, discover_models, execute, export_csv, list_runs, load_run, make_plan
from benchmarks.resources import read_resources
from benchmarks.engine import discover_llm_models
from scripts import ollama_residency

LOCK = Lock()
OLLAMA_PREFIX = "/benchmark/ollama"
STATE = {"running": False, "run": None, "cancelled": None}


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, data, content_type="application/json; charset=utf-8"):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8") if not isinstance(data, bytes) else data
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        try:
            if parsed.path == "/benchmark/catalog":
                self.respond(200, {"files": discover_files(), "models": discover_models()})
            elif parsed.path == "/benchmark/resources":
                self.respond(200, read_resources())
            elif parsed.path == "/benchmark/state":
                with LOCK:
                    run = STATE["run"]
                    self.respond(200, {"running": STATE["running"], "run": run})
            elif parsed.path == "/benchmark/runs":
                self.respond(200, list_runs())
            elif parsed.path == "/benchmark/export":
                query = parse_qs(parsed.query)
                run = load_run(query.get("run_id", [""])[0])
                if query.get("format", ["json"])[0] == "csv":
                    self.respond(200, export_csv(run).encode("utf-8-sig"), "text/csv; charset=utf-8")
                else:
                    self.respond(200, run)
            elif parsed.path == "/benchmark/run":
                self.respond(200, load_run(parse_qs(parsed.query).get("run_id", [""])[0]))
            else:
                self.respond(404, {"error": "Not found"})
        except (ValueError, OSError, KeyError) as exc:
            self.respond(400, {"error": str(exc)})

    def read_json(self, limit):
        if self.headers.get_content_type() != "application/json":
            raise ValueError("Expected application/json")
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= limit:
            raise ValueError("Invalid request length")
        data = json.loads(self.rfile.read(length))
        if not isinstance(data, dict):
            raise ValueError("Expected a JSON object")
        return data

    def proxy_ollama(self, route):
        headers_sent = False
        try:
            body = self.read_json(2_000_000)
            with ollama_residency.inference(route, body, discover_llm_models) as upstream:
                self.send_response(upstream.status)
                self.send_header("Content-Type", upstream.headers.get("Content-Type", "application/json"))
                self.send_header("X-Conversation-Ollama", "managed")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Connection", "close")
                self.close_connection = True
                headers_sent = True
                self.end_headers()
                while chunk := upstream.read1(65536):
                    self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (ValueError, KeyError) as exc:
            if not headers_sent:
                self.respond(400, {"error": str(exc)})
        except OSError:
            if not headers_sent:
                self.respond(503, {"error": "Local model service unavailable"})

    def update_ollama_selection(self):
        try:
            body = self.read_json(4096)
            applied = ollama_residency.set_selection(
                body["browserId"], body["revision"], body["model"], discover_llm_models,
            )
            self.respond(200 if applied else 409, {"applied": applied})
        except (KeyError, TypeError, ValueError):
            self.respond(400, {"error": "Invalid browser model selection"})
        except OSError:
            self.respond(503, {"error": "Could not store the browser model selection"})

    def do_POST(self):
        if self.path == OLLAMA_PREFIX + "/selection":
            self.update_ollama_selection()
            return
        if self.path.startswith(OLLAMA_PREFIX):
            route = self.path[len(OLLAMA_PREFIX):]
            if route not in ollama_residency.ROUTES:
                self.respond(404, {"error": "Not found"})
                return
            self.proxy_ollama(route)
            return
        if self.path == "/benchmark/stop":
            with LOCK:
                if STATE["cancelled"]:
                    STATE["cancelled"].set()
            self.respond(200, {"status": "stopping"})
            return
        if self.path not in ("/benchmark/plan", "/benchmark/start"):
            self.respond(404, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 100_000:
                raise ValueError("Invalid request length")
            config = json.loads(self.rfile.read(length))
            plan = make_plan(config)
            if self.path == "/benchmark/plan":
                self.respond(200, {"planned": len(plan)})
                return
            if not plan:
                raise ValueError("No available test executions for this selection")
            with LOCK:
                if STATE["running"]:
                    self.respond(409, {"error": "A benchmark is already running"})
                    return
                cancelled = Event()
                STATE.update(running=True, run={"planned": len(plan), "results": [], "status": "starting"}, cancelled=cancelled)

            def update(run):
                with LOCK:
                    STATE["run"] = json.loads(json.dumps(run, ensure_ascii=False))

            def worker():
                try:
                    execute(config, update, cancelled)
                except Exception as exc:
                    with LOCK:
                        STATE["run"] = {"status": "failed", "error": str(exc), "results": [], "planned": len(plan)}
                finally:
                    with LOCK:
                        STATE["running"] = False
                        STATE["cancelled"] = None

            Thread(target=worker, daemon=True).start()
            self.respond(202, {"status": "started", "planned": len(plan)})
        except (ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
            self.respond(400, {"error": str(exc)})


if __name__ == "__main__":
    ollama_residency.watch_residency()
    ThreadingHTTPServer(("127.0.0.1", 7863), Handler).serve_forever()
