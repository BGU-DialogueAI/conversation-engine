"""Lightweight Hebrew TTS tokenization checks without loading the speech model."""

import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch

from infer import infer_texts, prepare_inference
from valle.data.collation import get_text_token_collater
from valle.data.hebrew_root_tokenizer import AlefBERTRootTokenizer, replace_chars


ROOT = Path(__file__).resolve().parents[1] / "HebTTS"


class HebTtsTokenizationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tokenizer = AlefBERTRootTokenizer(vocab_file=str(ROOT / "tokenizer/vocab.txt"))
        cls.collater = get_text_token_collater(str(ROOT / "tokenizer/unique_words_tokens_all.k2symbols"))

    def test_hebrew_punctuation_numbers_and_special_characters(self):
        samples = [
            "שלום, עולם! מה שלומך?",
            "השעה 12:30 והתאריך 2/12/2026.",
            "צה״ל וג׳ורג׳ אמרו: 'שלום'.",
            "המחיר 45₪, ההנחה 10% — בדיקה (נוספת).",
            "מספר #1, כתובת @בית, טקסט עם נִקּוּד.",
        ]
        for sample in samples:
            with self.subTest(sample=sample):
                normalized = replace_chars(sample).replace(" ", "_")
                tokens = self.tokenizer._tokenize(normalized)
                self.assertTrue(tokens)
                self.collater([tokens])

    def test_numbers_and_acronyms_keep_spoken_content(self):
        normalized = replace_chars("צה״ל שילם 202₪ ו-5%")
        self.assertIn("צהל", normalized)
        self.assertIn(replace_chars("שתיים אפס שתיים"), normalized)
        self.assertIn("שקלים", normalized)
        self.assertIn("חמש", normalized)
        self.assertIn("אחוז", normalized)

    def test_unsupported_punctuation_preserves_word_boundaries(self):
        normalized = replace_chars("שלום! עולם — שוב?")
        self.assertEqual(normalized, "שלומ עולמ שוב")

    def test_inference_reaches_model_with_real_prompt(self):
        class ReachedModel(Exception):
            pass

        class ModelStub:
            def inference(self, *args, **kwargs):
                raise ReachedModel()

        prompt = "ובשביל להבין למה מחיר הדלק כל כך עלה, צריך לחזור שנתיים אחורנית."
        with tempfile.TemporaryDirectory() as output_dir:
            for sample in ("שלום, עולם!", "מה השעה? 12:30", "צה״ל שילם 202₪"):
                with self.subTest(sample=sample), self.assertRaises(ReachedModel):
                    infer_texts(
                        [("response", sample)], output_dir, prompt, "cpu", ModelStub(),
                        self.collater, None, self.tokenizer, None,
                    )

    def test_preparation_uses_cpu_even_if_cuda_is_reported(self):
        class ReachedCheckpoint(Exception):
            pass

        def check_device(checkpoint, device):
            self.assertEqual(str(device), "cpu")
            raise ReachedCheckpoint()

        with patch("torch.cuda.is_available", return_value=True), patch("infer.load_model", side_effect=check_device):
            with self.assertRaises(ReachedCheckpoint):
                prepare_inference("unused-checkpoint", None, "unused-audio")


if __name__ == "__main__":
    unittest.main()
