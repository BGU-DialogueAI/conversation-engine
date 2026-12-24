# voice_turns.py requirements

- Detect speech with Silero, distinguish likely Hebrew hesitation from turn completion, stream phrases and preserve acknowledged playback history.
- Emit an activity event when transcription starts during a pause.
- In tutor mode, send the completed transcript without invoking the conversation LLM or changing its context. Preserve the existing conversation mode behavior.
