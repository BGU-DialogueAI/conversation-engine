export const evaluatorSchema = {
  type: "object",
  properties: {
    question_evaluations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          question_number: { type: "integer" },
          score: { type: "integer" },
          rationale: { type: "string" },
          expected_answer: { type: "string" },
        },
        required: ["question_number", "score", "rationale", "expected_answer"],
        additionalProperties: false,
      },
    },
    topic_evaluations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          topic_index: { type: "integer" },
          mastery: { type: "string" },
          rationale: { type: "string" },
        },
        required: ["topic_index", "mastery", "rationale"],
        additionalProperties: false,
      },
    },
    strengths: { type: "array", items: { type: "string" } },
    weaknesses: { type: "array", items: { type: "string" } },
    mistakes: { type: "array", items: { type: "string" } },
    knowledge_gaps: { type: "array", items: { type: "string" } },
    recommendations: { type: "array", items: { type: "string" } },
    student_feedback: { type: "string" },
    instructor_feedback: { type: "string" },
    final_score: { type: "integer" },
  },
  required: ["question_evaluations", "topic_evaluations", "strengths", "weaknesses", "mistakes", "knowledge_gaps", "recommendations", "student_feedback", "instructor_feedback", "final_score"],
  additionalProperties: false,
} as const;

export function schemaForExam(questionCount: number, topicCount: number) {
  return {
    ...evaluatorSchema,
    properties: {
      ...evaluatorSchema.properties,
      question_evaluations: { ...evaluatorSchema.properties.question_evaluations, minItems: questionCount, maxItems: questionCount },
      topic_evaluations: { ...evaluatorSchema.properties.topic_evaluations, minItems: topicCount, maxItems: topicCount },
    },
  };
}
