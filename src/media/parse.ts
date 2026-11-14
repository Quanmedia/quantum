import type {
  ControlPayload,
  FilePayload,
  SignalPayload,
  StructuredMessage,
  VoicePayload,
} from "./types";

/**
 * Parsowanie wiadomości strukturalnych (plik / głosówka / sygnalizacja).
 *
 * Treść pochodzi od innego uczestnika, więc NIE ufamy typom pól: wcześniej
 * `{"_q":"file","name":"x","size":1,"data":""}` (bez `mime`) wywracał cały
 * React przy każdym otwarciu czatu. Teraz każde pole jest sprawdzane, a
 * niepoprawny obiekt jest traktowany jak zwykły tekst.
 */

const SIGNAL_TYPES = new Set(["call", "answer-sdp", "ice", "hangup"]);
const CONTROL_TYPES = new Set(["ack", "hello", "chunk"]);

const isStr = (v: unknown, max = Infinity): v is string => typeof v === "string" && v.length <= max;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function validFile(o: Record<string, unknown>): boolean {
  return (
    isStr(o.id, 64) &&
    isStr(o.name, 512) &&
    isStr(o.mime, 128) &&
    isNum(o.size) &&
    o.size >= 0 &&
    isStr(o.data)
  );
}

function validVoice(o: Record<string, unknown>): boolean {
  return isStr(o.id, 64) && isNum(o.dur) && o.dur >= 0 && isStr(o.mime, 128) && isStr(o.data);
}

function validSignal(o: Record<string, unknown>): boolean {
  return (
    isStr(o.sid, 64) &&
    isStr(o.from, 64) &&
    isStr(o.to, 64) &&
    isStr(o.type, 32) &&
    (SIGNAL_TYPES.has(o.type) || CONTROL_TYPES.has(o.type))
  );
}

/**
 * Try to parse a plaintext message as a structured (rich) message.
 * Returns null for regular text or GIFs — callers should fall back to
 * existing rendering in that case.
 */
export function parseStructured(text: string): StructuredMessage | null {
  if (!text.startsWith('{"_q":')) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    return null; // not valid JSON — treat as plain text
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const o = obj as Record<string, unknown>;
  if (o._q === "file" && validFile(o)) return o as unknown as FilePayload;
  if (o._q === "voice" && validVoice(o)) return o as unknown as VoicePayload;
  if (o._q === "signal" && validSignal(o)) return o as unknown as SignalPayload;
  return null;
}

/**
 * Wiadomości sterujące (sygnalizacja połączeń, potwierdzenia, "hello",
 * kawałki plików) — nie są pokazywane w historii czatu.
 *
 * Wire format to celowo `{"_q":"signal", ...}`: starsze wersje aplikacji
 * ignorują sygnały z `to` różnym od własnego sluga, więc nowe typy (ack,
 * hello, chunk z `to:"*"`) nie pojawiają się u nich jako śmieci w czacie.
 */
export function isSignalMessage(text: string): boolean {
  return text.startsWith('{"_q":"signal"');
}

export function isFile(msg: StructuredMessage): msg is FilePayload {
  return msg._q === "file";
}

export function isVoice(msg: StructuredMessage): msg is VoicePayload {
  return msg._q === "voice";
}

export function isSignal(msg: StructuredMessage): msg is SignalPayload {
  return msg._q === "signal";
}

export function isControl(msg: SignalPayload): msg is ControlPayload {
  return CONTROL_TYPES.has(msg.type);
}

/** Krótki opis wiadomości do podglądu na liście czatów. */
export function previewText(text: string): string {
  const s = parseStructured(text);
  if (s && isFile(s)) return `[plik] ${s.name}`;
  if (s && isVoice(s)) return `[głosówka ${Math.round(s.dur)}s]`;
  if (s) return "";
  if (/^\[gif\]/.test(text)) return "[GIF]";
  return text;
}
