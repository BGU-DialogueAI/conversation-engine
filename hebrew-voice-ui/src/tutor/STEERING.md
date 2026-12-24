# tutor steering

- Trace Tutor → teach → parseDiagnosis → teacher → updateClaims. Use the adjacent per-file guides.
- Run node --test tests/tutor.test.mjs from hebrew-voice-ui. Verify both local runners, Hebrew interaction and audio on the host.
- Check multi-file import before the first message and inspect two different turns. New lesson and reload clear all diagnostic history.
- Check typed and spoken turns through Vite. Confirm the diagnostic runner on port 11435 with scripts/manage.sh start-diagnostician before live testing.
- In continuous mode, confirm that server transcription reaches teach, a full diagnosis remains visible, the teacher speaks through the shared playback path and interrupted history contains only heard text. Check that a failed diagnosis returns to listening with an explicit error.

## File guides

- [Tutor.tsx](Tutor.tsx) · [Requirements](Tutor.tsx.REQUIREMENTS.md) · [Steering](Tutor.tsx.STEERING.md)
- [diagnosis.ts](diagnosis.ts) · [Requirements](diagnosis.ts.REQUIREMENTS.md) · [Steering](diagnosis.ts.STEERING.md)
- [lesson.ts](lesson.ts) · [Requirements](lesson.ts.REQUIREMENTS.md) · [Steering](lesson.ts.STEERING.md)
- [prompts.ts](prompts.ts) · [Requirements](prompts.ts.REQUIREMENTS.md) · [Steering](prompts.ts.STEERING.md)
