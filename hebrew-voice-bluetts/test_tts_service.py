"""Lightweight service tests that do not load the ONNX model."""

import io
import unittest
import wave
from unittest.mock import patch

import numpy as np

import tts_service


class BlueTtsServiceTests(unittest.TestCase):
    def test_hebrew_text_uses_persistent_model_and_returns_wav(self):
        class FakeModel:
            def synthesize(self, text, lang):
                self.last_request = text, lang
                return np.array([0.0, 0.5, -0.5], dtype=np.float32), 44100

        model = FakeModel()
        with patch.object(tts_service, "model", model):
            audio = tts_service.synthesize('שלום, מה שלומך היום?')
        self.assertEqual(model.last_request, ('שלום, מה שלומך היום?', "he"))
        with wave.open(io.BytesIO(audio), "rb") as wav:
            self.assertEqual(wav.getframerate(), 44100)
            self.assertEqual(wav.getnframes(), 3)


if __name__ == "__main__":
    unittest.main()
