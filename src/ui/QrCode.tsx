import { useEffect, useRef } from "react";
import QRCode from "qrcode";

type Props = {
  value: string;
  size?: number;
  errorCorrection?: "L" | "M" | "Q" | "H";
  className?: string;
};

// Always render the QR at a high internal pixel resolution so the source
// canvas buffer stays crisp regardless of how small the on-screen layout
// is. html2canvas (used for PDF export) reads the canvas's internal buffer,
// not its CSS box, so a high-res internal buffer produces sharp printable
// QR codes. We then CSS-scale the canvas down to the requested layout size.
const INTERNAL_SIZE = 1024;

export function QrCode({ value, size = 256, errorCorrection = "M", className }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    QRCode.toCanvas(ref.current, value, {
      width: INTERNAL_SIZE,
      margin: 4,
      errorCorrectionLevel: errorCorrection,
      color: { dark: "#000000", light: "#ffffff" },
    }).catch(() => undefined);
  }, [value, errorCorrection]);

  return (
    <canvas
      ref={ref}
      className={className}
      width={INTERNAL_SIZE}
      height={INTERNAL_SIZE}
      style={{ width: size, height: size, imageRendering: "pixelated" }}
    />
  );
}
