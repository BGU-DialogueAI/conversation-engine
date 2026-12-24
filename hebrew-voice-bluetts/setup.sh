#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
UV_CACHE_DIR="$ROOT/.cache/uv"
export UV_CACHE_DIR
export HF_HOME="$ROOT/.cache/huggingface"
export HF_HUB_DISABLE_IMPLICIT_TOKEN=1
export HF_HUB_DISABLE_TELEMETRY=1

PYTHON="$ROOT/.venv/bin/python"
if [[ ! -x "$PYTHON" ]]; then
    uv venv --python 3.12 "$ROOT/.venv"
fi
# The inference package and the model bundle have independent versions.
uv pip install --python "$PYTHON" -r "$ROOT/requirements.txt"
uv pip check --python "$PYTHON"
"$PYTHON" "$ROOT/install.py"
