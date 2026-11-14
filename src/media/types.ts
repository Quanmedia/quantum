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
  to: string;        // callee slug (only they should act on it); "*" = wszyscy
  type: "call" | "answer-sdp" | "ice" | "hangup" | ControlType;
  payload: unknown;  // SDP, ICE candidate, etc.
};

/**
 * Wiadomości sterujące niezawodnym dostarczaniem (w kopercie "signal",
 * patrz isSignalMessage):
 *   ack   {ids: string[]}             — potwierdzenie odbioru wiadomości
 *   hello {reply: boolean}            — "jestem online, doślijcie zaległe"
 *   chunk {id, i, n, ts, d}           — kawałek dużej wiadomości (plik/głos)
 */
export type ControlType = "ack" | "hello" | "chunk";

export type ControlPayload = SignalPayload & { type: ControlType };

export type StructuredMessage = FilePayload | VoicePayload | SignalPayload;

// ---- constants ----

/**
 * Publiczne relaye odrzucają eventy większe niż ~64 KB (strfry domyślnie),
 * a szyfrowanie + base32 + base64 puchnie treść ~2.8x. Duże wiadomości są
 * więc dzielone na kawałki (patrz store: CHUNK_CHARS) — każdy kawałek to
 * osobny event. Limity poniżej trzymają liczbę eventów w rozsądnych
 * granicach (rate-limity relayów).
 */

/** Below this: no warning. */
export const FILE_WARN_SIZE = 256 * 1024; // 256 KB

/** Above this: refuse (≈90 kawałków po 16 KB). */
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
