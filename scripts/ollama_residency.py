"""Keep browser-selected Ollama models resident while sharing the local server."""

import json
import os
from contextlib import contextmanager
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Event, Lock, Thread
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener
from uuid import UUID

PRIMARY = "http://127.0.0.1:11434"
DIAGNOSTIC = "http://127.0.0.1:11435"
SELECTIONS_FILE = Path(__file__).resolve().parents[1] / ".ollama-browser-selections.json"
GATE = Lock()
SELECTION_LOCK = Lock()
OPENER = build_opener(ProxyHandler({}))
ROUTES = ("/api/generate", "/api/chat", "/v1/chat/completions")


def open_ollama(base, path, payload=None, timeout=120):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    return OPENER.open(Request(base + path, data=data, headers=headers), timeout=timeout)


def canonical(model):
    return model if ":" in model.rsplit("/", 1)[-1] else model + ":latest"


def load_selections():
    try:
        return json.loads(SELECTIONS_FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def set_selection(browser_id, revision, model, discover_models):
    if not isinstance(browser_id, str) or str(UUID(browser_id)) != browser_id:
        raise ValueError("Invalid browser identifier")
    if type(revision) is not int or not 0 <= revision <= 2**53 - 1:
        raise ValueError("Invalid selection revision")
    if model is not None:
        if not isinstance(model, str) or not model.strip():
            raise ValueError("Invalid model")
        model = canonical(model)

    with SELECTION_LOCK:
        selections = load_selections()
        previous = selections.get(browser_id)
        if previous is not None and revision <= previous["revision"]:
            return revision == previous["revision"] and model == previous["model"]
        if model is not None and model not in discover_models():
            raise ValueError("Unknown local model")
        selections[browser_id] = {"revision": revision, "model": model}
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=SELECTIONS_FILE.parent,
                                prefix=".ollama-selections-", delete=False) as output:
            temp_path = Path(output.name)
            try:
                json.dump(selections, output, separators=(",", ":"))
                output.flush()
                os.fsync(output.fileno())
                temp_path.replace(SELECTIONS_FILE)
            finally:
                temp_path.unlink(missing_ok=True)
    return True


def reconcile_at(base, wanted):
    with open_ollama(base, "/api/ps", timeout=4) as response:
        models = json.load(response)["models"]
    resident = set()
    for item in models:
        model = canonical(item["name"])
        if model in wanted:
            resident.add(model)
        else:
            with open_ollama(base, "/api/generate",
                             {"model": model, "keep_alive": 0, "stream": False}, timeout=8) as response:
                response.read()
    return resident


def reconcile_primary():
    with SELECTION_LOCK:
        wanted = {selection["model"] for selection in load_selections().values()
                  if selection["model"] is not None}
        return wanted, reconcile_at(PRIMARY, wanted)


def release_legacy_copy():
    try:
        reconcile_at(DIAGNOSTIC, set())
    except OSError:
        # Tutor traffic uses the primary listener.
        pass


def watch_residency():
    def watch():
        tick = Event()
        last_wanted = set()
        attempted = set()
        while not tick.wait(3):
            if not GATE.acquire(blocking=False):
                continue
            try:
                wanted, resident = reconcile_primary()
                release_legacy_copy()
                if wanted != last_wanted:
                    attempted.clear()
                last_wanted = wanted
                # Avoid repeatedly faulting in models if the current selection exceeds RAM.
                for model in sorted(wanted - resident - attempted):
                    attempted.add(model)
                    try:
                        with open_ollama(PRIMARY, "/api/generate",
                                         {"model": model, "keep_alive": -1, "stream": False}) as response:
                            response.read()
                    except OSError:
                        pass
            except (OSError, ValueError, KeyError):
                attempted.clear()
            finally:
                GATE.release()

    Thread(target=watch, daemon=True).start()


@contextmanager
def inference(route, payload, discover_models):
    """Hold the inference lease until the caller finishes consuming the response."""
    requested = payload.get("model")
    if not isinstance(requested, str) or not requested.strip():
        raise ValueError("A local model is required")
    model = canonical(requested)
    if model not in discover_models():
        raise ValueError("Unknown local model")
    with GATE:
        wanted, _ = reconcile_primary()
        payload = {**payload, "model": model}
        if route != "/v1/chat/completions":
            payload["keep_alive"] = -1 if model in wanted else 0
        try:
            try:
                response = open_ollama(PRIMARY, route, payload)
            except HTTPError as error:
                response = error
            with response:
                yield response
        finally:
            try:
                reconcile_primary()
            except (OSError, ValueError, KeyError):
                # The idle watcher retries after upstream errors or client disconnects.
                pass
