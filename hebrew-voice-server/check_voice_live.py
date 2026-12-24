"""Explicit local integration check using synthetic Hebrew speech and RTVI."""

import asyncio
import io
import json
import time
import wave
from uuid import uuid4

import httpx
import numpy as np
import websockets
from pipecat.serializers.protobuf import frame_protos


async def synthesize(http, text, voice):
    result = await http.post("/blue-tts", json={"voice": voice, "text": text, "model": "BlueTTS V3"})
    result.raise_for_status()
    with wave.open(io.BytesIO(result.content)) as wav:
        samples = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2")
        pcm = np.interp(np.arange(0, len(samples), wav.getframerate() / 16000), np.arange(len(samples)), samples)
        assert len(pcm) and np.max(np.abs(pcm)) > 100
        return pcm.astype("<i2").tobytes()


async def check(http, ws):
    session = str(uuid4())

    async def message(kind, data):
        frame = frame_protos.Frame()
        frame.message.data = json.dumps(dict(label="rtvi-ai", id=str(uuid4()), type=kind, data=data))
        await ws.send(frame.SerializeToString())

    async def command(name, **extra):
        await message("client-message", {"t": "continuous-voice", "d": dict(command=name, voice=session, **extra)})

    async def receive():
        while True:
            proto = frame_protos.Frame.FromString(await asyncio.wait_for(ws.recv(), 20))
            if not proto.message.data:
                continue
            payload = json.loads(proto.message.data)
            if payload["type"] == "bot-ready":
                return {"event": "bot-ready"}
            if payload["type"] == "server-message":
                event = payload["data"]
                if event.get("voice") == session:
                    print(event["event"], event["turn"], event.get("text", "")[:80], flush=True)
                    assert event["event"] != "error", event
                    return event

    async def feed(pcm):
        start = time.monotonic()
        for offset in range(0, len(pcm), 1024):
            frame = frame_protos.Frame()
            frame.audio.audio = pcm[offset:offset + 1024].ljust(1024, b"\0")
            frame.audio.sample_rate = 16000
            frame.audio.num_channels = 1
            await ws.send(frame.SerializeToString())
            await asyncio.sleep(max(0, start + (offset + 1024) / 32000 - time.monotonic()))

    await message("client-ready", {"version": "1.0.0", "about": {"library": "local-check", "library_version": "1"}})
    assert (await receive())["event"] == "bot-ready"
    await command("start", backend="zipformer")
    assert (await receive())["event"] == "ready"
    speech = await synthesize(http, "שלום, מה שלומך היום?", "noa")
    samples = np.frombuffer(speech, dtype="<i2")
    voiced = np.flatnonzero(abs(samples) > 450)
    speech = samples[voiced[0]:voiced[-1] + 1].tobytes()
    noise = np.random.default_rng(42).normal(0, 90, 16000).astype("<i2").tobytes()
    await feed(noise)
    previous = None
    for index in range(3):
        pcm = speech
        if index == 0:
            middle = len(pcm) // 4 * 2
            pcm = pcm[:middle] + bytes(16000) + pcm[middle:]
        started = time.monotonic()
        sending = asyncio.create_task(feed(pcm + bytes(64000)))
        while True:
            event = await receive()
            if event["event"] == "speech":
                break
            assert previous and event["turn"] == previous["turn"]
        print("Speech detection seconds", round(time.monotonic() - started, 3), flush=True)
        if previous:
            await command("heard", turn=previous["turn"], text=previous["text"].split(" ")[0])
        question = await receive()
        assert question["event"] == "question" and question["turn"] == index + 1
        phrase = await receive()
        assert phrase["event"] == "phrase" and phrase["turn"] == question["turn"]
        previous = phrase
        await synthesize(http, phrase["text"], "michael")
        print("End to first WAV seconds", round(time.monotonic() - started - len(pcm) / 32000, 3), flush=True)
        await sending
    await command("heard", turn=previous["turn"], text=previous["text"])
    await command("stop")


async def main():
    async with httpx.AsyncClient(base_url="http://127.0.0.1:5173", trust_env=False, timeout=60) as http:
        voices = (await http.get("/blue-tts/health")).json()["voices"]
        assert len(voices) == 15
        print("Voices", voices, flush=True)
        async with websockets.connect("ws://127.0.0.1:5173/ws-client", proxy=None) as ws:
            await check(http, ws)


if __name__ == "__main__":
    asyncio.run(main())
