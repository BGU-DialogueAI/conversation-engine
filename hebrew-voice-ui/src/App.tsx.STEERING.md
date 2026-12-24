# App.tsx steering

- Keep the native voice select in single-line mode and inherit the model selector's RTL direction.

- Keep exam snapshots and evaluation sources independent of Tutor. Verify changing tabs releases tutor audio and preserves lesson text.
- Stop on departure from the two conversation screens, disconnect or reset. Use the live health catalog and keep voice-specific cache entries. Keep the first-audio estimate separate from aggregate stage times.
- Combine the manual timing state with voiceActivity for the Development stage timers. Clear voiceActivity when continuous listening ends.
- In continuous mode, use firstAudio for the response summary and average. Keep the stage timers available for diagnostics.
- Forward Pipecat server messages to the tutor handler; each ContinuousVoice instance must reject messages for other voice IDs. Keep tutor and conversation sessions exclusive through tab navigation.
