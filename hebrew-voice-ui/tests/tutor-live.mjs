// Run explicitly on the project host with both local models and speech services ready.
import assert from "node:assert/strict";
import { teach } from "../src/tutor/lesson.ts";

const localFetch = globalThis.fetch;
const base = "http://127.0.0.1:5173";
const requests = [];
globalThis.fetch = async (path, options) => {
  assert.ok(["/benchmark/ollama/api/generate", "/diagnostician/api/generate", "/ollama/api/generate", "/blue-tts", "/stt"].includes(path));
  const start = Date.now();
  const result = await localFetch(base + path, { ...options, redirect: "error" });
  console.log(path, result.status, Date.now() - start, "ms");
  if (path.endsWith("/generate") && result.ok) {
    requests.push(JSON.parse(JSON.parse(options.body).prompt));
    if (JSON.parse(options.body).format) {
      const output = await result.clone().json();
      console.log("Diagnostic tokens", output.prompt_eval_count, output.eval_count);
      assert.ok(output.response);
    }
  }
  return result;
};

async function audio(text) {
  const result = await fetch("/blue-tts", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, model: "BlueTTS V3", request_id: crypto.randomUUID() }),
  });
  assert.ok(result.ok);
  const bytes = Buffer.from(await result.arrayBuffer());
  assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
  assert.ok(bytes.length > 44);
  return bytes;
}

let lesson = { turns: [], claims: [] };
async function submit(text) {
  requests.length = 0;
  const next = await teach(lesson, "הבנת תור", "בתור, הראשון שנכנס הוא הראשון שיוצא.", text, AbortSignal.timeout(180000));
  assert.equal(requests[0].conversation.length, lesson.turns.length);
  assert.equal(requests[0].learner_message, text);
  const turn = next.turns.at(-1);
  assert.deepEqual(requests.at(-1).diagnosis, turn.diagnosis);
  console.log("Teacher reply length", turn.teacher.length);
  await audio(turn.teacher);
  lesson = next;
}

if (process.argv[2] !== "voice") {
  await submit("מהו תור?");
  await submit("אפשר דוגמה קצרה?");
}
if (process.argv[2] !== "text") {
  for (const sample of ["איך עובד תור?", "תני לי דוגמה בבקשה"]) {
    const sound = await audio(sample);
    const response = await fetch("/stt", {
      method: "POST", headers: { "Content-Type": "audio/wav", "X-STT-Backend": "zipformer" }, body: sound,
    });
    assert.ok(response.ok);
    const draft = (await response.json()).text.trim();
    assert.ok(draft);
    console.log("Synthetic draft length", draft.length);
    await submit(draft + " בקצרה.");
  }
}
console.log("Completed turns", lesson.turns.length);
