import { useEffect, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";

type Props = {
  onResult: (text: string) => void;
  onError?: (err: Error) => void;
};

export function QrScanner({ onResult, onError }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const reader = new BrowserMultiFormatReader();
    const videoEl = videoRef.current;
    let stopped = false;
    let controls: { stop: () => void } | null = null;

    (async () => {
      try {
        controls = await reader.decodeFromVideoDevice(
          undefined,
          videoEl!,
          (result, err) => {
            if (stopped) return;
            if (result) {
              onResult(result.getText());
            }
            if (err && err.name !== "NotFoundException") {
              onError?.(err);
            }
          },
        );
      } catch (e: any) {
        setError(e?.message ?? "camera error");
        onError?.(e);
      }
    })();

    return () => {
      stopped = true;
      controls?.stop();
      // dodatkowo zwalniamy strumień jeśli pozostał
      const stream = videoEl?.srcObject as MediaStream | null;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onResult, onError]);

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
