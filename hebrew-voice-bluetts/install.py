"""Download the CPU ONNX bundle and all built-in voice styles."""

import json
from importlib.metadata import distributions

import onnxruntime
from huggingface_hub import snapshot_download

from config import MODEL_DIR, MODEL_REPOSITORY, MODEL_REVISION, MODEL_VOICE_ID

EXPECTED_VOICES = {
    "maya", "noa", "lily", "adam", "daniel", "tamar", "shira", "yael",
    "emma", "sara", "david", "jonathan", "ethan", "michael", "ariel",
}


def main():
    packages = {dist.metadata["Name"].lower().replace("_", "-") for dist in distributions()}
    accelerators = sorted(
        name for name in packages
        if name.startswith(("nvidia-", "cuda-", "tensorrt", "onnxruntime-"))
        or name in {"torch", "torchaudio"}
    )
    providers = set(onnxruntime.get_available_providers())
    # The CPU wheel can also advertise Azure, which the service never selects.
    if accelerators or providers - {"CPUExecutionProvider", "AzureExecutionProvider"} or not (
        "CPUExecutionProvider" in providers
    ):
        raise RuntimeError(
            f"Expected CPU ONNX Runtime, found providers {sorted(providers)} "
            f"and accelerator packages {accelerators}"
        )
    snapshot_download(
        repo_id=MODEL_REPOSITORY,
        revision=MODEL_REVISION,
        local_dir=MODEL_DIR,
        allow_patterns=[
            "onnx/*", "frontend/renikud/*", "frontend/yi/*", "MANIFEST.json",
            "LICENSES.md", "LICENSE.OpenRAIL-M",
            *(f"voices/{name}.json" for name in sorted(EXPECTED_VOICES)),
        ],
    )
    for name in sorted(EXPECTED_VOICES):
        voice = MODEL_DIR / "voices" / f"{name}.json"
        if not voice.is_file() or json.loads(voice.read_text(encoding="utf-8")).get("model") != MODEL_VOICE_ID:
            raise RuntimeError(f"Missing or incompatible voice style: {voice}")
    if not (MODEL_DIR / "frontend/renikud/model.onnx").is_file():
        raise RuntimeError("Hebrew RenikudPlus model is missing")
    if not (MODEL_DIR / "onnx/tts.json").is_file():
        raise RuntimeError("BlueTTS ONNX configuration is missing")
    print(f"BlueTTS bundle ready: {len(EXPECTED_VOICES)} voices")


if __name__ == "__main__":
    main()

