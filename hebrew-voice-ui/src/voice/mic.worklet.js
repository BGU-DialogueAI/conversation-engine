// The second input is the actual playback signal, never sent to the server.
// Reject highly correlated residual echo after browser acoustic cancellation.
class ConversationMic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(512);
    this.offset = 0;
    this.reference = new Float32Array(512 * 11);
  }

  matchesPlayback() {
    if (!this.reference.some(value => value !== 0)) return false;
    let power = 0;
    for (let i = 0; i < 512; i += 8) power += this.frame[i] ** 2;
    if (!power) return false;
    for (let lag = 0; lag <= 5120; lag++) {
      let dot = 0;
      let energy = 0;
      for (let i = 0; i < 512; i += 8) {
        const sample = this.reference[5120 - lag + i];
        dot += this.frame[i] * sample;
        energy += sample * sample;
      }
      if (dot * dot > 0.49 * power * energy) return true;
    }
    return false;
  }

  process(inputs) {
    const mic = inputs[0][0];
    const playback = inputs[1][0];
    if (!mic) return true;
    for (let i = 0; i < mic.length; i++) {
      this.reference[5120 + this.offset] = playback?.[i] ?? 0;
      this.frame[this.offset++] = Math.round(Math.max(-1, Math.min(1, mic[i])) * 32767);
      if (this.offset === 512) {
        if (this.matchesPlayback()) this.frame.fill(0);
        this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
        this.frame = new Int16Array(512);
        this.reference.copyWithin(0, 512);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor("conversation-mic", ConversationMic);
