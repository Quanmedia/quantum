import { useRef, useState, useCallback, useEffect } from "react";

type Props = {
  onRecorded: (blob: Blob, duration: number) => void;
  disabled?: boolean;
};

export function VoiceRecorder({ onRecorded, disabled }: Props) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mounted = useRef(false);
  const [starting, setStarting] = useState(false);

  const release = useCallback(() => {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    if (!recorder) return;
    recorder.onstop = recorder.ondataavailable = null;
    if (recorder.state !== "inactive") recorder.stop();
    recorder.stream.getTracks().forEach(track => track.stop());
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; release(); };
  }, [release]);

  async function start() {
    if (starting || recorderRef.current) return;
    setStarting(true);
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"]
        .find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      const started = Date.now();
      recorderRef.current = recorder;
      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = () => {
        const duration = (Date.now() - started) / 1000;
        const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type });
        release();
        setRecording(false);
        if (duration > 0.5 && blob.size) onRecorded(blob, duration);
      };
      recorder.start(100);
      setRecording(true);
      setSeconds(0);
      timerRef.current = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 500);
    } catch (error) {
      stream?.getTracks().forEach(track => track.stop());
      release();
      if (mounted.current) alert("Nie udało się rozpocząć nagrywania. " + String(error));
    } finally {
      if (mounted.current) setStarting(false);
    }
  }

  function stop() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function cancel() {
    release();
    setRecording(false);
    setSeconds(0);
  }

  function formatTime(s: number): string {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, "0")}`;
  }

  if (recording) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-red-500 text-xs animate-pulse">REC</span>
        <span className="text-xs text-terminal-dim">{formatTime(seconds)}</span>
        <button
          type="button"
          onClick={cancel}
          className="px-2 py-1 border border-terminal-border text-terminal-dim text-xs hover:text-red-400 hover:border-red-400"
        >
          X
        </button>
        <button
          type="button"
          onClick={stop}
          className="px-2 py-1 border border-terminal-accent text-terminal-accent text-xs font-bold"
        >
          STOP
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={start}
      disabled={disabled || starting}
      className="px-2 py-1 border border-terminal-border text-terminal-dim text-xs hover:text-terminal-accent hover:border-terminal-accent disabled:opacity-30"
      title="Nagraj wiadomosc glosowa"
    >
      MIC
    </button>
  );
}
