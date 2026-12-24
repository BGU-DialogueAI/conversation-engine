import assert from "node:assert/strict";
import test from "node:test";
import { answerExamQuestion, endExam, startExam } from "../src/exam/agent.ts";
import { collectAnsweredQuestions, collectAskedQuestions, evaluateExam, parseEvaluation } from "../src/exam/evaluator.ts";

const snapshot = {
  input: {
    studyMaterial: "A queue is FIFO. A stack is LIFO.",
    instructions: "Check understanding and use cases.",
    difficulty: "medium",
    depth: "standard",
    questionBudget: 4,
  },
  plan: {
    title: "Data structures",
    topics: [
      { name: "Queue", concepts: ["FIFO"], expected_knowledge: ["Explain FIFO"], question_budget: 2,
        baseline_questions: [{ question: "What is a queue?", expected_answer: "FIFO order." }] },
      { name: "Stack", concepts: ["LIFO"], expected_knowledge: ["Explain LIFO"], question_budget: 2,
        baseline_questions: [{ question: "What is a stack?", expected_answer: "LIFO order." }] },
    ],
  },
};

function modelReport(scores, topicIndices) {
  return {
    question_evaluations: scores.map((score, index) => ({ question_number: index + 1, score,
      rationale: ["Correct answer", "Partially correct", "Incorrect answer", "Mostly correct"][index] ?? "Reason",
      expected_answer: index < 2 ? "FIFO order" : "LIFO order" })),
    topic_evaluations: topicIndices.map(topic_index => ({ topic_index, mastery: "partial", rationale: "Observed answers" })),
    strengths: ["One concept was explained"], weaknesses: ["One concept was missed"], mistakes: ["Queue confused with stack"],
    knowledge_gaps: ["Difference between FIFO and LIFO"], recommendations: ["Review examples"],
    student_feedback: "Review the missed concept.", instructor_feedback: "Follow up on misconceptions.",
    final_score: 99,
  };
}

test("full exam evaluates correct, partial, and wrong answers including follow-ups", async () => {
  let state = startExam(snapshot).state;
  let agentCalls = 0;
  const fakeAgent = async () => ({ rawResponse: JSON.stringify({ action: "follow_up", question: agentCalls++ === 0 ? "Why is a queue FIFO?" : "Why is a stack LIFO?" }), processingTimeMs: 2 });
  state = (await answerExamQuestion(snapshot, state, "FIFO means first in first out.", fakeAgent)).state;
  state = (await answerExamQuestion(snapshot, state, "The first item comes out first.", fakeAgent)).state;
  state = (await answerExamQuestion(snapshot, state, "A stack is FIFO.", fakeAgent)).state;
  state = (await answerExamQuestion(snapshot, state, "The last item comes out first.", fakeAgent)).state;
  assert.equal(state.status, "completed");
  const source = { snapshot, state };
  assert.deepEqual(collectAnsweredQuestions(state).map(item => item.questionNumber), [1, 2, 3, 4]);
  const result = await evaluateExam(source, async prompt => {
    assert.match(prompt, /A queue is FIFO/);
    assert.match(prompt, /Why is a queue FIFO/);
    assert.match(prompt, /A stack is FIFO/);
    assert.match(prompt, /Check understanding and use cases/);
    return JSON.stringify(modelReport([100, 50, 0, 80], [0, 1]));
  });
  assert.deepEqual(result.validationErrors, []);
  assert.equal(result.report.final_score, 58);
  assert.equal(result.parsedJson.final_score, 99);
  assert.equal(result.report.partial, false);
  assert.equal(result.report.answered_count, 4);
});

test("early end assigns zero to an asked unanswered question and marks the report partial", async () => {
  let state = startExam(snapshot).state;
  state = (await answerExamQuestion(snapshot, state, "FIFO, but no explanation.", async () => ({
    rawResponse: '{"action":"clarify","question":"Can you explain FIFO?"}', processingTimeMs: 2,
  }))).state;
  state = endExam(state).state;
  assert.equal(state.questionsAsked, 2);
  assert.equal(collectAnsweredQuestions(state).length, 1);
  assert.deepEqual(collectAskedQuestions(state).map(item => item.answer), ["FIFO, but no explanation.", null]);
  const result = await evaluateExam({ snapshot, state }, async (prompt, schema) => {
    assert.match(prompt, /assessment is partial/);
    assert.match(prompt, /\[1,2\]/);
    assert.equal(schema.properties.question_evaluations.minItems, 2);
    return JSON.stringify(modelReport([55, 99], [0]));
  });
  assert.equal(result.report.final_score, 28);
  assert.equal(result.report.question_evaluations[1].score, 0);
  assert.equal(result.report.unanswered_count, 1);
  assert.equal(result.report.partial, true);
  assert.match(result.report.student_feedback, /^הערכה חלקית:/);
  assert.equal(result.report.topic_evaluations.length, 1);
});

test("a zero-answer exam still produces a report with zero for its asked question", async () => {
  const source = { snapshot, state: endExam(startExam(snapshot).state).state };
  const result = await evaluateExam(source, async () => JSON.stringify(modelReport([75], [0])));
  assert.equal(result.report.final_score, 0);
  assert.equal(result.report.answered_count, 0);
  assert.equal(result.report.unanswered_count, 1);
  assert.equal(result.report.question_evaluations[0].score, 0);
  assert.equal(result.report.topic_evaluations[0].mastery, "לא ניתן לקבוע");
});

test("invalid JSON, missing scores, and out-of-range scores are rejected", async () => {
  const answeredState = (await answerExamQuestion(snapshot, startExam(snapshot).state, "FIFO", async () => ({
    rawResponse: '{"action":"follow_up","question":"Why FIFO?"}', processingTimeMs: 2,
  }))).state;
  const ended = { snapshot, state: endExam(answeredState).state };
  assert.match(parseEvaluation("not json", ended).validationErrors[0], /Invalid JSON/);
  const missing = modelReport([], []);
  assert.match(parseEvaluation(JSON.stringify(missing), ended).validationErrors.join(" "), /question_evaluations/);
  const outOfRange = modelReport([101, 0], [0]);
  assert.match(parseEvaluation(JSON.stringify(outOfRange), ended).validationErrors.join(" "), /score/);
});

test("incomplete first model report is retried and completed", async () => {
  const answeredState = (await answerExamQuestion(snapshot, startExam(snapshot).state, "FIFO", async () => ({
    rawResponse: '{"action":"follow_up","question":"Why FIFO?"}', processingTimeMs: 2,
  }))).state;
  const source = { snapshot, state: endExam(answeredState).state };
  let calls = 0;
  const result = await evaluateExam(source, async prompt => {
    calls += 1;
    if (calls === 1) return JSON.stringify(modelReport([50], [0]));
    assert.match(prompt, /failed validation/);
    return JSON.stringify(modelReport([50, 90], [0]));
  });
  assert.equal(calls, 2);
  assert.equal(result.report.final_score, 25);
  assert.equal(result.report.unanswered_count, 1);
  assert.equal(result.attempts[0].validationErrors.length, 1);
});

test("three answers and a fourth unanswered question produce a four-question partial report", async () => {
  let state = startExam(snapshot).state;
  let agentCalls = 0;
  const fakeAgent = async () => ({
    rawResponse: JSON.stringify({ action: "clarify", question: agentCalls++ === 0 ? "Can you explain FIFO?" : "Can you explain LIFO?" }),
    processingTimeMs: 2,
  });
  state = (await answerExamQuestion(snapshot, state, "FIFO", fakeAgent)).state;
  state = (await answerExamQuestion(snapshot, state, "The first item leaves first", fakeAgent)).state;
  state = (await answerExamQuestion(snapshot, state, "A stack is LIFO", fakeAgent)).state;
  state = endExam(state).state;
  assert.deepEqual(collectAskedQuestions(state).map(item => item.answer === null), [false, false, false, true]);
  let calls = 0;
  const result = await evaluateExam({ snapshot, state }, async (_prompt, schema) => {
    calls += 1;
    assert.equal(schema.properties.question_evaluations.minItems, 4);
    assert.equal(schema.properties.topic_evaluations.minItems, 2);
    return JSON.stringify(calls === 1 ? modelReport([60], [0]) : modelReport([60, 20, 90, 80], [0, 1]));
  });
  assert.equal(calls, 2);
  assert.equal(result.report.question_evaluations.length, 4);
  assert.equal(result.report.question_evaluations[3].score, 0);
  assert.equal(result.report.final_score, 43);
  assert.equal(result.report.answered_count, 3);
  assert.equal(result.report.unanswered_count, 1);
});
