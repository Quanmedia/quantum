import { useRef, useState } from "react";
import type { VoicePayload } from "@/media/types";

type Props = {
  voice: VoicePayload;
  mine: boolean;
};

export function VoiceMessage({ voice, mine }: Props) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(false);
  const [progress, setProgress] = useState(0);

  // tylko audio/* — nie pozwalamy nadawcy podsunąć innego typu do <audio>
  const mime = /^audio\/[a-z0-9.+-]+(;[^"<>]*)?$/i.test(voice.mime) ? voice.mime : "audio/webm";
  const dataUrl = `data:${mime};base64,${voice.data}`;

  function toggle() {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
    } else {
      setError(false);
      el.play().catch(() => setError(true));
    }
  }

  function onTimeUpdate() {
    const el = audioRef.current;
    if (!el || !voice.dur) return;
    setProgress((el.currentTime / voice.dur) * 100);
  }

  function onEnded() {
    setPlaying(false);
    setProgress(0);
  }

  function formatDur(s: number): string {
    if (!Number.isFinite(s) || s < 0) return "?:??";
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, "0")}`;
  }

  return (
    <div className="mt-1 flex items-center gap-2">
      <audio
        ref={audioRef}
        src={dataUrl}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={onTimeUpdate}
        onEnded={onEnded}
        onError={() => setError(true)}
        preload="metadata"
      />
      <button
        aria-label={playing ? "Wstrzymaj głosówkę" : "Odtwórz głosówkę"}
        onClick={toggle}
        className={`w-8 h-8 flex items-center justify-center border text-xs font-bold shrink-0 ${
          mine
            ? "border-terminal-accent text-terminal-accent"
            : "border-terminal-border text-terminal-fg"
        }`}
      >
        {playing ? "||" : ">"}
      </button>
      {error && <span role="alert">Nie udało się odtworzyć nagrania w tej przeglądarce.</span>}
      <div className="flex-1 min-w-[80px]">
        <div
          className={`h-1 ${mine ? "bg-terminal-accent/20" : "bg-terminal-border"} relative`}
        >
          <div
            className={`h-full ${mine ? "bg-terminal-accent" : "bg-terminal-fg"}`}
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>
      <span className="text-[10px] text-terminal-dim shrink-0">
        {formatDur(voice.dur)}
      </span>
    </div>
  );
}
