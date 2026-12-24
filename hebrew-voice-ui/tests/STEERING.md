# tests steering

- Run node --test tests/exam*.mjs tests/tutor.test.mjs from hebrew-voice-ui. Keep fixtures synthetic and model calls mocked.
- Include the two-turn tutor regression in mocked runs.
- Run tutor-live.mjs explicitly on the university host when authorized. It performs real inference and is excluded from mocked test discovery.
- Run node --test --test-isolation=none tests/*.test.mjs. Simulated playback cannot establish acoustic performance.

## File guides

- [exam-agent.test.mjs](exam-agent.test.mjs) · [Requirements](exam-agent.test.mjs.REQUIREMENTS.md) · [Steering](exam-agent.test.mjs.STEERING.md)
- [exam-evaluator.test.mjs](exam-evaluator.test.mjs) · [Requirements](exam-evaluator.test.mjs.REQUIREMENTS.md) · [Steering](exam-evaluator.test.mjs.STEERING.md)
- [exam-planner.test.mjs](exam-planner.test.mjs) · [Requirements](exam-planner.test.mjs.REQUIREMENTS.md) · [Steering](exam-planner.test.mjs.STEERING.md)
- [tutor.test.mjs](tutor.test.mjs) · [Requirements](tutor.test.mjs.REQUIREMENTS.md) · [Steering](tutor.test.mjs.STEERING.md)
- [tutor-live.mjs](tutor-live.mjs) · [Requirements](tutor-live.mjs.REQUIREMENTS.md) · [Steering](tutor-live.mjs.STEERING.md)
- [continuous.test.mjs](continuous.test.mjs) · [Requirements](continuous.test.mjs.REQUIREMENTS.md) · [Steering](continuous.test.mjs.STEERING.md)
