"""Local BlueTTS V3 configuration."""

from pathlib import Path

MODEL_NAME = "BlueTTS V3"
MODEL_REPOSITORY = "notmax123/BlueV3-onnx"
MODEL_REVISION = "e9fbcd90b01e0f265c176ce00533bb14fc329944"
MODEL_VOICE_ID = "bluev3-702000"
MODEL_DIR = Path(__file__).resolve().parent / "models" / "bluev3-onnx"
VOICE_NAME = "michael"
PORT = 7864

