import { type FilePayload, formatFileSize, base64ToBlob } from "@/media/types";

type Props = {
  file: FilePayload;
  mine: boolean;
};

// Tylko formaty rastrowe. SVG celowo NIE — może zawierać skrypty.
const PREVIEW_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

/** Usuwa znaki sterujące i nadpisania kierunku (np. "gnp.exe" → "exe.png"). */
export function safeFileName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = name.replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, "");
  const base = cleaned.split(/[\\/]/).pop() || "plik";
  return base.slice(0, 200);
}

export function FileMessage({ file, mine }: Props) {
  const isImage = PREVIEW_TYPES.includes(file.mime);
  const dataUrl = isImage ? `data:${file.mime};base64,${file.data}` : null;
  const name = safeFileName(file.name);

  function download() {
    // Zawsze application/octet-stream: blob URL ma origin aplikacji, więc
    // text/html od innego uczestnika mógłby się wyrenderować jako strona
    // z dostępem do IndexedDB (seedy), gdyby przeglądarka zignorowała
    // atrybut `download`.
    const blob = base64ToBlob(file.data, "application/octet-stream");
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  return (
    <div className="mt-1">
      {isImage && dataUrl && (
        <img
          src={dataUrl}
          alt={name}
          className="max-w-full rounded cursor-pointer"
          style={{ maxHeight: 300 }}
          onClick={download}
          loading="lazy"
        />
      )}
      <button
        onClick={download}
        className={`flex items-center gap-2 text-xs mt-1 hover:underline ${
          mine ? "text-terminal-accent" : "text-terminal-fg"
        }`}
      >
        <span className="opacity-60">{getFileIcon(file.mime)}</span>
        <span className="truncate max-w-[200px]">{name}</span>
        <span className="opacity-50 shrink-0">{formatFileSize(file.size)}</span>
      </button>
    </div>
  );
}

function getFileIcon(mime: string): string {
  if (mime.startsWith("image/")) return "[img]";
  if (mime.startsWith("video/")) return "[vid]";
  if (mime.startsWith("audio/")) return "[audio]";
  if (mime.includes("pdf")) return "[pdf]";
  if (mime.includes("zip") || mime.includes("tar") || mime.includes("rar")) return "[zip]";
  return "[file]";
}
