export const examPlanSchema = {
  type: "object",
  properties: {
    title: { type: "string" },
    topics: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          concepts: { type: "array", items: { type: "string" } },
          expected_knowledge: { type: "array", items: { type: "string" } },
          question_budget: { type: "integer" },
          baseline_questions: {
            type: "array",
            items: {
              type: "object",
              properties: {
                question: { type: "string" },
                expected_answer: { type: "string" },
              },
              required: ["question", "expected_answer"],
              additionalProperties: false,
            },
          },
        },
        required: ["name", "concepts", "expected_knowledge", "question_budget", "baseline_questions"],
        additionalProperties: false,
      },
    },
  },
  required: ["title", "topics"],
  additionalProperties: false,
} as const;
