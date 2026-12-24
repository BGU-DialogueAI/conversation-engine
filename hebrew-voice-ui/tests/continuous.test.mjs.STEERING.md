# continuous.test.mjs steering

- Use deterministic worklet inputs and simulated playback time. Verify late phrases and pending synthesis cannot restart cancelled playback.
- Tutor tests should simulate a server transcript followed by an externally supplied teacher reply, then interrupt playback and inspect the heard prefix.
