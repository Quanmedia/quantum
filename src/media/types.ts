/**
 * Structured message types for rich content (files, voice, signaling).
 *
 * Messages with these types are serialised as JSON and encrypted
 * exactly like regular text messages. The `_q` discriminator lets
 * the receiver decide how to render them.
 */

// ---- payload types ----

export type FilePayload = {
  _q: "file";
  id: string;       // unique per file
  name: string;
  mime: string;
  size: number;      // original byte size
  data: string;      // base64-encoded file content
};

export type VoicePayload = {
  _q: "voice";
  id: string;
  dur: number;       // duration in seconds
  mime: string;      // e.g. "audio/webm;codecs=opus"
  data: string;      // base64-encoded audio
};

export type SignalPayload = {
  _q: "signal";
  sid: string;       // session id (correlates offer/answer/ice/hangup)
  from: string;      // caller slug
  to: string;        // callee slug (only they should act on it)
  type: "call" | "answer-sdp" | "ice" | "hangup";
  payload: unknown;  // SDP, ICE candidate, etc.
};

// Cichy heartbeat rozsyłany co kilkadziesiąt sekund przez otwarty czat,
// zęby peer-y mogły wywnioskować kto jest "online" na wspólnym relayu.
// Nie zapisujemy go w IndexedDB ani nie renderujemy — czysty sygnał obecności.
export type PresencePayload = {
  _q: "presence";
  from: string;
};

export type StructuredMessage = FilePayload | VoicePayload | SignalPayload;

// ---- constants ----

/** Below this: no warning. */
export const FILE_WARN_SIZE = 300 * 1024; // 300 KB

/** Above this: strong warning (relay will likely reject). */
export const FILE_DANGER_SIZE = 1024 * 1024; // 1 MB

// ---- helpers ----

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      // strip data URL prefix: "data:mime;base64,..."
      resolve(result.split(",")[1]);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function base64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export function randomId(): string {
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}
