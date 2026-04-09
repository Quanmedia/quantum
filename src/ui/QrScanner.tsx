import { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";

type Props = {
  onResult: (text: string) => void;
  onError?: (err: Error) => void;
};

export function QrScanner({ onResult, onError }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);

  // Refy na callbacki, żeby effect NIE miał ich w deps. Gdyby miał,
  // każdy re-render rodzica (inline arrow functions w ImportShard)
  // tworzyłby nowe referencje i restartował kamerę — ZXing nie zdąża
  // wtedy nawet zdekodować jednej klatki.
  const onResultRef = useRef(onResult);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onResultRef.current = onResult;
    onErrorRef.current = onError;
  }, [onResult, onError]);

  useEffect(() => {
    const reader = new BrowserMultiFormatReader();
    const videoEl = videoRef.current;
    let stopped = false;
    let controls: { stop: () => void } | null = null;

    (async () => {
      try {
        const c = await reader.decodeFromConstraints(
          {
            video: {
              facingMode: "environment",
              width: { ideal: 1920, min: 1280 },
              height: { ideal: 1080, min: 720 },
            },
          },
          videoEl!,
          (result) => {
            if (stopped) return;
            if (result) {
              onResultRef.current(result.getText());
            }
          },
        );
        // Jeśli cleanup odpalił zanim async przypisał controls,
        // natychmiast zatrzymaj nowo uzyskaną kamerę, żeby nie leakowała.
        if (stopped) {
          c.stop();
        } else {
          controls = c;
        }
      } catch (e: any) {
        if (stopped) return;
        setError(e?.message ?? "camera error");
        onErrorRef.current?.(e);
      }
    })();

    return () => {
      stopped = true;
      controls?.stop();
      // dodatkowo zwalniamy strumień jeśli pozostał
      const stream = videoEl?.srcObject as MediaStream | null;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <div className="relative w-full max-w-md mx-auto">
      <video
        ref={videoRef}
        className="w-full bg-black border border-terminal-border"
        playsInline
        muted
      />
      {error && (
        <div className="mt-2 text-terminal-err text-xs uppercase tracking-wider">
          {error}
        </div>
      )}
    </div>
  );
}
