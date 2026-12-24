import { BlueVoice } from "@/voice/blueVoice";
import { useContext, useEffect, useRef, useState } from "react";

export type ExamTtsModel = "HebTTS" | "MMS-TTS" | "BlueTTS V3";
export type ExamSttBackend = "zipformer" | "whisper";

type SpeechStatus = "idle" | "generating" | "playing";
type TranscriptionStatus = "idle" | "requesting" | "recording" | "transcribing";

function requestCancellation(path: string, requestId: string) {
  void fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ request_id: requestId }),
  }).catch(() => undefined);
}

export function useExamSpeech(onTranscript: (text: string) => void) {
  const blueVoice = useContext(BlueVoice);
  const [speechStatus, setSpeechStatus] = useState<SpeechStatus>("idle");
  const [spokenQuestion, setSpokenQuestion] = useState<number | null>(null);
  const [transcriptionStatus, setTranscriptionStatus] = useState<TranscriptionStatus>("idle");
  const [speechError, setSpeechError] = useState("");
  const speechSequence = useRef(0);
  const recordingSequence = useRef(0);
  const ttsRequest = useRef<{ controller: AbortController; id: string; base: string } | null>(null);
  const sttRequest = useRef<{ controller: AbortController; id: string } | null>(null);
  const audioPlayer = useRef<HTMLAudioElement | null>(null);
  const audioUrl = useRef<string | null>(null);
  const mediaRecorder = useRef<MediaRecorder | null>(null);
  const mediaStream = useRef<MediaStream | null>(null);
  const transcriptHandler = useRef(onTranscript);

  useEffect(() => {
    transcriptHandler.current = onTranscript;
  }, [onTranscript]);

  function releaseAudio() {
    if (audioPlayer.current) {
      audioPlayer.current.onended = null;
      audioPlayer.current.onerror = null;
      audioPlayer.current.pause();
      audioPlayer.current = null;
    }
    if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
    audioUrl.current = null;
  }

  function stopSpeech() {
    speechSequence.current += 1;
    const pending = ttsRequest.current;
    ttsRequest.current = null;
    if (pending) {
      pending.controller.abort();
      requestCancellation(`${pending.base}/cancel`, pending.id);
    }
    releaseAudio();
    setSpeechStatus("idle");
    setSpokenQuestion(null);
  }

  async function speakQuestion(text: string, questionNumber: number, model: ExamTtsModel) {
    stopSpeech();
    setSpeechError("");
    const sequence = speechSequence.current;
    // Each synthesis service accepts at most 2,000 characters per request.
    const chunks: string[] = [];
    let remaining = text.trim();
    while (remaining.length > 2000) {
      const boundary = remaining.lastIndexOf(" ", 2000);
      const end = boundary > 0 ? boundary : 2000;
      chunks.push(remaining.slice(0, end));
      remaining = remaining.slice(end).trimStart();
    }
    chunks.push(remaining);
    setSpokenQuestion(questionNumber);
    await playChunk(0);

    async function playChunk(index: number) {
      const base = model === "BlueTTS V3" ? "/blue-tts" : "/tts";
      const id = crypto.randomUUID();
      const controller = new AbortController();
      ttsRequest.current = { controller, id, base };
      setSpeechStatus("generating");
      try {
        const response = await fetch(base, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: chunks[index], request_id: id, model, voice: model === "BlueTTS V3" ? blueVoice : undefined }),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`יצירת ההשמעה נכשלה (${response.status}).`);
        const blob = await response.blob();
        if (sequence !== speechSequence.current) return;
        ttsRequest.current = null;
        const url = URL.createObjectURL(blob);
        const player = new Audio(url);
        audioUrl.current = url;
        audioPlayer.current = player;
        player.onended = () => {
          if (sequence !== speechSequence.current) return;
          releaseAudio();
          if (index + 1 < chunks.length) void playChunk(index + 1);
          else stopSpeech();
        };
        player.onerror = () => {
          if (sequence === speechSequence.current) {
            stopSpeech();
            setSpeechError("ההשמעה נכשלה. אפשר לנסות שוב.");
          }
        };
        await player.play();
        if (sequence === speechSequence.current) setSpeechStatus("playing");
      } catch (cause) {
        if (sequence !== speechSequence.current) return;
        stopSpeech();
        setSpeechError(cause instanceof DOMException && cause.name === "NotAllowedError"
          ? "הדפדפן חסם את ההשמעה האוטומטית. לחצו על כפתור ההשמעה."
          : cause instanceof Error ? cause.message : String(cause));
      }
    }
  }

  function cancelTranscription() {
    recordingSequence.current += 1;
    if (mediaRecorder.current?.state === "recording") mediaRecorder.current.stop();
    mediaRecorder.current = null;
    mediaStream.current?.getTracks().forEach(track => track.stop());
    mediaStream.current = null;
    const pending = sttRequest.current;
    sttRequest.current = null;
    if (pending) {
      pending.controller.abort();
      requestCancellation("/stt/cancel", pending.id);
    }
    setTranscriptionStatus("idle");
  }

  async function startRecording(backend: ExamSttBackend) {
    if (transcriptionStatus !== "idle") return;
    stopSpeech();
    setSpeechError("");
    const sequence = ++recordingSequence.current;
    setTranscriptionStatus("requesting");
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        throw new Error("הדפדפן אינו מאפשר הקלטה. יש לפתוח את הממשק דרך localhost או HTTPS.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (sequence !== recordingSequence.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]
        .find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: BlobPart[] = [];
      mediaStream.current = stream;
      mediaRecorder.current = recorder;
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => {
        if (sequence === recordingSequence.current) {
          cancelTranscription();
          setSpeechError("ההקלטה נכשלה.");
        }
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());
        if (sequence !== recordingSequence.current) return;
        mediaStream.current = null;
        mediaRecorder.current = null;
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        if (!blob.size) {
          setTranscriptionStatus("idle");
          setSpeechError("לא נקלט שמע. אפשר להקליט שוב.");
          return;
        }
        const id = crypto.randomUUID();
        const controller = new AbortController();
        sttRequest.current = { id, controller };
        setTranscriptionStatus("transcribing");
        try {
          const response = await fetch("/stt", {
            method: "POST",
            headers: { "Content-Type": blob.type, "X-STT-Backend": backend, "X-Request-ID": id },
            body: blob,
            signal: controller.signal,
          });
          if (!response.ok) throw new Error(`התמלול נכשל (${response.status}).`);
          const result = await response.json() as { text?: string };
          if (sequence !== recordingSequence.current) return;
          const text = result.text?.trim();
          if (!text) throw new Error("לא זוהה דיבור בהקלטה. אפשר להקליט שוב.");
          transcriptHandler.current(text);
        } catch (cause) {
          if (sequence === recordingSequence.current && !controller.signal.aborted) {
            setSpeechError(cause instanceof Error ? cause.message : String(cause));
          }
        } finally {
          if (sequence === recordingSequence.current) {
            sttRequest.current = null;
            setTranscriptionStatus("idle");
          }
        }
      };
      recorder.start();
      setTranscriptionStatus("recording");
    } catch (cause) {
      if (sequence === recordingSequence.current) {
        mediaStream.current?.getTracks().forEach(track => track.stop());
        mediaStream.current = null;
        setTranscriptionStatus("idle");
        setSpeechError(cause instanceof DOMException && cause.name === "NotAllowedError"
          ? "הגישה למיקרופון נחסמה. יש לאפשר הקלטה בדפדפן ולנסות שוב."
          : cause instanceof Error ? cause.message : String(cause));
      }
    }
  }

  function stopRecording() {
    if (mediaRecorder.current?.state !== "recording") return;
    setTranscriptionStatus("transcribing");
    mediaRecorder.current.stop();
  }

  useEffect(() => () => {
    speechSequence.current += 1;
    recordingSequence.current += 1;
    const pendingSpeech = ttsRequest.current;
    if (pendingSpeech) {
      pendingSpeech.controller.abort();
      requestCancellation(`${pendingSpeech.base}/cancel`, pendingSpeech.id);
    }
    const pendingTranscription = sttRequest.current;
    if (pendingTranscription) {
      pendingTranscription.controller.abort();
      requestCancellation("/stt/cancel", pendingTranscription.id);
    }
    if (mediaRecorder.current?.state === "recording") mediaRecorder.current.stop();
    mediaStream.current?.getTracks().forEach(track => track.stop());
    releaseAudio();
  }, []);

  return {
    speechStatus, spokenQuestion, transcriptionStatus, speechError,
    speakQuestion, stopSpeech, startRecording, stopRecording, cancelTranscription,
  };
}
