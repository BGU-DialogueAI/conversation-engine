# Tutor.tsx steering

- App keeps Tutor mounted. Dialogue unmounts when hidden to release audio. Check reset during both model stages, late transcription and draft preservation on failure.
- Reuse PdfUploadInspector with append and replace semantics. The lesson key resets upload state. Lock material during generation and after the first successful reply. Pass only teacher text to speech playback.
- beforeVoice holds the original draft until discard or success. Dialogue tracks completed turns to avoid replay on tab return. Use separate React keys for setup and dialogue. Check empty diagnostic sections and HTTP errors.
- Continuous mode reuses Pipecat VoiceTurns for STT and browser ContinuousVoice for playback. teach still runs diagnostician then teacher; only a successful turn enters lesson history. Update the teacher text to the audible prefix after interruption before the next diagnosis. Remount Dialogue when switching manual and continuous modes to release manual audio and microphone resources. Do not abort a manual model request merely because the tutor tab is hidden.
