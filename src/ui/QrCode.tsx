import { useEffect, useState } from "react";
import QRCode from "qrcode";

type Props = {
  value: string;
  size?: number;
  errorCorrection?: "L" | "M" | "Q" | "H";
  className?: string;
};

// Render the QR into a high-resolution PNG data URL and display it via
// an <img> tag. <img> width/height attributes consistently control the
// display box across browsers, while the underlying PNG keeps a 1024px
// pixel buffer so html2canvas (used for PDF export) and on-screen scaling
// stay crisp.
const INTERNAL_SIZE = 1024;

export function QrCode({ value, size = 256, errorCorrection = "M", className }: Props) {
  const [dataUrl, setDataUrl] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(value, {
      width: INTERNAL_SIZE,
      margin: 4,
      errorCorrectionLevel: errorCorrection,
      color: { dark: "#000000", light: "#ffffff" },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [value, errorCorrection]);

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
