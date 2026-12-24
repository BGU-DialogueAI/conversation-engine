"""Non-destructive tests for benchmark planning and result handling."""

import io
import json
import tempfile
import time
import unittest
import wave
from pathlib import Path
from threading import Event, Timer
from unittest.mock import patch

from benchmarks import engine


class BenchmarkTests(unittest.TestCase):
    def test_cancelled_request_returns_before_service_response(self):
        cancelled = Event()
        request_started = Event()
        release_response = Event()

        def slow_request(*_args):
            request_started.set()
            release_response.wait(2)
            return b"audio"

        try:
            with patch.object(engine, "_post_bytes", side_effect=slow_request), \
                 patch.object(engine, "fetch_json", return_value={"status": "cancel_requested"}) as cancel_request:
                timer = Timer(0.1, cancelled.set)
                timer.start()
                started = time.monotonic()
                with self.assertRaises(InterruptedError):
                    engine._post_cancellable("/tts", b"request", {}, 180, cancelled,
                                             "/tts/cancel", "request-id")
                self.assertLess(time.monotonic() - started, 1)
                self.assertTrue(request_started.is_set())
                cancel_request.assert_called_once_with("/tts/cancel", {"request_id": "request-id"}, 2)
                timer.join()
        finally:
            release_response.set()

    def test_discovery_and_plan_use_new_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for kind in ("stt", "llm", "tts"):
                (root / kind).mkdir()
            (root / "stt" / "new.m4a").write_bytes(b"audio")
            (root / "llm" / "new.txt").write_text("שלום", encoding="utf-8")
            (root / "tts" / "new.txt").write_text("שלום", encoding="utf-8")
            with patch.dict(engine.INPUT_DIRS, {kind: root / kind for kind in ("stt", "llm", "tts")}):
                with patch.object(engine, "TESTS", root):
                    files = engine.discover_files()
                    self.assertEqual(files["stt"], ["stt/new.m4a"])
                    plan = engine.make_plan({"mode": "all", "repetitions": 2}, files,
                                            {"stt": ["one", "two"], "llm": ["one"], "tts": ["HebTTS"]})
                    self.assertEqual(len(plan), 16)

    def test_unavailable_model_and_unsafe_file_are_rejected(self):
        with self.assertRaises(ValueError):
            engine.make_plan({"mode": "stt", "models": {"stt": ["missing"]}},
                             {"stt": ["audio/recording.m4a"], "llm": [], "tts": []},
                             {"stt": ["available"], "llm": [], "tts": []})
        with self.assertRaises(ValueError):
            engine.resolve_input("stt", "../outside.m4a")

    def test_failed_item_does_not_abort_run(self):
        files = {"stt": ["audio/a.m4a", "audio/b.m4a"], "llm": [], "tts": []}
        models = {"stt": ["one"], "llm": [], "tts": []}
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(engine, "discover_files", return_value=files), \
                 patch.object(engine, "discover_models", return_value=models), \
                 patch.object(engine, "resolve_input", side_effect=[Path("a"), Path("b")]), \
                 patch.object(engine, "RESULTS", Path(directory)), \
                 patch.object(engine, "run_stt", side_effect=[ValueError("bad audio"), {"transcription": "שלום", "stt_latency_seconds": 0.2}]):
                run = engine.execute({"mode": "stt"}, cancelled=Event())
                self.assertEqual(run["summary"]["failed"], 1)
                self.assertEqual(run["summary"]["successful"], 1)
                history = engine.list_runs()
                self.assertEqual(len(history), 1)
                self.assertEqual(history[0]["mode"], "stt")
                self.assertIn("bad audio", engine.export_csv(run))
                self.assertEqual(json.loads((Path(directory) / f"{run['run_id']}.json").read_text())["status"], "completed")

    def test_statistics(self):
        stats = engine.metrics([1, 2, 3, 4])
        self.assertEqual(stats["average"], 2.5)
        self.assertAlmostEqual(stats["p95"], 3.85)
        self.assertIsNone(engine.metrics([])["average"])

    def test_random_percentage_is_repeatable_and_shared_by_models(self):
        files = {"stt": [f"audio/{i:02}.m4a" for i in range(10)], "llm": [], "tts": []}
        models = {"stt": ["first", "second"], "llm": [], "tts": []}
        config = {"mode": "stt", "sample_percent": 30, "sample_seed": "example-seed",
                  "models": {"llm": ["hidden-unavailable-model"]}}
        first = engine.make_plan(config, files, models)
        second = engine.make_plan(config, files, models)
        self.assertEqual(first, second)
        self.assertEqual(len(first), 6)
        self.assertEqual({item["file"] for item in first}, {item["file"] for item in first[:3]})
        with self.assertRaises(ValueError):
            engine.make_plan({**config, "sample_percent": 0}, files, models)

    def test_explicit_gui_sample_limits_planned_executions(self):
        files = {"stt": [], "llm": [], "tts": [f"text/tts/{i}.txt" for i in range(15)]}
        models = {"stt": [], "llm": [], "tts": ["HebTTS"]}
        plan = engine.make_plan({"mode": "tts", "repetitions": 1, "sample_percent": 100,
                                 "requested_sample_percent": 13,
                                 "files": {"tts": files["tts"][:2]}}, files, models)
        self.assertEqual(len(plan), 2)

    def test_select_tts_models_individually_or_together(self):
        files = {"stt": [], "llm": [], "tts": ["text/tts/short_sentence.txt"]}
        models = {"stt": [], "llm": [], "tts": list(engine.TTS_MODELS)}
        for selection, expected in (([], list(engine.TTS_MODELS)), (["MMS-TTS"], ["MMS-TTS"]),
                                    (list(engine.TTS_MODELS), list(engine.TTS_MODELS))):
            with self.subTest(selection=selection):
                plan = engine.make_plan({"mode": "tts", "models": {"tts": selection}}, files, models)
                self.assertEqual([item["models"]["tts"] for item in plan], expected)

    def test_tts_stt_plan_uses_text_files_and_both_models(self):
        files = {"stt": ["audio/unused.wav"], "llm": [], "tts": ["text/tts/example.txt"]}
        models = {"stt": ["zipformer", "whisper"], "llm": [], "tts": ["HebTTS"]}
        plan = engine.make_plan({"mode": "tts_stt", "repetitions": 2}, files, models)
        self.assertEqual(len(plan), 4)
        self.assertEqual({item["file"] for item in plan}, {"text/tts/example.txt"})
        self.assertEqual({item["models"]["stt"] for item in plan}, {"zipformer", "whisper"})

    def test_tts_stt_scores_generated_audio_transcription(self):
        with patch.object(engine, "synthesize_audio", return_value=(b"wav", {"tts_latency_seconds": 1.0})), \
             patch.object(engine, "transcribe_audio", return_value={"transcription": "שלום חבר", "stt_latency_seconds": 0.5}) as stt:
            result = engine.run_tts_stt("HebTTS", "zipformer", "שלום, חבר טוב!", Event())
        stt.assert_called_once_with("zipformer", b"wav", unittest.mock.ANY)
        self.assertEqual(result["reference_text"], "שלום, חבר טוב!")
        self.assertAlmostEqual(result["word_error_rate"], 1 / 3)
        self.assertAlmostEqual(result["word_accuracy"], 2 / 3)
        self.assertEqual(engine.transcription_quality("שָׁלוֹם!", "שלום")["word_error_rate"], 0)
        self.assertGreater(engine.transcription_quality("שלום", "שלום עולם גדול")["word_error_rate"], 1)

    def test_tts_stt_execution_records_quality(self):
        files = {"stt": [], "llm": [], "tts": ["text/tts/example.txt"]}
        models = {"stt": ["zipformer"], "llm": [], "tts": ["HebTTS"]}
        with tempfile.TemporaryDirectory() as directory:
            reference = Path(directory) / "example.txt"
            reference.write_text("שלום עולם", encoding="utf-8")
            with patch.object(engine, "discover_files", return_value=files), \
                 patch.object(engine, "discover_models", return_value=models), \
                 patch.object(engine, "resolve_input", return_value=reference), \
                 patch.object(engine, "RESULTS", Path(directory)), \
                 patch.object(engine, "synthesize_audio", return_value=(b"wav", {"tts_latency_seconds": 1.0})), \
                 patch.object(engine, "transcribe_audio", return_value={"transcription": "שלום עולם", "stt_latency_seconds": 0.5}):
                run = engine.execute({"mode": "tts_stt"})
        self.assertEqual(run["summary"]["successful"], 1)
        self.assertEqual(run["summary"]["word_error_rate"]["average"], 0)
        self.assertEqual(run["results"][0]["reference_text"], "שלום עולם")
        self.assertIn("word_accuracy", engine.export_csv(run))

    def test_tts_sends_selected_model_and_reads_native_wav_rate(self):
        for model, sample_rate in (("HebTTS", 24000), ("MMS-TTS", 16000), ("BlueTTS V3", 44100)):
            with self.subTest(model=model):
                audio = io.BytesIO()
                with wave.open(audio, "wb") as wav:
                    wav.setparams((1, 2, sample_rate, 0, "NONE", "not compressed"))
                    wav.writeframes(b"\x00\x00" * (sample_rate // 2))
                with patch.object(engine, "_post_cancellable", return_value=audio.getvalue()) as post:
                    result = engine.run_tts(model, "שלום", Event())
                self.assertEqual(json.loads(post.call_args.args[1])["model"], model)
                expected_base = engine.BASE_URLS["blue_tts"] if model == "BlueTTS V3" else engine.BASE_URLS["tts"]
                self.assertEqual(post.call_args.args[0], expected_base + "/tts")
                self.assertEqual(result["output_audio_duration_seconds"], 0.5)

    def test_local_model_catalog_intersects_service_catalogs(self):
        def fake_fetch(url, **_):
            if url.endswith("/tts/health"):
                return {"status": "ready", "models": ["HebTTS", "MMS-TTS", "remote-only"]}
            if url.endswith("/health"):
                return {"backends": ["zipformer", "whisper", "remote-only"]}
            if url.endswith("/api/tags"):
                return {"models": [{"name": "dictalm-he-chat:latest"}, {"name": "remote-only:latest"}]}
            return {"status": "ready"}

        with patch.object(engine, "fetch_json", side_effect=fake_fetch):
            models = engine.discover_models()
        self.assertEqual(models["stt"], ["zipformer", "whisper"])
        self.assertIn("dictalm-he-chat:latest", models["llm"])
        self.assertNotIn("remote-only:latest", models["llm"])
        self.assertEqual(models["tts"], ["HebTTS", "MMS-TTS"])
        with patch.object(engine, "fetch_json", return_value={"status": "ready"}):
            self.assertEqual(engine.discover_models()["tts"], ["HebTTS"])

    def test_blue_tts_discovery_uses_separate_health_endpoint(self):
        def fake_fetch(url, **_):
            if url == engine.BASE_URLS["blue_tts"] + "/tts/health":
                return {"status": "ready", "models": ["BlueTTS V3"]}
            return {"status": "unavailable"}

        with patch.object(engine, "fetch_json", side_effect=fake_fetch):
            self.assertEqual(engine.discover_models()["tts"], ["BlueTTS V3"])


if __name__ == "__main__":
    unittest.main()
