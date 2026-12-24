import assert from "node:assert/strict";
import test from "node:test";
import { teach } from "../src/tutor/lesson.ts";
import { updateClaims } from "../src/tutor/diagnosis.ts";

const lesson = { turns: [], claims: [] };
const message = "הראשון יוצא ראשון";
const claim = {
  concept: "Queue", claim: "זיהוי סדר ההוצאה", status: "demonstrated",
  evidence_quotes: [message], replaces_claim: null,
};
const diagnosis = {
  understanding: "correct_for_this_case",
  observations: [{ quote: message, finding: claim.claim }],
  hypotheses: [], missing_information: [],
  next_action: {
    type: "CONFIRM", target: "Queue", instruction: "אשרי את סדר ההוצאה",
    suggested_question: null, answer_disclosure: "none",
  },
  state_updates: [claim],
};

function mockModels(t, result, reply) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    const response = calls.length === 1 ? JSON.stringify(result) : reply;
    return response ? Response.json({ response }) : new Response(null, { status: 503 });
  });
  return calls;
}

test("separate prompts on the managed service exchange a validated diagnosis and commit one turn", async t => {
  const calls = mockModels(t, diagnosis, "נכון, זה סדר ההוצאה בתור.");
  const result = await teach(lesson, "", "", message, new AbortController().signal);
  assert.deepEqual(calls.map(call => call.url), ["/benchmark/ollama/api/generate", "/benchmark/ollama/api/generate"]);
  assert.notEqual(calls[0].body.system, calls[1].body.system);
  assert.deepEqual(JSON.parse(calls[1].body.prompt).diagnosis, diagnosis);
  assert.equal(result.turns.length, 1);
  assert.deepEqual(result.claims, [claim]);
  assert.deepEqual(updateClaims(result.claims, [{ ...claim, claim: "updated", replaces_claim: claim.claim }])
    .map(item => item.claim), ["updated"]);
});

test("invented evidence blocks teacher generation", async t => {
  const calls = mockModels(t, diagnosis);
  await assert.rejects(teach(lesson, "", "", "אחרון", new AbortController().signal), /ציטוט/);
  assert.equal(calls.length, 1);
});

test("invalid diagnosis cannot reach teacher", async t => {
  const calls = mockModels(t, { ...diagnosis, understanding: "unknown" });
  await assert.rejects(teach(lesson, "", "", message, new AbortController().signal), /מבנה/);
  assert.equal(calls.length, 1);
});

test("teacher failure and internal output leave the lesson untouched", async t => {
  for (const reply of [null, JSON.stringify(diagnosis)]) {
    mockModels(t, diagnosis, reply);
    await assert.rejects(teach(lesson, "", "", message, new AbortController().signal));
    assert.deepEqual(lesson, { turns: [], claims: [] });
    t.mock.restoreAll();
  }
});

test("cancellation during diagnosis prevents the teacher call", async t => {
  const calls = mockModels(t, diagnosis);
  const controller = new AbortController();
  const pending = teach(lesson, "", "", message, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(calls.length, 1);
});

test("each turn retains its full diagnosis while later history contains only dialogue", async t => {
  const material = "=== עמוד 1 ===\nתור";
  const signal = new AbortController().signal;
  mockModels(t, diagnosis, "נכון.");
  const first = await teach(lesson, "", material, message, signal);
  t.mock.restoreAll();

  const secondDiagnosis = {
    ...diagnosis,
    understanding: "insufficient_evidence",
    missing_information: ["סדר ההכנסה"],
    next_action: { ...diagnosis.next_action, type: "CLARIFY_INPUT", instruction: "בררי מה הסדר" },
    state_updates: [],
  };
  const calls = mockModels(t, secondDiagnosis, "מה סדר ההכנסה?");
  const second = await teach(first, "", material, "אפשר דוגמה?", signal);
  assert.deepEqual(second.turns.map(turn => turn.diagnosis), [diagnosis, secondDiagnosis]);
  assert.equal(first.turns.length, 1);
  for (const { body } of calls) {
    const input = JSON.parse(body.prompt);
    assert.equal(input.learning_material, material);
    assert.deepEqual(input.conversation, [{ learner: message, teacher: "נכון." }]);
  }
  assert.deepEqual(JSON.parse(calls[0].body.prompt).learner_state.previous_actions,
    [{ action: "CONFIRM", target: "Queue" }]);
});

test("diagnostic service errors identify the stage and never call the teacher", async t => {
  const request = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  await assert.rejects(teach(lesson, "", "", message, new AbortController().signal), /האבחון.*503/);
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(lesson, { turns: [], claims: [] });
});

test("only learner messages are offered as evidence and the teacher receives validated data", async t => {
  const previous = { turns: [{ learner: "מהו תור?", teacher: "משפט של המורה", diagnosis }], claims: [] };
  const calls = mockModels(t, diagnosis, "**נכון**");
  const stages = [];
  const result = await teach(previous, "", "", message, new AbortController().signal, () => stages.push(calls.length));
  const fields = calls[0].body.format.properties;
  assert.deepEqual(fields.observations.items.properties.quote.enum, ["מהו תור?", message]);
  assert.deepEqual(stages, [1]);
  assert.equal(result.turns.at(-1).teacher, "נכון");
});
