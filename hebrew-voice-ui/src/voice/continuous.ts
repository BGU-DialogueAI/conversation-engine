import type { PipecatClient } from "@pipecat-ai/client-js";
import type { WebSocketTransport } from "@pipecat-ai/websocket-transport";
import micUrl from "./mic.worklet.js?url";

type Settings = { backend: string; model: string; voice: string; mode?: "tutor" };
type Callbacks = {
  status: (status: string) => void;
  activity: (stage: "stt" | "llm" | "tts", active: boolean) => void;
  question: (text: string, seconds: number, responseStartedAt: number) => void;
  answer: (text: string) => void;
  timing: (stage: "llm" | "tts" | "firstAudio", seconds: number) => void;
  error: (message: string) => void;
  interrupted?: (heard: string | null) => void;
};

type VoiceEvent = {
  voice: string; event: string; turn: number; text: string; message: string;
  stt: number; silence: number; llm: number;
};

type Reply = {
  turn: number;
  heard: string;
  pending: string[];
  done: boolean;
  request?: { id: string; controller: AbortController; base: string };
  playing?: { node: AudioBufferSourceNode; text: string; start: number; duration: number };
  ready?: { text: string; buffer: AudioBuffer };
  started: number;
  synthesis: number;
  synthesisActive?: boolean;
};

export function heardPrefix(text: string, fraction: number) {
  if (fraction >= 1) return text;
  const limit = Math.floor(text.length * Math.max(0, fraction));
  return text.slice(0, limit + 1).replace(/\S*$/, "").trimEnd();
}

export class ContinuousVoice {
  private id = crypto.randomUUID();
  private audio = new AudioContext({ sampleRate: 16000, latencyHint: "interactive" });
  private stream?: MediaStream;
  private mic?: AudioWorkletNode;
  private reply?: Reply;
  private closed = false;
  private timeout?: number;
  private currentTurn = 0;
  private responseStartedAt = 0;
  private client: PipecatClient;
  private settings: Settings;
  private callbacks: Callbacks;

  constructor(client: PipecatClient, settings: Settings, callbacks: Callbacks) {
    this.client = client;
    this.settings = settings;
    this.callbacks = callbacks;
  }

  private control(command: string, fields = {}) {
    if (this.client.transport.state !== "ready") return;
    this.client.sendClientMessage("continuous-voice", { command, voice: this.id, ...fields });
  }

  async start() {
    await this.audio.resume();
    if (this.closed) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false },
    });
    if (this.closed) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    this.stream = stream;
    stream.getAudioTracks()[0].onended = () => this.callbacks.error("המיקרופון נותק.");
    await this.audio.audioWorklet.addModule(micUrl);
    if (this.closed) return;
    this.mic = new AudioWorkletNode(this.audio, "conversation-mic", { numberOfInputs: 2 });
    this.mic.onprocessorerror = () => this.callbacks.error("עיבוד השמע נעצר. הפעילו שוב את ההאזנה.");
    this.control("start", { backend: this.settings.backend, mode: this.settings.mode });
    this.timeout = window.setTimeout(() => this.callbacks.error("שרת השיחה לא אישר האזנה רציפה. בדקו את גרסת השרת."), 6000);
  }

  receive(event: VoiceEvent) {
    if (this.closed || event?.voice !== this.id) return;
    if (event.event === "ready" && this.mic && this.stream) {
      clearTimeout(this.timeout);
      const transport = this.client.transport as WebSocketTransport;
      this.mic.port.onmessage = ({ data }) => {
        if (!this.closed && transport.state === "ready") transport.handleUserAudioStream(data);
      };
      this.audio.createMediaStreamSource(this.stream).connect(this.mic);
      this.mic.connect(this.audio.destination);
      this.callbacks.status("בהאזנה");
    } else if (event.event === "speech") {
      const heard = this.interrupt();
      this.callbacks.interrupted?.(heard);
      this.callbacks.activity("stt", false);
      this.callbacks.status("מקשיב לדיבור…");
    } else if (event.event === "transcribing") {
      this.callbacks.activity("stt", true);
      this.callbacks.status("מתמלל…");
    } else if (event.event === "idle") {
      this.callbacks.activity("stt", false);
      this.callbacks.status("בהאזנה");
    } else if (event.event === "error") {
      this.interrupt();
      this.callbacks.activity("stt", false);
      this.callbacks.activity("llm", false);
      this.callbacks.status(event.message);
    } else if (event.event === "question") {
      this.currentTurn = event.turn;
      this.callbacks.activity("stt", false);
      const responseStartedAt = performance.now() - event.silence * 1000;
      this.responseStartedAt = responseStartedAt;
      this.callbacks.question(event.text, event.stt, responseStartedAt);
      this.callbacks.activity("llm", true);
      this.callbacks.status("מכין תשובה…");
      this.reply = { turn: event.turn, heard: "", pending: [], done: false, synthesis: 0,
        started: responseStartedAt };
    } else if (this.reply && event.turn === this.reply.turn) {
      if (event.event === "phrase") this.reply.pending.push(event.text);
      if (event.event === "done") {
        this.reply.done = true;
        this.callbacks.timing("llm", event.llm);
        this.callbacks.activity("llm", false);
      }
      this.pump(this.reply);
    }
  }

  speak(text: string) {
    if (this.closed || this.settings.mode !== "tutor" || !this.mic) return;
    this.reply = { turn: this.currentTurn, heard: "", pending: [], done: true,
      synthesis: 0, started: this.responseStartedAt };
    const phrases = text.match(/[^.!?…,:;\n]+[.!?…,:;\n]?/g) ?? [text];
    this.reply.pending.push(...phrases.filter(phrase => phrase.trim()));
    this.pump(this.reply);
  }

  cancelReply() {
    this.interrupt();
    if (!this.closed) this.callbacks.status("בהאזנה");
  }

  // Keep at most one synthesized phrase ahead of the currently playing phrase.
  private pump(reply: Reply) {
    if (reply !== this.reply) return;
    if (!reply.playing && reply.ready && this.mic) {
      const { text, buffer } = reply.ready;
      reply.ready = undefined;
      const node = this.audio.createBufferSource();
      node.buffer = buffer;
      node.connect(this.audio.destination);
      node.connect(this.mic, 0, 1);
      reply.playing = { node, text, start: this.audio.currentTime, duration: buffer.duration };
      node.onended = () => {
        if (this.reply !== reply) return;
        reply.heard += text;
        reply.playing = undefined;
        node.disconnect();
        this.pump(reply);
      };
      node.start();
      if (!reply.heard) this.callbacks.timing("firstAudio", (performance.now() - reply.started) / 1000);
      this.callbacks.status("משמיע · אפשר לקטוע בדיבור");
      this.callbacks.answer(reply.heard + text);
    }
    if (reply.request || reply.ready) return;
    const next = reply.pending.shift();
    if (next) void this.synthesize(reply, next);
    else if (reply.done && !reply.playing) {
      this.interrupt();
      this.callbacks.status("בהאזנה");
    }
  }

  private async synthesize(reply: Reply, text: string) {
    const { model, voice } = this.settings;
    const base = model === "BlueTTS V3" ? "/blue-tts" : "/tts";
    const controller = new AbortController();
    const id = crypto.randomUUID();
    reply.request = { controller, id, base };
    if (!reply.synthesisActive) {
      reply.synthesisActive = true;
      this.callbacks.activity("tts", true);
    }
    const start = performance.now();
    try {
      const response = await fetch(base, {
        method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model, text, voice: model === "BlueTTS V3" ? voice : undefined, request_id: id }),
      });
      if (!response.ok) throw new Error("TTS");
      const buffer = await this.audio.decodeAudioData(await response.arrayBuffer());
      if (this.reply !== reply) return;
      reply.synthesis += (performance.now() - start) / 1000;
      reply.request = undefined;
      reply.ready = { text, buffer };
      this.pump(reply);
    } catch {
      if (this.reply === reply) {
        this.interrupt();
        this.callbacks.status("ההשמעה נכשלה. אפשר לדבר שוב.");
      }
    }
  }

  interrupt() {
    const reply = this.reply;
    if (!reply) return null;
    this.reply = undefined;
    const { playing, request } = reply;
    if (playing) {
      playing.node.onended = null;
      playing.node.stop();
      playing.node.disconnect();
      const elapsed = this.audio.currentTime - playing.start - (this.audio.outputLatency || 0);
      reply.heard += heardPrefix(playing.text, elapsed / playing.duration);
    }
    if (request) {
      request.controller.abort();
      void fetch(request.base + "/cancel", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_id: request.id }),
      }).catch(() => undefined);
    }
    this.callbacks.answer(reply.heard);
    this.callbacks.timing("tts", reply.synthesis);
    this.callbacks.activity("llm", false);
    this.callbacks.activity("tts", false);
    this.control("heard", { turn: reply.turn, text: reply.heard });
    return reply.heard;
  }

  stop() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timeout);
    this.stream?.getTracks().forEach(track => track.stop());
    this.mic?.disconnect();
    this.mic?.port.close();
    this.interrupt();
    void this.audio.close();
    this.control("stop");
  }
}
