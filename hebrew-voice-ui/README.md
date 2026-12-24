# Hebrew Voice UI

React, TypeScript and Vite interface for the local Hebrew conversation engine.

The active screen in `src/App.tsx` supports a Pipecat WebSocket connection, typed Hebrew input, push-to-talk recording, streamed assistant text and per-stage timings. At the start of a conversation, the user can select Zipformer2 66M or Whisper large-v3-turbo for recorded speech. The selector shows local benchmarks, model tradeoffs, hover details and the latest measured request time. The architecture panel checks service availability every 15 seconds and updates active timers every 200 ms. Speech playback is available on demand. In Development, choose the active TTS model for reply playback, or select TTS in the model comparison section to listen to the same text through each model individually. BlueTTS V3 is the initial GUI selection. In Automated Conversation, BlueTTS V3 is preselected when available; other TTS models remain selectable for benchmarks. See the [service manager guide](../scripts/manage.md) for MMS-TTS setup.

## Local development

```bash
npm ci
npm run dev
npm run build
```

Vite proxies `/ws-client` to `ws://127.0.0.1:7860` and `/stt` to `http://127.0.0.1:7862`. It proxies `/tts` to the local TTS service and `/benchmark` to the benchmark API. It also checks Pipecat `/status` and Ollama model availability. Start Pipecat, Ollama and the STT service separately. For STT, run `./.venv/bin/python stt_service.py` from `hebrew-voice-stt/`. Open the GUI through localhost or HTTPS to grant microphone access.

## Specification

- [Requirements](../.kiro/specs/hebrew-voice-gui/requirements.md)
- [Design](../.kiro/specs/hebrew-voice-gui/design.md)
- [Tasks and end-to-end gaps](../.kiro/specs/hebrew-voice-gui/tasks.md)

## UI component library

The project includes shadcn/ui components under `src/components/ui`.

## Adding components

To add components to your app, run the following command:

```bash
npx shadcn@latest add button
```

This will place the ui components in the `src/components` directory.

## Using components

To use the components in your app, import them as follows:

```tsx
import { Button } from "@/components/ui/button"
```
