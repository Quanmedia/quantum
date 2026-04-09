import { useRef, useState, useCallback } from "react";

type Props = {
  onRecorded: (blob: Blob, duration: number) => void;
  disabled?: boolean;
};

export function VoiceRecorder({ onRecorded, disabled }: Props) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTsRef = useRef(0);

  const start = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Prefer opus codec if available
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";
      const recorder = new MediaRecorder(stream, { mimeType });
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const dur = (Date.now() - startTsRef.current) / 1000;
        const blob = new Blob(chunksRef.current, { type: mimeType });
        if (dur > 0.5) {
          onRecorded(blob, dur);
        }
      };

      recorderRef.current = recorder;
      startTsRef.current = Date.now();
      recorder.start(100); // collect data every 100ms
      setRecording(true);
      setSeconds(0);

      timerRef.current = setInterval(() => {
        setSeconds(Math.floor((Date.now() - startTsRef.current) / 1000));
      }, 500);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      alert("Brak dostepu do mikrofonu: " + msg);
    }
  }, [onRecorded]);

  const stop = useCallback(() => {
    recorderRef.current?.stop();
    recorderRef.current = null;
    setRecording(false);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const cancel = useCallback(() => {
    if (recorderRef.current) {
      // Detach the onstop handler so onRecorded is NOT called
      recorderRef.current.onstop = () => {
        // still stop the mic tracks
        recorderRef.current = null;
      };
      const stream = recorderRef.current.stream;
      recorderRef.current.stop();
      stream.getTracks().forEach((t) => t.stop());
      recorderRef.current = null;
    }
    setRecording(false);
    setSeconds(0);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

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
      disabled={disabled}
      className="px-2 py-1 border border-terminal-border text-terminal-dim text-xs hover:text-terminal-accent hover:border-terminal-accent disabled:opacity-30"
      title="Nagraj wiadomosc glosowa"
    >
      MIC
    </button>
  );
}
