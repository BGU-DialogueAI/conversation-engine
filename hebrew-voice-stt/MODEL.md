# Ivrit.ai — Hebrew speech recognition

## Active model: Zipformer2 66M

`stt_service.py` loads both the int8 `ivrit-ai/zipformer2-66m-streaming-he`
export and the previous Whisper model at startup. The GUI selects one per
recording with the `X-STT-Backend` request header (`zipformer` or `whisper`).
The Zipformer four runtime files are under
`models/zipformer2-66m-streaming-he/sherpa-onnx/` (about 70 MB).
Both models are loaded once at service start. `STT_BACKEND=whisper` changes the
default only for clients that omit the header. `/stt/health` lists both options;
each `/stt` response includes the selected backend and its measured processing
time.

Run `./.venv/bin/python benchmark_zipformer.py` from this directory to repeat
the local file benchmark. On `test.m4a` (6.5 seconds), Zipformer took 0.56 s
after model loading, including audio decode. The same file took 0.80 s through
the GUI's `/stt` HTTP proxy. The previous Whisper service took 10.0 s through
that proxy. Both recognized the same words in this one sample; Zipformer
omitted the final punctuation. A two-model HTTP check through the GUI proxy
returned 0.66 s for Zipformer and 9.74 s for Whisper, including HTTP transport.
Broader accuracy and live microphone behavior
have not yet been compared. The new model is licensed CC-BY-4.0.

[Zipformer model card](https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he)

## Previous model: Whisper large-v3-turbo

## Role in the system

The model transcribes recorded Hebrew speech into text. In the planned
voice agent, Pipecat will send this transcript to DictaLM as the user's message.

## Server setup

- Model: `ivrit-ai/whisper-large-v3-turbo-ct2`
- Inference engine: `faster-whisper 1.2.1`, with `device="cpu"` and `compute_type="int8"`
- Python 3.12 environment: `~/hebrew-voice-stt/.venv`
- Model weights: downloaded to the Hugging Face cache and loaded successfully with `local_files_only=True`
- Audio library used to decode the M4A recording: `av==18.1.1`

## Test results

The file `~/hebrew-voice-stt/test.m4a` contained a 6.5-second Hebrew recording.
Both beam sizes correctly transcribed every word. The sentence translates to
“Hello, I'm checking whether the system can transcribe my voice in Hebrew.”

| Setting | CPU transcription time after model loading |
| --- | --- |
| `beam_size=5` | 10.2 seconds |
| `beam_size=1` | 9.4 seconds |

These timings come from a single recording. Live microphone transcription
through Pipecat remains to be tested. The GUI now uses `stt_service.py` on
`127.0.0.1:7862` for push-to-talk: browser audio is transcribed here, then its
text is sent to Pipecat. The Vite `/stt` proxy transcribed `test.m4a`
successfully; live microphone capture still needs a browser test.

[Ivrit.ai model card on Hugging Face](https://huggingface.co/ivrit-ai/whisper-large-v3-turbo-ct2)
