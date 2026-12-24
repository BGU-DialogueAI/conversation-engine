import { validateExamPlan } from "./planner.ts";
import { buildAgentPrompt, buildAgentRetryPrompt } from "./agentPrompts.ts";
import { requestAgentDecision } from "./agentOllama.ts";
import type { AgentAction, AgentStep, AgentTrace, ExamSnapshot, ExamState } from "./agentTypes.ts";

type Decision = { action: "follow_up" | "clarify" | "challenge"; question: string };
type DecisionRequest = typeof requestAgentDecision;

function trace(action: AgentAction, prompt = "", rawResponse = "", processingTimeMs = 0): AgentTrace {
  return { prompt, rawResponse, action, processingTimeMs, validationErrors: [] };
}

function baselineQuestion(snapshot: ExamSnapshot, topicIndex: number, state: ExamState): ExamState {
  const topic = snapshot.plan.topics[topicIndex];
  const baseline = topic.baseline_questions[0];
  if (/[\r\n]/.test(baseline.question) || (baseline.question.match(/[?؟]/g) ?? []).length > 1) {
    throw new Error("Baseline must contain one question on one line.");
  }
  if (baseline.expected_answer.trim().length >= 20 && baseline.question.includes(baseline.expected_answer.trim())) {
    throw new Error("Baseline question reveals an expected answer.");
  }
  const askedByTopic = [...state.askedByTopic];
  askedByTopic[topicIndex] += 1;
  const questionsAsked = state.questionsAsked + 1;
  return {
    ...state,
    currentTopicIndex: topicIndex,
    examinedTopicIndices: [...state.examinedTopicIndices, topicIndex],
    askedByTopic,
    questionsAsked,
    questionsRemaining: snapshot.input.questionBudget - questionsAsked,
    transcript: [...state.transcript, {
      role: "examiner", text: baseline.question,
      topicIndex, questionNumber: questionsAsked, action: topicIndex === 0 ? "baseline" : "next_topic",
    }],
    lastAction: topicIndex === 0 ? "baseline" : "next_topic",
  };
}

export function startExam(snapshot: ExamSnapshot): AgentStep {
  const errors = validateExamPlan(snapshot.plan, snapshot.input.questionBudget);
  if (errors.length > 0) throw new Error(`Invalid exam plan: ${errors.join(" ")}`);
  if (!snapshot.input.studyMaterial.trim()) throw new Error("Study material is required.");
  const empty: ExamState = {
    status: "active", currentTopicIndex: null, examinedTopicIndices: [],
    askedByTopic: snapshot.plan.topics.map(() => 0), questionsAsked: 0,
    questionsRemaining: snapshot.input.questionBudget, transcript: [], lastAction: "baseline",
  };
  return { state: baselineQuestion(snapshot, 0, empty), trace: trace("baseline"), error: null };
}

export function endExam(state: ExamState): AgentStep {
  if (state.status !== "active") throw new Error("The exam is not active.");
  return {
    state: { ...state, status: "ended", currentTopicIndex: null, lastAction: "end_early" },
    trace: trace("end_early"), error: null,
  };
}

function parseDecision(rawResponse: string, snapshot: ExamSnapshot, topicIndex: number): { decision: Decision | null; errors: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(rawResponse.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  } catch {
    return { decision: null, errors: ["Model response is not valid JSON."] };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { decision: null, errors: ["Model decision must be a JSON object."] };
  }
  const candidate = value as Record<string, unknown>;
  const errors: string[] = [];
  if (!["follow_up", "clarify", "challenge"].includes(String(candidate.action))) {
    errors.push("Action must be follow_up, clarify, or challenge.");
  }
  if (typeof candidate.question !== "string" || !candidate.question.trim()) {
    errors.push("Question must be a nonempty string.");
  } else {
    const question = candidate.question.trim();
    if (/[\r\n]/.test(question) || (question.match(/[?؟]/g) ?? []).length !== 1 || !/[?؟]$/.test(question)) {
      errors.push("Response must contain exactly one question on one line.");
    }
    for (const baseline of snapshot.plan.topics[topicIndex].baseline_questions) {
      const answer = baseline.expected_answer.trim();
      if (answer.length >= 20 && question.includes(answer)) {
        errors.push("Question reveals an expected answer.");
        break;
      }
    }
  }
  return { decision: errors.length ? null : { action: candidate.action as Decision["action"], question: (candidate.question as string).trim() }, errors };
}

export async function answerExamQuestion(
  snapshot: ExamSnapshot, state: ExamState, studentAnswer: string,
  requestDecision: DecisionRequest = requestAgentDecision,
  signal?: AbortSignal,
): Promise<AgentStep> {
  if (state.status !== "active" || state.currentTopicIndex === null) throw new Error("The exam is not active.");
  const answer = studentAnswer.trim();
  if (!answer) throw new Error("An answer is required.");
  const topicIndex = state.currentTopicIndex;
  const transcript = [...state.transcript, { role: "student" as const, text: answer, topicIndex }];
  if (state.questionsRemaining === 0) {
    return { state: { ...state, status: "completed", currentTopicIndex: null, transcript, lastAction: "finish" }, trace: trace("finish"), error: null };
  }
  if (state.askedByTopic[topicIndex] >= snapshot.plan.topics[topicIndex].question_budget) {
    const nextTopicIndex = topicIndex + 1;
    if (nextTopicIndex >= snapshot.plan.topics.length) throw new Error("No topic is available for the remaining budget.");
    const nextState = baselineQuestion(snapshot, nextTopicIndex, { ...state, transcript });
    return { state: nextState, trace: trace("next_topic"), error: null };
  }

  const originalPrompt = buildAgentPrompt(snapshot, state, answer);
  const attempts: NonNullable<AgentTrace["attempts"]> = [];
  let decision: Decision | null = null;
  for (let index = 0; index < 2; index += 1) {
    const prompt = index === 0 ? originalPrompt : buildAgentRetryPrompt(originalPrompt, attempts[index - 1].validationErrors);
    const attemptStarted = performance.now();
    let rawResponse = "";
    let processingTimeMs: number;
    try {
      ({ rawResponse, processingTimeMs } = await requestDecision(prompt, signal));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      attempts.push({ prompt, rawResponse, processingTimeMs: performance.now() - attemptStarted, validationErrors: [message] });
      return { state, trace: { ...attempts[attempts.length - 1], action: null,
        processingTimeMs: attempts.reduce((total, attempt) => total + attempt.processingTimeMs, 0), attempts }, error: message };
    }
    const parsed = parseDecision(rawResponse, snapshot, topicIndex);
    attempts.push({ prompt, rawResponse, processingTimeMs, validationErrors: parsed.errors });
    if (parsed.decision) {
      decision = parsed.decision;
      break;
    }
  }
  const latest = attempts[attempts.length - 1];
  const totalProcessingTimeMs = attempts.reduce((total, attempt) => total + attempt.processingTimeMs, 0);
  if (!decision) {
    return { state, trace: { ...latest, action: null, processingTimeMs: totalProcessingTimeMs, attempts }, error: latest.validationErrors.join(" ") };
  }
  const questionsAsked = state.questionsAsked + 1;
  const askedByTopic = [...state.askedByTopic];
  askedByTopic[topicIndex] += 1;
  return {
    state: {
      ...state, askedByTopic, questionsAsked,
      questionsRemaining: snapshot.input.questionBudget - questionsAsked,
      transcript: [...transcript, {
        role: "examiner", text: decision.question, topicIndex,
        questionNumber: questionsAsked, action: decision.action,
      }],
      lastAction: decision.action,
    },
    trace: { ...trace(decision.action, latest.prompt, latest.rawResponse, totalProcessingTimeMs), attempts }, error: null,
  };
}
