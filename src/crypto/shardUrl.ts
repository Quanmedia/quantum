/**
 * Kodowanie / dekodowanie ShardPayload jako URL z fragmentem `#s=...`.
 *
 * Pomysł: kartka A4 zamiast surowego JSON-a w QR niesie pełen URL do
 * naszej apki + zaszyfrowany fragment. Dzięki temu osoba która zeskanuje
 * QR aparatem telefonu (NIE w aplikacji Quantum, ale jakimkolwiek
 * skanerem QR włącznie z natywną kamerą Android/iOS) od razu otworzy
 * Quantum w przeglądarce i zostanie zaimportowana do swojego slotu.
 *
 * Fragment URL (`#...`) NIE jest wysyłany do serwera — pozostaje
 * w przeglądarce. GitHub Pages / dowolny statyczny host nigdy nie widzi
 * zawartości shardu.
 */

import { b64UrlToBytes, bytesToB64Url, bytesToUtf8, utf8ToBytes } from "./encoding";
import type { ShardPayload } from "@/state/store";

const FRAGMENT_KEY = "s";

export function buildShardUrl(payload: ShardPayload, baseUrl?: string): string {
  // Próba: window.location.origin + Vite BASE_URL. Fallback do parametru.
  let prefix = baseUrl;
  if (!prefix) {
    if (typeof window !== "undefined") {
      const base = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL || "/";
      prefix = window.location.origin + base;
    } else {
      prefix = "https://example.invalid/";
    }
  }
  // Zapewniamy końcowy slash
  if (!prefix.endsWith("/")) prefix += "/";

  const json = JSON.stringify(payload);
  const b64 = bytesToB64Url(utf8ToBytes(json));
  return `${prefix}#${FRAGMENT_KEY}=${b64}`;
}

/**
 * Wyciąga ShardPayload z dowolnego formatu wejściowego: surowy JSON,
 * URL z fragmentem #s=..., albo sam fragment "s=...". Zwraca null jeśli
 * nie pasuje.
 */
export function parseShardFromText(text: string): ShardPayload | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 1. Pełny URL z fragmentem
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const frag = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
      const payload = decodeFragment(frag);
      if (payload) return payload;
    } catch {
      /* not a valid URL — fall through */
    }
  }

  // 2. Sam fragment (np. "s=ABCD" albo "#s=ABCD")
  const stripped = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  const fromFrag = decodeFragment(stripped);
  if (fromFrag) return fromFrag;

  // 3. Surowy JSON (legacy + paste)
  try {
    const obj = JSON.parse(trimmed);
    if (obj && obj.kind === "quantum-shard" && obj.v === 1) {
      return obj as ShardPayload;
    }
  } catch {
    /* not JSON */
  }

  return null;
}

function decodeFragment(frag: string): ShardPayload | null {
  // Akceptujemy "s=..." albo zwykłe "key=value&key2=value2"
  const params = new URLSearchParams(frag);
  const b64 = params.get(FRAGMENT_KEY);
  if (!b64) return null;
  try {
    const bytes = b64UrlToBytes(b64);
    const json = bytesToUtf8(bytes);
    const obj = JSON.parse(json);
    if (obj && obj.kind === "quantum-shard" && obj.v === 1) {
      return obj as ShardPayload;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Sprawdza czy aktualna lokalizacja ma w hashu shard do auto-importu.
 * Zwraca payload + funkcję do wyczyszczenia hasha (po zaimportowaniu).
 */
export function takePendingShardFromLocation(): {
  payload: ShardPayload;
  clear: () => void;
} | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash;
  if (!hash) return null;
  const stripped = hash.startsWith("#") ? hash.slice(1) : hash;
  const payload = decodeFragment(stripped);
  if (!payload) return null;
  return {
    payload,
    clear: () => {
      // wyczyść hash bez przeładowania
      const url = new URL(window.location.href);
      url.hash = "";
      window.history.replaceState({}, "", url.toString());
    },
  };
}
