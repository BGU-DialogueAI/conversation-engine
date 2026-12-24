import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

test("delayed playback echo is suppressed while independent microphone input passes", () => {
  let Worklet;
  const frames = [];
  const source = readFileSync(new URL("../src/voice/mic.worklet.js", import.meta.url), "utf8");
  vm.runInNewContext(source, {
    AudioWorkletProcessor: class {
      port = { postMessage: data => frames.push(new Int16Array(data)) };
    },
    registerProcessor: (_, constructor) => { Worklet = constructor; },
  });
  const mic = new Worklet();
  const playback = Float32Array.from({ length: 512 }, (_, i) => Math.sin(i * i * 0.01) / 4);
  mic.process([[new Float32Array(512)], [playback]]);
  mic.process([[playback.map(x => x * 0.4)], []]);
  assert.ok(frames[1].every(value => value === 0));
  mic.process([[playback.map((_, i) => Math.sin(i * 0.2))], []]);
  assert.ok(frames[2].some(value => value !== 0));
});

test("repeat interruptions discard pending speech and acknowledge only the heard prefix", async () => {
  const source = readFileSync(new URL("../src/voice/continuous.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS,
  } }).outputText;
  const commands = [];
  const answers = [];
  const activity = [];
  const players = [];
  const requests = [];
  const env = {
    exports: {}, require: () => ({}), crypto, AbortController, performance, clearTimeout,
    AudioContext: class {
      currentTime = 0;
      destination = {};
      decodeAudioData() { return { duration: 4 }; }
      close() {}
      createBufferSource() {
        const node = { connect() {}, disconnect() {}, start() {}, stop() { this.stopped = true; } };
        players.push(node);
        return node;
      }
    },
    fetch: async (path, options) => {
      requests.push({ path, options });
      return new Response("wav");
    },
  };
  vm.runInNewContext(js, env);
  const client = { transport: { state: "ready" }, sendClientMessage: (_, data) => commands.push(data) };
  const voice = new env.exports.ContinuousVoice(client, { model: "BlueTTS V3", voice: "maya" }, {
    question() {}, status() {}, activity: (stage, active) => activity.push([stage, active]),
    timing() {}, answer: value => answers.push(value),
  });
  voice.mic = { disconnect() {}, port: { close() {} } };
  for (let turn = 1; turn <= 3; turn++) {
    const send = (event, text) => voice.receive({ event, turn, voice: voice.id, text, silence: 0.8 });
    send("question", "שאלה");
    send("phrase", "אחת שתיים שלוש ארבע");
    await new Promise(resolve => setImmediate(resolve));
    send("phrase", "מקטע עתידי");
    voice.audio.currentTime += 2;
    send("speech");
    send("phrase", "פלט מאוחר");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(players.length, turn);
    assert.ok(players.at(-1).stopped);
    assert.equal(answers.at(-1), "אחת שתיים");
    assert.equal(commands.at(-1).text, answers.at(-1));
    assert.equal(requests.at(-1).path, "/blue-tts/cancel");
  }
  assert.equal(JSON.parse(requests[0].options.body).voice, "maya");
  assert.equal(activity.filter(([stage, active]) => stage === "llm" && active).length, 3);
  assert.equal(activity.filter(([stage, active]) => stage === "tts" && active).length, 3);
  assert.equal(activity.filter(([stage, active]) => stage === "tts" && !active).length, 3);
  voice.stop();
});

test("tutor speech uses the shared playback path and keeps the user turn response clock", async () => {
  const source = readFileSync(new URL("../src/voice/continuous.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.CommonJS,
  } }).outputText;
  const answers = [];
  const timings = [];
  const interruptions = [];
  const requests = [];
  const env = {
    exports: {}, require: () => ({}), crypto, AbortController, performance, clearTimeout,
    AudioContext: class {
      currentTime = 0;
      outputLatency = 0;
      destination = {};
      decodeAudioData() { return { duration: 4 }; }
      close() {}
      createBufferSource() { return { connect() {}, disconnect() {}, start() {}, stop() {} }; }
    },
    fetch: async (path, options) => {
      requests.push({ path, options });
      return new Response("wav");
    },
  };
  vm.runInNewContext(js, env);
  const client = { transport: { state: "ready" }, sendClientMessage() {} };
  const voice = new env.exports.ContinuousVoice(client,
    { model: "BlueTTS V3", voice: "michael", mode: "tutor" }, {
      question() {}, status() {}, activity() {}, error() {},
      answer: value => answers.push(value),
      timing: (stage, seconds) => timings.push([stage, seconds]),
      interrupted: value => interruptions.push(value),
    });
  voice.mic = { disconnect() {}, port: { close() {} } };
  voice.receive({ event: "question", turn: 1, voice: voice.id, text: "שאלה", silence: 0.8, stt: 0.1 });
  assert.equal(voice.reply.pending.length, 0);
  voice.speak("הסבר ראשון. הסבר שני.");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests[0].path, "/blue-tts");
  assert.equal(JSON.parse(requests[0].options.body).voice, "michael");
  assert.ok(timings.some(([stage, seconds]) => stage === "firstAudio" && seconds >= 0.8));
  voice.audio.currentTime = 2;
  voice.receive({ event: "speech", turn: 1, voice: voice.id });
  assert.equal(answers.at(-1), "הסבר");
  assert.equal(interruptions.at(-1), "הסבר");
  voice.stop();
});
