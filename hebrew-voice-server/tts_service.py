"""Local HTTP service for Hebrew speech synthesis."""

import io
import gc
import sys
import wave
import json
import tempfile
from pathlib import Path
from types import SimpleNamespace
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from threading import Event, Lock
from uuid import UUID, uuid4

import torch

ROOT = Path(__file__).resolve().parents[1]
HEBTTS_DIR = ROOT / "HebTTS"
MMS_DIR = ROOT / "hebrew-voice-models/mms-tts-heb"
HEBTTS_MODEL = "HebTTS"
MMS_MODEL = "MMS-TTS"
DEFAULT_MODEL = MMS_MODEL
MMS_FILES = ("config.json", "model.safetensors", "special_tokens_map.json",
             "tokenizer_config.json", "vocab.json")

hebtts = None
mms = None


def load_hebtts():
    sys.path.insert(0, str(HEBTTS_DIR))
    from omegaconf import OmegaConf
    from infer import prepare_inference

    args = SimpleNamespace(
        mbd=False,
        tokens_file=str(HEBTTS_DIR / "tokenizer/unique_words_tokens_all.k2symbols"),
        vocab_file=str(HEBTTS_DIR / "tokenizer/vocab.txt"),
    )
    speaker = OmegaConf.load(HEBTTS_DIR / "speakers/speakers.yaml")["shaul"]
    prompt_audio = str(HEBTTS_DIR / "speakers" / speaker["audio-prompt"])
    with torch.inference_mode():
        prepared = prepare_inference(str(HEBTTS_DIR / "checkpoint.pt"), args, prompt_audio)
    return args, speaker["text-prompt"], prepared


def available_models():
    models = [HEBTTS_MODEL]
    if all((MMS_DIR / filename).is_file() for filename in MMS_FILES):
        models.append(MMS_MODEL)
    return models


def synthesize_mms(text):
    from transformers import VitsModel, VitsTokenizer

    global hebtts, mms
    if mms is None:
        hebtts = None
        gc.collect()
        tokenizer = VitsTokenizer.from_pretrained(MMS_DIR, local_files_only=True)
        model = VitsModel.from_pretrained(MMS_DIR, local_files_only=True, use_safetensors=True)
        mms = tokenizer, model.eval()
    tokenizer, model = mms
    inputs = tokenizer(text, return_tensors="pt")
    if inputs["input_ids"].numel() == 0:
        raise ValueError("Text contains no supported tokens")
    with torch.inference_mode():
        samples = model(**inputs).waveform[0].cpu()
        pcm = (samples.clamp(-1, 1) * 32767).round().to(torch.int16)
    audio = io.BytesIO()
    with wave.open(audio, "wb") as wav:
        wav.setparams((1, 2, model.config.sampling_rate, 0, "NONE", "not compressed"))
        wav.writeframes(pcm.numpy().astype("<i2", copy=False).tobytes())
    return audio.getvalue()


def synthesize_hebtts(text, cancelled):
    global hebtts, mms
    if hebtts is None:
        mms = None
        gc.collect()
        hebtts = load_hebtts()
    from infer import infer_texts

    args, prompt_text, prepared = hebtts
    with tempfile.TemporaryDirectory(prefix="conversation-tts-") as tmp:
        with torch.inference_mode():
            infer_texts(
                [("response", text)], tmp, prompt_text, *prepared, top_k=40,
                args=args, cancel_requested=cancelled.is_set,
            )
        return (Path(tmp) / "response.wav").read_bytes()


jobs: dict[str, Event] = {}
pending_cancellations: set[str] = set()
jobs_lock = Lock()
inference_lock = Lock()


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

    def read_request(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 20000:
                raise ValueError("Invalid request length")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError("Expected a JSON object")
            return data
        except (ValueError, json.JSONDecodeError):
            self.respond_json(400, {"error": "Invalid request"})
            return None

    def request_id(self, data: dict) -> str | None:
        try:
            return str(UUID(data["request_id"]))
        except (KeyError, TypeError, ValueError, AttributeError):
            self.respond_json(400, {"error": "Invalid request_id"})
            return None

    def do_GET(self):
        if self.path != "/tts/health":
            self.send_error(404)
            return
        self.respond_json(200, {"status": "ready", "models": available_models()})

    def do_POST(self):
        if self.path not in ("/tts", "/tts/cancel"):
            self.send_error(404)
            return

        data = self.read_request()
        if data is None:
            return
        if self.path == "/tts" and "request_id" not in data:
            request_id = str(uuid4())
        else:
            request_id = self.request_id(data)
            if request_id is None:
                return

        if self.path == "/tts/cancel":
            with jobs_lock:
                job = jobs.get(request_id)
                if job:
                    job.set()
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

        model = data.get("model", DEFAULT_MODEL)
        if model not in (HEBTTS_MODEL, MMS_MODEL):
            self.respond_json(400, {"error": "Unknown TTS model"})
            return
        if model not in available_models():
            self.respond_json(503, {"error": "Selected TTS model is unavailable"})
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
            with inference_lock:
                if cancelled.is_set():
                    raise InterruptedError("Speech synthesis cancelled")
                print(f"Generating audio with {model}...", flush=True)
                audio = (synthesize_mms(text.strip()) if model == MMS_MODEL
                         else synthesize_hebtts(text.strip(), cancelled))
                if cancelled.is_set():
                    raise InterruptedError("Speech synthesis cancelled")

            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(audio)))
            self.end_headers()
            self.wfile.write(audio)
            print("Audio ready", flush=True)
        except InterruptedError:
            self.respond_json(409, {"status": "cancelled"})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            print(f"{model} failed: {type(exc).__name__}", flush=True)
            self.respond_json(500, {"error": "TTS generation failed"})
        finally:
            with jobs_lock:
                jobs.pop(request_id, None)


if __name__ == "__main__":
    print("TTS service ready on port 7861", flush=True)
    ThreadingHTTPServer(("127.0.0.1", 7861), Handler).serve_forever()
