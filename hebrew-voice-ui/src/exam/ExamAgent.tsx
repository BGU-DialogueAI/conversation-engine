import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { answerExamQuestion, endExam, startExam } from "./agent";
import { requestAgentDecision } from "./agentOllama";
import { validateExamPlan } from "./planner";
import type { AgentTrace, ExamSnapshot, ExamState } from "./agentTypes";
import { useExamSpeech, type ExamSttBackend, type ExamTtsModel } from "./useExamSpeech";
import type { EvaluationSource } from "./evaluator";

const STORAGE_KEY = "conversation-engine.exam-agent-v1";

type SavedExam = {
  schemaVersion: 1;
  snapshot: ExamSnapshot;
  state: ExamState;
  lastStepTrace: AgentTrace;
  lastModelTrace: AgentTrace | null;
};

function readSavedExam(): SavedExam | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const saved = value as Partial<SavedExam>;
    if (saved.schemaVersion !== 1 || !saved.snapshot?.plan || !saved.snapshot.input || !saved.state || !saved.lastStepTrace) return null;
    const budget = saved.snapshot.input.questionBudget;
    if (validateExamPlan(saved.snapshot.plan, budget).length > 0) return null;
    if (!Array.isArray(saved.state.transcript) || !Array.isArray(saved.state.askedByTopic) || !Array.isArray(saved.state.examinedTopicIndices)) return null;
    if (!saved.state.transcript.every(message => message && (message.role === "examiner" || message.role === "student") && typeof message.text === "string")) return null;
    if (!["active", "completed", "ended"].includes(saved.state.status)) return null;
    if (saved.state.questionsAsked + saved.state.questionsRemaining !== budget) return null;
    return saved as SavedExam;
  } catch {
    return null;
  }
}

export function hasActiveSavedExam(): boolean {
  return readSavedExam()?.state.status === "active";
}

export function readCompletedExam(): EvaluationSource | null {
  const saved = readSavedExam();
  return saved && saved.state.status !== "active" ? { snapshot: saved.snapshot, state: saved.state } : null;
}

export default function ExamAgent({ snapshot, onActiveChange, onEvaluationSourceChange, sttBackend, ttsModel }: {
  snapshot: ExamSnapshot | null;
  onActiveChange: (active: boolean) => void;
  onEvaluationSourceChange: (source: EvaluationSource | null) => void;
  sttBackend: ExamSttBackend;
  ttsModel: ExamTtsModel;
}) {
  const [session, setSession] = useState<SavedExam | null>(readSavedExam);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [storageError, setStorageError] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const requestController = useRef<AbortController | null>(null);
  const operationId = useRef(0);
  const transcriptView = useRef<HTMLDivElement | null>(null);
  const speech = useExamSpeech(text => setAnswer(previous => [previous.trim(), text].filter(Boolean).join(" ")));

  useEffect(() => {
    onActiveChange(session?.state.status === "active");
  }, [onActiveChange, session?.state.status]);

  useEffect(() => {
    onEvaluationSourceChange(session && session.state.status !== "active" ? { snapshot: session.snapshot, state: session.state } : null);
  }, [onEvaluationSourceChange, session]);

  useEffect(() => {
    const view = transcriptView.current;
    if (view) view.scrollTop = view.scrollHeight;
  }, [session?.state.transcript.length]);

  function saveSession(nextSession: SavedExam) {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(nextSession));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
    setSession(nextSession);
  }

  function begin() {
    if (!snapshot) return;
    onEvaluationSourceChange(null);
    speech.stopSpeech();
    speech.cancelTranscription();
    try {
      const step = startExam(snapshot);
      saveSession({ schemaVersion: 1, snapshot, state: step.state, lastStepTrace: step.trace, lastModelTrace: null });
      setAnswer("");
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session || busy || speech.transcriptionStatus !== "idle" || !answer.trim()) return;
    speech.stopSpeech();
    const currentOperation = ++operationId.current;
    const controller = new AbortController();
    requestController.current = controller;
    setBusy(true);
    setError("");
    try {
      const step = await answerExamQuestion(session.snapshot, session.state, answer, requestAgentDecision, controller.signal);
      if (currentOperation !== operationId.current) return;
      saveSession({
        ...session,
        state: step.state,
        lastStepTrace: step.trace,
        lastModelTrace: step.trace.prompt ? step.trace : session.lastModelTrace,
      });
      if (step.error) setError(step.error);
      else setAnswer("");
    } catch (cause) {
      if (currentOperation === operationId.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (currentOperation === operationId.current) {
        requestController.current = null;
        setBusy(false);
      }
    }
  }

  function finish() {
    if (!session) return;
    speech.stopSpeech();
    speech.cancelTranscription();
    operationId.current += 1;
    requestController.current?.abort();
    requestController.current = null;
    const step = endExam(session.state);
    saveSession({ ...session, state: step.state, lastStepTrace: step.trace });
    setBusy(false);
    setError("");
  }

  function downloadTranscript() {
    if (!session) return;
    const document = {
      schemaVersion: 1,
      plan: session.snapshot.plan,
      examinationSettings: session.snapshot.input,
      status: session.state.status,
      questionsAsked: session.state.questionsAsked,
      questionsRemaining: session.state.questionsRemaining,
      examinedTopicIndices: session.state.examinedTopicIndices,
      transcript: session.state.transcript,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(document, null, 2)], { type: "application/json" }));
    const link = window.document.createElement("a");
    link.href = url;
    link.download = "exam-transcript.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const state = session?.state;
  const totalBudget = session?.snapshot.input.questionBudget ?? snapshot?.input.questionBudget ?? 0;
  const currentTopic = state?.currentTopicIndex === null || state?.currentTopicIndex === undefined
    ? null : session?.snapshot.plan.topics[state.currentTopicIndex];

  return <section dir="rtl" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-labelledby="exam-agent-title">
    <div className="flex flex-wrap items-center gap-3">
      <h2 id="exam-agent-title" className="text-xl font-semibold">הסוכן הבוחן (Exam Agent)</h2>
      <button type="button" aria-label={expanded ? "קפל את הסוכן הבוחן" : "פתח את הסוכן הבוחן"}
        aria-expanded={expanded} aria-controls="exam-agent-content" onClick={() => setExpanded(value => !value)}
        className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-slate-50 p-2 text-slate-700 hover:bg-slate-100">
        <ChevronDown aria-hidden="true" size={18} className={expanded ? "rotate-180" : ""} />
      </button>
    </div>
    <div id="exam-agent-content" className={expanded ? "mt-5 space-y-5" : "hidden"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-sm text-slate-500">בחינה אדפטיבית המבוססת על התוכנית שנוצרה, עם אפשרות להשמעת שאלות ולהקלטת תשובות.</p>
        {snapshot && state?.status !== "active" && <button type="button" onClick={begin} className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white">התחל בחינה</button>}
      </div>

    {!session && !snapshot && <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">לאחר יצירת תוכנית בחינה תקינה ניתן להתחיל בבחינה.</p>}
    {session && <>
      <div className="grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-3">
        <p><strong>מצב:</strong> {state?.status === "active" ? "פעילה" : state?.status === "completed" ? "הושלמה" : "הסתיימה ידנית"}</p>
        <p><strong>נושא נוכחי:</strong> {currentTopic?.name ?? "—"}</p>
        <p><strong>שאלות:</strong> {state?.questionsAsked} מתוך {totalBudget} · נותרו {state?.questionsRemaining}</p>
        <p className="sm:col-span-3"><strong>נושאים שנבדקו:</strong> {state?.examinedTopicIndices.map(index => session.snapshot.plan.topics[index]?.name).join(" · ") || "—"}</p>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="התקדמות הבחינה" aria-valuemin={0} aria-valuemax={totalBudget} aria-valuenow={state?.questionsAsked}>
        <div className="h-full rounded-full bg-blue-500" style={{ width: `${totalBudget ? (state?.questionsAsked ?? 0) / totalBudget * 100 : 0}%` }} />
      </div>
      <div ref={transcriptView} className="max-h-[32rem] space-y-3 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/60 p-4" aria-live="polite">
        {state?.transcript.map((message, index) => <div key={index} className={`max-w-[90%] rounded-xl p-3 text-sm whitespace-pre-wrap ${message.role === "examiner" ? "bg-white border border-slate-200" : "mr-auto bg-blue-50"}`}>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-500">
            <span>{message.role === "examiner" ? `בוחן · שאלה ${message.questionNumber}` : "סטודנט"}</span>
            {message.role === "examiner" && <button type="button"
              onClick={() => speech.spokenQuestion === message.questionNumber && speech.speechStatus !== "idle"
                ? speech.stopSpeech() : void speech.speakQuestion(message.text, message.questionNumber!, ttsModel)}
              disabled={speech.transcriptionStatus !== "idle"}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              aria-label={speech.spokenQuestion === message.questionNumber && speech.speechStatus !== "idle" ? `עצור השמעת שאלה ${message.questionNumber}` : `השמע שאלה ${message.questionNumber}`}>
              {speech.spokenQuestion === message.questionNumber && speech.speechStatus !== "idle"
                ? speech.speechStatus === "generating" ? "מכין שמע… · עצור" : "עצור השמעה"
                : "השמע שאלה"}
            </button>}
          </div>
          <p dir="auto">{message.text}</p>
        </div>)}
      </div>
      {state?.status === "active" ? <div className="space-y-3">
        <form onSubmit={submit} className="space-y-2">
          <label htmlFor="exam-agent-answer" className="block text-sm font-medium">תשובת הסטודנט</label>
          <textarea id="exam-agent-answer" value={answer} onChange={event => setAnswer(event.target.value)} rows={3}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 focus:border-blue-500 focus:outline-none" />
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={busy || speech.transcriptionStatus !== "idle" || !answer.trim()} className="rounded-lg bg-blue-600 px-4 py-2 font-medium text-white disabled:opacity-50">{busy ? "מעבד תשובה..." : "שלח תשובה"}</button>
            {speech.transcriptionStatus === "idle" ? <button type="button" disabled={busy} onClick={() => void speech.startRecording(sttBackend)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium disabled:opacity-50">הקלט תשובה</button>
              : speech.transcriptionStatus === "recording" ? <button type="button" onClick={speech.stopRecording}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium">סיים הקלטה ותמלל</button>
                : <button type="button" onClick={speech.cancelTranscription}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium">{speech.transcriptionStatus === "requesting" ? "בטל הקלטה" : "בטל תמלול"}</button>}
            <span className="text-xs text-slate-500" role="status">{speech.transcriptionStatus === "requesting" ? "ממתין למיקרופון…" : speech.transcriptionStatus === "recording" ? "מקליט…" : speech.transcriptionStatus === "transcribing" ? "מתמלל…" : `תמלול: ${sttBackend} · השמעה: ${ttsModel}`}</span>
          </div>
          <p className="text-xs text-slate-500">התמלול מתווסף לשדה התשובה וניתן לעריכה לפני השליחה.</p>
        </form>
          <button type="button" onClick={finish} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium">סיים בחינה</button>
      </div> : <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm font-medium">{state?.status === "completed" ? "תקציב השאלות הושלם והבחינה הסתיימה." : "הבחינה הסתיימה לפני מיצוי התקציב."}</p>
        <button type="button" onClick={downloadTranscript} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium">הורד תמליל JSON</button>
      </div>}
      {state?.status !== "active" && <details className="rounded-xl border border-slate-200 bg-slate-50 p-4">
        <summary className="cursor-pointer font-medium">נתוני פיתוח של הסוכן</summary>
        <div className="mt-4 space-y-3 text-sm">
          <p>פעולה אחרונה: <span dir="ltr">{session.lastStepTrace.action ?? "—"}</span></p>
          <p>זמן עיבוד המודל האחרון: {session.lastModelTrace?.processingTimeMs.toFixed(0) ?? "—"} אלפיות שנייה</p>
          <div><strong>שגיאות אימות</strong><pre dir="ltr" className="mt-1 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3 text-left">{(session.lastStepTrace.validationErrors.length ? session.lastStepTrace.validationErrors : session.lastModelTrace?.validationErrors ?? []).join("\n") || "None"}</pre></div>
          <div><strong>Prompt אחרון למודל</strong><pre dir="auto" className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3">{session.lastModelTrace?.prompt || "(none)"}</pre></div>
          <div><strong>תגובה גולמית אחרונה</strong><pre dir="auto" className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3">{session.lastModelTrace?.rawResponse || "(none)"}</pre></div>
          {(session.lastModelTrace?.attempts ?? []).filter(attempt => attempt.validationErrors.length > 0).map((attempt, index) =>
            <details key={index} className="rounded-lg border border-slate-200 bg-white p-3">
              <summary className="cursor-pointer font-medium">ניסיון לא תקין {index + 1}</summary>
              <p className="mt-2">שגיאות: {attempt.validationErrors.join(" ")}</p>
              <p>זמן עיבוד: {attempt.processingTimeMs.toFixed(0)} אלפיות שנייה</p>
              <strong>Prompt</strong><pre dir="auto" className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{attempt.prompt}</pre>
              <strong>תגובה גולמית</strong><pre dir="auto" className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{attempt.rawResponse || "(none)"}</pre>
            </details>)}
        </div>
      </details>}
    </>}
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {speech.speechError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{speech.speechError}</p>}
    {storageError && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">שמירת הבחינה בכרטיסייה נכשלה. אפשר להוריד את התמליל בסיום.</p>}
    </div>
  </section>;
}
