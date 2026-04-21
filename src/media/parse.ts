import type { FilePayload, VoicePayload, SignalPayload, StructuredMessage } from "./types";

/**
 * Try to parse a plaintext message as a structured (rich) message.
 * Returns null for regular text or GIFs — callers should fall back to
 * existing rendering in that case.
 */
export function parseStructured(text: string): StructuredMessage | null {
  if (!text.startsWith('{"_q":')) return null;
  try {
    const obj = JSON.parse(text);
    if (obj._q === "file" || obj._q === "voice" || obj._q === "signal") {
      return obj as StructuredMessage;
    }
  } catch {
    // not valid JSON — treat as plain text
  }
  return null;
}

export function isSignalMessage(text: string): boolean {
  return text.startsWith('{"_q":"signal"');
}

export function isPresenceMessage(text: string): boolean {
  return text.startsWith('{"_q":"presence"');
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
