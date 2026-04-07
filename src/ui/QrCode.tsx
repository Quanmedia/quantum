import { useEffect, useRef } from "react";
import QRCode from "qrcode";

type Props = {
  value: string;
  size?: number;
  errorCorrection?: "L" | "M" | "Q" | "H";
  className?: string;
};

export function QrCode({ value, size = 256, errorCorrection = "M", className }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    QRCode.toCanvas(ref.current, value, {
      width: size,
      margin: 1,
      errorCorrectionLevel: errorCorrection,
      color: { dark: "#000000", light: "#ffffff" },
    }).catch(() => undefined);
  }, [value, size, errorCorrection]);

  return <canvas ref={ref} className={className} width={size} height={size} />;
}
