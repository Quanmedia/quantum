import { useEffect, useState } from "react";
import QRCode from "qrcode";

type Level = "L" | "M" | "Q" | "H";

type Props = {
  value: string;
  size?: number;
  errorCorrection?: Level;
  className?: string;
};

// Render the QR into a high-resolution PNG data URL and display it via
// an <img> tag. <img> width/height attributes consistently control the
// display box across browsers, while the underlying PNG keeps a 1024px
// pixel buffer so html2canvas (used for PDF export) and on-screen scaling
// stay crisp.
const INTERNAL_SIZE = 1024;

// Lista poziomów od najwyższego do najniższego — używana przy auto-degradacji.
// Jeśli payload nie mieści się w wybranym poziomie (QRCode rzuca "too big"),
// próbujemy kolejno niższych aż do L. Lepiej mieć skanowalny QR z L niż
// pusty placeholder z M.
const FALLBACK_ORDER: Level[] = ["H", "Q", "M", "L"];

export function QrCode({ value, size = 256, errorCorrection = "M", className }: Props) {
  const [dataUrl, setDataUrl] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function generate() {
      const startIdx = FALLBACK_ORDER.indexOf(errorCorrection);
      const candidates = startIdx >= 0 ? FALLBACK_ORDER.slice(startIdx) : FALLBACK_ORDER;
      let lastErr: unknown = null;
      for (const lvl of candidates) {
        try {
          const url = await QRCode.toDataURL(value, {
            width: INTERNAL_SIZE,
            margin: 4,
            errorCorrectionLevel: lvl,
            color: { dark: "#000000", light: "#ffffff" },
          });
          if (cancelled) return;
          if (lvl !== errorCorrection) {
            // eslint-disable-next-line no-console
            console.warn(
              `[QrCode] payload za duży dla ${errorCorrection}, użyto ${lvl} (${value.length} chars)`,
            );
          }
          setDataUrl(url);
          setError(null);
          return;
        } catch (e) {
          lastErr = e;
        }
      }
      if (cancelled) return;
      // eslint-disable-next-line no-console
      console.error("[QrCode] nie udało się wygenerować QR:", lastErr, "len:", value.length);
      setError(
        lastErr instanceof Error ? lastErr.message : "QR generation failed",
      );
      setDataUrl("");
    }

    generate();
    return () => {
      cancelled = true;
    };
  }, [value, errorCorrection]);

  if (error) {
    return (
      <div
        className={className}
        style={{
          width: size,
          height: size,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          border: "1px dashed #c00",
          color: "#c00",
          fontSize: 11,
          textAlign: "center",
          padding: 8,
          boxSizing: "border-box",
          background: "#fff",
        }}
      >
        QR ERROR: {error}
      </div>
    );
  }

  return (
    <img
      src={dataUrl}
      alt="qr"
      width={size}
      height={size}
      className={className}
      style={{
        width: size,
        height: size,
        imageRendering: "pixelated",
        display: "block",
      }}
    />
  );
}
