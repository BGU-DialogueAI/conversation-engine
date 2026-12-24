# useExamSpeech.ts steering

- Shared by ExamAgent and Tutor. Test late callbacks, permission denial, backend switching and unmount. Keep service request IDs paired with cancellation.
- Split synthesis at word boundaries and play chunks sequentially. Cancel on tab exit and ignore stale callbacks. Check manual replay after browser autoplay rejection.
- Read BlueVoice at the hook and retain the chosen style for the duration of one request chain. Verify playback in both ExamAgent and Tutor.
