import { generateWithManagedOllama } from "../managedOllama.ts";
import { buildDiagnosisSchema, parseDiagnosis, updateClaims, type Claim, type Diagnosis } from "./diagnosis.ts";
import { diagnosticPrompt, teacherPrompt } from "./prompts.ts";

export type Lesson = {
  turns: { learner: string; teacher: string; diagnosis: Diagnosis }[];
  claims: Claim[];
};

async function generate(role: "teacher" | "diagnostician", data: object, signal: AbortSignal, learnerMessages: string[] = []) {
  const diagnosing = role === "diagnostician";
  const service = diagnosing ? "האבחון" : "המורה";
  const response = await generateWithManagedOllama({
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "dictalm-he-chat:latest",
      system: diagnosing ? diagnosticPrompt : teacherPrompt,
      prompt: JSON.stringify(data),
      format: diagnosing ? buildDiagnosisSchema(learnerMessages) : undefined,
      stream: false,
      options: { num_ctx: 8192, num_predict: 1024, temperature: diagnosing ? 0.1 : 0.3 },
    }),
  }, diagnosing ? "/diagnostician/api/generate" : undefined).catch(cause => {
    signal.throwIfAborted();
    throw new Error(`החיבור לשירות ${service} נכשל. אפשר לנסות לשלוח שוב.`, { cause });
  });
  if (!response.ok) {
    const hint = diagnosing && response.status >= 500
      ? "בדקו את זמינות שירות המודלים המקומי ונסו שוב."
      : "בדקו שהמודל טעון ונסו שוב.";
    throw new Error(`שירות ${service} החזיר שגיאה (HTTP ${response.status}). ${hint}`);
  }
  const body = await response.json().catch(() => null);
  if (!body) throw new Error(`שירות ${service} החזיר פלט לא תקין.`);
  if (body.done_reason === "length" || typeof body.response !== "string" || !body.response.trim()) {
    throw new Error(`שירות ${service} החזיר תשובה חסרה. אפשר לנסות שוב.`);
  }
  return body.response.trim() as string;
}

export async function teach(lesson: Lesson, goal: string, material: string, message: string, signal: AbortSignal, onDiagnosed?: () => void): Promise<Lesson> {
  const recent = lesson.turns.slice(-6);
  const input = {
    learning_goal: goal,
    learning_material: material,
    conversation: recent.map(({ learner, teacher }) => ({ learner, teacher })),
    learner_message: message,
  };
  const learnerMessages = [...recent.map(turn => turn.learner), message];
  const raw = await generate("diagnostician", {
    ...input,
    learner_state: {
      claims: lesson.claims,
      previous_actions: recent.map(({ diagnosis }) => ({
        action: diagnosis.next_action.type,
        target: diagnosis.next_action.target,
      })),
    },
  }, signal, learnerMessages);
  signal.throwIfAborted();
  const diagnosis = parseDiagnosis(raw, learnerMessages);
  onDiagnosed?.();
  const reply = await generate("teacher", { ...input, diagnosis }, signal);
  const teacher = reply.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/^#{1,6}\s+/gm, "").trim();
  signal.throwIfAborted();
  if (!teacher || /^[{[]|```|\b(?:learner_state|state_updates|next_action|answer_disclosure|evidence_quotes|suggested_question|CLARIFY_INPUT|ASK_DIAGNOSTIC|GIVE_HINT|WORKED_EXAMPLE|CHECK_TRANSFER)\b/i.test(teacher)) {
    throw new Error("התקבל פלט פנימי במקום תשובה. אפשר לנסות שוב.");
  }
  return {
    turns: [...lesson.turns, { learner: message, teacher, diagnosis }],
    claims: updateClaims(lesson.claims, diagnosis.state_updates),
  };
}
