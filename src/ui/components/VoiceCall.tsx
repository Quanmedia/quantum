import { useEffect, useRef, useState } from "react";
import { Button } from "./Button";

export type CallState = {
  sessionId: string;
  peerSlug: string;
  direction: "out" | "in";
  state: "ringing" | "connecting" | "connected" | "ended";
  muted: boolean;
  remoteStream: MediaStream | null;
};

type Props = {
  call: CallState;
  mySlug: string;
  onAnswer: () => void;
  onHangup: () => void;
  onToggleMute: () => void;
};

export function VoiceCall({ call, mySlug, onAnswer, onHangup, onToggleMute }: Props) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [needsPlay, setNeedsPlay] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const startRef = useRef(0);

  // Attach remote stream to audio element
  useEffect(() => {
    if (audioRef.current && call.remoteStream) {
      audioRef.current.srcObject = call.remoteStream;
      audioRef.current.play().catch(() => setNeedsPlay(true));
    }
  }, [call.remoteStream]);

  // Timer when connected
  useEffect(() => {
    if (call.state === "connected") {
      startRef.current = Date.now();
      const t = setInterval(() => {
        setElapsed(Math.floor((Date.now() - startRef.current) / 1000));
      }, 1000);
      return () => clearInterval(t);
    }
    setElapsed(0);
  }, [call.state]);

  if (call.state === "ended") return null;

  function formatTime(s: number): string {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, "0")}`;
  }

  const isIncoming = call.direction === "in" && call.state === "ringing";

  return (
    <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center">
      <div className="text-center space-y-4 p-6 max-w-sm">
        <audio ref={audioRef} autoPlay playsInline onPlaying={() => setNeedsPlay(false)} />
        {needsPlay && <Button onClick={() => audioRef.current?.play().catch(() => setNeedsPlay(true))}>Włącz odsłuch</Button>}

        <div className="text-terminal-accent text-lg font-bold">
          {isIncoming
            ? `@${call.peerSlug} dzwoni...`
            : call.state === "ringing"
              ? `Dzwonie do @${call.peerSlug}...`
              : call.state === "connecting"
                ? "Laczenie..."
                : `@${call.peerSlug}`}
        </div>

        <div className="text-xs text-terminal-dim">
          @{mySlug}
          {call.state === "connected" && ` \u00b7 ${formatTime(elapsed)}`}
        </div>

        {call.state === "ringing" && (
          <div className="text-xs text-terminal-dim animate-pulse">
            {isIncoming ? "polaczenie przychodzace" : "czekam na odpowiedz..."}
          </div>
        )}

        <div className="flex justify-center gap-4 pt-4">
          {isIncoming && (
            <Button variant="primary" onClick={onAnswer}>
              ODBIERZ
            </Button>
          )}

          {call.state === "connected" && (
            <button
              onClick={onToggleMute}
              className={`px-4 py-2 border text-sm ${
                call.muted
                  ? "border-red-500 text-red-400"
                  : "border-terminal-border text-terminal-dim"
              }`}
            >
              {call.muted ? "MUTE ON" : "MUTE OFF"}
            </button>
          )}

          <Button variant="danger" onClick={onHangup}>
            {isIncoming ? "ODRZUC" : "ROZLACZ"}
          </Button>
        </div>

        <div className="text-[10px] text-terminal-dim pt-2">
          WebRTC · szyfrowanie między urządzeniami
        </div>
      </div>
    </div>
  );
}
