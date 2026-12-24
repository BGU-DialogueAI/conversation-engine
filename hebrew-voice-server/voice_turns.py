"""Continuous Hebrew turns over the existing Pipecat WebSocket session."""

import asyncio
import io
import re
import time
import wave
from collections import deque
from uuid import uuid4

import httpx
from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.audio.vad.vad_analyzer import VADParams, VADState
from pipecat.frames.frames import InputAudioRawFrame
from pipecat.processors.frame_processor import FrameProcessor

RATE = 16000
FRAME_BYTES = 1024  # Silero uses 32 ms at 16 kHz.
UNFINISHED = re.compile(
    r"(?:^|\s)(?:אה+|אמ+|המ+|רגע|שנייה|בעצם|כאילו|אבל|ואז|כי|אם|או|ו|ש|אז|למשל|לגבי|את|של|עם|על|"
    r"אני רוצה|אני חושבת?(?: ש)?|תן לי לחשוב|תני לי לחשוב)$"
)


def pause_seconds(text):
    clean = text.strip().rstrip(".,?!…: ")
    return 1.75 if not clean or UNFINISHED.search(clean) else 0.8


def wav_bytes(pcm):
    stream = io.BytesIO()
    with wave.open(stream, "wb") as audio:
        audio.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        audio.writeframes(pcm)
    return stream.getvalue()


def split_phrase(text):
    """Start synthesis on a sentence or clause, bounding uninterrupted playback."""
    match = re.search(r'[.!?…\n](?=\s|$)|[,;:](?=\s)', text)
    if match and match.end() >= 3:
        return text[:match.end()], text[match.end():]
    if len(text) >= 64:
        boundary = text.rfind(" ", 24, 64)
        if boundary > 0:
            return text[:boundary], text[boundary:]
    return "", text


class VoiceTurns(FrameProcessor):
    def __init__(self, llm, context):
        super().__init__()
        self.llm = llm
        self.context = context
        self.session = None
        self.mode = "conversation"
        self.vad = None
        self.request = None
        self.reply = None
        self.turn = 0
        self.generated = ""
        self.lock = asyncio.Lock()
        self.http = None
        self.reset_audio()

    def reset_audio(self):
        self.pre = deque(maxlen=12)
        self.audio = bytearray()
        self.pending = b""
        self.silence = 0
        self.speaking = False

    async def notify(self, event, **fields):
        await self.rtvi.send_server_message(dict(voice=self.session, event=event, turn=self.turn, **fields))

    async def control(self, rtvi, data):
        async with self.lock:
            if data.get("command") == "start" and isinstance(data.get("voice"), str):
                await self.stop()
                self.rtvi = rtvi
                self.session = data["voice"]
                self.mode = "tutor" if data.get("mode") == "tutor" else "conversation"
                self.backend = "whisper" if data.get("backend") == "whisper" else "zipformer"
                if self.http is None:
                    self.http = httpx.AsyncClient(base_url="http://127.0.0.1:7862", trust_env=False, timeout=120)
                self.vad = SileroVADAnalyzer(params=VADParams(
                    confidence=0.76, start_secs=0.128, stop_secs=0.288, min_volume=0.58,
                ))
                self.vad.set_sample_rate(RATE)
                await self.notify("ready")
            elif self.session and data.get("voice") == self.session:
                if data.get("command") == "stop":
                    await self.stop()
                elif data.get("command") == "heard" and data.get("turn") == self.turn:
                    heard = data.get("text")
                    if self.mode == "conversation" and isinstance(heard, str) and self.generated.startswith(heard):
                        if heard:
                            self.context.add_message({"role": "assistant", "content": heard})
                        self.generated = ""
                        self.cancel_reply()

    def cancel_reply(self):
        if self.reply:
            self.reply.cancel()
            self.reply = None

    async def stop(self):
        self.session = None
        self.cancel_reply()
        if self.request:
            self.request.cancel()
            await asyncio.gather(self.request, return_exceptions=True)
            self.request = None
        if self.vad:
            await self.vad.cleanup()
            self.vad = None
        self.generated = ""
        self.reset_audio()

    async def cleanup(self):
        await self.stop()
        if self.http:
            await self.http.aclose()
        await super().cleanup()

    async def process_frame(self, frame, direction):
        await super().process_frame(frame, direction)
        if not isinstance(frame, InputAudioRawFrame):
            await self.push_frame(frame, direction)
            return
        async with self.lock:
            if not self.session:
                await self.push_frame(frame, direction)
                return
            self.pending += frame.audio
            while len(self.pending) >= FRAME_BYTES:
                block, self.pending = self.pending[:FRAME_BYTES], self.pending[FRAME_BYTES:]
                await self.feed(block, await self.vad.analyze_audio(block))

    async def feed(self, block, state):
        if state == VADState.SPEAKING:
            if not self.speaking:
                if not self.audio:
                    self.cancel_reply()
                    await self.notify("speech")
                    self.audio.extend(b"".join(self.pre))
                    self.pre.clear()
                if self.request:
                    self.request.cancel()
                    self.request = None
                self.speaking = True
            self.silence = 0
        if not self.audio and not self.speaking:
            self.pre.append(block)
            return
        self.audio.extend(block)
        if state == VADState.STOPPING or state == VADState.QUIET:
            self.silence += 1
        if state == VADState.QUIET and self.speaking:
            self.speaking = False
            await self.notify("transcribing")
            self.request = asyncio.create_task(self.transcribe(bytes(self.audio)))
        if len(self.audio) > RATE * 2 * 90:
            if self.request:
                self.request.cancel()
                self.request = None
            self.reset_audio()
            await self.notify("error", message="התור ארוך מדי. נא לחלק את השאלה לחלקים.")
            return
        if not self.request or not self.request.done() or state != VADState.QUIET:
            return
        try:
            text, elapsed = self.request.result()
        except Exception:
            self.request = None
            self.reset_audio()
            await self.notify("error", message="התמלול נכשל. אפשר לדבר שוב.")
            return
        if self.silence * 0.032 < pause_seconds(text):
            return
        self.request = None
        silence = self.silence * 0.032
        self.reset_audio()
        if not text:
            await self.notify("idle")
            return
        self.turn += 1
        self.generated = ""
        if self.mode == "conversation":
            self.context.add_message({"role": "user", "content": text})
        await self.notify("question", text=text, stt=elapsed, silence=silence)
        if self.mode == "conversation":
            self.reply = asyncio.create_task(self.respond())

    async def transcribe(self, pcm):
        started = time.monotonic()
        request_id = str(uuid4())
        try:
            response = await self.http.post("/stt", content=wav_bytes(pcm), headers={
                "Content-Type": "audio/wav", "X-STT-Backend": self.backend, "X-Request-ID": request_id,
            })
            response.raise_for_status()
            return response.json()["text"].strip(), time.monotonic() - started
        except asyncio.CancelledError:
            try:
                await self.http.post("/stt/cancel", json={"request_id": request_id}, timeout=2)
            except (httpx.HTTPError, RuntimeError):
                pass
            raise

    async def respond(self):
        started = time.monotonic()
        pending = ""
        try:
            stream = await self.llm.get_chat_completions(self.context)
            async with stream:
                async for chunk in stream:
                    if not chunk.choices:
                        continue
                    pending += chunk.choices[0].delta.content or ""
                    phrase, pending = split_phrase(pending)
                    if phrase.strip():
                        self.generated += phrase
                        await self.notify("phrase", text=phrase)
            if pending.strip():
                self.generated += pending
                await self.notify("phrase", text=pending)
            if not self.generated:
                raise ValueError("Empty response")
            await self.notify("done", llm=time.monotonic() - started)
        except Exception:
            await self.notify("error", message="יצירת התשובה נכשלה. אפשר לדבר שוב.")
