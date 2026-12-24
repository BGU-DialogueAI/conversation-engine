# voice_turns.py steering

- The `mode` control field selects tutor transcript delivery or the existing conversation LLM path. Tutor history and diagnosis live in the UI lesson, so do not add tutor messages to Pipecat conversation context.

- Frame size is 32 ms. Start speculative STT after 288 ms of quiet and wait 0.8 or 1.75 seconds for completion. Cancel speculative work on resumed speech. Check session and turn identifiers before committing a generated prefix. The safety limit is 90 seconds per turn.
- Emit transcribing when speculative STT begins. The client clears the indicator on resumed speech, idle, question or error.
