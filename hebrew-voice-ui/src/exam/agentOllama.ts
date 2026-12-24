import { generateWithManagedOllama } from "../managedOllama.ts";
import { agentDecisionSchema } from "./agentDecisionSchema.ts";

export async function requestAgentDecision(prompt: string, signal?: AbortSignal): Promise<{ rawResponse: string; processingTimeMs: number }> {
  const started = performance.now();
  const response = await generateWithManagedOllama({
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "dictalm-he-chat:latest",
      prompt,
      stream: false,
      format: agentDecisionSchema,
      options: { temperature: 0.2 },
    }),
  });
  if (!response.ok) throw new Error(`Ollama returned HTTP ${response.status}.`);
  const data: unknown = await response.json();
  if (!data || typeof data !== "object" || typeof (data as Record<string, unknown>).response !== "string") {
    throw new Error("Ollama response is missing the generated text.");
  }
  return { rawResponse: (data as { response: string }).response, processingTimeMs: performance.now() - started };
}
