import type { ExamPlan, PlannerInput } from "./planner.ts";

export type ExamSnapshot = {
  plan: ExamPlan;
  input: PlannerInput;
};

export type AgentAction = "baseline" | "follow_up" | "clarify" | "challenge" | "next_topic" | "finish" | "end_early";

export type ExamMessage = {
  role: "examiner" | "student";
  text: string;
  topicIndex: number;
  questionNumber?: number;
  action?: AgentAction;
};

export type ExamState = {
  status: "active" | "completed" | "ended";
  currentTopicIndex: number | null;
  examinedTopicIndices: number[];
  askedByTopic: number[];
  questionsAsked: number;
  questionsRemaining: number;
  transcript: ExamMessage[];
  lastAction: AgentAction;
};

export type AgentTrace = {
  prompt: string;
  rawResponse: string;
  action: AgentAction | null;
  processingTimeMs: number;
  validationErrors: string[];
  attempts?: { prompt: string; rawResponse: string; processingTimeMs: number; validationErrors: string[] }[];
};

export type AgentStep = {
  state: ExamState;
  trace: AgentTrace;
  error: string | null;
};
