"""CPU-only BlueTTS V3 service with one persistent model instance."""

import io
import json
import wave
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Event, Lock
from time import perf_counter
from uuid import UUID, uuid4

import numpy as np

from config import MODEL_DIR, MODEL_NAME, PORT, VOICE_NAME

VOICE_FILES = {path.stem: path for path in sorted((MODEL_DIR / "voices").glob("*.json"))}

jobs: dict[str, Event] = {}
pending_cancellations: set[str] = set()
jobs_lock = Lock()
inference_lock = Lock()
model = None
WARMUP_TEXT = "שלום, המערכת מוכנה להפעלה."


def load_model():
    from blue_onnx import BlueTTS

    onnx_dir = MODEL_DIR / "onnx"
    voice = MODEL_DIR / "voices" / f"{VOICE_NAME}.json"
    if not (onnx_dir / "tts.json").is_file() or not voice.is_file():
        raise FileNotFoundError("BlueTTS bundle or selected voice is missing")
    return BlueTTS(onnx_dir=str(onnx_dir), style_json=str(voice), providers=["CPUExecutionProvider"])


@lru_cache(maxsize=15)
def voice_style(name: str):
    from blue_onnx import load_voice_style

    style = load_voice_style([str(VOICE_FILES[name])])
    model.tts.check_style(style)
    return style


def synthesize(text: str, voice: str = VOICE_NAME) -> bytes:
    options = {} if voice == VOICE_NAME else {"style": voice_style(voice)}
    samples, sample_rate = model.synthesize(text, lang="he", **options)
    return encode_wav(samples, sample_rate)


def encode_wav(samples: np.ndarray, sample_rate: int) -> bytes:
    pcm = (np.clip(np.asarray(samples), -1, 1) * 32767).round().astype("<i2")
    audio = io.BytesIO()
    with wave.open(audio, "wb") as wav:
        wav.setparams((1, 2, int(sample_rate), 0, "NONE", "not compressed"))
        wav.writeframes(pcm.tobytes())
    return audio.getvalue()


class Handler(BaseHTTPRequestHandler):
    def respond_json(self, status: int, data: dict):
        body = json.dumps(data).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def read_request(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 20000:
                raise ValueError("Invalid request length")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError("Expected an object")
            return data
        except (ValueError, json.JSONDecodeError):
            self.respond_json(400, {"error": "Invalid request"})
            return None

    def do_GET(self):
        if self.path != "/tts/health":
            self.send_error(404)
            return
        self.respond_json(200, {"status": "ready" if model is not None else "unavailable",
                                "models": [MODEL_NAME] if model is not None else [],
                                "voice": VOICE_NAME, "voices": list(VOICE_FILES)})

    def do_POST(self):
        if self.path not in ("/tts", "/tts/cancel"):
            self.send_error(404)
            return
        data = self.read_request()
        if data is None:
            return
        try:
            provided_id = data.get("request_id")
            if self.path == "/tts/cancel" and provided_id is None:
                raise ValueError("Cancellation requires request_id")
            request_id = str(UUID(provided_id if provided_id is not None else str(uuid4())))
        except (TypeError, ValueError, AttributeError):
            self.respond_json(400, {"error": "Invalid request_id"})
            return
        if self.path == "/tts/cancel":
            with jobs_lock:
                if request_id in jobs:
                    jobs[request_id].set()
                else:
                    if len(pending_cancellations) >= 128:
                        pending_cancellations.pop()
                    pending_cancellations.add(request_id)
            self.respond_json(200, {"status": "cancel_requested"})
            return
        text = data.get("text")
        if not isinstance(text, str) or not 0 < len(text.strip()) <= 2000:
            self.respond_json(400, {"error": "Invalid text"})
            return
        if data.get("model", MODEL_NAME) != MODEL_NAME:
            self.respond_json(400, {"error": "Unknown TTS model"})
            return
        voice = data.get("voice", VOICE_NAME)
        if not isinstance(voice, str) or voice not in VOICE_FILES:
            self.respond_json(400, {"error": "Unknown BlueTTS voice"})
            return
        cancelled = Event()
        with jobs_lock:
            if request_id in jobs:
                self.respond_json(409, {"error": "Request already running"})
                return
            jobs[request_id] = cancelled
            if request_id in pending_cancellations:
                cancelled.set()
                pending_cancellations.discard(request_id)
        try:
            queued_at = perf_counter()
            with inference_lock:
                started_at = perf_counter()
                if cancelled.is_set():
                    raise InterruptedError()
                audio = synthesize(text.strip(), voice)
                finished_at = perf_counter()
                if cancelled.is_set():
                    raise InterruptedError()
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Cache-Control", "no-store")
            self.send_header(
                "Server-Timing",
                f"queue;dur={(started_at - queued_at) * 1000:.2f}, "
                f"synthesis;dur={(finished_at - started_at) * 1000:.2f}",
            )
            self.send_header("Content-Length", str(len(audio)))
            self.end_headers()
            self.wfile.write(audio)
        except InterruptedError:
            self.respond_json(409, {"status": "cancelled"})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            print(f"BlueTTS failed: {type(exc).__name__}: {exc}", flush=True)
            self.respond_json(500, {"error": "TTS generation failed"})
        finally:
            with jobs_lock:
                jobs.pop(request_id, None)


if __name__ == "__main__":
    model = load_model()
    started = perf_counter()
    synthesize(WARMUP_TEXT)
    print(f"BlueTTS Hebrew warm-up completed in {perf_counter() - started:.2f}s", flush=True)
    print(f"BlueTTS ready on port {PORT} with voice {VOICE_NAME}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
