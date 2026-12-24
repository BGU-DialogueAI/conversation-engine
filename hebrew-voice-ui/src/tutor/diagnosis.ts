const text = { type: "string", minLength: 1 };
const optionalText = { type: ["string", "null"] };
const choice = (...values: string[]) => ({ type: "string", enum: values });
const list = (items: object) => ({ type: "array", items });
const record = (properties: Record<string, object>) => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
});
export function buildDiagnosisSchema(messages: string[]) {
  // Constrain short replies to verbatim evidence. Longer replies can supply excerpts.
  const quote = messages.length > 0 && messages.every(message => message.length <= 120) ? choice(...new Set(messages)) : text;
  const evidence = { ...list(quote), minItems: 1 };
  return record({
    understanding: choice("insufficient_evidence", "correct_for_this_case", "partially_correct", "incorrect_for_this_case"),
    observations: list(record({ quote, finding: text })),
    hypotheses: {
      ...list(record({ description: text, confidence: choice("low", "medium", "high"), evidence_quotes: evidence })),
      maxItems: 2,
    },
    missing_information: list(text),
    next_action: record({
      type: choice("CLARIFY_INPUT", "ASK_DIAGNOSTIC", "GIVE_HINT", "EXPLAIN", "WORKED_EXAMPLE", "CHECK_TRANSFER", "CONFIRM"),
      target: text, instruction: text, suggested_question: optionalText,
      answer_disclosure: choice("none", "partial", "full"),
    }),
    state_updates: list(record({
      concept: text, claim: text, evidence_quotes: evidence, replaces_claim: optionalText,
      status: choice("suspected", "supported", "resolved", "refuted", "demonstrated"),
    })),
  });
}

export type Claim = {
  concept: string;
  claim: string;
  evidence_quotes: string[];
  replaces_claim: string | null;
  status: string;
};

export type Diagnosis = {
  understanding: "insufficient_evidence" | "correct_for_this_case" | "partially_correct" | "incorrect_for_this_case";
  observations: { quote: string; finding: string }[];
  hypotheses: { description: string; confidence: string; evidence_quotes: string[] }[];
  missing_information: string[];
  state_updates: Claim[];
  next_action: {
    type: string;
    target: string;
    instruction: string;
    suggested_question: string | null;
    answer_disclosure: string;
  };
};

type Rule = {
  type: string | string[];
  enum?: string[];
  properties?: Record<string, Rule>;
  items?: Rule;
  minItems?: number;
  maxItems?: number;
};

// Validate the same limited set of constraints sent to the local generator.
function matches(value: unknown, rule: Rule): boolean {
  if (Array.isArray(rule.type)) return value === null || typeof value === "string";
  if (rule.type === "string") {
    return typeof value === "string" && !!value.trim() && (!rule.enum || rule.enum.includes(value));
  }
  if (rule.items) {
    const itemRule = rule.items;
    return Array.isArray(value) && value.length >= (rule.minItems ?? 0)
      && value.length <= (rule.maxItems ?? Infinity) && value.every(item => matches(item, itemRule));
  }
  if (!rule.properties || !value || typeof value !== "object" || Array.isArray(value)) return false;
  const fields = Object.entries(rule.properties);
  return Object.keys(value).length === fields.length
    && fields.every(([key, field]) => Object.hasOwn(value, key) && matches(Reflect.get(value, key), field));
}

export function parseDiagnosis(raw: string, learnerMessages: string[]): Diagnosis {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("שירות האבחון החזיר JSON לא תקין. אפשר לנסות שוב.");
  }
  if (!matches(value, buildDiagnosisSchema([]) as Rule)) throw new Error("מבנה האבחון אינו תקין.");
  const diagnosis = value as Diagnosis;
  const quotes = [
    ...diagnosis.observations.map(item => item.quote),
    ...diagnosis.hypotheses.flatMap(item => item.evidence_quotes),
    ...diagnosis.state_updates.flatMap(item => item.evidence_quotes),
  ];
  if (quotes.some(quote => !learnerMessages.some(message => message.includes(quote)))) {
    throw new Error("האבחון מכיל ציטוט שלא נמצא בדברי הלומדת.");
  }
  return diagnosis;
}

export function updateClaims(previous: Claim[], updates: Claim[]) {
  let claims = [...previous];
  for (const update of updates) {
    if (update.replaces_claim && !claims.some(item =>
      item.concept === update.concept && item.claim === update.replaces_claim)) continue;
    claims = claims.filter(item => item.concept !== update.concept ||
      (item.claim !== update.replaces_claim && item.claim !== update.claim));
    claims.push(update);
  }
  return claims;
}
