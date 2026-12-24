# continuous.ts steering

- Use Pipecat Protobuf input at 16 kHz and RTVI control messages. Keep one decoded phrase ahead. Test stale events, session shutdown, cancellation and playback clock estimates. Audio duration gives approximate word boundaries.
- Keep activity callbacks paired across normal completion, interruption and errors so the Development timers clear.
- Pass the same response start timestamp to the UI and the firstAudio measurement so the running and final values agree.
- In tutor mode, the server sends the transcript without its conversation LLM reply. The tutor calls speak after diagnosis and teacher generation. Keep turn IDs scoped to the active voice session and clear failed replies before listening again.
