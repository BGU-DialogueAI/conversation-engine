
## WebSocket Connection
- In the current configuration, enableMic must be true
  for the Pipecat WebSocket handshake to complete.
- Disabling it previously caused the client to remain
  in the connecting state.
- Known limitation: microphone initialization is currently
  required even for text-only conversations.
