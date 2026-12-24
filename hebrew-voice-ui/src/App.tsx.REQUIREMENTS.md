# App.tsx requirements

- Provide navigation, shared speech settings and separate exam and tutor sessions. Route server voice events to the active continuous session by session identifier.
- Offer opt-in continuous listening, retain manual controls and display response onset timing. Show the selected BlueTTS voice in a single-line dropdown matching the model selector.
- Show a running timer and active status for transcription, LLM generation and speech playback during continuous listening.
- Show response latency from the end of user speech until the first audible reply and freeze its current value when playback starts.
