# Conversation Engine

Conversation Engine is a local Hebrew conversational AI application. The React interface provides chat, continuous voice, a private tutor, an exam lab, and component benchmarks. The services run on Linux and use local speech and language models.

## Layout

| Path | Purpose |
| --- | --- |
| `hebrew-voice-ui/` | React/Vite UI, voice client, tutor and exam prompts, and frontend tests |
| `hebrew-voice-server/` | Pipecat WebSocket backend, speech synthesis adapter and PDF extraction |
| `hebrew-voice-stt/`, `hebrew-voice-bluetts/` | Local Hebrew speech recognition and BlueTTS service |
| `benchmarks/`, `tests/` | Benchmark API and CLI, unit tests and text fixtures |
| `scripts/` | Service management and Ollama routing |
| `PROJECT.md`, `PROGRESS.md` | Architecture and development history |

## Prerequisites and dependencies

Use Linux x86-64 with Bash, Git, curl, tmux, `ss` (iproute2), uv, Node.js 24 with npm, and a recent Ollama release. The reference setup used Python 3.12 for the backend, STT and BlueTTS, and Python 3.11 for the separate HebTTS environment. Provision adequate disk and RAM for your selected models. The application's ports are normally bound to loopback.

From a fresh checkout on the machine where the services will run:

```bash
npm --prefix hebrew-voice-ui ci

uv venv --python 3.12 hebrew-voice-server/.venv
uv pip install --python hebrew-voice-server/.venv/bin/python \
  -r hebrew-voice-server/requirements.txt

uv venv --python 3.12 hebrew-voice-stt/.venv
uv pip install --python hebrew-voice-stt/.venv/bin/python \
  -r hebrew-voice-stt/requirements.txt

bash hebrew-voice-bluetts/setup.sh
```

The backend dependency list records the direct application requirements. It is not an export of the existing VM environment. BlueTTS setup downloads its pinned model bundle and is optional for text-only usage.

## Provision model files separately

| Component | Required local placement and source |
| --- | --- |
| DictaLM | Place the [Q4_K_M GGUF](https://huggingface.co/EMD123/DictaLM-3.0-1.7B-Instruct-Q4_K_M-GGUF) in `hebrew-voice-models/dictalm/`. Import it as `dictalm-he-chat:latest` into the project's Ollama store. The original model was published by [Dicta](https://huggingface.co/dicta-il/DictaLM-3.0-1.7B-Instruct). |
| Zipformer | Place the [ivrit.ai transducer bundle](https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he) under `hebrew-voice-stt/models/zipformer2-66m-streaming-he/sherpa-onnx/`. The service expects `tokens.txt` and the int8 encoder, decoder and joiner ONNX files. |
| Whisper | Place the complete [ivrit.ai CTranslate2 model](https://huggingface.co/ivrit-ai/whisper-large-v3-turbo-ct2) under `hebrew-voice-stt/models/ivrit-ai/`. Both STT bundles are currently needed for the STT service to start. |
| BlueTTS V3 | `hebrew-voice-bluetts/setup.sh` uses the revision pinned in `hebrew-voice-bluetts/config.py`. |
| MMS-TTS | Place the [Hebrew MMS bundle](https://huggingface.co/facebook/mms-tts-heb) under `hebrew-voice-models/mms-tts-heb/`. The adapter expects a Safetensors checkpoint, configuration and tokenizer files. Review the model's own terms before use. |
| Qwen (optional) | Import [the Qwen 3.5 9B Q4_K_M Ollama tag](https://ollama.com/library/qwen3.5%3A9b-q4_K_M) into the same store. The reference alias `qwen3.5-9b-test:latest` uses a bounded 2048-token context. |

For the default LLM, start Ollama with the project-local store, then import the authorized local GGUF from a second shell in the checkout:

```bash
# Shell 1, only if the project Ollama listener is not already running.
mkdir -p hebrew-voice-models/ollama
OLLAMA_HOST=127.0.0.1:11434 OLLAMA_MODELS="$PWD/hebrew-voice-models/ollama" ollama serve
```

```bash
# Shell 2, after placing the GGUF in its documented directory.
printf '%s\n' 'FROM ./dictalm-3.0-1.7b-instruct-q4_k_m.gguf' > hebrew-voice-models/dictalm/Modelfile
OLLAMA_HOST=127.0.0.1:11434 ollama create dictalm-he-chat -f hebrew-voice-models/dictalm/Modelfile
```

### Optional HebTTS

The independently maintained [SLP-RL HebTTS repository](https://github.com/slp-rl/HebTTS) was checked at commit `4cfc2b2a6b0127c575661dc938d3a43a75b265c5`. The reference VM also contains local changes to its inference and tokenizer/model code. No redistribution license was found in that checkout, so this package does not vendor its code, local modifications, recordings, or checkpoint. Obtain the appropriate permission and the matching local integration from the project team before attempting the HebTTS profile. The public upstream commit alone does not reproduce that profile.

With an authorized, compatible HebTTS checkout at `HebTTS/`, provision its environment and checkpoint according to that checkout's instructions. The project adapter expects `HebTTS/.venv`, `HebTTS/checkpoint.pt`, the matching tokenizer, and approved speaker prompt files. Install the CPU Torch build and Transformers in that environment as well if using the MMS adapter. A setup without HebTTS can still run the text, STT, PDF and BlueTTS components. The MMS adapter can be run independently by installing CPU Torch and Transformers in the backend environment, provisioning the MMS model, and running `hebrew-voice-server/.venv/bin/python hebrew-voice-server/tts_service.py` from the project root.

## Run locally

For the base services without the HebTTS environment:

```bash
bash scripts/manage.sh start --without-tts
bash scripts/manage.sh status
```

For optional BlueTTS on that setup, after provisioning its environment, run it in a separate terminal:

```bash
hebrew-voice-bluetts/.venv/bin/python hebrew-voice-bluetts/tts_service.py
```

For the combined setup with the compatible HebTTS environment, use `bash scripts/manage.sh start`. Open [http://127.0.0.1:5173](http://127.0.0.1:5173) on the host, or forward port 5173 through your authorized SSH connection. Select a locally available speech model in Development. For service logs, run `bash scripts/manage.sh logs SERVICE`.

## Develop and test

```bash
npm --prefix hebrew-voice-ui run build
(cd hebrew-voice-ui && node --test tests/*.test.mjs)
hebrew-voice-stt/.venv/bin/python -B -m unittest benchmarks.test_engine
bash tests/test_manage_start.sh
```

Text-only benchmark fixtures are included. Audio benchmarks require separate, authorized local recordings in `tests/audio/`. Benchmark results, recordings, service logs, model files, runtime selections and local credentials are intentionally outside the published tree. Review [benchmarks/README.md](benchmarks/README.md) for benchmark options.
