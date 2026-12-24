export const agentDecisionSchema = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["follow_up", "clarify", "challenge"] },
    question: { type: "string", minLength: 1 },
  },
  required: ["action", "question"],
  additionalProperties: false,
} as const;
