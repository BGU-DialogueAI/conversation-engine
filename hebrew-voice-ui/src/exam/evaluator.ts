import { generateWithManagedOllama } from "../managedOllama.ts";
import type { ExamSnapshot, ExamState } from "./agentTypes.ts";
import { buildEvaluatorPrompt, buildEvaluatorRetryPrompt } from "./evaluatorPrompts.ts";
import { schemaForExam } from "./evaluatorSchema.ts";

export type EvaluationSource = { snapshot: ExamSnapshot; state: ExamState };
export type AnsweredQuestion = { questionNumber: number; topicIndex: number; question: string; answer: string };
export type AskedQuestion = Omit<AnsweredQuestion, "answer"> & { answer: string | null };
export type QuestionEvaluation = { question_number: number; score: number; rationale: string; expected_answer: string };
export type TopicEvaluation = { topic_index: number; mastery: string; rationale: string };
export type EvaluationReport = {
  question_evaluations: QuestionEvaluation[];
  topic_evaluations: TopicEvaluation[];
  strengths: string[];
  weaknesses: string[];
  mistakes: string[];
  knowledge_gaps: string[];
  recommendations: string[];
  student_feedback: string;
  instructor_feedback: string;
  final_score: number;
  partial: boolean;
  answered_count: number;
  unanswered_count: number;
};
export type EvaluationAttempt = { prompt: string; rawResponse: string; parsedJson: unknown; processingTimeMs: number; validationErrors: string[] };
export type EvaluationResult = {
  prompt: string;
  rawResponse: string;
  parsedJson: unknown;
  processingTimeMs: number;
  validationErrors: string[];
  report: EvaluationReport | null;
  attempts: EvaluationAttempt[];
};
export type EvaluationRequest = (prompt: string, schema: ReturnType<typeof schemaForExam>, signal?: AbortSignal) => Promise<string>;

export function collectAskedQuestions(state: ExamState): AskedQuestion[] {
  const asked: AskedQuestion[] = [];
  let pendingIndex: number | null = null;
  for (const message of state.transcript) {
    if (message.role === "examiner") {
      pendingIndex = null;
      if (Number.isInteger(message.questionNumber)) {
        asked.push({ questionNumber: message.questionNumber!, topicIndex: message.topicIndex, question: message.text, answer: null });
        pendingIndex = asked.length - 1;
      }
    } else if (pendingIndex !== null) {
      asked[pendingIndex].answer = message.text.trim() || null;
      pendingIndex = null;
    }
  }
  return asked;
}

export function collectAnsweredQuestions(state: ExamState): AnsweredQuestion[] {
  return collectAskedQuestions(state).filter((question): question is AnsweredQuestion => question.answer !== null);
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(nonempty);
}

export function validateEvaluation(value: unknown, asked: AskedQuestion[]): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return ["Evaluation must be a JSON object."];
  const report = value as Record<string, unknown>;
  const errors: string[] = [];
  const questionNumbers = new Set(asked.map(item => item.questionNumber));
  const topicIndices = new Set(asked.map(item => item.topicIndex));
  if (!Array.isArray(report.question_evaluations) || report.question_evaluations.length !== asked.length) {
    errors.push("question_evaluations must match every asked question exactly once.");
  } else {
    const seen = new Set<number>();
    report.question_evaluations.forEach((item: unknown, index: number) => {
      const row = item as Record<string, unknown> | null;
      if (!row || typeof row !== "object" || Array.isArray(row) || !Number.isInteger(row.question_number) || !questionNumbers.has(row.question_number as number) || seen.has(row.question_number as number)) {
        errors.push(`question_evaluations[${index}].question_number is invalid or duplicated.`);
      } else seen.add(row.question_number as number);
      if (!row || !Number.isInteger(row.score) || (row.score as number) < 0 || (row.score as number) > 100) errors.push(`question_evaluations[${index}].score must be an integer from 0 to 100.`);
      if (!nonempty(row?.rationale) || !nonempty(row?.expected_answer)) errors.push(`question_evaluations[${index}] needs rationale and expected_answer.`);
    });
  }
  if (!Array.isArray(report.topic_evaluations) || report.topic_evaluations.length !== topicIndices.size) {
    errors.push("topic_evaluations must match every asked topic exactly once.");
  } else {
    const seen = new Set<number>();
    report.topic_evaluations.forEach((item: unknown, index: number) => {
      const row = item as Record<string, unknown> | null;
      if (!row || typeof row !== "object" || Array.isArray(row) || !Number.isInteger(row.topic_index) || !topicIndices.has(row.topic_index as number) || seen.has(row.topic_index as number)) {
        errors.push(`topic_evaluations[${index}].topic_index is invalid or duplicated.`);
      } else seen.add(row.topic_index as number);
      if (!nonempty(row?.mastery) || !nonempty(row?.rationale)) errors.push(`topic_evaluations[${index}] needs mastery and rationale.`);
    });
  }
  for (const field of ["strengths", "weaknesses", "mistakes", "knowledge_gaps", "recommendations"]) {
    if (!stringArray(report[field])) errors.push(`${field} must be an array of nonempty strings.`);
  }
  for (const field of ["student_feedback", "instructor_feedback"]) {
    if (!nonempty(report[field])) errors.push(`${field} must be a nonempty string.`);
  }
  if (!Number.isInteger(report.final_score) || (report.final_score as number) < 0 || (report.final_score as number) > 100) {
    errors.push("final_score must be an integer from 0 to 100.");
  }
  return errors;
}

export function parseEvaluation(rawResponse: string, source: EvaluationSource): { parsedJson: unknown; validationErrors: string[]; report: EvaluationReport | null } {
  let parsedJson: unknown = null;
  try {
    parsedJson = JSON.parse(rawResponse.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  } catch (cause) {
    return { parsedJson, validationErrors: [`Invalid JSON: ${cause instanceof Error ? cause.message : String(cause)}`], report: null };
  }
  const asked = collectAskedQuestions(source.state);
  if (!asked.length) return { parsedJson, validationErrors: ["No asked questions are available for evaluation."], report: null };
  const validationErrors = validateEvaluation(parsedJson, asked);
  if (validationErrors.length) return { parsedJson, validationErrors, report: null };
  const modelReport = parsedJson as Omit<EvaluationReport, "partial" | "answered_count" | "unanswered_count">;
  const unansweredNumbers = new Set(asked.filter(item => item.answer === null).map(item => item.questionNumber));
  const questionEvaluations = modelReport.question_evaluations.map(item => unansweredNumbers.has(item.question_number)
    ? { ...item, score: 0, rationale: "לא ניתנה תשובה לשאלה זו." } : item);
  const answeredTopics = new Set(asked.filter(item => item.answer !== null).map(item => item.topicIndex));
  const topicEvaluations = modelReport.topic_evaluations.map(item => answeredTopics.has(item.topic_index) ? item
    : { ...item, mastery: "לא ניתן לקבוע", rationale: "לא ניתנה תשובה בנושא זה." });
  const sum = questionEvaluations.reduce((total, item) => total + item.score, 0);
  const report: EvaluationReport = {
    ...modelReport,
    question_evaluations: questionEvaluations,
    topic_evaluations: topicEvaluations,
    final_score: Math.round(sum / asked.length),
    partial: source.state.status === "ended",
    answered_count: asked.length - unansweredNumbers.size,
    unanswered_count: unansweredNumbers.size,
    student_feedback: source.state.status === "ended" ? `הערכה חלקית: ${modelReport.student_feedback}` : modelReport.student_feedback,
    instructor_feedback: source.state.status === "ended" ? `הערכה חלקית: ${modelReport.instructor_feedback}` : modelReport.instructor_feedback,
  };
  return { parsedJson, validationErrors, report };
}

export async function evaluateExam(source: EvaluationSource, request: EvaluationRequest = requestEvaluation, signal?: AbortSignal): Promise<EvaluationResult> {
  if (source.state.status === "active") throw new Error("The exam must end before evaluation.");
  const asked = collectAskedQuestions(source.state);
  if (!asked.length) throw new Error("No asked questions are available for evaluation.");
  const originalPrompt = buildEvaluatorPrompt(source, asked);
  const schema = schemaForExam(asked.length, new Set(asked.map(item => item.topicIndex)).size);
  const started = performance.now();
  const attempts: EvaluationAttempt[] = [];
  let report: EvaluationReport | null = null;
  for (let index = 0; index < 2; index += 1) {
    const prompt = index === 0 ? originalPrompt : buildEvaluatorRetryPrompt(originalPrompt, attempts[index - 1].validationErrors);
    const attemptStarted = performance.now();
    let rawResponse = "";
    let parsedJson: unknown = null;
    let validationErrors: string[];
    try {
      rawResponse = await request(prompt, schema, signal);
      ({ parsedJson, validationErrors, report } = parseEvaluation(rawResponse, source));
    } catch (cause) {
      validationErrors = [cause instanceof Error ? cause.message : String(cause)];
      attempts.push({ prompt, rawResponse, parsedJson, processingTimeMs: performance.now() - attemptStarted, validationErrors });
      break;
    }
    attempts.push({ prompt, rawResponse, parsedJson, processingTimeMs: performance.now() - attemptStarted, validationErrors });
    if (report) break;
  }
  const latest = attempts[attempts.length - 1];
  return { ...latest, processingTimeMs: performance.now() - started, report, attempts };
}

async function requestEvaluation(prompt: string, schema: ReturnType<typeof schemaForExam>, signal?: AbortSignal): Promise<string> {
  const response = await generateWithManagedOllama({
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "dictalm-he-chat:latest", prompt, stream: false, format: schema, options: { temperature: 0.1 } }),
  });
  if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}.`);
  const data: unknown = await response.json();
  if (!data || typeof data !== "object" || typeof (data as Record<string, unknown>).response !== "string") {
    throw new Error("Ollama response is missing the generated text.");
  }
  return (data as { response: string }).response;
}
