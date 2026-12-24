import assert from "node:assert/strict";
import test from "node:test";
import { answerExamQuestion, endExam, startExam } from "../src/exam/agent.ts";
import { requestAgentDecision } from "../src/exam/agentOllama.ts";

const snapshot = {
  input: {
    studyMaterial: "A queue is FIFO. A stack is LIFO.",
    instructions: "Ask for explanations and examples.",
    difficulty: "medium",
    depth: "standard",
    questionBudget: 4,
  },
  plan: {
    title: "Data structures",
    topics: [
      {
        name: "Queue",
        concepts: ["FIFO"],
        expected_knowledge: ["Explain FIFO"],
        question_budget: 2,
        baseline_questions: [{ question: "What is a queue?", expected_answer: "The first item added is the first removed." }],
      },
      {
        name: "Stack",
        concepts: ["LIFO"],
        expected_knowledge: ["Explain LIFO"],
        question_budget: 2,
        baseline_questions: [{ question: "What is a stack?", expected_answer: "The last item added is the first removed." }],
      },
    ],
  },
};

test("complete exam covers topics, uses follow-ups, and enforces the exact question budget", async () => {
  let state = startExam(snapshot).state;
  assert.equal(state.questionsAsked, 1);
  assert.equal(state.questionsRemaining, 3);
  assert.deepEqual(state.examinedTopicIndices, [0]);

  const decisions = [
    { action: "challenge", question: "Why is a queue not LIFO?" },
    { action: "clarify", question: "Can you clarify when LIFO is useful?" },
  ];
  let modelCalls = 0;
  const fakeModel = async prompt => {
    assert.match(prompt, /Original study material/);
    assert.match(prompt, /Conversation so far/);
    return { rawResponse: JSON.stringify(decisions[modelCalls++]), processingTimeMs: 12 };
  };

  let step = await answerExamQuestion(snapshot, state, "It is like a stack.", fakeModel);
  state = step.state;
  assert.equal(step.trace.action, "challenge");
  assert.equal(state.questionsAsked, 2);
  assert.equal(state.currentTopicIndex, 0);

  step = await answerExamQuestion(snapshot, state, "A queue is FIFO.", fakeModel);
  state = step.state;
  assert.equal(step.trace.action, "next_topic");
  assert.equal(state.currentTopicIndex, 1);
  assert.deepEqual(state.examinedTopicIndices, [0, 1]);
  assert.equal(state.questionsAsked, 3);

  step = await answerExamQuestion(snapshot, state, "I am unsure.", fakeModel);
  state = step.state;
  assert.equal(step.trace.action, "clarify");
  assert.equal(state.questionsAsked, 4);
  assert.equal(state.questionsRemaining, 0);

  step = await answerExamQuestion(snapshot, state, "LIFO means last in first out.", fakeModel);
  state = step.state;
  assert.equal(step.trace.action, "finish");
  assert.equal(state.status, "completed");
  assert.equal(state.questionsAsked, 4);
  assert.deepEqual(state.askedByTopic, [2, 2]);
  assert.equal(modelCalls, 2);
  assert.equal(state.transcript.filter(message => message.role === "examiner").length, 4);
  assert.equal(state.transcript.filter(message => message.role === "student").length, 4);
  await assert.rejects(answerExamQuestion(snapshot, state, "Extra answer", fakeModel), /not active/);
});

test("invalid model output and a transport failure do not consume budget or record an answer", async () => {
  const state = startExam(snapshot).state;
  let invalidCalls = 0;
  const invalid = await answerExamQuestion(snapshot, state, "FIFO", async () => {
    invalidCalls += 1;
    return { rawResponse: '{"action":"follow_up","question":"First? Second?"}', processingTimeMs: 8 };
  });
  assert.equal(invalid.state, state);
  assert.match(invalid.error, /exactly one question/);
  assert.equal(invalid.trace.validationErrors.length, 1);
  assert.equal(invalidCalls, 2);

  const failed = await answerExamQuestion(snapshot, state, "FIFO", async () => { throw new Error("Offline"); });
  assert.equal(failed.state, state);
  assert.equal(failed.error, "Offline");
  assert.equal(state.questionsRemaining, 3);
});

test("missing question is retried once and a valid correction asks one question", async () => {
  const state = startExam(snapshot).state;
  let calls = 0;
  const result = await answerExamQuestion(snapshot, state, "מחסנית", async prompt => {
    calls += 1;
    if (calls === 1) return { rawResponse: '{"action":"clarify"}', processingTimeMs: 5 };
    assert.match(prompt, /Question must be a nonempty string/);
    return { rawResponse: '{"action":"clarify","question":"מהי מחסנית?"}', processingTimeMs: 7 };
  });
  assert.equal(calls, 2);
  assert.equal(result.error, null);
  assert.equal(result.state.questionsAsked, 2);
  assert.equal(result.state.transcript.at(-2).text, "מחסנית");
  assert.equal(result.state.transcript.at(-1).text, "מהי מחסנית?");
  assert.equal(result.trace.attempts[0].validationErrors[0], "Question must be a nonempty string.");
  assert.equal(result.trace.processingTimeMs, 12);
});

test("two missing questions preserve the answer and question budget for a later retry", async () => {
  const state = startExam(snapshot).state;
  const result = await answerExamQuestion(snapshot, state, "מחסנית", async () => ({
    rawResponse: '{"action":"clarify"}', processingTimeMs: 5,
  }));
  assert.equal(result.state, state);
  assert.equal(result.state.questionsRemaining, 3);
  assert.equal(result.trace.attempts.length, 2);
  assert.match(result.error, /nonempty string/);
});

test("manual end preserves the transcript and rejects further answers", async () => {
  const state = startExam(snapshot).state;
  const ended = endExam(state).state;
  assert.equal(ended.status, "ended");
  assert.deepEqual(ended.transcript, state.transcript);
  await assert.rejects(answerExamQuestion(snapshot, ended, "Late answer"), /not active/);
});

test("a one-question exam completes after the first answer without an LLM call", async () => {
  const shortExam = {
    input: { ...snapshot.input, questionBudget: 1 },
    plan: { ...snapshot.plan, topics: [{ ...snapshot.plan.topics[0], question_budget: 1 }] },
  };
  const started = startExam(shortExam).state;
  const result = await answerExamQuestion(shortExam, started, "FIFO", async () => {
    throw new Error("The LLM must not be called after the budget is exhausted.");
  });
  assert.equal(result.state.status, "completed");
  assert.equal(result.state.questionsAsked, 1);
  assert.equal(result.state.questionsRemaining, 0);
});

test("a generated question that quotes a private expected answer is rejected", async () => {
  const state = startExam(snapshot).state;
  const leakedAnswer = snapshot.plan.topics[0].baseline_questions[0].expected_answer;
  const result = await answerExamQuestion(snapshot, state, "Not sure", async () => ({
    rawResponse: JSON.stringify({ action: "follow_up", question: `${leakedAnswer} Why?` }),
    processingTimeMs: 4,
  }));
  assert.equal(result.state, state);
  assert.match(result.error, /reveals an expected answer/);
});

test("a baseline question that reveals the planned answer cannot start an exam", () => {
  const leakedExam = structuredClone(snapshot);
  leakedExam.plan.topics[0].baseline_questions[0].question =
    `${leakedExam.plan.topics[0].baseline_questions[0].expected_answer} Why?`;
  assert.throws(() => startExam(leakedExam), /reveals an expected answer/);
});

test("Ollama transport uses the current local model without streaming", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "/benchmark/ollama/api/generate");
    const body = JSON.parse(options.body);
    assert.equal(body.model, "dictalm-he-chat:latest");
    assert.equal(body.stream, false);
    assert.deepEqual(body.format.required, ["action", "question"]);
    assert.deepEqual(body.format.properties.action.enum, ["follow_up", "clarify", "challenge"]);
    return { ok: true, json: async () => ({ response: '{"action":"follow_up","question":"Why?"}' }) };
  };
  try {
    const result = await requestAgentDecision("test prompt");
    assert.match(result.rawResponse, /follow_up/);
    assert.ok(result.processingTimeMs >= 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("full exam flow uses the Ollama request path with mocked responses", async () => {
  const originalFetch = globalThis.fetch;
  const responses = [
    { action: "follow_up", question: "מדוע תור פועל לפי סדר הכניסה?" },
    { action: "challenge", question: "מה קורה למחסנית כשמוסיפים פריט נוסף?" },
  ];
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.match(body.prompt, /Original study material/);
    assert.match(body.prompt, /Conversation so far/);
    return { ok: true, json: async () => ({ response: JSON.stringify(responses[calls++]) }) };
  };
  try {
    let state = startExam(snapshot).state;
    state = (await answerExamQuestion(snapshot, state, "תור עובד לפי FIFO.")).state;
    state = (await answerExamQuestion(snapshot, state, "הראשון יוצא ראשון.")).state;
    assert.equal(state.currentTopicIndex, 1);
    state = (await answerExamQuestion(snapshot, state, "מחסנית היא LIFO.")).state;
    state = (await answerExamQuestion(snapshot, state, "האחרון יוצא ראשון.")).state;
    assert.equal(state.status, "completed");
    assert.equal(state.questionsAsked, 4);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
