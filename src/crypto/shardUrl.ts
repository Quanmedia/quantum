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
 *
 * --- Kompaktowa serializacja ---
 *
 * Żeby QR był mniejszy i łatwiejszy do zeskanowania, JSON przekładamy na
 * wersję z 1-znakowymi kluczami przed base64url:
 *
 *   { v, kind, mySlug, mySeed, manifest: { v, createdAt, participants: [{slug, edPub, xPub}], relays } }
 *
 *   ↓
 *
 *   { v, u, k, m: { v, t, p: [{s, e, x}], r } }
 *
 * Obie strony używają tego samego translatora. Typy TS (ShardPayload,
 * GroupManifest) pozostają czytelne — kompaktowanie dzieje się wyłącznie
 * na granicy URL.
 */

import { b64UrlToBytes, bytesToB64Url, bytesToUtf8, utf8ToBytes } from "./encoding";
import type { ShardPayload } from "@/state/store";
import type { GroupManifest, ParticipantPublic } from "./manifest";

const FRAGMENT_KEY = "s";

type CompactParticipant = {
  s: string; // slug
  e: string; // edPub
  x: string; // xPub
};

type CompactManifest = {
  v: 1;
  t: number; // createdAt
  p: CompactParticipant[];
  r: string[]; // relays
};

type CompactShard = {
  v: 1;
  u: string; // mySlug
  k: string; // mySeed (base32)
  m: CompactManifest;
};

function toCompact(shard: ShardPayload): CompactShard {
  return {
    v: 1,
    u: shard.mySlug,
    k: shard.mySeed,
    m: {
      v: 1,
      t: shard.manifest.createdAt,
      p: shard.manifest.participants.map((p) => ({
        s: p.slug,
        e: p.edPub,
        x: p.xPub,
      })),
      r: shard.manifest.relays,
    },
  };
}

function fromCompact(c: unknown): ShardPayload | null {
  if (!c || typeof c !== "object") return null;
  const cs = c as Partial<CompactShard>;
  if (cs.v !== 1 || typeof cs.u !== "string" || typeof cs.k !== "string" || !cs.m) {
    return null;
  }
  const cm = cs.m;
  if (cm.v !== 1 || typeof cm.t !== "number" || !Array.isArray(cm.p) || !Array.isArray(cm.r)) {
    return null;
  }
  const participants: ParticipantPublic[] = [];
  for (const cp of cm.p) {
    if (!cp || typeof cp.s !== "string" || typeof cp.e !== "string" || typeof cp.x !== "string") {
      return null;
    }
    participants.push({ slug: cp.s, edPub: cp.e, xPub: cp.x });
  }
  const manifest: GroupManifest = {
    v: 1,
    createdAt: cm.t,
    participants,
    relays: cm.r.filter((r): r is string => typeof r === "string"),
  };
  return {
    v: 1,
    kind: "quantum-shard",
    mySlug: cs.u,
    mySeed: cs.k,
    manifest,
  };
}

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

  const compact = toCompact(payload);
  const json = JSON.stringify(compact);
  const b64 = bytesToB64Url(utf8ToBytes(json));
  return `${prefix}#${FRAGMENT_KEY}=${b64}`;
}

/**
 * Wyciąga ShardPayload z dowolnego formatu wejściowego: surowy JSON
 * (kompaktowy lub pełny legacy), URL z fragmentem #s=..., albo sam
 * fragment "s=...". Zwraca null jeśli nie pasuje.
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

  // 3. Surowy JSON — próbujemy kompaktowego i legacy formatu
  try {
    const obj = JSON.parse(trimmed);
    const parsed = tryParseObject(obj);
    if (parsed) return parsed;
  } catch {
    /* not JSON */
  }

  return null;
}

function tryParseObject(obj: unknown): ShardPayload | null {
  if (!obj || typeof obj !== "object") return null;
  const anyObj = obj as Record<string, unknown>;

  // kompaktowy
  if ("u" in anyObj && "k" in anyObj && "m" in anyObj) {
    return fromCompact(obj);
  }

  // legacy pełny JSON
  if (anyObj.kind === "quantum-shard" && anyObj.v === 1) {
    return obj as ShardPayload;
  }

  return null;
}

function decodeFragment(frag: string): ShardPayload | null {
  const params = new URLSearchParams(frag);
  const b64 = params.get(FRAGMENT_KEY);
  if (!b64) return null;
  try {
    const bytes = b64UrlToBytes(b64);
    const json = bytesToUtf8(bytes);
    const obj = JSON.parse(json);
    return tryParseObject(obj);
  } catch {
    return null;
  }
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
