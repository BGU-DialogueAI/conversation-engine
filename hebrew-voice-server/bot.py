from openai import AsyncOpenAI
from voice_turns import VoiceTurns
import httpx
import asyncio
import sys
from pathlib import Path
from pipecat.frames.frames import (
    BotSpeakingFrame, InputAudioRawFrame, InterimTranscriptionFrame,
    LLMUpdateSettingsFrame, TranscriptionFrame, UserSpeakingFrame, UserStartedSpeakingFrame,
)
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.worker import PipelineWorker
from pipecat.runner.types import RunnerArguments
from pipecat.serializers.protobuf import ProtobufFrameSerializer
from pipecat.transports.websocket.fastapi import (
    FastAPIWebsocketTransport,
    FastAPIWebsocketParams,
)
from pipecat.workers.runner import WorkerRunner
from pipecat.services.ollama.llm import OLLamaLLMService

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from benchmarks.engine import discover_llm_models
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import (
    LLMContextAggregatorPair,
)


class LocalOllamaService(OLLamaLLMService):
    def create_client(self, base_url=None, **kwargs):
        return AsyncOpenAI(
            api_key="ollama",
            base_url=base_url,
            timeout=30,
            max_retries=0,
            http_client=httpx.AsyncClient(trust_env=False),
        )

    def build_chat_completion_params(self, params_from_context):
        params = super().build_chat_completion_params(params_from_context)
        return {
            "model": params["model"],
            "messages": params["messages"],
            "stream": True,
            **({"reasoning_effort": "none"} if params["model"].startswith("qwen3.5") else {}),
            "max_tokens": 150,
            "temperature": 0.2,
        }


async def bot(runner_args: RunnerArguments):
    transport = FastAPIWebsocketTransport(
        websocket=runner_args.websocket,
        params=FastAPIWebsocketParams(
            audio_in_enabled=True,
            audio_in_sample_rate=16000,
            audio_out_enabled=True,
            add_wav_header=False,
            serializer=ProtobufFrameSerializer(),
        ),
    )

    llm = LocalOllamaService(
        model="dictalm-he-chat",
        base_url="http://127.0.0.1:7863/benchmark/ollama/v1",
    )

    context = LLMContext([
        {
            "role": "system",
            "content": (
                "אתה עוזר שיחה ידידותי. ענה בעברית באופן טבעי, ברור וקצר. "
                "הודעות המשתמש הן דברי האדם שמדבר איתך; הודעות העוזר הן דבריך שלך. "
                "זכור פרטים שהמשתמש מסר על עצמו, והשב עליהם מנקודת מבטו. "
                "אל תייחס לעצמך את שמו או את פרטיו של המשתמש ואל תמציא פרטים."
            )
        }
    ])

    aggregator = LLMContextAggregatorPair(context)

    voice = VoiceTurns(llm, context)
    pipeline = Pipeline([
        transport.input(),
        voice,
        aggregator.user(),
        llm,
        transport.output(),
        aggregator.assistant(),
    ])

    # Continuous PCM bypasses the text aggregator until a turn is complete.
    worker = PipelineWorker(pipeline, idle_timeout_frames=(
        BotSpeakingFrame, InterimTranscriptionFrame, TranscriptionFrame,
        UserSpeakingFrame, UserStartedSpeakingFrame, InputAudioRawFrame,
    ))

    @worker.rtvi.event_handler("on_client_message")
    async def on_client_message(rtvi, message):
        if message.type == "continuous-voice" and isinstance(message.data, dict):
            await voice.control(rtvi, message.data)
        elif message.type == "stop-current-operation":
            await rtvi.interrupt_bot()
        elif message.type == "set-llm-model":
            model = message.data.get("model") if isinstance(message.data, dict) else None
            if isinstance(model, str) and model in await asyncio.to_thread(discover_llm_models):
                await worker.queue_frame(LLMUpdateSettingsFrame(
                    delta=llm.Settings(model=model), service=llm
                ))

    runner = WorkerRunner(
        handle_sigint=runner_args.handle_sigint
    )
    await runner.add_workers(worker)

    @transport.event_handler("on_client_disconnected")
    async def on_client_disconnected(transport, client):
        await runner.cancel()

    await runner.run()


if __name__ == "__main__":
    from pipecat.runner.run import main
    main()
