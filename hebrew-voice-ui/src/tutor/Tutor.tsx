import { Mic, Square } from "lucide-react";
import type { PipecatClient } from "@pipecat-ai/client-js";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { ContinuousVoice } from "../voice/continuous";
import { BlueVoice } from "../voice/blueVoice";
import PdfUploadInspector from "../exam/PdfUploadInspector";
import type { Diagnosis } from "./diagnosis";
import { useExamSpeech, type ExamSttBackend, type ExamTtsModel } from "../exam/useExamSpeech";
import { teach, type Lesson } from "./lesson";

type Props = { active: boolean; sttBackend: ExamSttBackend; ttsModel: ExamTtsModel;
  client: PipecatClient | null; connected: boolean;
  registerVoiceHandler: (handler: (data: unknown) => void) => void };
type Stage = "diagnosing" | "teaching" | null;
const initialLesson: Lesson = { turns: [], claims: [] };
const field = "w-full rounded-xl border border-slate-300 bg-white p-3 disabled:bg-slate-50";
const button = "rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";

export default function Tutor({ active, sttBackend, ttsModel, client, connected, registerVoiceHandler }: Props) {
  const blueVoice = useContext(BlueVoice);
  const [goal, setGoal] = useState("");
  const [material, setMaterial] = useState("");
  const [draft, setDraft] = useState("");
  const [lesson, setLesson] = useState(initialLesson);
  const [stage, setStage] = useState<Stage>(null);
  const busy = stage !== null;
  const [beforeVoice, setBeforeVoice] = useState<string | null>(null);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const continuous = useRef<ContinuousVoice | null>(null);
  const lessonRef = useRef(lesson);
  const spokenTurnIndex = useRef<number | null>(null);
  const [voiceStatus, setVoiceStatus] = useState("");
  const [liveQuestion, setLiveQuestion] = useState("");
  const [responseTime, setResponseTime] = useState<number | null>(null);
  const [lessonKey, setLessonKey] = useState(0);
  const started = lesson.turns.length > 0;
  lessonRef.current = lesson;

  useEffect(() => {
    registerVoiceHandler(data => continuous.current?.receive(data as Parameters<ContinuousVoice["receive"]>[0]));
    return () => registerVoiceHandler(() => {});
  }, [registerVoiceHandler]);

  useEffect(() => {
    if (active && connected) return;
    stopContinuous();
  }, [active, connected]);

  function stopContinuous() {
    const session = continuous.current;
    if (!session) return;
    session.stop();
    continuous.current = null;
    pending.current?.abort();
    pending.current = null;
    spokenTurnIndex.current = null;
    setStage(null);
    setVoiceStatus("");
  }

  async function startContinuous() {
    if (!client || !connected || continuous.current || busy) return;
    setResponseTime(null);
    const session = new ContinuousVoice(client, { backend: sttBackend, model: ttsModel,
      voice: blueVoice, mode: "tutor" }, {
      status: setVoiceStatus,
      activity: () => {},
      timing: (stage, seconds) => { if (stage === "firstAudio") setResponseTime(seconds); },
      answer: text => {
        const index = spokenTurnIndex.current;
        if (index === null) return;
        const previous = lessonRef.current;
        if (!previous.turns[index]) return;
        const turns = [...previous.turns];
        turns[index] = { ...turns[index], teacher: text };
        lessonRef.current = { ...previous, turns };
        setLesson(lessonRef.current);
      },
      question: (text) => {
        spokenTurnIndex.current = null;
        const controller = new AbortController();
        pending.current?.abort();
        pending.current = controller;
        setLiveQuestion(text);
        setError("");
        setResponseTime(null);
        setStage("diagnosing");
        void teach(lessonRef.current, goal.trim(), material.trim(), text, controller.signal,
          () => { if (!controller.signal.aborted) setStage("teaching"); })
          .then(next => {
            if (controller.signal.aborted) return;
            lessonRef.current = next;
            setLesson(next);
            spokenTurnIndex.current = next.turns.length - 1;
            setLiveQuestion("");
            session.speak(next.turns[next.turns.length - 1].teacher);
          })
          .catch(cause => {
            if (!controller.signal.aborted) {
              session.cancelReply();
              setLiveQuestion("");
              setError(cause instanceof Error ? cause.message : String(cause));
            }
          })
          .finally(() => {
            if (pending.current === controller) {
              pending.current = null;
              setStage(null);
            }
          });
      },
      interrupted: () => {
        pending.current?.abort();
        pending.current = null;
        setLiveQuestion("");
        setStage(null);
      },
      error: message => { stopContinuous(); setError(message); },
    });
    continuous.current = session;
    setVoiceStatus("פותח מיקרופון…");
    try {
      await session.start();
    } catch (cause) {
      if (continuous.current === session) {
        stopContinuous();
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    }
  }

  function cancel() {
    pending.current?.abort();
    pending.current = null;
    setStage(null);
  }

  function reset() {
    stopContinuous();
    cancel();
    setLessonKey(key => key + 1);
    setLesson(initialLesson);
    lessonRef.current = initialLesson;
    setLiveQuestion("");
    setBeforeVoice(null);
    setDraft("");
    setGoal("");
    setMaterial("");
    setError("");
  }

  async function send() {
    if (!draft.trim() || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setStage("diagnosing");
    setError("");
    try {
      const next = await teach(lesson, goal.trim(), material.trim(), draft.trim(), controller.signal, () => {
        if (!controller.signal.aborted) setStage("teaching");
      });
      if (controller.signal.aborted) return;
      setLesson(next);
      lessonRef.current = next;
      setBeforeVoice(null);
      setDraft("");
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error && !(cause instanceof SyntaxError || cause instanceof TypeError)
          ? cause.message : "השיעור נקטע. בדקו ששני שירותי המודל זמינים ונסו שוב.");
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setStage(null);
      }
    }
  }

  return (
    <section dir="rtl" className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <header className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">מורה פרטי</h2>
        <button className={button} onClick={reset}>שיעור חדש</button>
      </header>
      <div className="flex flex-wrap items-center gap-3">
        <button className={button} disabled={!voiceStatus && (!connected || busy)}
          onClick={() => voiceStatus ? stopContinuous() : void startContinuous()}>
          {voiceStatus ? "סיום האזנה רציפה" : "התחלת האזנה רציפה"}
        </button>
        {voiceStatus && <span role="status">{voiceStatus}</span>}
        {voiceStatus && stage && <span role="status">{stage === "diagnosing" ? "המאבחן בודק את התשובה…" : "המורה מכין תשובה…"}</span>}
        {responseTime !== null && <span>זמן תגובה עד תחילת הדיבור {responseTime.toFixed(2)} שניות</span>}
      </div>
      <details key={`setup-${lessonKey}`} open={!started} className="space-y-3">
        <summary className="cursor-pointer font-medium">{goal || "מטרה וחומר לימוד (רשות)"}</summary>
        <label className="block">מטרת השיעור
          <input className={field} disabled={started || busy} value={goal} onChange={event => setGoal(event.target.value)} />
        </label>
        {!started && <fieldset disabled={busy} className="min-w-0">
          <PdfUploadInspector onApplyText={(text, mode) => {
            setMaterial(previous => mode === "replace" || !previous.trim()
              ? text : `${previous.trim()}\n\n${text}`);
          }} />
        </fieldset>}
        <label className="block">חומר לימוד
          <textarea className={field} rows={4} disabled={started || busy} value={material} onChange={event => setMaterial(event.target.value)} />
        </label>
      </details>
      {active && <Dialogue key={`${lessonKey}-${!!voiceStatus}`} turns={lesson.turns} draft={draft} setDraft={setDraft} continuous={!!voiceStatus}
        liveQuestion={liveQuestion}
        stage={stage} beforeVoice={beforeVoice} setBeforeVoice={setBeforeVoice} send={send} cancel={cancel} sttBackend={sttBackend} ttsModel={ttsModel} />}
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </section>
  );
}

function Dialogue({ turns, draft, setDraft, stage, beforeVoice, setBeforeVoice, send, cancel, sttBackend, ttsModel, continuous, liveQuestion }: Pick<Props, "sttBackend" | "ttsModel"> & {
  turns: Lesson["turns"];
  draft: string;
  setDraft: React.Dispatch<React.SetStateAction<string>>;
  stage: Stage;
  beforeVoice: string | null;
  setBeforeVoice: (value: string | null) => void;
  send: () => void;
  cancel: () => void;
  continuous: boolean;
  liveQuestion: string;
}) {
  const busy = stage !== null;
  const speech = useExamSpeech(text => {
    setBeforeVoice(beforeVoice ?? draft);
    setDraft([draft.trim(), text].filter(Boolean).join(" "));
  });
  const history = useRef<HTMLDivElement>(null);
  const previousCount = useRef(turns.length);
  const playReply = useEffectEvent((text: string, index: number) => {
    void speech.speakQuestion(text, index, ttsModel);
  });
  useEffect(() => {
    const latest = turns.at(-1);
    if (!continuous && latest && turns.length > previousCount.current) {
      playReply(latest.teacher, turns.length - 1);
    }
    previousCount.current = turns.length;
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [turns, stage, continuous]);
  const recording = speech.transcriptionStatus === "recording";
  const capturing = speech.transcriptionStatus !== "idle";
  return <>
    <div ref={history} role="log" aria-label="היסטוריית השיעור" className="max-h-[55vh] space-y-4 overflow-y-auto">
      {turns.map(({ learner, teacher, diagnosis }, index) => (
        <article key={index} className="space-y-3 whitespace-pre-wrap break-words">
          <p className="w-fit max-w-[90%] rounded-xl bg-blue-50 p-3"><strong>את · </strong>{learner}</p>
          <p className="leading-7"><strong>המורה · </strong>{teacher}</p>
          {speech.spokenQuestion === index
            ? <button className={button} onClick={speech.stopSpeech}>עצירת השמעה</button>
            : <button className={button} disabled={continuous || capturing || busy}
                onClick={() => void speech.speakQuestion(teacher, index, ttsModel)}>השמעת תשובה</button>}
          <DiagnosisPanel diagnosis={diagnosis} turn={index + 1} />
        </article>
      ))}
      {busy && <p className="w-fit rounded-xl bg-blue-50 p-3"><strong>את · </strong>{continuous ? liveQuestion : draft}</p>}
    </div>
    {!continuous && !busy && <label className="block">
      {beforeVoice === null ? "הודעה למורה" : "טיוטת תמלול · אפשר לערוך לפני האישור"}
      <textarea className={field} rows={3} value={draft} disabled={capturing}
        placeholder="כתבי הודעה או הקליטי תשובה" onChange={event => setDraft(event.target.value)} />
    </label>}
    {!continuous && <div className="flex flex-wrap items-center gap-2">
      {busy ? <>
        <span role="status">{stage === "diagnosing" ? "האבחון מתבצע…" : "המורה מכין תשובה…"}</span>
        <button className={button} onClick={cancel}>ביטול</button>
      </> : <>
        <button className="rounded-lg bg-blue-600 px-5 py-2 text-white disabled:opacity-50"
          disabled={capturing || !draft.trim()} onClick={() => { speech.stopSpeech(); send(); }}>
          {beforeVoice === null ? "שליחה" : "אישור ושליחה לאבחון"}
        </button>
        {beforeVoice !== null && !capturing && <button className={button} onClick={() => {
          setDraft(beforeVoice);
          setBeforeVoice(null);
        }}>ביטול טיוטת התמלול</button>}
        {!capturing && <button className={button + " inline-flex items-center gap-2"}
          onClick={() => void speech.startRecording(sttBackend)}><Mic size={18} />התחלת הקלטה</button>}
        {recording && <>
          <span role="status" className="text-red-700">ההקלטה פעילה</span>
          <button className={button + " inline-flex items-center gap-2"} onClick={speech.stopRecording}>
            <Square size={16} />עצירה ותמלול
          </button>
        </>}
        {capturing && !recording && <span role="status">{speech.transcriptionStatus === "requesting" ? "ממתין למיקרופון…" : "מתמלל בעברית…"}</span>}
        {capturing && <button className={button} onClick={speech.cancelTranscription}>ביטול הקלטה ותמלול</button>}
        {speech.speechStatus !== "idle" && <span role="status">
          {speech.speechStatus === "generating" ? "מכין השמעה…" : "משמיע את תשובת המורה…"}
        </span>}
      </>}
    </div>}
    {speech.speechError && <p role="alert" className="text-red-700">{speech.speechError}</p>}
  </>;
}

const understandingLabels = {
  insufficient_evidence: "אין מספיק מידע",
  correct_for_this_case: "נכון במקרה הזה",
  partially_correct: "נכון חלקית",
  incorrect_for_this_case: "שגוי במקרה הזה",
};

function DiagnosisPanel({ diagnosis, turn }: { diagnosis: Diagnosis; turn: number }) {
  const action = diagnosis.next_action;
  return (
    <details className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
      <summary className="cursor-pointer font-medium">חלונית פיתוח · אבחון מלא לתור {turn}</summary>
      <div className="mt-3 space-y-2 leading-6">
        <p><strong>הבנה</strong> · {understandingLabels[diagnosis.understanding]}</p>
        {diagnosis.observations.length === 0 && <p>אין תצפיות בתור הזה</p>}
        {diagnosis.observations.map(({ quote, finding }, index) => (
          <p key={index}><strong>תצפית</strong> · ״{quote}״ — {finding}</p>
        ))}
        {diagnosis.hypotheses.length === 0 && <p>אין השערות בתור הזה</p>}
        {diagnosis.hypotheses.map(({ description, confidence, evidence_quotes }, index) => (
          <p key={index}><strong>השערה ({confidence})</strong> · {description} · {evidence_quotes.join(" / ")}</p>
        ))}
        {diagnosis.missing_information.length === 0 ? <p>לא צוין מידע חסר</p> :
          <p><strong>מידע חסר</strong> · {diagnosis.missing_information.join(" / ")}</p>}
        <p><strong>פעולה מומלצת</strong> · <bdi>{action.type}</bdi> · {action.target}</p>
        <p><strong>הנחיה למורה</strong> · {action.instruction}</p>
        <p><strong>שאלה מוצעת</strong> · {action.suggested_question || "לא הוצעה שאלה"}</p>
        <p><strong>רמת חשיפת הפתרון</strong> · {action.answer_disclosure}</p>
        {diagnosis.state_updates.length === 0 && <p>אין עדכוני זיכרון מוצעים</p>}
        {diagnosis.state_updates.map((update, index) => (
          <p key={index}><strong>עדכון זיכרון מוצע</strong> · {update.concept} · {update.claim} ({update.status})</p>
        ))}
        <h4 className="font-medium">פלט האבחון המלא (JSON)</h4>
        <pre dir="ltr" className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-900 p-3 text-left text-xs text-slate-100">
          {JSON.stringify(diagnosis, null, 2)}
        </pre>
      </div>
    </details>
  );
}
