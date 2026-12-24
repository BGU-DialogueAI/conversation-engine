# continuous.ts requirements

- Capture mono PCM, start playback on the first phrase and cancel active and queued work on speech. Commit only the estimated audible prefix.
- Report stage activity as transcription, generation and playback begin and end.
- Measure the response from the end of the learner's speech to the start of the first audio phrase.
- Support tutor mode on the same microphone, VAD, echo and playback path. Accept an externally generated teacher reply, preserve the turn response clock and report interrupted audible text.
