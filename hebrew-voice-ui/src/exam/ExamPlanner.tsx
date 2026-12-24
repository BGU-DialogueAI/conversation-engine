import { useEffect, useState } from "react";
import { generateExamPlan, type PlannerInput, type PlannerResult } from "./planner";
import { examPlannerPresets } from "./presets";
import type { ExamSnapshot } from "./agentTypes";
import PdfUploadInspector from "./PdfUploadInspector";
import { ChevronDown } from "lucide-react";

const fieldClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:border-blue-500 focus:outline-none";

export default function ExamPlanner({ onPlanReady }: { onPlanReady?: (snapshot: ExamSnapshot | null) => void }) {
  const [studyMaterial, setStudyMaterial] = useState("");
  const [instructions, setInstructions] = useState("");
  const [difficulty, setDifficulty] = useState<PlannerInput["difficulty"]>("medium");
  const [depth, setDepth] = useState<PlannerInput["depth"]>("standard");
  const [questionBudget, setQuestionBudget] = useState(8);
  const [result, setResult] = useState<PlannerResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    if (startedAt === null) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((performance.now() - startedAt) / 1000));
    }, 250);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!studyMaterial.trim() || !Number.isInteger(questionBudget) || questionBudget < 1 || questionBudget > 50) return;
    const startTime = performance.now();
    const input: PlannerInput = { studyMaterial, instructions, difficulty, depth, questionBudget };
    setElapsedSeconds(0);
    setStartedAt(startTime);
    setBusy(true);
    setResult(null);
    onPlanReady?.(null);
    try {
      const generated = await generateExamPlan(input);
      setResult(generated);
      if (generated.plan) onPlanReady?.({ plan: generated.plan, input });
    } finally {
      setElapsedSeconds(Math.floor((performance.now() - startTime) / 1000));
      setBusy(false);
      setStartedAt(null);
    }
  }

  return <section dir="rtl" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-labelledby="exam-planner-title">
    <div className="flex flex-wrap items-center gap-3">
      <h2 id="exam-planner-title" className="text-xl font-semibold">מתכנן הבחינה (Exam Planner)</h2>
      <button type="button" aria-label={expanded ? "קפל מתכנן הבחינה" : "פתח מתכנן הבחינה"}
        aria-expanded={expanded} aria-controls="exam-planner-content" onClick={() => setExpanded(value => !value)}
        className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-slate-50 p-2 text-slate-700 hover:bg-slate-100">
        <ChevronDown aria-hidden="true" size={18} className={expanded ? "rotate-180" : ""} />
      </button>
    </div>
    <div id="exam-planner-content" className={expanded ? "mt-5 space-y-6" : "hidden"}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="mt-1 text-sm text-slate-500">יצירת תוכנית לבחינה בעל פה מחומר לימוד טקסטואלי באמצעות המודל המקומי.</p>
        </div>
        <div className="space-y-2 sm:mt-1">
          <h3 className="text-sm font-medium text-slate-600">תרחישי בדיקה מוכנים</h3>
          <div className="flex flex-wrap gap-2">
            {examPlannerPresets.map(preset => <button key={preset.id} type="button"
              onClick={() => { setStudyMaterial(preset.studyMaterial); setInstructions(preset.instructions); }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
              {preset.label}
            </button>)}
          </div>
        </div>
      </div>
      <PdfUploadInspector
        onApplyText={(text, mode) =>
          setStudyMaterial((prev) =>
            mode === "replace" || !prev.trim() ? text : `${prev.trim()}\n\n${text}`,
          )
        }
      />
      <form onSubmit={submit} className="space-y-4">
        <label className="block space-y-1 text-sm font-medium">חומר לימוד
          <textarea required value={studyMaterial} onChange={event => setStudyMaterial(event.target.value)} rows={9} className={fieldClass} placeholder="הדביקו כאן את חומר הלימוד כטקסט פשוט" />
        </label>
        <label className="block space-y-1 text-sm font-medium">הנחיות לבחינה
          <textarea value={instructions} onChange={event => setInstructions(event.target.value)} rows={3} className={fieldClass} placeholder="מטרות, דגשים או מגבלות לבחינה" />
        </label>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block space-y-1 text-sm font-medium">רמת קושי
            <select value={difficulty} onChange={event => setDifficulty(event.target.value as PlannerInput["difficulty"])} className={fieldClass}>
              <option value="easy">קלה</option><option value="medium">בינונית</option><option value="hard">קשה</option>
            </select>
          </label>
          <label className="block space-y-1 text-sm font-medium">רמת עומק
            <select value={depth} onChange={event => setDepth(event.target.value as PlannerInput["depth"])} className={fieldClass}>
              <option value="basic">בסיסית</option><option value="standard">רגילה</option><option value="deep">מעמיקה</option>
            </select>
          </label>
          <label className="block space-y-1 text-sm font-medium">תקציב שאלות כולל
            <input type="number" min="1" max="50" step="1" required value={questionBudget} onChange={event => setQuestionBudget(Number(event.target.value))} className={fieldClass} />
          </label>
        </div>
        <div className="flex items-center gap-3">
          <button disabled={busy} type="submit" className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white disabled:opacity-50">{busy ? "יוצר תוכנית..." : "יצירת תוכנית בחינה"}</button>
          {elapsedSeconds !== null && <span role="timer" aria-live="off" className="text-sm tabular-nums text-slate-600">{busy ? "זמן שחלף" : "זמן כולל"}: <span dir="ltr">{String(Math.floor(elapsedSeconds / 60)).padStart(2, "0")}:{String(elapsedSeconds % 60).padStart(2, "0")}</span></span>}
        </div>
      </form>

      {result && <div className="space-y-4" aria-live="polite">
        {result.plan ? <div className="space-y-4">
          <div className="rounded-xl bg-blue-50 p-4">
            <h3 className="text-lg font-semibold">{result.plan.title}</h3>
            <p className="text-sm text-slate-600">{result.plan.topics.length} נושאים · {questionBudget} שאלות מוקצות</p>
          </div>
          {result.plan.topics.map((topic, index) => <article key={index} className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">{topic.name}</h4><span className="rounded-full bg-slate-100 px-3 py-1 text-sm">{topic.question_budget} שאלות</span></div>
            <p className="text-sm"><strong>מושגים מרכזיים:</strong> {topic.concepts.join(" · ")}</p>
            <div className="text-sm"><strong>ידע מצופה:</strong><ul className="list-disc ps-5">{topic.expected_knowledge.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}</ul></div>
            <div className="text-sm"><strong>שאלות בסיס ותשובות צפויות:</strong><ol className="list-decimal ps-5 space-y-2">{topic.baseline_questions.map((item, itemIndex) => <li key={itemIndex}><span>{item.question}</span><p className="text-slate-600">{item.expected_answer}</p></li>)}</ol></div>
          </article>)}
        </div> : <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700">לא נוצרה תוכנית תקינה. פרטי השגיאה זמינים בחלונית הפיתוח.</p>}
        <details className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <summary className="cursor-pointer font-medium">נתוני פיתוח</summary>
          <div className="mt-4 space-y-4 text-sm">
            <p>זמן עיבוד: {result.processingTimeMs.toFixed(0)} אלפיות שנייה</p>
            <div><strong>שגיאות אימות</strong><pre dir="ltr" className="mt-1 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3 text-left">{result.validationErrors.length ? result.validationErrors.join("\n") : "None"}</pre></div>
            <div><strong>Prompt מלא</strong><pre dir="auto" className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3">{result.prompt}</pre></div>
            <div><strong>תשובת מודל גולמית</strong><pre dir="auto" className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3">{result.rawResponse || "(empty)"}</pre></div>
            <div><strong>JSON מפוענח</strong><pre dir="ltr" className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3 text-left">{JSON.stringify(result.parsedJson, null, 2) ?? "null"}</pre></div>
            {result.attempts.length > 1 && <details className="rounded-lg border border-slate-200 bg-white p-3">
              <summary className="cursor-pointer font-medium">ניסיון ראשון שנדחה</summary>
              <div className="mt-3 space-y-3">
                <p>זמן עיבוד: {result.attempts[0].processingTimeMs.toFixed(0)} אלפיות שנייה</p>
                <pre dir="ltr" className="overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-left">{result.attempts[0].validationErrors.join("\n")}</pre>
                <pre dir="auto" className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{result.attempts[0].prompt}</pre>
                <pre dir="auto" className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{result.attempts[0].rawResponse}</pre>
              </div>
            </details>}
          </div>
        </details>
      </div>}
    </div>
  </section>;
}
