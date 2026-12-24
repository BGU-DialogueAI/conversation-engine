import assert from "node:assert/strict";
import test from "node:test";
import { generateExamPlan, parseExamPlan, validateExamPlan } from "../src/exam/planner.ts";

const validPlan = {
  title: "מבוא לביולוגיה",
  topics: [
    {
      name: "התא",
      concepts: ["קרום התא"],
      expected_knowledge: ["להסביר את תפקיד קרום התא"],
      question_budget: 2,
      baseline_questions: [{ question: "מה תפקיד קרום התא?", expected_answer: "ויסות מעבר חומרים." }],
    },
    {
      name: "גרעין התא",
      concepts: ["דנ״א"],
      expected_knowledge: ["להסביר מה נשמר בגרעין"],
      question_budget: 1,
      baseline_questions: [{ question: "מה נמצא בגרעין?", expected_answer: "מידע גנטי." }],
    },
  ],
};

test("accepts a complete plan whose topic budgets sum to the requested total", () => {
  const result = parseExamPlan(JSON.stringify(validPlan), 3);
  assert.deepEqual(result.validationErrors, []);
  assert.deepEqual(result.plan, validPlan);
});

test("rejects an allocation that differs from the requested total", () => {
  const result = parseExamPlan(JSON.stringify(validPlan), 4);
  assert.equal(result.plan, null);
  assert.match(result.validationErrors.join(" "), /budgets sum to 3; expected 4/);
});

test("rejects malformed JSON and incomplete topic content", () => {
  assert.match(parseExamPlan("{broken", 3).validationErrors[0], /Invalid JSON/);
  const invalidPlan = structuredClone(validPlan);
  invalidPlan.topics[0].baseline_questions[0].expected_answer = " ";
  invalidPlan.topics[1].question_budget = 0;
  const errors = validateExamPlan(invalidPlan, 3).join(" ");
  assert.match(errors, /expected_answer/);
  assert.match(errors, /positive integer/);
});

test("constrains the output shape and retries a development-roadmap response once", async () => {
  const originalFetch = globalThis.fetch;
  const prompts = [];
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    prompts.push(request.prompt);
    assert.equal(request.model, "dictalm-he-chat:latest");
    assert.equal(request.stream, false);
    assert.equal(request.format.type, "object");
    assert.deepEqual(request.format.required, ["title", "topics"]);
    const response = calls++ === 0
      ? { status: "completed", steps: [{ step: "Install Python" }] }
      : validPlan;
    return { ok: true, json: async () => ({ response: JSON.stringify(response) }) };
  };
  try {
    const result = await generateExamPlan({
      studyMaterial: "תאים וגרעין התא", instructions: "בדוק הבנה", difficulty: "medium", depth: "standard", questionBudget: 3,
    });
    assert.equal(calls, 2);
    assert.deepEqual(result.plan, validPlan);
    assert.equal(result.attempts.length, 2);
    assert.match(result.attempts[0].validationErrors.join(" "), /topics must be a nonempty array/);
    assert.match(prompts[1], /previous response failed validation/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("stops after one corrective retry and retains both invalid responses", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return { ok: true, json: async () => ({ response: JSON.stringify({ status: "completed", steps: [] }) }) };
  };
  try {
    const result = await generateExamPlan({
      studyMaterial: "חומר לימוד", instructions: "", difficulty: "easy", depth: "basic", questionBudget: 2,
    });
    assert.equal(calls, 2);
    assert.equal(result.plan, null);
    assert.equal(result.attempts.length, 2);
    assert.match(result.validationErrors.join(" "), /topics must be a nonempty array/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
