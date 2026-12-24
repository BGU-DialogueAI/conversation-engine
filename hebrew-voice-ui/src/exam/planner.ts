import { generateWithManagedOllama } from "../managedOllama.ts";
import { buildExamPrompt, buildExamRetryPrompt } from "./prompts.ts";
import { examPlanSchema } from "./examPlanSchema.ts";

export type PlannerInput = {
  studyMaterial: string;
  instructions: string;
  difficulty: "easy" | "medium" | "hard";
  depth: "basic" | "standard" | "deep";
  questionBudget: number;
};

export type ExamPlan = {
  title: string;
  topics: {
    name: string;
    concepts: string[];
    expected_knowledge: string[];
    question_budget: number;
    baseline_questions: { question: string; expected_answer: string }[];
  }[];
};

export type PlannerResult = {
  prompt: string;
  rawResponse: string;
  parsedJson: unknown;
  processingTimeMs: number;
  validationErrors: string[];
  plan: ExamPlan | null;
  attempts: PlannerAttempt[];
};

export type PlannerAttempt = {
  prompt: string;
  rawResponse: string;
  parsedJson: unknown;
  processingTimeMs: number;
  validationErrors: string[];
};

function nonemptyString(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function nonemptyStringArray(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every(nonemptyString);
}

export function validateExamPlan(value: unknown, budget: number): string[] {
  const errors: string[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) return ["Plan must be a JSON object."];
  const plan = value as Record<string, unknown>;
  if (!nonemptyString(plan.title)) errors.push("title must be a nonempty string.");
  if (!Array.isArray(plan.topics) || plan.topics.length === 0) {
    errors.push("topics must be a nonempty array.");
    return errors;
  }
  if (plan.topics.length > budget) errors.push("Topic count cannot exceed the question budget.");
  let allocated = 0;
  plan.topics.forEach((value: unknown, index: number) => {
    const path = `topics[${index}]`;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      errors.push(`${path} must be an object.`);
      return;
    }
    const topic = value as Record<string, unknown>;
    if (!nonemptyString(topic.name)) errors.push(`${path}.name must be a nonempty string.`);
    if (!nonemptyStringArray(topic.concepts)) errors.push(`${path}.concepts must be a nonempty string array.`);
    if (!nonemptyStringArray(topic.expected_knowledge)) errors.push(`${path}.expected_knowledge must be a nonempty string array.`);
    if (!Number.isInteger(topic.question_budget) || (topic.question_budget as number) < 1) {
      errors.push(`${path}.question_budget must be a positive integer.`);
    } else {
      allocated += topic.question_budget as number;
    }
    if (!Array.isArray(topic.baseline_questions) || topic.baseline_questions.length === 0) {
      errors.push(`${path}.baseline_questions must be a nonempty array.`);
    } else {
      topic.baseline_questions.forEach((item: unknown, questionIndex: number) => {
        const questionPath = `${path}.baseline_questions[${questionIndex}]`;
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          errors.push(`${questionPath} must be an object.`);
          return;
        }
        const question = item as Record<string, unknown>;
        if (!nonemptyString(question.question)) errors.push(`${questionPath}.question must be a nonempty string.`);
        if (!nonemptyString(question.expected_answer)) errors.push(`${questionPath}.expected_answer must be a nonempty string.`);
      });
    }
  });
  if (allocated !== budget) errors.push(`Topic budgets sum to ${allocated}; expected ${budget}.`);
  return errors;
}

export function parseExamPlan(rawResponse: string, budget: number): { parsedJson: unknown; validationErrors: string[]; plan: ExamPlan | null } {
  let parsedJson: unknown = null;
  try {
    const clean = rawResponse.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    parsedJson = JSON.parse(clean);
  } catch (error) {
    return { parsedJson, validationErrors: [`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`], plan: null };
  }
  const validationErrors = validateExamPlan(parsedJson, budget);
  return { parsedJson, validationErrors, plan: validationErrors.length === 0 ? parsedJson as ExamPlan : null };
}

export async function generateExamPlan(input: PlannerInput): Promise<PlannerResult> {
  const started = performance.now();
  const attempts: PlannerAttempt[] = [];
  let plan: ExamPlan | null = null;
  for (let index = 0; index < 2; index += 1) {
    const prompt = index === 0 ? buildExamPrompt(input) : buildExamRetryPrompt(input, attempts[index - 1].validationErrors);
    const attemptStarted = performance.now();
    let rawResponse = "";
    let parsedJson: unknown = null;
    let validationErrors: string[];
    try {
      const response = await generateWithManagedOllama({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "dictalm-he-chat:latest", prompt, stream: false, format: examPlanSchema, options: { temperature: 0.2 } }),
      });
      if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}.`);
      const data: unknown = await response.json();
      if (!data || typeof data !== "object" || typeof (data as Record<string, unknown>).response !== "string") {
        throw new Error("Ollama response is missing the generated text.");
      }
      rawResponse = (data as { response: string }).response;
      ({ parsedJson, validationErrors, plan } = parseExamPlan(rawResponse, input.questionBudget));
    } catch (error) {
      validationErrors = [error instanceof Error ? error.message : String(error)];
      attempts.push({ prompt, rawResponse, parsedJson, processingTimeMs: performance.now() - attemptStarted, validationErrors });
      break;
    }
    attempts.push({ prompt, rawResponse, parsedJson, processingTimeMs: performance.now() - attemptStarted, validationErrors });
    if (plan) break;
  }
  const latest = attempts[attempts.length - 1];
  return { ...latest, processingTimeMs: performance.now() - started, plan, attempts };
}
