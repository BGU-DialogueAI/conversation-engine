# Conversation Engine Service Manager

## Purpose
Manage local project services using detached tmux sessions.

## Usage
- `./scripts/manage.sh start`: Start all configured services, including TTS and BlueTTS V3 when its environment and model files are present.
- `./scripts/manage.sh start --without-tts`: Start the other services without TTS or BlueTTS V3.
- `./scripts/manage.sh stop`: Stop managed tmux sessions.
- `./scripts/manage.sh status`: Display listening ports.
- `./scripts/manage.sh logs SERVICE`: Follow service logs.

After startup, verify listening ports and both synthesis endpoints from the normal server shell:

```bash
./scripts/manage.sh status
curl -fsS http://127.0.0.1:7861/tts/health
curl -fsS http://127.0.0.1:7864/tts/health
```

## Services
- Ollama: 11434
- Pipecat backend: 7860
- Vite frontend: 5173
- Speech-to-text: 7862
- PDF extraction: 7865
- TTS (HebTTS and MMS-TTS): 7861
- BlueTTS V3 (separate CPU ONNX service): 7864
- Benchmark and system resources: 7863

## BlueTTS V3 setup

Setup uses a separate Python 3.12 environment with the published `blue-onnx[hebrew]==3.1.0` package. The package supplies polyg2p for mixed-language text. The pinned BlueV3 v3.0.1 bundle supplies the optimized ONNX graphs, Hebrew RenikudPlus front end, and all 15 built-in voices. Setup verifies each voice's checkpoint identifier. The GUI exposes the TTS engine selector, and BlueTTS always uses Michael. The service loads one model instance at startup and selects only the CPU execution provider.

Run from the project root with access to PyPI and Hugging Face:

```bash
bash hebrew-voice-bluetts/setup.sh
bash scripts/manage.sh start
curl --fail --silent --show-error --retry 30 --retry-connrefused --retry-delay 2 \
  http://127.0.0.1:7864/tts/health
```

Expect `status: ready` and `voice: michael`. Generate and validate a Hebrew WAV through the same route the frontend uses, then run a separate Hebrew benchmark through the direct service route:

```bash
audio="$(mktemp /tmp/bluetts-michael.XXXXXX.wav)"
curl -fsS --max-time 120 -H 'Content-Type: application/json' \
  --data-binary '{"model":"BlueTTS V3","text":"שלום, קניתי 3 ספרים. מה שלומך היום?"}' \
  http://127.0.0.1:5173/blue-tts -o "$audio" &&
  python3 -c 'import sys, wave; w = wave.open(sys.argv[1]); assert (w.getnchannels(), w.getsampwidth(), w.getframerate()) == (1, 2, 44100); assert w.getnframes() > 0 and any(w.readframes(w.getnframes())); print(f"{sys.argv[1]}: {w.getnframes() / w.getframerate():.2f} seconds")' "$audio"
hebrew-voice-stt/.venv/bin/python -m benchmarks.cli --mode tts \
  --tts-model 'BlueTTS V3' --tts-file text/tts/short_sentence.txt
```

Listen to the WAV to check Hebrew pronunciation. Use `bash scripts/manage.sh logs blue-tts` for startup and runtime diagnostics.

## Dependencies
Bash, tmux, ss, Node.js, Ollama and existing Python environments.

## MMS-TTS Hebrew setup

MMS-TTS is the default when its local files are installed. The TTS service uses the existing HebTTS virtual environment; HebTTS remains selectable and loads its checkpoint on first use. From the project root, download the optional [Meta MMS-TTS Hebrew model](https://huggingface.co/facebook/mms-tts-heb) (CC BY-NC 4.0) using the existing Hugging Face Hub package:

CC BY-NC 4.0 requires attribution and restricts commercial use. Check the model card and license before publishing or deploying generated speech. The Hebrew checkpoint is a single-speaker VITS model, and its tokenizer normalizes punctuation. Speech quality has not been scored automatically.

```bash
HF_HUB_DISABLE_IMPLICIT_TOKEN=1 HF_HUB_DISABLE_TELEMETRY=1 \
  HebTTS/.venv/bin/python -m huggingface_hub.commands.huggingface_cli download \
  facebook/mms-tts-heb config.json model.safetensors special_tokens_map.json \
  tokenizer_config.json vocab.json --local-dir hebrew-voice-models/mms-tts-heb
```

MMS-TTS loads from local files on its first request. To start only TTS from the project root, use the command below. If a previous service is already listening on port 7861, stop that instance through the workflow that launched it before starting the updated service.

```bash
(cd HebTTS && .venv/bin/python ../hebrew-voice-server/tts_service.py)
```

Use `curl -fsS http://127.0.0.1:7861/tts/health` to check the model catalog. Send a JSON object with `text` and optional `model` (`HebTTS` or `MMS-TTS`) to `POST /tts`. The response is a WAV at the selected model's native sample rate (24 kHz for HebTTS and 16 kHz for MMS-TTS). MMS-TTS encodes audio in memory. HebTTS uses temporary files that are removed after each request.

## Safety
Existing listening ports are skipped.
Only project-managed tmux sessions are stopped.
Services bind to localhost using their existing configurations.
Logs are stored inside the project directory.

## Known limitations
Port availability does not guarantee model readiness.
Existing manually started services are not managed.
Use `start --without-tts` when speech synthesis is not needed. The default start includes TTS, while BlueTTS V3 is skipped with a diagnostic if its environment or model files are missing.
Only one TTS model is retained in memory at a time. Switching back to HebTTS reloads its checkpoint and may take time on CPU.
Concurrent start operations are not supported.

## Changelog
- 2026-12-14: Start TTS and BlueTTS V3 by default; add `--without-tts` to skip both.
- 2026-11-30: Initial service manager.
