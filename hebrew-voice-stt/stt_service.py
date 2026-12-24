"""Local HTTP adapter for browser-recorded Hebrew speech."""

import io
import json
import os
from time import perf_counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Lock
from uuid import UUID, uuid4

import numpy as np
from faster_whisper.audio import decode_audio


ROOT = Path(__file__).resolve().parent
DEFAULT_BACKEND = os.environ.get("STT_BACKEND", "zipformer")
BACKENDS = ("zipformer", "whisper")
MAX_AUDIO_BYTES = 10 * 1024 * 1024
TRANSCRIBE_LOCK = Lock()
JOBS_LOCK = Lock()
JOBS: dict[str, Event] = {}
PENDING_CANCELLATIONS: set[str] = set()

if DEFAULT_BACKEND not in BACKENDS:
    raise ValueError(f"Unsupported STT_BACKEND: {DEFAULT_BACKEND}")

import sherpa_onnx
from faster_whisper import WhisperModel

model_dir = ROOT / "models" / "zipformer2-66m-streaming-he" / "sherpa-onnx"
recognizer = sherpa_onnx.OnlineRecognizer.from_transducer(
    tokens=str(model_dir / "tokens.txt"),
    encoder=str(model_dir / "encoder.int8.onnx"),
    decoder=str(model_dir / "decoder.int8.onnx"),
    joiner=str(model_dir / "joiner.int8.onnx"),
    model_type="zipformer2",
    num_threads=4,
)
whisper_model = WhisperModel(
    str(ROOT / "models" / "ivrit-ai"),
    device="cpu", compute_type="int8", local_files_only=True,
)

print(f"STT ready on 127.0.0.1:7862 ({', '.join(BACKENDS)})", flush=True)


def transcribe(audio: bytes, backend: str, cancel_requested=lambda: False) -> str:
    if cancel_requested():
        raise InterruptedError("Transcription cancelled")
    if backend == "whisper":
        segments, _ = whisper_model.transcribe(
            io.BytesIO(audio), language="he", beam_size=1, vad_filter=True
        )
        parts = []
        for segment in segments:
            if cancel_requested():
                raise InterruptedError("Transcription cancelled")
            parts.append(segment.text.strip())
        if cancel_requested():
            raise InterruptedError("Transcription cancelled")
        return " ".join(parts).strip()

    waveform = decode_audio(io.BytesIO(audio), sampling_rate=16000)
    stream = recognizer.create_stream()
    stream.accept_waveform(16000, waveform)
    stream.accept_waveform(16000, np.zeros(24000, dtype=np.float32))
    stream.input_finished()
    while recognizer.is_ready(stream):
        if cancel_requested():
            raise InterruptedError("Transcription cancelled")
        recognizer.decode_stream(stream)
    if cancel_requested():
        raise InterruptedError("Transcription cancelled")
    return recognizer.get_result(stream).strip()


class Handler(BaseHTTPRequestHandler):
    def respond(self, status: int, data: dict):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        if self.path in ("/health", "/stt/health"):
            self.respond(200, {
                "status": "ready", "default_backend": DEFAULT_BACKEND,
                "backends": BACKENDS,
            })
        else:
            self.respond(404, {"error": "Not found"})

    def do_POST(self):
        if self.path == "/stt/cancel":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 200:
                    raise ValueError("Invalid request length")
                request_id = str(UUID(json.loads(self.rfile.read(length))["request_id"]))
            except (ValueError, TypeError, KeyError, json.JSONDecodeError):
                self.respond(400, {"error": "Invalid request_id"})
                return
            with JOBS_LOCK:
                job = JOBS.get(request_id)
                if job:
                    job.set()
                else:
                    if len(PENDING_CANCELLATIONS) >= 128:
                        PENDING_CANCELLATIONS.pop()
                    PENDING_CANCELLATIONS.add(request_id)
            self.respond(200, {"status": "cancel_requested"})
            return

        if self.path != "/stt":
            self.respond(404, {"error": "Not found"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.respond(400, {"error": "Invalid audio length"})
            return
        if not 0 < length <= MAX_AUDIO_BYTES:
            self.respond(413, {"error": "Audio must be between 1 byte and 10 MB"})
            return

        backend = self.headers.get("X-STT-Backend", DEFAULT_BACKEND).lower()
        if backend not in BACKENDS:
            self.respond(400, {"error": "Unknown STT backend"})
            return

        audio = self.rfile.read(length)
        try:
            request_id = str(UUID(self.headers["X-Request-ID"])) if "X-Request-ID" in self.headers else str(uuid4())
        except (ValueError, TypeError):
            self.respond(400, {"error": "Invalid request_id"})
            return

        cancelled = Event()
        with JOBS_LOCK:
            if request_id in JOBS:
                self.respond(409, {"error": "Request already running"})
                return
            JOBS[request_id] = cancelled
            if request_id in PENDING_CANCELLATIONS:
                cancelled.set()
                PENDING_CANCELLATIONS.discard(request_id)
        try:
            with TRANSCRIBE_LOCK:
                if cancelled.is_set():
                    raise InterruptedError("Transcription cancelled")
                started = perf_counter()
                text = transcribe(audio, backend, cancelled.is_set)
            self.respond(200, {
                "text": text, "backend": backend,
                "elapsed_seconds": round(perf_counter() - started, 3),
            })
        except InterruptedError:
            self.respond(409, {"status": "cancelled"})
        except Exception as exc:
            print(f"STT failed: {exc!r}", flush=True)
            self.respond(422, {"error": "Could not transcribe audio"})
        finally:
            with JOBS_LOCK:
                JOBS.pop(request_id, None)


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 7862), Handler).serve_forever()
