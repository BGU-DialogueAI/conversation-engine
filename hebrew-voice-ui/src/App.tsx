import { ContinuousVoice } from "./voice/continuous";
import { BlueVoice } from "./voice/blueVoice";
import { useState, useRef, useEffect, useCallback } from "react";
import {
  Mic, Send, Volume2, Plus, Square,
  AudioLines, Brain, LoaderCircle
} from "lucide-react";
import { WebSocketTransport } from "@pipecat-ai/websocket-transport";
import type { PipecatClient } from "@pipecat-ai/client-js";
import { usePipecatApp } from "@/hooks/use-pipecat-app";
import { createTextOnlyMediaManager } from "@/lib/text-only-media-manager";
import BenchmarkPanel from "@/BenchmarkPanel";
import SystemResources from "@/SystemResources";
import Tutor from "@/tutor/Tutor";
import ExamPlanner from "@/exam/ExamPlanner";
import ExamAgent, { hasActiveSavedExam, readCompletedExam } from "@/exam/ExamAgent";
import ExamEvaluator from "@/exam/ExamEvaluator";
import type { EvaluationSource } from "@/exam/evaluator";
import type { ExamSnapshot } from "@/exam/agentTypes";

type BrowserLlmSelection = { browserId: string; revision: number; model: string | null };
const browserLlmKey = "conversation-engine:ollama-selection";

function storedLlmSelection(): BrowserLlmSelection | null {
  try {
    const value = JSON.parse(localStorage.getItem(browserLlmKey) ?? "null");
    if (value && typeof value.browserId === "string" && Number.isSafeInteger(value.revision)
      && (value.model === null || typeof value.model === "string")) return value;
  } catch {
    // Private browser settings can disable storage.
  }
  return null;
}

function saveLlmSelection(selection: BrowserLlmSelection) {
  try {
    localStorage.setItem(browserLlmKey, JSON.stringify(selection));
  } catch {
    // The current page still owns its selection.
  }
}

type Service = "stt" | "llm" | "tts";
type Availability = "checking" | "available" | "unavailable";
const initialServices: Record<Service, Availability> = {
  stt: "checking", llm: "checking", tts: "checking",
};
const MAX_VALID_TOTAL_RESPONSE_SECONDS = 600;

const ttsModels = ["HebTTS", "MMS-TTS", "BlueTTS V3"] as const;
type TtsModel = typeof ttsModels[number];

type SttBackend = "zipformer" | "whisper";
type ComparisonComponent = "stt" | "llm" | "tts";
const sttOptions: Record<SttBackend, {
  label: string; model: string; benchmark: string; size: string;
  advantage: string; limitation: string;
}> = {
  zipformer: {
    label: "מהיר", model: "Zipformer2 · ivrit.ai", benchmark: "0.80 שניות", size: "כ־70 MB",
    advantage: "מהיר מאוד במעבד ותומך בעיבוד מקטעים בזמן דיבור.",
    limitation: "בדוגמה שנבדקה חסר סימן פיסוק בסוף; הדיוק נבדק כאן על הקלטה אחת בלבד.",
  },
  whisper: {
    label: "Whisper", model: "Whisper large-v3-turbo · ivrit.ai", benchmark: "10.0 שניות", size: "כ־1.6 GB",
    advantage: "בדוגמה שנבדקה תמלל את כל המילים ושמר גם את סימן הפיסוק.",
    limitation: "איטי יותר על המעבד המקומי; התוצאה מגיעה אחרי סיום ההקלטה.",
  },
};

type Turn = {
  user: string;
  assistant: string;
};
type TurnTiming = { firstAudio?: number; stt: number; llm: number | null; tts: number };

export default function App() {
  const [tab, setTab] = useState<"development" | "conversation" | "benchmark" | "exam" | "tutor">("development");
  const [examSnapshot, setExamSnapshot] = useState<ExamSnapshot | null>(null);
  const [examActive, setExamActive] = useState(hasActiveSavedExam);
  const [evaluationSource, setEvaluationSource] = useState<EvaluationSource | null>(readCompletedExam);
  const continuous = useRef<ContinuousVoice | null>(null);
  const tutorVoiceMessage = useRef<(data: unknown) => void>(() => {});
  const registerTutorVoice = useCallback((handler: (data: unknown) => void) => {
    tutorVoiceMessage.current = handler;
  }, []);
  const [voiceStatus, setVoiceStatus] = useState("");
  const [responseStartedAt, setResponseStartedAt] = useState(0);
  const [voiceActivity, setVoiceActivity] = useState({ stt: 0, llm: 0, tts: 0 });
  const [message, setMessage] = useState("");
  const [sttBackend, setSttBackend] = useState<SttBackend>("zipformer");
  const [llmSelection, setLlmSelection] = useState<BrowserLlmSelection>(() =>
    storedLlmSelection() ?? { browserId: crypto.randomUUID(), revision: 0, model: "dictalm-he-chat:latest" });
  const [registeredSelection, setRegisteredSelection] = useState<BrowserLlmSelection | null>(null);
  const llmModel = llmSelection.model ?? "";
  const [availableLlmModels, setAvailableLlmModels] = useState<string[]>([]);
  const llmReady = registeredSelection === llmSelection && availableLlmModels.includes(llmModel);
  const [blueVoice, setBlueVoice] = useState("michael");
  const [voices, setVoices] = useState<string[]>(["michael"]);
  const [ttsModel, setTtsModel] = useState<TtsModel>("BlueTTS V3");
  const [availableTtsModels, setAvailableTtsModels] = useState<TtsModel[]>([]);
  const [ttsTestText, setTtsTestText] = useState("שלום, זו בדיקת השמעה בעברית.");
  const [comparisonComponent, setComparisonComponent] = useState<ComparisonComponent>("stt");
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [ttsBusy, setTtsBusy] = useState(false);
  const [ttsPendingTurnIndex, setTtsPendingTurnIndex] = useState<number | null>(null);
  const [playingTurnIndex, setPlayingTurnIndex] = useState<number | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [connected, setConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState("מנותק");
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(false);
  const [llmTimes, setLlmTimes] = useState<number[]>([]);
  const [sttTimesByBackend, setSttTimesByBackend] = useState<Record<SttBackend, number[]>>({zipformer: [], whisper: []});
  const [ttsTimes, setTtsTimes] = useState<Record<TtsModel, number[]>>({ HebTTS: [], "MMS-TTS": [], "BlueTTS V3": [] });
  const [turnTimings, setTurnTimings] = useState<TurnTiming[]>([]);
  const [autoPlayback, setAutoPlayback] = useState<{ text: string; index: number } | null>(null);
  const [currentPhase, setCurrentPhase] = useState<{ kind: "llm" | "tts"; startedAt: number; index: number } | null>(null);
  const [clock, setClock] = useState(() => performance.now());
  const [services, setServices] = useState(initialServices);
  const [localError, setLocalError] = useState("");
  const started = useRef(0);
  const submitted = useRef(0);
  const lastLlmTextAt = useRef(0);
  const transcriptionStarted = useRef(0);
  const ttsStarted = useRef(0);
  const ttsAbortController = useRef<AbortController | null>(null);
  const ttsRequestId = useRef<string | null>(null);
  const ttsRequestBase = useRef("/tts");
  const ttsGeneration = useRef(0);
  const playingAudio = useRef<HTMLAudioElement | null>(null);
  const playingAudioUrl = useRef<string | null>(null);
  const playbackGeneration = useRef(0);
  const conversationAudio = useRef(new Map<string, Blob>());
  const conversationScroll = useRef<HTMLDivElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const microphone = useRef<MediaStream | null>(null);
  const recordingGeneration = useRef(0);
  const sttAbortController = useRef<AbortController | null>(null);
  const sttRequestId = useRef<string | null>(null);
  const llmCancelled = useRef(false);
  const appliedLlmModel = useRef("");
  const ignoreLlmText = useRef(false);
  const currentTurnIndex = useRef(-1);
  const turnCount = useRef(0);
  const assistantText = useRef("");
  const autoPlayCurrentTurn = useRef(false);
  const handledAutoPlayback = useRef(autoPlayback);

  const { client, connect, disconnect, error } = usePipecatApp({
    transportType: "websocket",
    transportFactory: () => new WebSocketTransport({ recorderSampleRate: 16000, mediaManager: createTextOnlyMediaManager() }),
    connectOnMount: true,
    connectParams: {
      wsUrl: `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/ws-client`,
    },
    clientOptions: {
      enableMic: false,
      enableCam: false,
      callbacks: {
        onServerMessage: data => {
          continuous.current?.receive(data);
          tutorVoiceMessage.current(data);
        },
        onError: event => {
          stopContinuous();
          const data = event.data as { message?: string; error?: string } | undefined;
          setLocalError(data?.message ?? data?.error ?? "אירעה שגיאה בשיחה. נסי להתחבר מחדש.");
          setBusy(false);
          setActive(false);
          setCurrentPhase(null);
          started.current = 0;
          submitted.current = 0;
          lastLlmTextAt.current = 0;
        },
        onTransportStateChanged: state => setConnectionStatus(state),
        onConnected: () => setConnectionStatus("החיבור נפתח; ממתינה לבוט"),
        onBotReady: () => {
          setConnected(true);
          setLocalError("");
          setConnectionStatus("מוכן");
        },
        onDisconnected: () => {
          stopContinuous();
          setConnected(false);
          setConnectionStatus("מנותק");
          appliedLlmModel.current = "";
          setBusy(false);
          setActive(false);
          setCurrentPhase(null);
          started.current = 0;
          submitted.current = 0;
          lastLlmTextAt.current = 0;
        },
        onBotLlmStarted: () => {
          if (ignoreLlmText.current || !submitted.current) return;
          if (!started.current) {
            started.current = performance.now();
            setCurrentPhase({ kind: "llm", startedAt: started.current, index: currentTurnIndex.current });
          }
          setActive(true);
        },
        onBotLlmText: ({ text }) => {
          if (ignoreLlmText.current || !submitted.current) return;
          if (text) {
            lastLlmTextAt.current = performance.now();
            assistantText.current += text;
          }
          setTurns(prev => prev.map((turn, i) =>
            i === prev.length - 1
              ? { ...turn, assistant: turn.assistant + text }
              : turn
          ));
        },
        onBotLlmStopped: () => {
          const completedAt = lastLlmTextAt.current;
          const llmStartedAt = started.current;
          const validLlmTiming = completedAt > 0 && llmStartedAt > 0
            && completedAt >= llmStartedAt && !ignoreLlmText.current
            && completedAt - llmStartedAt <= MAX_VALID_TOTAL_RESPONSE_SECONDS * 1000;
          if (validLlmTiming) {
            const duration = (completedAt - llmStartedAt) / 1000;
            const index = currentTurnIndex.current;
            setLlmTimes(prev => [...prev, duration]);
            setTurnTimings(prev => prev.map((timing, i) => i === index ? { ...timing, llm: duration } : timing));
          }
          if (autoPlayCurrentTurn.current && !ignoreLlmText.current && assistantText.current.trim())
            setAutoPlayback({ text: assistantText.current, index: currentTurnIndex.current });
          autoPlayCurrentTurn.current = false;
          setCurrentPhase(null);
          llmCancelled.current = false;
          started.current = 0;
          submitted.current = 0;
          lastLlmTextAt.current = 0;
          setActive(false);
          setBusy(false);
        },
        onBotInterrupted: () => {
          if (!llmCancelled.current) return;
          llmCancelled.current = false;
          autoPlayCurrentTurn.current = false;
          setCurrentPhase(null);
          started.current = 0;
          submitted.current = 0;
          lastLlmTextAt.current = 0;
          setActive(false);
          setBusy(false);
        },
      },
    },
  });

  useEffect(() => {
    const container = conversationScroll.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, [turns]);

  useEffect(() => {
    if (!client || connected) return;
    const timer = window.setInterval(() => void connect(), 5000);
    return () => window.clearInterval(timer);
  }, [client, connect, connected]);

  useEffect(() => {
    if (!storedLlmSelection()) saveLlmSelection(llmSelection);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== browserLlmKey) return;
      const next = storedLlmSelection();
      if (next) setLlmSelection(current =>
        next.browserId !== current.browserId || next.revision > current.revision ? next : current);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [llmSelection]);

  useEffect(() => {
    const controller = new AbortController();
    let retry: number | undefined;
    const register = async () => {
      try {
        const response = await fetch("/benchmark/ollama/selection", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(llmSelection),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (controller.signal.aborted) return;
        if (response.ok || response.status === 404) setRegisteredSelection(llmSelection);
        if (response.ok) return;
        if (response.status !== 404) setLocalError("שמירת בחירת מודל השיחה נכשלה.");
      } catch {
        if (controller.signal.aborted) return;
        setLocalError("שמירת בחירת מודל השיחה נכשלה.");
      }
      retry = window.setTimeout(() => void register(), 5000);
    };
    void register();
    return () => { controller.abort(); window.clearTimeout(retry); };
  }, [llmSelection]);

  useEffect(() => {
    if (!connected || !client || !llmReady || !availableLlmModels.includes(llmModel)
      || appliedLlmModel.current === llmModel) return;
    client.sendClientMessage("set-llm-model", { model: llmModel });
    appliedLlmModel.current = llmModel;
  }, [availableLlmModels, client, connected, llmModel, llmReady]);

  useEffect(() => {
    if (!recording && !transcribing && !connected && !active && !ttsBusy && !busy) return;
    const timer = window.setInterval(() => setClock(performance.now()), 200);
    return () => window.clearInterval(timer);
  }, [recording, transcribing, connected, active, ttsBusy, busy]);

  useEffect(() => {
    let cancelled = false;
    async function checkServices() {
      const check = async (url: string): Promise<Availability> => {
        try {
          const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
          return response.ok ? "available" : "unavailable";
        } catch {
          return "unavailable";
        }
      };
      const [stt, ttsCatalogs, ollama, llmCatalog] = await Promise.all([
        check("/stt/health"),
        Promise.all(["/tts/health", "/blue-tts/health"].map(url =>
          fetch(url, { signal: AbortSignal.timeout(4000) })
            .then(async response => {
              if (!response.ok) return [] as string[];
              const health = await response.json() as { status?: string; models?: string[]; voices?: string[] };
              if (!cancelled && url === "/blue-tts/health" && health.voices?.length) {
                setVoices(health.voices);
              }
              return health.status === "ready" ? health.models ?? [] : [];
            })
            .catch(() => [] as string[]))),
        fetch("/ollama/api/tags", { signal: AbortSignal.timeout(4000) })
          .then(async response => response.ok &&
            ((await response.json()) as { models?: { name: string }[] }).models
              ?.some(model => model.name.startsWith("dictalm-he-chat"))
            ? "available" as const : "unavailable" as const)
          .catch(() => "unavailable" as const),
        fetch("/benchmark/catalog", { signal: AbortSignal.timeout(4000) })
          .then(async response => response.ok ? ((await response.json()) as { models?: { llm?: string[] } }).models?.llm ?? [] : [])
          .catch(() => [] as string[]),
      ]);
      if (!cancelled) {
        setAvailableTtsModels(ttsModels.filter(model => ttsCatalogs.flat().includes(model)));
        setAvailableLlmModels(llmCatalog);
        setServices({ stt, tts: ttsCatalogs.some(models => models.length) ? "available" : "unavailable", llm: ollama });
      }
    }
    void checkServices();
    const timer = window.setInterval(() => void checkServices(), 15000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);

  useEffect(() => () => {
    recordingGeneration.current += 1;
    recorder.current?.stop();
    microphone.current?.getTracks().forEach(track => track.stop());
  }, []);

  const stopPlayback = useCallback(() => {
    const audio = playingAudio.current;
    if (!audio) return;
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
    audio.currentTime = 0;
    playbackGeneration.current += 1;
    if (playingAudioUrl.current) URL.revokeObjectURL(playingAudioUrl.current);
    playingAudio.current = null;
    playingAudioUrl.current = null;
    setPlayingTurnIndex(null);
  }, []);

  const playBlob = useCallback(async (blob: Blob, turnIndex?: number) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    const playbackId = ++playbackGeneration.current;
    playingAudio.current = audio;
    playingAudioUrl.current = url;
    setPlayingTurnIndex(turnIndex ?? null);
    const finishPlayback = () => {
      URL.revokeObjectURL(url);
      if (playingAudio.current === audio) {
        playingAudio.current = null;
        playingAudioUrl.current = null;
        setPlayingTurnIndex(null);
      }
    };
    audio.onended = finishPlayback;
    audio.onerror = finishPlayback;

    try {
      await audio.play();
    } catch (err) {
      if (playbackId !== playbackGeneration.current) return;
      stopPlayback();
      throw err;
    }
  }, [stopPlayback]);

  const playAudio = useCallback(async (text: string, model: TtsModel = ttsModel, turnIndex?: number) => {
    if (!text || ttsBusy) return;
    stopPlayback();
    setLocalError("");
    const cacheKey = turnIndex === undefined ? null : `${turnIndex}:${model}:${model === "BlueTTS V3" ? blueVoice : ""}`;
    const cachedAudio = cacheKey ? conversationAudio.current.get(cacheKey) : undefined;
    if (cachedAudio) {
      try {
        await playBlob(cachedAudio, turnIndex);
      } catch (err) {
        setLocalError(String(err));
      }
      return;
    }

    const controller = new AbortController();
    const requestId = crypto.randomUUID();
    const requestBase = model === "BlueTTS V3" ? "/blue-tts" : "/tts";
    const generation = ++ttsGeneration.current;
    ttsAbortController.current = controller;
    ttsRequestId.current = requestId;
    ttsRequestBase.current = requestBase;
    setTtsBusy(true);
    setTtsPendingTurnIndex(turnIndex ?? null);
    ttsStarted.current = performance.now();
    if (turnIndex !== undefined)
      setCurrentPhase({ kind: "tts", startedAt: ttsStarted.current, index: turnIndex });

    try {
      const response = await fetch(requestBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, request_id: requestId, model, voice: model === "BlueTTS V3" ? blueVoice : undefined }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error ?? "TTS generation failed");
      }

      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const elapsedSeconds = (performance.now() - ttsStarted.current) / 1000;
      setTtsTimes(prev => ({ ...prev, [model]: [...prev[model], elapsedSeconds] }));
      if (turnIndex !== undefined)
        setTurnTimings(prev => prev.map((timing, i) => i === turnIndex ? { ...timing, tts: elapsedSeconds } : timing));
      ttsStarted.current = 0;
      setCurrentPhase(null);
      if (cacheKey) conversationAudio.current.set(cacheKey, blob);
      await playBlob(blob, turnIndex);
    } catch (err) {
      if (!controller.signal.aborted) setLocalError(String(err));
    } finally {
      if (generation === ttsGeneration.current) {
        ttsAbortController.current = null;
        ttsRequestId.current = null;
        ttsStarted.current = 0;
        setCurrentPhase(null);
        setTtsBusy(false);
        setTtsPendingTurnIndex(null);
      }
    }
  }, [playBlob, stopPlayback, ttsBusy, ttsModel, blueVoice]);

  useEffect(() => {
    if (!autoPlayback || handledAutoPlayback.current === autoPlayback) return;
    handledAutoPlayback.current = autoPlayback;
    void playAudio(autoPlayback.text, ttsModel, autoPlayback.index);
  }, [autoPlayback, playAudio, ttsModel]);

  function stopTts() {
    const requestId = ttsRequestId.current;
    if (!requestId) return;
    ttsGeneration.current += 1;
    ttsAbortController.current?.abort();
    ttsAbortController.current = null;
    ttsRequestId.current = null;
    ttsStarted.current = 0;
    setCurrentPhase(null);
    setTtsBusy(false);
    setTtsPendingTurnIndex(null);
    void fetch(`${ttsRequestBase.current}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request_id: requestId }),
    }).then(response => {
      if (!response.ok && response.status !== 404) setLocalError("שירות ההשמעה לא אישר את בקשת העצירה.");
    }).catch(() => setLocalError("לא ניתן היה לשלוח בקשת עצירה לשירות ההשמעה."));
  }

  function stopTranscription() {
    const requestId = sttRequestId.current;
    if (!requestId) return;
    recordingGeneration.current += 1;
    sttAbortController.current?.abort();
    sttAbortController.current = null;
    sttRequestId.current = null;
    transcriptionStarted.current = 0;
    setTranscribing(false);
    void fetch("/stt/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request_id: requestId }),
    }).then(response => {
      if (!response.ok && response.status !== 404) setLocalError("שירות התמלול לא אישר את בקשת העצירה.");
    }).catch(() => setLocalError("לא ניתן היה לשלוח בקשת עצירה לשירות התמלול."));
  }

  function stopCurrentOperation() {
    if (playingAudio.current) {
      stopPlayback();
    } else if (ttsBusy) {
      stopTts();
    } else if (transcribing) {
      stopTranscription();
    } else if (recording) {
      recordingGeneration.current += 1;
      stopRecording();
      setRecording(false);
    } else if ((active || busy) && client && connected) {
      llmCancelled.current = true;
      ignoreLlmText.current = true;
      try {
        client.sendClientMessage("stop-current-operation");
      } catch (err) {
        llmCancelled.current = false;
        ignoreLlmText.current = false;
        setLocalError(`לא ניתן היה לעצור את יצירת התשובה: ${String(err)}`);
      }
    }
  }

  async function submitText(text: string, sttSeconds = 0, recorded = false) {
    if (!text || !client || !connected || !llmReady || busy || continuous.current) return;

    setMessage("");
    setLocalError("");
    setBusy(true);
    started.current = 0;
    lastLlmTextAt.current = 0;
    llmCancelled.current = false;
    ignoreLlmText.current = false;
    submitted.current = performance.now();
    currentTurnIndex.current = turnCount.current++;
    assistantText.current = "";
    autoPlayCurrentTurn.current = recorded;
    setTurns(prev => [...prev, { user: text, assistant: "" }]);
    setTurnTimings(prev => [...prev, { stt: sttSeconds, llm: null, tts: 0 }]);

    try {
      await client.sendText(text, {
        run_immediately: true,
        audio_response: false,
      });
    } catch (err) {
      setLocalError(String(err));
      setBusy(false);
      setActive(false);
      started.current = 0;
      submitted.current = 0;
      lastLlmTextAt.current = 0;
      autoPlayCurrentTurn.current = false;
    }
  }

  async function send() {
    await submitText(message.trim());
  }

  async function startRecording() {
    if (transcribing || recording) return;
    setLocalError("");
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        throw new Error("הדפדפן אינו מאפשר הקלטה. פתחי את הממשק דרך localhost או HTTPS.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]
        .find(type => MediaRecorder.isTypeSupported(type));
      const activeRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: BlobPart[] = [];
      const generation = ++recordingGeneration.current;
      microphone.current = stream;
      recorder.current = activeRecorder;

      activeRecorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };
      activeRecorder.onerror = () => setLocalError("ההקלטה נכשלה. נסי שוב.");
      activeRecorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());
        microphone.current = null;
        recorder.current = null;
        setRecording(false);
        if (generation !== recordingGeneration.current) return;
        const audio = new Blob(chunks, { type: activeRecorder.mimeType || "audio/webm" });
        if (!audio.size) {
          setLocalError("לא נקלט שמע. נסי שוב.");
          return;
        }
        setTranscribing(true);
        transcriptionStarted.current = performance.now();
        const requestId = crypto.randomUUID();
        const controller = new AbortController();
        sttRequestId.current = requestId;
        sttAbortController.current = controller;
        try {
          const response = await fetch("/stt", {
            method: "POST",
            headers: { "Content-Type": audio.type, "X-STT-Backend": sttBackend, "X-Request-ID": requestId },
            body: audio,
            signal: controller.signal,
          });
          if (!response.ok) throw new Error(`התמלול נכשל (${response.status}).`);
          const result = await response.json() as { text?: string; backend?: SttBackend; elapsed_seconds?: number };
          if (generation !== recordingGeneration.current) return;
          const text = result.text?.trim();
          if (!text) throw new Error("לא זוהה דיבור בהקלטה. נסי שוב.");
          const elapsedSeconds = (performance.now() - transcriptionStarted.current) / 1000;
          setSttTimesByBackend(prev => ({
            ...prev,
            [sttBackend]: [...prev[sttBackend], elapsedSeconds],
          }));
          transcriptionStarted.current = 0;
          if (connected && !busy && client) {
            await submitText(text, elapsedSeconds, true);
          } else {
            setMessage(text);
            setLocalError("התמלול מוכן בשדה ההודעה. שלחי אותו כשהחיבור יחזור כדי לקבל תשובה.");
          }
        } catch (err) {
          if (generation === recordingGeneration.current && !controller.signal.aborted) setLocalError(String(err));
        } finally {
          if (sttRequestId.current === requestId) {
            sttRequestId.current = null;
            sttAbortController.current = null;
            transcriptionStarted.current = 0;
            setTranscribing(false);
          }
        }
      };
      activeRecorder.start();
      setRecording(true);
    } catch (err) {
      microphone.current?.getTracks().forEach(track => track.stop());
      microphone.current = null;
      if (err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")) {
        setLocalError("הגישה למיקרופון נחסמה על ידי הדפדפן או המערכת. אשרי הרשאת מיקרופון לאתר ובדקי שהמיקרופון זמין ב־Windows.");
      } else {
        setLocalError(err instanceof Error ? err.message : String(err));
      }
    }
  }

  function stopRecording() {
    if (recorder.current?.state === "recording") {
      recorder.current.stop();
    }
  }

  function stopContinuous() {
    const session = continuous.current;
    continuous.current = null;
    session?.stop();
    setResponseStartedAt(0);
    setVoiceActivity({ stt: 0, llm: 0, tts: 0 });
    setVoiceStatus("");
  }

  useEffect(() => () => {
    const session = continuous.current;
    continuous.current = null;
    session?.stop();
  }, []);

  async function startContinuous() {
    if (!client || !connected || !llmReady || continuous.current || recording || transcribing || busy || ttsBusy) return;
    setLocalError("");
    stopPlayback();
    let index = -1;
    try {
      const session = new ContinuousVoice(client, { backend: sttBackend, model: ttsModel, voice: blueVoice }, {
        status: setVoiceStatus,
        activity: (stage, running) => setVoiceActivity(previous => ({
          ...previous,
          [stage]: running ? previous[stage] || performance.now() : 0,
        })),
        question: (text, seconds, startedAt) => {
          index = turnCount.current++;
          setResponseStartedAt(startedAt);
          setTurns(previous => [...previous, { user: text, assistant: "" }]);
          setTurnTimings(previous => [...previous, { stt: seconds, llm: null, tts: 0 }]);
          setSttTimesByBackend(previous => ({ ...previous, [sttBackend]: [...previous[sttBackend], seconds] }));
        },
        answer: text => {
          const target = index;
          setTurns(previous => previous.map((turn, i) => i === target ? { ...turn, assistant: text } : turn));
        },
        timing: (stage, seconds) => {
          const target = index;
          setTurnTimings(previous => previous.map((timing, i) => i === target ? { ...timing, [stage]: seconds } : timing));
          if (stage === "llm") setLlmTimes(previous => [...previous, seconds]);
          if (stage === "tts" && seconds > 0) setTtsTimes(previous => ({ ...previous, [ttsModel]: [...previous[ttsModel], seconds] }));
        },
        error: message => {
          if (continuous.current !== session) return;
          stopContinuous();
          setLocalError(message);
        },
      });
      continuous.current = session;
      setVoiceStatus("פותח מיקרופון…");
      await session.start().catch(() => {
        if (continuous.current === session) {
          stopContinuous();
          setLocalError("פתיחת המיקרופון נכשלה. בדקו הרשאות וחיבור דרך HTTPS או localhost.");
        }
      });
    } catch {
      stopContinuous();
      setLocalError("הדפדפן אינו תומך בהאזנה רציפה.");
    }
  }

  async function newConversation() {
    stopContinuous();
    stopTranscription();
    stopTts();
    stopPlayback();
    conversationAudio.current.clear();
    recordingGeneration.current += 1;
    stopRecording();
    setTranscribing(false);
    if (connected) await disconnect();
    setTurns([]);
    setLlmTimes([]);
    setSttTimesByBackend({zipformer: [], whisper: []});
    setTtsTimes({ HebTTS: [], "MMS-TTS": [], "BlueTTS V3": [] });
    setTurnTimings([]);
    setAutoPlayback(null);
    handledAutoPlayback.current = null;
    setTtsPendingTurnIndex(null);
    setPlayingTurnIndex(null);
    setCurrentPhase(null);
    turnCount.current = 0;
    currentTurnIndex.current = -1;
    assistantText.current = "";
    autoPlayCurrentTurn.current = false;
    setMessage("");
    setLocalError("");
    setBusy(false);
    setActive(false);
    llmCancelled.current = false;
    ignoreLlmText.current = false;
    started.current = 0;
    submitted.current = 0;
    lastLlmTextAt.current = 0;
    transcriptionStarted.current = 0;
    ttsStarted.current = 0;
    void connect();
  }

  const last = (values: number[]) =>
    values.length ? `${values[values.length - 1].toFixed(2)}s` : "—";

  const average = (values: number[]) =>
    values.length
      ? `${(values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)}s`
      : "—";
  const elapsed = (start: number) => start ? `${((clock - start) / 1000).toFixed(1)}s` : "—";
  const validTotalTimes = voiceStatus
    ? turnTimings.flatMap(timing => timing.firstAudio == null ? [] : [timing.firstAudio])
    : turnTimings.filter(timing => timing.llm !== null)
      .map(timing => timing.stt + (timing.llm ?? 0) + timing.tts);
  const latestTiming = turnTimings.at(-1);
  const latestTotalTime = voiceStatus ? latestTiming?.firstAudio ?? null
    : latestTiming?.llm == null ? null : latestTiming.stt + latestTiming.llm + latestTiming.tts;
  const currentTotalTime = voiceStatus
    ? latestTiming?.firstAudio ?? (responseStartedAt ? (clock - responseStartedAt) / 1000 : null)
    : latestTiming && currentPhase?.index === turnTimings.length - 1
    ? latestTiming.stt + (currentPhase.kind === "tts" ? (latestTiming.llm ?? 0) : 0)
      + (clock - currentPhase.startedAt) / 1000
    : null;

  const ttsAvailability = availableTtsModels.includes(ttsModel) ? "available"
    : services.tts === "checking" ? "checking" : "unavailable";
  const serviceStatus = (service: Service, availability = services[service]) => availability === "checking"
    ? { label: "בודק...", tone: "pending" }
    : availability === "available"
      ? { label: "שירות זמין", tone: "ready" }
      : { label: "שירות לא זמין", tone: "off" };
  const stages = [
    { id: "stt", name: "תמלול", detail: "המרת דיבור לטקסט", acronym: "STT", icon: AudioLines,
      status: transcribing || voiceActivity.stt ? { label: "מתמלל עכשיו", tone: "active" } : serviceStatus("stt"),
      times: sttTimesByBackend[sttBackend], startedAt: voiceActivity.stt || (transcribing ? transcriptionStarted.current : 0) },
    { id: "llm", name: "יצירת תשובה", detail: "תשובה כתובה", acronym: "LLM", icon: Brain,
      status: active || voiceActivity.llm ? { label: "מייצר תשובה", tone: "active" }
        : llmModel ? serviceStatus("llm") : { label: "כבוי", tone: "off" },
      times: llmTimes, startedAt: voiceActivity.llm || (active ? started.current : 0) },
    { id: "tts", name: "השמעה", detail: "אוטומטית בהקלטה; לפי בחירה בכתיבה", acronym: "TTS", icon: AudioLines,
      status: ttsBusy || voiceActivity.tts ? { label: "מכין שמע", tone: "active" } : serviceStatus("tts", ttsAvailability),
      times: ttsTimes[ttsModel], startedAt: voiceActivity.tts || (ttsBusy ? ttsStarted.current : 0) },
  ];

  const toneClass: Record<string, string> = {
    active: "bg-amber-100 text-amber-800",
    ready: "bg-emerald-100 text-emerald-800",
    pending: "bg-slate-100 text-slate-600",
    off: "bg-rose-50 text-rose-700",
  };

  return (
    <BlueVoice.Provider value={blueVoice}>
    <main className="min-h-screen bg-slate-50 text-slate-900 p-6">
      <div className="max-w-6xl mx-auto space-y-6 min-[1280px]:pr-[max(0px,calc(54rem-50vw))]">

        <header className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Conversation Engine</h1>
            <p className="text-sm text-slate-500">Hebrew Conversational AI</p>
          </div>

          {(tab === "conversation" || tab === "development") && <div className="flex gap-3">
            <button
              onClick={newConversation}
              className="flex items-center gap-2 bg-white border rounded-lg px-4 py-2"
            >
              <Plus size={18} /> {tab === "conversation" ? "שיחה חדשה" : "New Conversation"}
            </button>
          </div>}
        </header>

        <nav aria-label="מסכי המערכת" dir="rtl" className="flex flex-wrap gap-2 rounded-xl bg-white p-2 shadow-sm">
          {([ ["conversation", "שיחה"], ["development", "פיתוח"], ["benchmark", "שיחה אוטומטית"], ["exam", "מעבדת בחינות"], ["tutor", "מורה פרטי"] ] as const).map(([value, label]) =>
            <button key={value} type="button" aria-current={tab === value ? "page" : undefined} onClick={() => {
              if (value !== "development" && value !== "conversation") stopContinuous();
              setTab(value);
            }}
              className={`rounded-lg px-4 py-2 text-sm font-medium ${tab === value ? "bg-blue-600 text-white" : "text-slate-700 hover:bg-slate-100"}`}>{label}</button>)}
        </nav>
        <div className="mt-6 min-[1280px]:fixed min-[1280px]:top-24 min-[1280px]:right-[max(1.5rem,calc((100vw-72rem)/2-16.5rem))] min-[1280px]:z-20 min-[1280px]:mt-0 min-[1280px]:w-60">
          <SystemResources />
        </div>

        {tab === "benchmark" && <BenchmarkPanel />}
        <div hidden={tab !== "tutor"}>
          <Tutor active={tab === "tutor"} client={client as PipecatClient | null} connected={connected}
            registerVoiceHandler={registerTutorVoice} sttBackend={sttBackend} ttsModel={ttsModel} />
        </div>
        <div hidden={tab !== "exam"} className="space-y-6">
          <div hidden={examActive}><ExamPlanner onPlanReady={setExamSnapshot} /></div>
          <ExamAgent snapshot={examSnapshot} onActiveChange={setExamActive} onEvaluationSourceChange={setEvaluationSource} sttBackend={sttBackend} ttsModel={ttsModel} />
          <ExamEvaluator key={evaluationSource ? JSON.stringify([evaluationSource.state.status, evaluationSource.state.transcript]) : "no-completed-exam"} source={evaluationSource} />
        </div>

        {(tab === "development" || tab === "conversation") && <>

        {(error || localError) && (
          <div className="bg-red-50 text-red-700 rounded-lg p-3">
            {error || localError}
          </div>
        )}

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="p-5 border-b border-slate-100 flex justify-between items-center">
            <span className="font-semibold text-lg">שיחה</span>
            <span className={connected ? "text-green-600" : "text-slate-400"}>
              {connected ? "Connected" : connectionStatus}
            </span>
          </div>

          <div dir="rtl" className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
            <button type="button" onClick={() => voiceStatus ? stopContinuous() : void startContinuous()}
              disabled={!voiceStatus && (!connected || !llmReady || busy || active || recording || transcribing || ttsBusy)}
              aria-pressed={!!voiceStatus}
              className="flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-white aria-pressed:bg-rose-600 disabled:opacity-50">
              <AudioLines size={18} />{voiceStatus ? "סיום האזנה רציפה" : "התחלת האזנה רציפה"}
            </button>
            <span role="status" className="text-sm">{voiceStatus}</span>
            {tab === "development" && latestTiming?.firstAudio != null &&
              <span className="text-sm">מסיום הדיבור לתחילת השמעה · {latestTiming.firstAudio.toFixed(2)} שניות</span>}
          </div>
          <div ref={conversationScroll} className="h-96 overflow-y-auto bg-slate-50/60 px-4 py-6 sm:px-7 space-y-6" aria-live="polite">
            {turns.length === 0 && (
              <div className="text-center text-slate-400 mt-20">
                כתבי הודעה או לחצי על המיקרופון כדי להתחיל
              </div>
            )}

            {turns.map((turn, i) => (
              <div key={i} className="space-y-3 border-b border-slate-200/80 pb-6 last:border-0 last:pb-0">
                <div className="ml-auto w-fit max-w-[88%] sm:max-w-[75%] rounded-2xl rounded-tr-sm border border-blue-200 bg-blue-600 px-5 py-3 text-white shadow-sm">
                  <div className="mb-1 text-xs font-semibold text-blue-100" dir="rtl">You · את</div>
                  <div dir="auto" className="whitespace-pre-wrap break-words text-right leading-relaxed">{turn.user}</div>
                </div>

                <div className="mr-auto w-fit max-w-[88%] sm:max-w-[75%] rounded-2xl rounded-tl-sm border border-slate-200 bg-white px-5 py-3 text-slate-800 shadow-sm">
                  <div className="mb-1 text-xs font-semibold text-slate-500" dir="rtl">AI Agent · סוכן</div>
                  <div dir="auto" className="whitespace-pre-wrap break-words text-right leading-relaxed">
                    {turn.assistant || (busy && i === turns.length - 1 ? "מעבד..." : "—")}
                  </div>
                  {turn.assistant && !busy && !voiceStatus && (
                    <div className="mt-3 flex items-center gap-4">
                      <button
                        type="button"
                        disabled={ttsBusy || !!voiceStatus}
                        onClick={() => void playAudio(turn.assistant, ttsModel, i)}
                        className="flex items-center gap-2 text-sm text-blue-600 disabled:opacity-50"
                      >
                        {ttsBusy && ttsPendingTurnIndex === i ? (
                          <LoaderCircle size={18} className="animate-spin" />
                        ) : (
                          <Volume2 size={18} />
                        )}
                        {ttsBusy && ttsPendingTurnIndex === i ? "מכין שמע..." : "השמעה"}
                      </button>
                      <button
                        type="button"
                        disabled={playingTurnIndex !== i && !(ttsBusy && ttsPendingTurnIndex === i)}
                        onClick={() => {
                          if (playingTurnIndex === i) stopPlayback();
                          else if (ttsBusy && ttsPendingTurnIndex === i) stopTts();
                        }}
                        className="flex items-center gap-1 text-sm text-rose-600 disabled:opacity-40"
                      >
                        <Square size={14} fill="currentColor" /> עצור
                      </button>
                    </div>
                  )}

                </div>
              </div>
            ))}
          </div>

          <form hidden={!!voiceStatus}
            onSubmit={e => { e.preventDefault(); void send(); }}
            className="border-t border-slate-200 bg-white p-4 sm:p-6"
          >
            <div className="rounded-2xl border-2 border-slate-200 bg-slate-50 p-3 shadow-sm transition-colors focus-within:border-blue-400 focus-within:bg-white">
              <label htmlFor="chat-message" className="mb-2 block text-right text-sm font-semibold text-slate-700">ההודעה שלך</label>
              <textarea
                id="chat-message"
                dir="auto"
                rows={2}
                value={message}
                onChange={e => setMessage(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder={recording ? "מקליטה... לחצי שוב לסיום" : transcribing ? "מתמללת את ההקלטה..." : "כתבי כאן בעברית..."}
                className="w-full resize-none bg-transparent px-2 py-1 text-right text-slate-900 outline-none placeholder:text-slate-400"
              />
              <div className="mt-2 flex items-center justify-between gap-3 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={recording ? stopRecording : () => void startRecording()}
                  disabled={transcribing}
                  aria-label={recording ? "סיום הקלטה" : "התחלת הקלטה"}
                  className={`flex items-center gap-2 rounded-xl px-4 py-2.5 font-medium ${recording ? "bg-red-600 text-white animate-pulse" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"} disabled:opacity-50`}
                >
                  <Mic size={20} />
                  {recording ? "סיום הקלטה" : transcribing ? "מתמללת..." : "דברי"}
                </button>
                <button
                  type="submit"
                  disabled={!connected || !llmReady || busy || !message.trim()}
                  className="flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Send size={18} /> שליחה
                </button>
              </div>
            </div>
            <p className="mt-2 text-right text-xs text-slate-500" dir="rtl">Enter לשליחה · Shift+Enter לשורה חדשה · לחיצה שנייה מסיימת הקלטה</p>
          </form>
        </section>

        {tab === "development" && <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3" dir="rtl">
            <div className="text-right">
              <h2 className="text-xl font-semibold">רכיבי המערכת</h2>
              <p className="mt-1 text-sm text-slate-500">הבחירה היא לדפדפן הזה. מודל השיחה שנבחר נשאר טעון גם בין תשובות.</p>
            </div>
            <button
              type="button"
              onClick={stopCurrentOperation}
              disabled={!ttsBusy && !transcribing && !recording && !active && !busy}
              className="rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {ttsBusy ? "עצור יצירת שמע" : transcribing ? "עצור תמלול" : recording ? "בטל הקלטה" : active || busy ? "עצור יצירת תשובה" : "עצור פעולה"}
            </button>
          </div>

          <div className="hidden md:grid grid-cols-[minmax(0,1.5fr)_minmax(0,1.7fr)_minmax(0,1fr)_6rem_6rem_6rem] gap-3 border-b border-slate-100 pb-2 text-sm text-slate-500" dir="rtl">
            <div>רכיב</div><div>מודל</div><div>מצב</div><div>זמן נוכחי</div><div>זמן אחרון</div><div>ממוצע</div>
          </div>

          <div className="divide-y divide-slate-100">
            {stages.map(stage => (
              <div key={stage.id} className="grid gap-2 py-3 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1.7fr)_minmax(0,1fr)_6rem_6rem_6rem] md:items-center md:gap-3" dir="rtl">
                <div className="flex items-center gap-3">
                  <stage.icon size={20} className="shrink-0 text-slate-500" />
                  <div><div className="font-medium">{stage.name}</div><div className="text-sm text-slate-500">{stage.detail}</div><div className="text-xs font-medium text-slate-400" lang="en">{stage.acronym}</div></div>
                </div>
                <div className="min-w-0 text-sm text-slate-700">
                  <span className="md:hidden">מודל: </span>
                  {stage.id === "stt" ? (
                    <select
                      aria-label="מודל תמלול פעיל"
                      value={sttBackend}
                      onChange={event => setSttBackend(event.target.value as SttBackend)}
                      disabled={recording || transcribing || !!voiceStatus}
                      className="w-full max-w-xs rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm disabled:opacity-60"
                    >
                      {(Object.keys(sttOptions) as SttBackend[]).map(backend => (
                        <option key={backend} value={backend}>{sttOptions[backend].model}</option>
                      ))}
                    </select>
                  ) : stage.id === "tts" ? (
                    <div className="grid gap-2">
                      <select
                        aria-label="מודל השמעה פעיל"
                        value={ttsModel}
                        onChange={event => setTtsModel(event.target.value as TtsModel)}
                        disabled={ttsBusy || !!voiceStatus}
                        className="w-full max-w-xs rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm disabled:opacity-60"
                      >
                        {ttsModels.map(model => (
                          <option key={model} value={model} disabled={model !== "HebTTS" && !availableTtsModels.includes(model)}>
                            {model}
                          </option>
                        ))}
                      </select>
                      {ttsModel === "BlueTTS V3" && <label className="flex items-center gap-2">
                        קול
                        <select
                          aria-label="קול BlueTTS"
                          value={blueVoice}
                          onChange={event => setBlueVoice(event.target.value)}
                          disabled={!!voiceStatus}
                          className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm disabled:opacity-60"
                        >
                          {voices.map(voice => <option key={voice} value={voice}>{voice[0].toUpperCase() + voice.slice(1)}</option>)}
                        </select>
                      </label>}
                    </div>
                  ) : stage.id === "llm" ? (
                    <select
                      aria-label="מודל יצירת תשובה פעיל"
                      value={llmModel}
                      onChange={event => {
                        const current = storedLlmSelection() ?? llmSelection;
                        const next = {
                          ...current, model: event.target.value || null,
                          revision: Math.max(current.revision + 1, Date.now()),
                        };
                        saveLlmSelection(next);
                        setLlmSelection(next);
                      }}
                      disabled={busy || !!voiceStatus}
                      className="w-full max-w-xs rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm disabled:opacity-60"
                    >
                      <option value="">כבוי</option>
                      {[...new Set([llmModel, ...availableLlmModels])].filter(Boolean).map(model => (
                        <option key={model} value={model}>{model}</option>
                      ))}
                    </select>
                  ) : "—"}
                </div>
                <div><span className={`inline-block rounded-full px-3 py-1 text-xs font-medium ${toneClass[stage.status.tone]}`}>{stage.status.label}</span></div>
                <div className={`text-sm font-medium ${stage.startedAt ? "text-amber-700" : "text-slate-500"}`}><span className="md:hidden">זמן נוכחי: </span>{elapsed(stage.startedAt)}</div>
                <div className="text-sm text-slate-600"><span className="md:hidden">זמן אחרון: </span>{last(stage.times)}</div>
                <div className="text-sm text-slate-600"><span className="md:hidden">ממוצע: </span>{average(stage.times)}</div>
              </div>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-100 p-4 text-sm" dir="rtl">
            <span className="font-semibold">{voiceStatus ? "זמן תגובה מסיום הדיבור עד תחילת ההשמעה" : "סכום זמני הרכיבים להודעה: STT + LLM + TTS"}</span>
            <span>נוכחי: {currentTotalTime == null ? "—" : `${currentTotalTime.toFixed(1)}s`} · אחרון: {latestTotalTime == null ? "—" : `${latestTotalTime.toFixed(2)}s`} · ממוצע: {average(validTotalTimes)}</span>
          </div>
        </section>}

        {tab === "development" && <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" dir="rtl" aria-labelledby="model-comparison-title">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 id="model-comparison-title" className="text-xl font-semibold">השוואת מודלים</h2>
              <p className="mt-1 text-sm text-slate-500">מודלים מקומיים שהשירותים בפרויקט יודעים להפעיל. בחירה כאן משנה את ההשוואה בלבד.</p>
            </div>
            <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
              רכיב להשוואה
              <select
                value={comparisonComponent}
                onChange={event => setComparisonComponent(event.target.value as ComparisonComponent)}
                className="min-w-44 rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                <option value="stt">תמלול</option>
                <option value="llm">יצירת תשובה</option>
                <option value="tts">השמעה</option>
              </select>
            </label>
          </div>

          {comparisonComponent === "stt" ? (
            <>
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[680px] border-collapse text-right text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th scope="col" className="w-36 border-b border-slate-200 p-3 font-semibold">מאפיין</th>
                      {(Object.keys(sttOptions) as SttBackend[]).map(backend => (
                        <th key={backend} scope="col" className={`w-1/2 border-b border-slate-200 p-3 font-semibold ${sttBackend === backend ? "bg-blue-50" : ""}`}>
                          <span>{sttOptions[backend].model}</span>
                          {sttBackend === backend && <span className="mr-2 rounded-full bg-blue-100 px-2 py-1 text-xs font-medium text-blue-800">פעיל</span>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    <tr>
                      <th scope="row" className="p-3 font-medium">זמן בדיקה מקומית אחת</th>
                      {(Object.keys(sttOptions) as SttBackend[]).map(backend => <td key={backend} className="p-3">{sttOptions[backend].benchmark}</td>)}
                    </tr>
                    <tr>
                      <th scope="row" className="p-3 font-medium">גודל מודל</th>
                      {(Object.keys(sttOptions) as SttBackend[]).map(backend => <td key={backend} className="p-3">{sttOptions[backend].size}</td>)}
                    </tr>
                    <tr>
                      <th scope="row" className="p-3 font-medium">הקלטה אחרונה</th>
                      {(Object.keys(sttOptions) as SttBackend[]).map(backend => <td key={backend} className="p-3">{sttTimesByBackend[backend].length ? `${sttTimesByBackend[backend].at(-1)?.toFixed(2)} שניות` : "טרם נמדדה"}</td>)}
                    </tr>
                    <tr>
                      <th scope="row" className="p-3 font-medium">יתרון</th>
                      {(Object.keys(sttOptions) as SttBackend[]).map(backend => <td key={backend} className="p-3">{sttOptions[backend].advantage}</td>)}
                    </tr>
                    <tr>
                      <th scope="row" className="p-3 font-medium">מגבלה</th>
                      {(Object.keys(sttOptions) as SttBackend[]).map(backend => <td key={backend} className="p-3">{sttOptions[backend].limitation}</td>)}
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-xs text-slate-500">זמני הבדיקה נמדדו לאחר הקלטה אחת של 6.5 שניות, ואינם דירוג כללי. זמני ההקלטות שלך עשויים להשתנות לפי הקלט והשרת. הממשק שולח שמע רק בסיום ההקלטה.</p>
            </>
          ) : comparisonComponent === "tts" ? (
            <div className="space-y-3">
              <label className="block text-sm font-medium">
                טקסט לבדיקת השמעה
                <textarea
                  value={ttsTestText}
                  onChange={event => setTtsTestText(event.target.value)}
                  maxLength={2000}
                  className="mt-1 block w-full rounded-lg border border-slate-300 p-2"
                />
              </label>
              <div className="flex flex-wrap gap-3">
                {ttsModels.map(model => (
                  <button
                    key={model}
                    type="button"
                    onClick={() => void playAudio(ttsTestText, model)}
                    disabled={ttsBusy || !!voiceStatus || !ttsTestText.trim() || !availableTtsModels.includes(model)}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50"
                  >
                    בדיקת {model} · {last(ttsTimes[model])}
                  </button>
                ))}
              </div>
              {ttsBusy && <button type="button" onClick={stopTts} className="text-sm underline">עצור יצירת שמע</button>}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full border-collapse text-right text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th scope="col" className="w-36 border-b border-slate-200 p-3 font-semibold">מאפיין</th>
                      <th scope="col" className="border-b border-slate-200 p-3 font-semibold">DictaLM 3.0 · 1.7B · Q4_K_M</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row" className="p-3 font-medium">שימוש</th>
                      <td className="p-3">יצירת תשובה כתובה</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-sm text-slate-500">קיים כרגע מודל מקומי נתמך אחד לרכיב הזה, ולכן אין מודל נוסף להשוואה.</p>
            </>
          )}
        </section>}
        </>}
      </div>
    </main>
    </BlueVoice.Provider>
  );
}
