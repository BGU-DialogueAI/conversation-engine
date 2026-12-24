import { BlueVoice } from "@/voice/blueVoice";
import { useContext, useCallback, useEffect, useMemo, useState } from "react";

type Kind = "stt" | "llm" | "tts";
type Mode = "stt" | "llm" | "tts" | "audio" | "tts_stt" | "end_to_end" | "all";
type Catalog = { files: Record<Kind, string[]>; models: Record<Kind, string[]> };
type Result = {
  index: number; mode: string; models: Partial<Record<Kind, string>>; file: string;
  started_at?: string;
  status: string; error?: string; latency_seconds?: number; stt_latency_seconds?: number;
  llm_latency_seconds?: number; tts_latency_seconds?: number;
  transcription?: string; response?: string; input_audio_duration_seconds?: number;
  output_audio_duration_seconds?: number; stt_real_time_factor?: number;
  tts_real_time_factor?: number; time_to_first_token_seconds?: number;
  token_count?: number; tokens_per_second?: number;
  model_load_seconds?: number; reference_text?: string; word_error_rate?: number;
  character_error_rate?: number; word_accuracy?: number;
};
type Stats = { average: number | null; median: number | null; minimum: number | null; maximum: number | null; stddev: number | null; p95: number | null };
type ComparisonStats = Pick<Stats, "average" | "median" | "minimum" | "maximum">;
type Summary = { executions: number; successful: number; failed: number; skipped: number;
  technical_success_rate: number | null; latency_seconds: Stats; stt_latency_seconds: Stats;
  llm_latency_seconds: Stats; tts_latency_seconds: Stats;
  word_error_rate?: Stats; character_error_rate?: Stats; word_accuracy?: Stats };
type Run = { run_id?: string; started_at?: string; completed_at?: string; status: string; planned: number;
  config?: { mode?: Mode };
  current?: { mode: string; file: string; models: Partial<Record<Kind, string>> };
  results: Result[]; summary?: Summary; error?: string };
type RunListItem = { run_id: string; started_at: string; mode?: Mode; status: string; planned: number; summary?: Summary };
type Config = { blue_voice?: string; mode: Mode; repetitions: number; sample_percent: number; requested_sample_percent: number;
  files: Record<Kind, string[]>; models: Record<Kind, string[]> };

const kinds: Kind[] = ["stt", "llm", "tts"];
const modeLabels: Record<Mode, string> = {
  stt: "STT", llm: "LLM", tts: "TTS",
  audio: "STT + TTS", tts_stt: "TTS → STT", end_to_end: "STT → LLM → TTS", all: "הכול",
};
const kindLabels: Record<Kind, string> = { stt: "STT", llm: "LLM", tts: "TTS" };
const blankSelection = (): Record<Kind, string[]> => ({ stt: [], llm: [], tts: [] });
const seconds = (value?: number | null) => value == null ? "N/A" : `${value.toFixed(2)} s`;
const kindsForMode = (value: Mode): Kind[] => value === "stt" ? ["stt"] : value === "llm" ? ["llm"]
  : value === "tts" ? ["tts"] : value === "audio" || value === "tts_stt" ? ["stt", "tts"] : kinds;

function selectInputFiles(catalog: Catalog | null, mode: Mode, percent: number, randomize: boolean) {
  const selected = blankSelection();
  if (!catalog) return selected;
  const inputKinds: Kind[] = mode === "end_to_end" ? ["stt"] : mode === "tts_stt" ? ["tts"] : kindsForMode(mode);
  for (const kind of inputKinds) {
    const candidates = [...catalog.files[kind]];
    const count = candidates.length ? Math.max(1, Math.ceil(candidates.length * percent / 100)) : 0;
    if (randomize) {
      for (let index = candidates.length - 1; index > 0; index--) {
        const swapIndex = Math.floor(Math.random() * (index + 1));
        [candidates[index], candidates[swapIndex]] = [candidates[swapIndex], candidates[index]];
      }
    }
    selected[kind] = candidates.slice(0, count).sort();
  }
  return selected;
}

function timeStats(values: number[]): ComparisonStats {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return { average: null, median: null, minimum: null, maximum: null };
  const average = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { average, median, minimum: sorted[0], maximum: sorted[sorted.length - 1] };
}

function formatElapsed(startedAt: string | undefined, completedAt: string | undefined, now: number) {
  if (!startedAt) return "—";
  const start = Date.parse(startedAt);
  const end = completedAt ? Date.parse(completedAt) : now;
  if (!Number.isFinite(start) || !Number.isFinite(end)) return "—";
  const elapsed = Math.max(0, Math.floor((end - start) / 1000));
  const hours = Math.floor(elapsed / 3600);
  const minutes = String(Math.floor(elapsed % 3600 / 60)).padStart(2, "0");
  const seconds = String(elapsed % 60).padStart(2, "0");
  return hours ? `${hours}:${minutes}:${seconds}` : `${minutes}:${seconds}`;
}

async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`/benchmark/${path}`, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : undefined);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data as T;
}

export default function BenchmarkPanel() {
  const blueVoice = useContext(BlueVoice);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [mode, setMode] = useState<Mode>("stt");
  const [repetitions, setRepetitions] = useState(1);
  const [samplePercent, setSamplePercent] = useState(100);
  const [models, setModels] = useState<Record<Kind, string[]>>(() => ({ ...blankSelection(), tts: ["BlueTTS V3"] }));
  const [plan, setPlan] = useState<number | null>(null);
  const [state, setState] = useState<{ running: boolean; run: Run | null }>({ running: false, run: null });
  const [now, setNow] = useState(() => Date.now());
  const [history, setHistory] = useState<RunListItem[]>([]);
  const [selectedRun, setSelectedRun] = useState<Run | null>(null);
  const [error, setError] = useState("");
  const config = useMemo<Config>(() => {
    const activeModels = blankSelection();
    for (const kind of kindsForMode(mode)) activeModels[kind] = models[kind];
    return { mode, repetitions, blue_voice: activeModels.tts.includes("BlueTTS V3") ? blueVoice : undefined, sample_percent: 100, requested_sample_percent: samplePercent,
      files: selectInputFiles(catalog, mode, samplePercent, false), models: activeModels };
  }, [catalog, mode, repetitions, samplePercent, models, blueVoice]);
  const activeKinds = kindsForMode(mode);
  const inputKinds: Kind[] = mode === "end_to_end" ? ["stt"] : mode === "tts_stt" ? ["tts"] : activeKinds;
  const totalInputs = inputKinds.reduce((total, kind) => total + (catalog?.files[kind].length ?? 0), 0);
  const selectedInputs = inputKinds.reduce((selected, kind) => {
    const total = catalog?.files[kind].length ?? 0;
    return selected + (total ? Math.max(1, Math.ceil(total * samplePercent / 100)) : 0);
  }, 0);

  const refresh = useCallback(async () => {
    try {
      const [nextCatalog, nextHistory] = await Promise.all([
        api<Catalog>("catalog"), api<RunListItem[]>("runs"),
      ]);
      setCatalog(nextCatalog);
      setModels(previous => previous.tts.length === 1 && previous.tts[0] === "BlueTTS V3" && !nextCatalog.models.tts.includes("BlueTTS V3")
        ? { ...previous, tts: [] } : previous);
      setHistory(nextHistory);
      setError("");
    } catch (cause) { setError(String(cause)); }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const next = await api<{ running: boolean; run: Run | null }>("state");
        if (!cancelled) {
          setState(next);
          setNow(Date.now());
        }
      } catch { /* The status is refreshed when the local service returns. */ }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);
  useEffect(() => {
    if (state.running) return;
    void api<RunListItem[]>("runs").then(setHistory).catch(() => {});
  }, [state.running]);
  useEffect(() => {
    if (!catalog) return;
    let cancelled = false;
    void api<{ planned: number }>("plan", config).then(value => {
      if (!cancelled) setPlan(value.planned);
    }).catch(() => { if (!cancelled) setPlan(null); });
    return () => { cancelled = true; };
  }, [config, catalog]);

  const run = selectedRun ?? state.run;
  const testedKinds = kindsForMode(run?.config?.mode ?? mode);
  const visibleMetrics = (["latency_seconds", "stt_latency_seconds", "llm_latency_seconds", "tts_latency_seconds"] as const)
    .filter(key => key === "latency_seconds" || testedKinds.includes(key.slice(0, 3) as Kind));
  const completed = state.run?.results?.length ?? 0;
  const comparison = Object.values((run?.results ?? []).reduce<Record<string, { label: string; times: number[]; total: number; successes: number }>>((groups, item) => {
    const label = `${item.mode} · ${Object.values(item.models).join(" / ")}`;
    const group = groups[label] ?? { label, times: [], total: 0, successes: 0 };
    group.total += 1;
    if (item.status === "success") {
      group.successes += 1;
      if (item.latency_seconds != null) group.times.push(item.latency_seconds);
    }
    groups[label] = group;
    return groups;
  }, {})).map(group => ({ ...group, stats: timeStats(group.times) }));
  const completedHistory = history.filter(item => item.status === "completed");

  function historyModeLabel(item: RunListItem) {
    if (item.mode) return modeLabels[item.mode] ?? item.mode;
    const measured = kinds.filter(kind => item.summary?.[`${kind}_latency_seconds`]?.average != null);
    return measured.length ? measured.map(kind => kindLabels[kind]).join(" + ") : "בדיקה";
  }

  function toggleModel(kind: Kind, value: string) {
    setModels(previous => ({ ...previous, [kind]: previous[kind].includes(value)
      ? previous[kind].filter(item => item !== value) : [...previous[kind], value] }));
  }

  async function start() {
    try {
      setError("");
      setSelectedRun(null);
      await api("start", { ...config, files: selectInputFiles(catalog, mode, samplePercent, true) });
    } catch (cause) { setError(String(cause)); }
  }

  async function stop() {
    try { await api("stop", {}); } catch (cause) { setError(String(cause)); }
  }

  async function openRun(runId: string) {
    try { setSelectedRun(await api<Run>(`run?run_id=${encodeURIComponent(runId)}`)); }
    catch (cause) { setError(String(cause)); }
  }

  return <section dir="rtl" className="space-y-5">
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-xl font-semibold">שיחה אוטומטית וביצועים</h2>
          <p className="text-sm text-slate-500">הבדיקות רצות אחת אחרי השנייה על השירותים המקומיים.</p></div>
        <button type="button" onClick={() => void refresh()} className="rounded-lg border px-3 py-2 text-sm">רענן קבצים ומודלים</button>
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-red-700">{error}</p>}
      <div className="mt-5 grid gap-4 md:grid-cols-3">
        <label className="text-sm font-medium">מצב בדיקה
          <select value={mode} onChange={event => setMode(event.target.value as Mode)} className="mt-1 block w-full rounded-lg border p-2">
            {Object.entries(modeLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">חזרות לכל בדיקה
          <input type="number" min="1" max="100" value={repetitions} onChange={event => setRepetitions(Number(event.target.value))} className="mt-1 block w-full rounded-lg border p-2" />
        </label>
        <div>
          <label htmlFor="sample-percent" className="block text-sm font-medium">אחוז קלטים לבדיקה: {samplePercent}%</label>
          <input id="sample-percent" type="range" min="1" max="100" step="1" value={samplePercent}
            onChange={event => setSamplePercent(Number(event.target.value))} dir="rtl"
            className="mt-3 w-full accent-blue-600" aria-valuetext={`${samplePercent}% מקובצי הקלט`} />
          <p className="mt-2 text-sm text-slate-600">{selectedInputs} מתוך {totalInputs} קלטים</p>
        </div>
      </div>
      <div className={`mt-5 grid gap-4 ${activeKinds.length === 1 ? "lg:grid-cols-1" : activeKinds.length === 2 ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
        {activeKinds.map(kind => <div key={kind} className="rounded-xl border border-slate-200 p-3">
          <h3 className="font-semibold">{kindLabels[kind]}</h3>
          <div className="mt-3 text-sm font-medium">מודלים</div>
          <label className="mt-1 flex gap-2 text-sm"><input type="checkbox" checked={models[kind].length === 0} onChange={() => setModels(previous => ({ ...previous, [kind]: [] }))} />כל המודלים הזמינים</label>
          {(catalog?.models[kind] ?? []).map(model => <label key={model} className="mt-1 flex gap-2 text-sm">
            <input type="checkbox" checked={models[kind].includes(model)} onChange={() => toggleModel(kind, model)} />{model}
          </label>)}
        </div>)}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <span className="font-semibold">הרצות מתוכננות: {plan ?? "N/A"}</span>
        <button type="button" onClick={() => void start()} disabled={state.running || !plan} className="rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-40">התחל</button>
        <button type="button" onClick={() => void stop()} disabled={!state.running} className="rounded-lg border border-rose-400 px-4 py-2 text-rose-700 disabled:opacity-40">עצור</button>
      </div>
    </div>

    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold">התקדמות ותוצאות</h2>
      <p className="mt-2 text-sm">{state.running ? "פועל" : run?.status ?? "אין הרצה"} · זמן שחלף: <span dir="ltr">{formatElapsed(state.run?.started_at, state.run?.completed_at, now)}</span> · הושלמו {completed} מתוך {state.run?.planned ?? 0}</p>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-blue-500" style={{ width: `${state.run?.planned ? completed / state.run.planned * 100 : 0}%` }} /></div>
      {state.run?.current && <p className="mt-2 text-sm">נוכחי: {Object.values(state.run.current.models).join(" / ")} · {state.run.current.file}</p>}
      {run?.error && <p role="alert" className="mt-2 text-red-700">{run.error}</p>}
      {run?.summary && <>
        <p className="mt-3 text-sm">בוצעו: {run.summary.executions} · הצליחו: {run.summary.successful} · נכשלו: {run.summary.failed} · דולגו: {run.summary.skipped} · הצלחה טכנית: {run.summary.technical_success_rate == null ? "N/A" : `${(run.summary.technical_success_rate * 100).toFixed(1)}%`}</p>
        <div className={`mt-4 grid gap-3 sm:grid-cols-2 ${visibleMetrics.length === 2 ? "lg:grid-cols-2" : visibleMetrics.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4"}`}>
          {visibleMetrics.map(key =>
            <div key={key} className="rounded-lg bg-slate-50 p-3 text-sm">
              <div className="font-medium">{key === "latency_seconds" ? "זמן כולל" : kindLabels[key.slice(0, 3) as Kind]}</div>
              <div>ממוצע: {seconds(run.summary?.[key].average)}</div>
              <div>חציון: {seconds(run.summary?.[key].median)}</div>
              <div>מינ׳: {seconds(run.summary?.[key].minimum)} · מקס׳: {seconds(run.summary?.[key].maximum)}</div>
            </div>)}
        </div>
        {run.results.some(item => item.mode === "tts_stt") && <div className="mt-4 rounded-xl bg-blue-50 p-3 text-sm">
          <strong>איכות תמלול TTS → STT</strong>
          <div>דיוק מילים ממוצע: {run.summary.word_accuracy?.average == null ? "N/A" : `${(run.summary.word_accuracy.average * 100).toFixed(1)}%`}</div>
          <div>שיעור שגיאות מילים (WER): {run.summary.word_error_rate?.average == null ? "N/A" : `${(run.summary.word_error_rate.average * 100).toFixed(1)}%`}</div>
          <div>שיעור שגיאות תווים (CER): {run.summary.character_error_rate?.average == null ? "N/A" : `${(run.summary.character_error_rate.average * 100).toFixed(1)}%`}</div>
        </div>}
      </>}
      {run?.results.some(item => item.mode === "tts_stt") && <div className="mt-5 space-y-2">
        <h3 className="font-semibold">השוואת טקסט ותמלול</h3>
        <p className="text-xs text-slate-500">סימני פיסוק וניקוד אינם נספרים בשגיאות. שיעור שגיאות עשוי לעלות על 100%.</p>
        <div className="max-h-96 space-y-2 overflow-y-auto">
          {run.results.filter(item => item.mode === "tts_stt").map(item => <div key={item.index} className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="font-medium">{item.models.tts} → {item.models.stt} · {item.file} · {item.status === "success" ? "הושלם" : item.status === "failed" ? "נכשל" : "דולג"}</div>
            {item.error && <div className="text-rose-700">{item.error}</div>}
            {item.reference_text && <div className="mt-2">מקור: {item.reference_text}</div>}
            {item.transcription && <div>תמלול: {item.transcription}</div>}
            {item.word_error_rate != null && <div className="mt-1 text-slate-600">דיוק מילים: {((item.word_accuracy ?? 0) * 100).toFixed(1)}% · WER: {(item.word_error_rate * 100).toFixed(1)}% · CER: {((item.character_error_rate ?? 0) * 100).toFixed(1)}%</div>}
          </div>)}
        </div>
      </div>}
      <p className="mt-3 text-xs text-slate-500">ניצולת משאבים לכל הרצה בנפרד: N/A{testedKinds.includes("tts") ? " · זמן עד שמע ראשון: N/A" : ""}. הצלחה טכנית אינה מדד לאיכות, למעט מדדי התמלול במצב TTS → STT.</p>
      {comparison.length > 0 && <div className="mt-5 overflow-x-auto">
        <h3 className="font-semibold">השוואת זמני תגובה לפי מודל</h3>
        <p className="mt-1 text-xs text-slate-500">הזמנים מחושבים מהרצות שהצליחו; ההצלחה הטכנית כוללת את כל ההרצות של המודל.</p>
        <table className="mt-2 w-full min-w-[650px] text-right text-sm"><thead><tr className="border-b"><th className="p-2">מצב ומודלים</th><th className="p-2">ממוצע</th><th className="p-2">חציון</th><th className="p-2">מינימום</th><th className="p-2">מקסימום</th><th className="p-2">הצלחה טכנית</th></tr></thead>
          <tbody>{comparison.map(group => <tr key={group.label} className="border-b"><td className="p-2">{group.label}</td><td className="p-2">{seconds(group.stats.average)}</td><td className="p-2">{seconds(group.stats.median)}</td><td className="p-2">{seconds(group.stats.minimum)}</td><td className="p-2">{seconds(group.stats.maximum)}</td><td className="p-2">{group.successes}/{group.total}</td></tr>)}</tbody>
        </table>
      </div>}
    </div>

    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold">הרצות קודמות</h2>
      <div className="mt-3 max-h-52 overflow-auto">{completedHistory.map(item => <button key={item.run_id} type="button" onClick={() => void openRun(item.run_id)} className="block w-full border-b p-2 text-right text-sm hover:bg-slate-50">{new Date(item.started_at).toLocaleString("he-IL")} · {historyModeLabel(item)} · {item.summary?.successful ?? 0}/{item.planned} הצליחו</button>)}</div>
    </div>
  </section>;
}
