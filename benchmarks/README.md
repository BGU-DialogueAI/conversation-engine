# Local Conversation Benchmarks

The benchmark runner calls the existing local STT, Ollama, and TTS services. It uses the same Hebrew system prompt and generation settings as the conversation UI. Tests run sequentially. Each end-to-end case starts with a fresh LLM message list. The benchmark API binds to `127.0.0.1:7863`; the existing Vite server proxies `/benchmark` through the project's SSH tunnel. No benchmark endpoint is bound to a public address.

## Files and models

- Place original audio in `tests/audio/`. Supported formats are M4A, WAV, MP3, OGG, FLAC, and WebM. The STT service decodes these in memory. Files are never rewritten.
- Place UTF-8 LLM prompts in `tests/text/llm/` and TTS text in `tests/text/tts/`.
- Available files are scanned before each plan or run. Available models are reported by the running local services and checked against project model files where applicable. If a selected model is unavailable, planning fails. No model is substituted or downloaded.
- JSON results are saved under `tests/results/`. Audio returned by TTS is inspected in memory and discarded. Both input audio and generated results are excluded from Git by `.gitignore`.

## Services and GUI

From the project root, use the existing workflow:

```bash
scripts/manage.sh start --with-tts
scripts/manage.sh status
```

`start` also starts the lightweight benchmark coordinator when it is not already running. The three GUI tabs are Conversation, Development, and Automated Conversation. The latter shows only the model groups used by the selected mode. It provides a 1-100% input sampling slider, planned execution count, progress, cancellation, model comparisons, and completed run history. A blank model selection uses all available models of that type, including BlueTTS V3 when installed and running. Select any available TTS models to compare them on the same files. The Development tab's LLM selector uses the same local model catalog as the benchmark tab; it applies the selected model to subsequent chat responses. See the [service manager guide](../scripts/manage.md) for TTS setup. The GUI chooses input files randomly at the start of each run and sends the selected file list to the coordinator; it does not expose manual file selection. At least one file per applicable input type is sampled when files are available. The chosen files and requested percentage are stored in the run JSON for reproducibility. The CLI can still use the coordinator's seeded sampling.

## CLI

Run these commands from the project root. The STT virtual environment contains the existing audio duration decoder.

```bash
PYTHONPATH=. hebrew-voice-stt/.venv/bin/python -m benchmarks.cli --list
PYTHONPATH=. hebrew-voice-stt/.venv/bin/python -m benchmarks.cli --mode stt --plan
PYTHONPATH=. hebrew-voice-stt/.venv/bin/python -m benchmarks.cli --mode stt --stt-model zipformer --audio-file audio/recording_01.m4a
PYTHONPATH=. hebrew-voice-stt/.venv/bin/python -m benchmarks.cli --mode stt --sample-percent 25 --plan
PYTHONPATH=. hebrew-voice-stt/.venv/bin/python -m benchmarks.cli --mode llm --llm-model dictalm-he-chat:latest --llm-file text/llm/short_greeting.txt
PYTHONPATH=. hebrew-voice-stt/.venv/bin/python -m benchmarks.cli --mode tts --tts-model HebTTS --tts-model MMS-TTS --tts-file text/tts/short_sentence.txt
PYTHONPATH=. hebrew-voice-stt/.venv/bin/python -m benchmarks.cli --mode tts --tts-model 'BlueTTS V3' --tts-file text/tts/short_sentence.txt
PYTHONPATH=. hebrew-voice-stt/.venv/bin/python -m benchmarks.cli --mode audio --repetitions 2
PYTHONPATH=. hebrew-voice-stt/.venv/bin/python -m benchmarks.cli --mode end_to_end --audio-file audio/recording_01.m4a
PYTHONPATH=. hebrew-voice-stt/.venv/bin/python -m benchmarks.cli --mode all --plan
```

Repeat `--stt-model`, `--llm-model`, `--tts-model`, and file options to select multiple values. Omit them to use all available values for those options, with HebTTS as the default for TTS. `--sample-percent` randomly samples that percentage of the available input files, using at least one file per applicable input type. Use `--sample-seed` with the saved run seed to repeat a selection. `--plan` reports the count without running. Exit codes are 0 for success, 1 when any case failed, and 2 for invalid selections or setup errors. The complete suite and large model combinations can take substantial time; inspect the plan before running them.

## Measurements and limits

Each result stores a run ID, timestamp, selected model names, input reference, technical status, output text, errors, and measured latency. The report summarizes count, technical success rate, mean, median, minimum, maximum, population standard deviation, and interpolated P95. STT records input duration and real-time factor; LLM records time to first generated text, token count, and tokens per second when Ollama reports them; TTS records output duration from the WAV header and calculates real-time factor using that duration. End-to-end latency is measured directly around the whole pipeline.

The benchmark coordinator uses the same STT and TTS services as the GUI and the same Ollama model and prompt settings as the Pipecat conversation bot. It does not create a Pipecat WebSocket session, so transport and browser rendering time are outside the end-to-end measurement. Ollama's reported model load duration is recorded separately when available. The services preload STT and HebTTS. The first MMS-TTS request includes model loading, and request latency may also include warm-up. The existing TTS endpoint returns a complete WAV, so time to first audio is unavailable. CPU, RAM, GPU, and GPU memory are not sampled because reliable per-request attribution is not available without extra tooling. These fields should be treated as N/A, not zero. Technical success does not indicate transcription, response, or speech quality.

The stop action prevents additional cases and sends cancellation to the current STT or TTS request. A running LLM HTTP stream is closed after the next received chunk. The underlying service may need a short time to observe cancellation. No unrelated service is stopped.

HebTTS can check for cancellation during inference. MMS-TTS checks before inference and discards the output if cancellation arrives during generation.
