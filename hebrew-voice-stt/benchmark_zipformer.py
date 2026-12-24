"""Compare Zipformer's after-recording latency on a local audio file.

Run from this directory with: ./.venv/bin/python benchmark_zipformer.py
"""

import sys
from pathlib import Path
from time import perf_counter

import numpy as np
import sherpa_onnx
from faster_whisper.audio import decode_audio


ROOT = Path(__file__).resolve().parent
MODEL = ROOT / "models" / "zipformer2-66m-streaming-he" / "sherpa-onnx"
AUDIO = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / "test.m4a"

start = perf_counter()
recognizer = sherpa_onnx.OnlineRecognizer.from_transducer(
    tokens=str(MODEL / "tokens.txt"),
    encoder=str(MODEL / "encoder.int8.onnx"),
    decoder=str(MODEL / "decoder.int8.onnx"),
    joiner=str(MODEL / "joiner.int8.onnx"),
    model_type="zipformer2",
    num_threads=4,
)
load_seconds = perf_counter() - start

start = perf_counter()
audio = decode_audio(str(AUDIO), sampling_rate=16000)
decode_seconds = perf_counter() - start

start = perf_counter()
stream = recognizer.create_stream()
stream.accept_waveform(16000, audio)
stream.accept_waveform(16000, np.zeros(24000, dtype=np.float32))
stream.input_finished()
while recognizer.is_ready(stream):
    recognizer.decode_stream(stream)
inference_seconds = perf_counter() - start

print(f"model load: {load_seconds:.2f}s")
print(f"audio decode: {decode_seconds:.2f}s")
print(f"transcription after recording: {decode_seconds + inference_seconds:.2f}s")
print(f"transcript: {recognizer.get_result(stream)}")
