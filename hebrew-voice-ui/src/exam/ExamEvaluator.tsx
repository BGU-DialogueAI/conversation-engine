import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { collectAskedQuestions, evaluateExam, type EvaluationResult, type EvaluationSource } from "./evaluator";

function FeedbackList({ title, items }: { title: string; items: string[] }) {
  return <div>
    <h4 className="font-semibold">{title}</h4>
    {items.length ? <ul className="mt-1 list-inside list-disc space-y-1">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
      : <p className="mt-1 text-slate-500">לא צוינו.</p>}
  </div>;
}

export default function ExamEvaluator({ source }: { source: EvaluationSource | null }) {
  const [expanded, setExpanded] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<EvaluationResult | null>(null);
  const controller = useRef<AbortController | null>(null);
  const asked = source ? collectAskedQuestions(source.state) : [];
  const questionByNumber = new Map(asked.map(item => [item.questionNumber, item]));

  useEffect(() => () => controller.current?.abort(), []);

  async function generate() {
    if (!source || !asked.length || busy) return;
    const nextController = new AbortController();
    controller.current = nextController;
    setBusy(true);
    setResult(null);
    try {
      const evaluation = await evaluateExam(source, undefined, nextController.signal);
      if (!nextController.signal.aborted) setResult(evaluation);
    } finally {
      if (controller.current === nextController) {
        controller.current = null;
        setBusy(false);
      }
    }
  }

  const report = result?.report;
  return <section dir="rtl" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-labelledby="exam-evaluator-title">
    <div className="flex flex-wrap items-center gap-3">
      <h2 id="exam-evaluator-title" className="text-xl font-semibold">מעריך הבחינה (Exam Evaluator)</h2>
      <button type="button" aria-label={expanded ? "קפל את מעריך הבחינה" : "פתח את מעריך הבחינה"}
        aria-expanded={expanded} aria-controls="exam-evaluator-content" onClick={() => setExpanded(value => !value)}
        className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-slate-50 p-2 text-slate-700 hover:bg-slate-100">
        <ChevronDown aria-hidden="true" size={18} className={expanded ? "rotate-180" : ""} />
      </button>
    </div>
    <div id="exam-evaluator-content" className={expanded ? "mt-5 space-y-5" : "hidden"}>
      <p className="text-sm text-slate-500">הערכת התשובות שניתנו בפועל על בסיס חומר הלימוד והתוכנית.</p>
      {!source ? <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">אפשר להפיק דוח לאחר סיום הבחינה.</p>
        : <>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void generate()} disabled={busy || asked.length === 0}
              className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white disabled:opacity-50">{busy ? "מפיק דוח…" : report ? "הפק דוח מחדש" : "הפק דוח הערכה"}</button>
            <span className="text-sm text-slate-500">{asked.length} שאלות שנשאלו · {asked.filter(item => item.answer !== null).length} תשובות{source.state.status === "ended" ? " · הבחינה הסתיימה מוקדם" : ""}</span>
          </div>
          {report && <div className="space-y-5">
            <div className="rounded-xl bg-blue-50 p-5 text-center">
              <p className="text-sm font-medium text-blue-800">ציון סופי{report.partial ? " · הערכה חלקית" : ""}</p>
              <p className="text-5xl font-bold text-blue-700" dir="ltr">{report.final_score}/100</p>
              <p className="mt-2 text-xs text-blue-800">ממוצע {report.answered_count + report.unanswered_count} השאלות שנשאלו; {report.unanswered_count} ללא תשובה קיבלו 0. שאלות שלא נשאלו אינן נכללות.</p>
            </div>
            <div className="space-y-3">
              <h3 className="font-semibold">פירוט שאלות ותשובות</h3>
              {report.question_evaluations.slice().sort((a, b) => a.question_number - b.question_number).map(item => {
                const question = questionByNumber.get(item.question_number);
                return <div key={item.question_number} className="rounded-xl border border-slate-200 p-4 text-sm space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">שאלה {item.question_number} · {source.snapshot.plan.topics[question?.topicIndex ?? -1]?.name}</h4><strong>{item.score}/100</strong></div>
                  <p><strong>שאלה:</strong> <span dir="auto">{question?.question}</span></p>
                  <p><strong>תשובת הסטודנט:</strong> <span dir="auto">{question?.answer ?? "לא ניתנה תשובה"}</span></p>
                  <p><strong>תשובה מצופה:</strong> <span dir="auto">{item.expected_answer}</span></p>
                  <p><strong>נימוק:</strong> {item.rationale}</p>
                </div>;
              })}
            </div>
            <div className="rounded-xl bg-slate-50 p-4 text-sm space-y-3">
              <h3 className="font-semibold">שליטה בנושאים שנבדקו</h3>
              {report.topic_evaluations.map(item => <p key={item.topic_index}><strong>{source.snapshot.plan.topics[item.topic_index]?.name} · {item.mastery}:</strong> {item.rationale}</p>)}
            </div>
            <div className="grid gap-4 rounded-xl border border-slate-200 p-4 text-sm sm:grid-cols-2">
              <FeedbackList title="נקודות חוזק" items={report.strengths} />
              <FeedbackList title="נקודות חולשה" items={report.weaknesses} />
              <FeedbackList title="טעויות" items={report.mistakes} />
              <FeedbackList title="פערי ידע" items={report.knowledge_gaps} />
              <FeedbackList title="המלצות לשיפור וללמידה" items={report.recommendations} />
            </div>
            <div className="space-y-3 text-sm">
              <p className="rounded-xl bg-blue-50 p-4"><strong>משוב לסטודנט:</strong> {report.student_feedback}</p>
              <p className="rounded-xl bg-slate-50 p-4"><strong>משוב למרצה או למנחה:</strong> {report.instructor_feedback}</p>
            </div>
          </div>}
          {result && !report && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">הדוח שהחזיר המודל אינו תקין. אפשר לבדוק את השגיאות בחלונית הפיתוח ולהפיק דוח מחדש.</p>}
          {result && <details className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <summary className="cursor-pointer font-medium">נתוני פיתוח של המעריך</summary>
            <div className="mt-4 space-y-3 text-sm">
              <p>זמן עיבוד: {(result.processingTimeMs / 1000).toFixed(1)} שניות</p>
              <div><strong>שגיאות אימות</strong><pre dir="ltr" className="mt-1 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3 text-left">{result.validationErrors.join("\n") || "None"}</pre></div>
              <div><strong>Prompt מלא</strong><pre dir="auto" className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3">{result.prompt}</pre></div>
              <div><strong>פלט גולמי של המודל</strong><pre dir="auto" className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3">{result.rawResponse || "(none)"}</pre></div>
              <div><strong>JSON מפוענח</strong><pre dir="auto" className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3">{JSON.stringify(result.parsedJson, null, 2)}</pre></div>
              <div><strong>JSON מעובד</strong><pre dir="auto" className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3">{JSON.stringify(result.report, null, 2)}</pre></div>
              {result.attempts.filter(attempt => attempt.validationErrors.length > 0).map((attempt, index) =>
                <details key={index} className="rounded-lg border border-slate-200 bg-white p-3">
                  <summary className="cursor-pointer">ניסיון לא תקין {index + 1}</summary>
                  <p>שגיאות: {attempt.validationErrors.join(" ")}</p>
                  <pre dir="auto" className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{attempt.rawResponse || "(none)"}</pre>
                </details>)}
            </div>
          </details>}
        </>}
    </div>
  </section>;
}
