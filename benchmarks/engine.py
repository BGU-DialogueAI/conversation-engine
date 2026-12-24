"""Shared, sequential benchmark runner for the CLI and local GUI."""

import csv
import io
import itertools
import json
import math
import os
import random
import statistics
import time
import unicodedata
import wave
from datetime import datetime, timezone
from pathlib import Path
from threading import Event, Thread
from urllib import request
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
TESTS = ROOT / "tests"
RESULTS = TESTS / "results"
INPUT_DIRS = {"stt": TESTS / "audio", "llm": TESTS / "text" / "llm", "tts": TESTS / "text" / "tts"}
EXTENSIONS = {"stt": {".m4a", ".wav", ".mp3", ".ogg", ".flac", ".webm"}, "llm": {".txt"}, "tts": {".txt"}}
DEFAULT_TTS_MODEL = "HebTTS"
TTS_MODELS = (DEFAULT_TTS_MODEL, "MMS-TTS", "BlueTTS V3")
MODES = ("stt", "llm", "tts", "audio", "tts_stt", "end_to_end", "all")
BASE_URLS = {"stt": "http://127.0.0.1:7862", "llm": "http://127.0.0.1:11434", "tts": "http://127.0.0.1:7861", "blue_tts": "http://127.0.0.1:7864"}
SYSTEM_PROMPT = (
    "אתה עוזר שיחה ידידותי. ענה בעברית באופן טבעי, ברור וקצר. "
    "הודעות המשתמש הן דברי האדם שמדבר איתך; הודעות העוזר הן דבריך שלך. "
    "זכור פרטים שהמשתמש מסר על עצמו, והשב עליהם מנקודת מבטו. "
    "אל תייחס לעצמך את שמו או את פרטיו של המשתמש ואל תמציא פרטים."
)


def fetch_json(url, payload=None, timeout=5):
    body = None if payload is None else json.dumps(payload).encode("utf-8")
    headers = {"Content-Type": "application/json"} if body is not None else {}
    with request.urlopen(request.Request(url, data=body, headers=headers), timeout=timeout) as response:
        return json.load(response)


def discover_files():
    return {
        kind: [str(path.relative_to(TESTS)) for path in sorted(folder.iterdir())
               if path.is_file() and path.suffix.lower() in EXTENSIONS[kind] and not path.is_symlink()]
        if folder.is_dir() else []
        for kind, folder in INPUT_DIRS.items()
    }


def discover_models():
    models = {"stt": [], "llm": [], "tts": []}
    try:
        health = fetch_json(BASE_URLS["stt"] + "/health")
        for name in health.get("backends", []):
            if name == "zipformer" and (ROOT / "hebrew-voice-stt/models/zipformer2-66m-streaming-he/sherpa-onnx").is_dir():
                models["stt"].append(name)
            if name == "whisper" and (ROOT / "hebrew-voice-stt/models/ivrit-ai").is_dir():
                models["stt"].append(name)
    except (OSError, ValueError):
        pass
    models["llm"] = discover_llm_models()
    try:
        health = fetch_json(BASE_URLS["tts"] + "/tts/health")
        if health.get("status") == "ready":
            advertised = health.get("models", [DEFAULT_TTS_MODEL])
            if isinstance(advertised, list):
                models["tts"] = [model for model in TTS_MODELS if model in advertised
                                 and (model != DEFAULT_TTS_MODEL or (ROOT / "HebTTS/checkpoint.pt").is_file())]
    except (OSError, ValueError):
        pass
    try:
        health = fetch_json(BASE_URLS["blue_tts"] + "/tts/health")
        if health.get("status") == "ready" and "BlueTTS V3" in health.get("models", []):
            models["tts"].append("BlueTTS V3")
    except (OSError, ValueError):
        pass
    return models


def discover_llm_models():
    try:
        installed = fetch_json(BASE_URLS["llm"] + "/api/tags")
        local_store = ROOT / "hebrew-voice-models/ollama"
        manifest_root = local_store / "manifests-v2/ollama.com/library"
        local_names = {f"{entry.parent.name}:{entry.name}" for entry in manifest_root.glob("*/*")
                       if entry.is_file() and entry.resolve().is_relative_to(local_store.resolve())}
        return [item["name"] for item in installed.get("models", [])
                if isinstance(item.get("name"), str) and item["name"] in local_names]
    except (OSError, ValueError, KeyError):
        return []


def resolve_input(kind, relative_name):
    if not isinstance(relative_name, str):
        raise ValueError("Invalid input file")
    path = (TESTS / relative_name).resolve()
    if path.parent != INPUT_DIRS[kind].resolve() or path.suffix.lower() not in EXTENSIONS[kind] or not path.is_file():
        raise ValueError("Input file is outside the authorized test directory")
    return path


def audio_duration(audio):
    try:
        import av
        with av.open(io.BytesIO(audio)) as container:
            if container.duration:
                return container.duration / 1_000_000
            stream = container.streams.audio[0]
            if stream.duration is not None and stream.time_base is not None:
                return float(stream.duration * stream.time_base)
    except (ImportError, Exception):
        pass
    return None


def wav_duration(audio):
    try:
        with wave.open(io.BytesIO(audio), "rb") as wav:
            return wav.getnframes() / wav.getframerate()
    except (wave.Error, EOFError, ZeroDivisionError):
        return None


def metrics(values):
    clean = sorted(value for value in values if isinstance(value, (int, float)) and math.isfinite(value))
    if not clean:
        return {"average": None, "median": None, "minimum": None, "maximum": None, "stddev": None, "p95": None}
    index = (len(clean) - 1) * 0.95
    low = math.floor(index)
    p95 = clean[low] + (clean[min(low + 1, len(clean) - 1)] - clean[low]) * (index - low)
    return {"average": statistics.mean(clean), "median": statistics.median(clean), "minimum": clean[0],
            "maximum": clean[-1], "stddev": statistics.pstdev(clean), "p95": p95}


def normalize_transcript(text):
    """Ignore punctuation and vowel marks while preserving word boundaries."""
    normalized = unicodedata.normalize("NFKC", text)
    return " ".join("".join(character if character.isalnum() else " "
                            for character in normalized if not unicodedata.category(character).startswith("M")).split())


def edit_distance(reference, hypothesis):
    previous = list(range(len(hypothesis) + 1))
    for row, expected in enumerate(reference, 1):
        current = [row]
        for column, actual in enumerate(hypothesis, 1):
            current.append(min(current[-1] + 1, previous[column] + 1,
                               previous[column - 1] + (expected != actual)))
        previous = current
    return previous[-1]


def transcription_quality(reference, transcription):
    expected = normalize_transcript(reference)
    actual = normalize_transcript(transcription)
    if not expected:
        raise ValueError("Reference text is empty")
    word_error_rate = edit_distance(expected.split(), actual.split()) / len(expected.split())
    character_error_rate = edit_distance(expected, actual) / len(expected)
    return {"reference_text": reference, "word_error_rate": word_error_rate,
            "character_error_rate": character_error_rate,
            "word_accuracy": max(0.0, 1.0 - word_error_rate)}


def expand_modes(mode):
    if mode == "all":
        return ("stt", "llm", "tts", "tts_stt", "end_to_end")
    if mode == "audio":
        return ("stt", "tts")
    if mode in MODES:
        return (mode,)
    raise ValueError("Unknown testing mode")


def make_plan(config, files=None, models=None):
    files = files or discover_files()
    models = models or discover_models()
    modes = expand_modes(config.get("mode", "all"))
    required_models = set(INPUT_DIRS) if "end_to_end" in modes else set(modes) - {"tts_stt"}
    if "tts_stt" in modes:
        required_models.update(("stt", "tts"))
    required_files = {"stt" if mode == "end_to_end" else "tts" if mode == "tts_stt" else mode for mode in modes}
    repetitions = config.get("repetitions", 1)
    if not isinstance(repetitions, int) or not 1 <= repetitions <= 100:
        raise ValueError("Repetitions must be between 1 and 100")
    sample_percent = config.get("sample_percent", 100)
    if isinstance(sample_percent, bool) or not isinstance(sample_percent, int) or not 1 <= sample_percent <= 100:
        raise ValueError("Sample percentage must be between 1 and 100")
    sample_seed = config.get("sample_seed")
    if sample_seed is not None and (not isinstance(sample_seed, (str, int)) or len(str(sample_seed)) > 128):
        raise ValueError("Invalid sample seed")
    selected_files = config.get("files") or {}
    selected_models = config.get("models") or {}
    for kind in required_files:
        for name in selected_files.get(kind, []):
            if name not in files[kind]:
                raise ValueError(f"Input file is unavailable: {name}")
    for kind in required_models:
        for name in selected_models.get(kind, []):
            if name not in models[kind]:
                raise ValueError(f"Model is unavailable: {name}")
    randomizer = random.Random(sample_seed) if sample_seed is not None else random.SystemRandom()
    chosen_files = {}
    for kind in INPUT_DIRS:
        if kind not in required_files:
            chosen_files[kind] = []
            continue
        candidates = selected_files.get(kind) or files[kind]
        count = max(1, math.ceil(len(candidates) * sample_percent / 100)) if candidates else 0
        chosen_files[kind] = sorted(randomizer.sample(candidates, count)) if count else []
    chosen_models = {kind: selected_models.get(kind) or models[kind] for kind in INPUT_DIRS}
    plan = []
    for mode in modes:
        if mode == "end_to_end":
            combinations = itertools.product(chosen_models["stt"], chosen_models["llm"], chosen_models["tts"], chosen_files["stt"])
            plan.extend({"mode": mode, "models": {"stt": stt, "llm": llm, "tts": tts}, "file": name}
                        for stt, llm, tts, name in combinations for _ in range(repetitions))
        elif mode == "tts_stt":
            combinations = itertools.product(chosen_models["tts"], chosen_models["stt"], chosen_files["tts"])
            plan.extend({"mode": mode, "models": {"tts": tts, "stt": stt}, "file": name}
                        for tts, stt, name in combinations for _ in range(repetitions))
        else:
            plan.extend({"mode": mode, "models": {mode: model}, "file": name}
                        for model, name in itertools.product(chosen_models[mode], chosen_files[mode])
                        for _ in range(repetitions))
    return plan


def _post_bytes(url, data, headers, timeout):
    with request.urlopen(request.Request(url, data=data, headers=headers), timeout=timeout) as response:
        return response.read()


def _post_cancellable(url, data, headers, timeout, cancelled, cancel_url, request_id):
    finished = Event()
    outcome = {}

    def send_request():
        try:
            outcome["response"] = _post_bytes(url, data, headers, timeout)
        except Exception as exc:
            outcome["error"] = exc
        finally:
            finished.set()

    Thread(target=send_request, daemon=True).start()
    while not finished.wait(0.1):
        if cancelled.is_set():
            try:
                fetch_json(cancel_url, {"request_id": request_id}, 2)
            except (OSError, ValueError):
                pass
            raise InterruptedError("Benchmark stopped")
    if cancelled.is_set():
        raise InterruptedError("Benchmark stopped")
    if "error" in outcome:
        raise outcome["error"]
    return outcome["response"]


def run_stt(model, path, cancelled):
    return transcribe_audio(model, path.read_bytes(), cancelled)


def transcribe_audio(model, audio, cancelled):
    request_id = str(uuid4())
    started = time.perf_counter()
    result = json.loads(_post_cancellable(BASE_URLS["stt"] + "/stt", audio,
                        {"Content-Type": "application/octet-stream", "X-STT-Backend": model, "X-Request-ID": request_id},
                        120, cancelled, BASE_URLS["stt"] + "/stt/cancel", request_id))
    latency = time.perf_counter() - started
    duration = wav_duration(audio) or audio_duration(audio)
    if not result.get("text", "").strip():
        raise ValueError("STT returned no transcription")
    return {"transcription": result["text"], "stt_latency_seconds": latency,
            "input_audio_duration_seconds": duration, "stt_real_time_factor": latency / duration if duration else None}


def run_llm(model, prompt, cancelled):
    payload = {"model": model, "messages": [{"role": "system", "content": SYSTEM_PROMPT},
               {"role": "user", "content": prompt}], "stream": True,
               "options": {"num_predict": 150, "temperature": 0.2}}
    if model.startswith("qwen3.5"):
        payload["think"] = False
        payload["keep_alive"] = "2m"
        payload["options"].update(num_ctx=2048, num_thread=8)
    started = time.perf_counter()
    first = None
    parts = []
    final = {}
    raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    with request.urlopen(request.Request("http://127.0.0.1:7863/benchmark/ollama/api/chat", data=raw,
                         headers={"Content-Type": "application/json"}), timeout=120) as response:
        for line in response:
            if cancelled.is_set():
                raise InterruptedError("Benchmark stopped")
            event = json.loads(line)
            content = event.get("message", {}).get("content", "")
            if content:
                first = first or time.perf_counter()
                parts.append(content)
            if event.get("done"):
                final = event
    latency = time.perf_counter() - started
    count = final.get("eval_count")
    generation_seconds = final.get("eval_duration", 0) / 1_000_000_000
    text = "".join(parts).strip()
    if not text:
        raise ValueError("LLM returned no text")
    return {"response": text, "llm_latency_seconds": latency,
            "time_to_first_token_seconds": first - started if first else None,
            "token_count": count, "tokens_per_second": count / generation_seconds if count and generation_seconds else None,
            "model_load_seconds": final["load_duration"] / 1_000_000_000 if final.get("load_duration") is not None else None}


def synthesize_audio(model, text, cancelled, voice=None):
    if model not in TTS_MODELS:
        raise ValueError("Unavailable TTS model")
    request_id = str(uuid4())
    started = time.perf_counter()
    payload = {"text": text, "request_id": request_id, "model": model}
    if voice and model == "BlueTTS V3":
        payload["voice"] = voice
    base_url = BASE_URLS["blue_tts"] if model == "BlueTTS V3" else BASE_URLS["tts"]
    audio = _post_cancellable(base_url + "/tts",
                json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                {"Content-Type": "application/json"}, 180, cancelled,
                base_url + "/tts/cancel", request_id)
    latency = time.perf_counter() - started
    duration = wav_duration(audio)
    if not duration:
        raise ValueError("TTS returned unusable WAV audio")
    return audio, {"tts_latency_seconds": latency, "output_audio_duration_seconds": duration,
                   "tts_real_time_factor": latency / duration, "audio_generated": True}


def run_tts(model, text, cancelled, voice=None):
    return synthesize_audio(model, text, cancelled, voice)[1]


def run_tts_stt(tts_model, stt_model, text, cancelled, voice=None):
    if not normalize_transcript(text):
        raise ValueError("Reference text is empty")
    audio, result = synthesize_audio(tts_model, text, cancelled, voice)
    if cancelled.is_set():
        raise InterruptedError("Benchmark stopped")
    result.update(transcribe_audio(stt_model, audio, cancelled))
    result.update(transcription_quality(text, result["transcription"]))
    return result


def summarize(results):
    successful = [item for item in results if item["status"] == "success"]
    summary = {"executions": len(results), "successful": len(successful),
               "failed": sum(item["status"] == "failed" for item in results),
               "skipped": sum(item["status"] == "skipped" for item in results)}
    summary["technical_success_rate"] = len(successful) / len(results) if results else None
    for key in ("latency_seconds", "stt_latency_seconds", "llm_latency_seconds", "tts_latency_seconds",
                "word_error_rate", "character_error_rate", "word_accuracy"):
        summary[key] = metrics([item.get(key) for item in successful])
    return summary


def persist(run):
    RESULTS.mkdir(parents=True, exist_ok=True)
    path = RESULTS / f"{run['run_id']}.json"
    temporary = RESULTS / f".{run['run_id']}.tmp"
    temporary.write_text(json.dumps(run, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(temporary, path)
    return path


def execute(config, progress=None, cancelled=None):
    cancelled = cancelled or Event()
    config = {**config, "sample_seed": config.get("sample_seed") or uuid4().hex}
    plan = make_plan(config)
    voice = config.get("blue_voice")
    run = {"run_id": datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ") + "-" + uuid4().hex[:8],
           "started_at": datetime.now(timezone.utc).isoformat(), "config": config,
           "inference_config": {"llm_max_tokens": 150, "qwen_test_options": {"think": False, "num_ctx": 2048, "num_thread": 8, "keep_alive": "2m"}, "llm_temperature": 0.2,
                                "llm_system_prompt": SYSTEM_PROMPT},
           "planned": len(plan), "results": [], "status": "running"}
    if progress:
        progress(run)
    for index, item in enumerate(plan):
        if cancelled.is_set():
            break
        result = {"index": index + 1, "mode": item["mode"], "models": item["models"],
                  "file": item["file"], "started_at": datetime.now(timezone.utc).isoformat()}
        run["current"] = item
        if progress:
            progress(run)
        started = time.perf_counter()
        try:
            if item["mode"] == "stt":
                result.update(run_stt(item["models"]["stt"], resolve_input("stt", item["file"]), cancelled))
            elif item["mode"] == "llm":
                result.update(run_llm(item["models"]["llm"], resolve_input("llm", item["file"]).read_text(encoding="utf-8"), cancelled))
            elif item["mode"] == "tts":
                result.update(run_tts(item["models"]["tts"], resolve_input("tts", item["file"]).read_text(encoding="utf-8"), cancelled, voice))
            elif item["mode"] == "tts_stt":
                result.update(run_tts_stt(item["models"]["tts"], item["models"]["stt"],
                                          resolve_input("tts", item["file"]).read_text(encoding="utf-8"), cancelled, voice))
            else:
                result.update(run_stt(item["models"]["stt"], resolve_input("stt", item["file"]), cancelled))
                if not result["transcription"]:
                    raise ValueError("STT returned no transcription")
                if cancelled.is_set():
                    raise InterruptedError("Benchmark stopped")
                result.update(run_llm(item["models"]["llm"], result["transcription"], cancelled))
                if cancelled.is_set():
                    raise InterruptedError("Benchmark stopped")
                result.update(run_tts(item["models"]["tts"], result["response"], cancelled, voice))
            result["status"] = "success"
        except InterruptedError as exc:
            result.update(status="skipped", error=str(exc))
        except Exception as exc:
            result.update(status="skipped" if cancelled.is_set() else "failed", error=str(exc))
        result["latency_seconds"] = time.perf_counter() - started
        run["results"].append(result)
        run["summary"] = summarize(run["results"])
        if progress:
            progress(run)
    run.pop("current", None)
    run["status"] = "cancelled" if cancelled.is_set() else "completed"
    run["completed_at"] = datetime.now(timezone.utc).isoformat()
    run["summary"] = summarize(run["results"])
    persist(run)
    if progress:
        progress(run)
    return run


def list_runs():
    if not RESULTS.is_dir():
        return []
    runs = []
    for path in sorted(RESULTS.glob("*.json"), reverse=True):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            runs.append({"run_id": data["run_id"], "started_at": data["started_at"],
                         "mode": data.get("config", {}).get("mode"),
                         "status": data["status"], "planned": data["planned"], "summary": data.get("summary")})
        except (OSError, ValueError, KeyError):
            continue
    return runs


def load_run(run_id):
    if not isinstance(run_id, str) or not run_id or not all(c.isalnum() or c in "-_" for c in run_id):
        raise ValueError("Invalid run ID")
    return json.loads((RESULTS / f"{run_id}.json").read_text(encoding="utf-8"))


def export_csv(run):
    output = io.StringIO()
    fields = ["index", "mode", "models", "file", "status", "error", "latency_seconds",
              "stt_latency_seconds", "llm_latency_seconds", "tts_latency_seconds",
              "input_audio_duration_seconds", "output_audio_duration_seconds",
              "stt_real_time_factor", "tts_real_time_factor", "time_to_first_token_seconds",
              "token_count", "tokens_per_second", "reference_text", "transcription", "response",
              "word_error_rate", "character_error_rate", "word_accuracy"]
    writer = csv.DictWriter(output, fieldnames=fields)
    writer.writeheader()
    for item in run["results"]:
        writer.writerow({field: json.dumps(item[field], ensure_ascii=False) if field == "models" else item.get(field)
                         for field in fields})
    return output.getvalue()
