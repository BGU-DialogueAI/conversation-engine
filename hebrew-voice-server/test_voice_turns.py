"""Deterministic turn timing and playback acknowledgement regressions."""

import asyncio
import unittest
from unittest.mock import AsyncMock

from pipecat.processors.aggregators.llm_context import LLMContext
from voice_turns import FRAME_BYTES, VADState, VoiceTurns, pause_seconds, split_phrase


class VoiceTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.context = LLMContext()
        self.voice = VoiceTurns(None, self.context)
        self.voice.session = "test"
        self.voice.notify = AsyncMock()
        self.voice.respond = AsyncMock()

    async def feed(self, state, count):
        for _ in range(count):
            await self.voice.feed(bytes(FRAME_BYTES), state)
            await asyncio.sleep(0)

    async def test_hesitation_then_continuation(self):
        self.voice.transcribe = AsyncMock(side_effect=[("אני רוצה", 0.1), ("אני רוצה קפה", 0.12)])
        await self.feed(VADState.SPEAKING, 12)
        await self.feed(VADState.QUIET, 39)
        self.assertEqual(self.context.messages, [])
        await self.feed(VADState.SPEAKING, 10)
        await self.feed(VADState.QUIET, 26)
        self.assertEqual(self.context.messages, [{"role": "user", "content": "אני רוצה קפה"}])
        self.voice.respond.assert_awaited_once()

    async def test_barge_in_and_late_ack(self):
        for turn in (1, 2, 3):
            self.voice.turn = turn
            self.voice.generated = "התחלה והמשך שלא נשמע"
            self.voice.reply = asyncio.create_task(asyncio.sleep(60))
            previous = self.voice.reply
            await self.feed(VADState.SPEAKING, 2)
            self.assertTrue(previous.cancelled())
            for ack in (turn - 1, turn, turn):
                await self.voice.control(None, dict(command="heard", voice="test", turn=ack, text="התחלה"))
            self.voice.reset_audio()
        self.assertEqual([item["content"] for item in self.context.messages], ["התחלה"] * 3)

    async def test_noise_does_not_start_turn(self):
        await self.feed(VADState.STARTING, 2)
        await self.feed(VADState.QUIET, 80)
        self.voice.notify.assert_not_called()
        self.assertLessEqual(len(self.voice.pre), 12)

    async def test_tutor_turn_emits_transcript_without_using_conversation_llm(self):
        self.voice.mode = "tutor"
        self.voice.transcribe = AsyncMock(return_value=("מה המשמעות של המושג?", 0.1))
        await self.feed(VADState.SPEAKING, 12)
        await self.feed(VADState.QUIET, 26)
        self.assertEqual(self.context.messages, [])
        self.voice.respond.assert_not_awaited()
        self.assertTrue(any(call.args[0] == "question" and
                            call.kwargs["text"] == "מה המשמעות של המושג?"
                            for call in self.voice.notify.call_args_list))
        self.voice.generated = "תשובת המורה"
        await self.voice.control(None, dict(command="heard", voice="test", turn=1, text="תשובת"))
        self.assertEqual(self.context.messages, [])

    def test_hebrew_boundaries(self):
        self.assertGreater(pause_seconds("רציתי לשאול אבל..."), pause_seconds("מה שלומך?"))
        self.assertEqual(split_phrase("שלום לך! מה נשמע?"), ("שלום לך!", " מה נשמע?"))
