/**
 * Kodowanie / dekodowanie ShardPayload jako URL z fragmentem `#z=...`
 * (lub legacy `#s=...`).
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
 *
 * --- Kompresja ---
 *
 * Po kompaktowaniu jeszcze przelatujemy przez `deflate-raw` (zlib bez
 * nagłówka) i dopiero wynik bazujemy 64. Dla 6-osobowej grupy JSON
 * ~900 bajtów kompresuje do ~300-450 bajtów (~50-65% redukcji), bo
 * struktura ma duże powtórzenia (`"s":`, `"e":`, `"x":` × 6 +
 * powtarzający się alfabet base32).
 *
 * Dzięki temu QR dla 6 osób mieści się w komfortowej version ~15-18,
 * co przy tym samym rozmiarze fizycznym daje duże piksele na moduł —
 * skanowalność "od strzału" nawet z przeciętnej kamery telefonu.
 *
 * Format: `#z=<base64url(deflate-raw(utf8(json)))>`
 *
 * Backward compat: dekoder akceptuje też legacy `#s=<base64url(json)>`
 * (bez kompresji), żeby istniejące wydruki na papierze nadal działały.
 * Encoder zawsze emituje `z=`.
 *
 * Używamy browser-native `CompressionStream`/`DecompressionStream` —
 * Chrome 80+, Safari 16.4+, Firefox 113+, Node 18+. Zero KB w bundlu.
 */

import { b64UrlToBytes, bytesToB64Url, bytesToUtf8, utf8ToBytes } from "./encoding";
import type { ShardPayload } from "@/state/store";
import type { GroupManifest, ParticipantPublic } from "./manifest";
import { validateShard } from "./validate";
import { appRootPath } from "@/appBase";

const FRAGMENT_KEY_COMPRESSED = "z";
const PUBLIC_APP_URL = "https://quanmedia.github.io/quantum/";
const FRAGMENT_KEY_LEGACY_PLAIN = "s";

// Skrawek dla 8 osób to ~1.5 KB JSON-a. Limit chroni przed "bombą
// dekompresyjną" w spreparowanym linku.
const MAX_INFLATED_BYTES = 64 * 1024;

async function readAll(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes = Infinity,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.length;
      if (total > maxBytes) {
        void reader.cancel();
        throw new Error("shard payload too large");
      }
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  // Bez Blob, bo jsdom Blob nie ma `.stream()` — w testach by się sypło.
  // Bezpośrednie pisanie do CompressionStream działa wszędzie gdzie API
  // jest dostępne (Chrome 80+, Safari 16.4+, Firefox 113+, Node 18+).
  // Cast do BufferSource: Uint8Array<ArrayBufferLike> nie jest przypisywalne
  // do BufferSource w nowszych typach TS, ale runtime tego nie sprawdza.
  const cs = new CompressionStream("deflate-raw");
  const writer = cs.writable.getWriter();
  void writer.write(bytes as unknown as BufferSource);
  void writer.close();
  return readAll(cs.readable.getReader());
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  writer.write(bytes as unknown as BufferSource).catch(() => undefined);
  writer.close().catch(() => undefined);
  return readAll(ds.readable.getReader(), MAX_INFLATED_BYTES);
}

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

export async function buildShardUrl(
  payload: ShardPayload,
  baseUrl?: string,
): Promise<string> {
  // Próba: window.location.origin + Vite BASE_URL. Fallback do parametru.
  let prefix = baseUrl;
  if (!prefix) {
    if (typeof window !== "undefined" && /^https?:$/.test(window.location.protocol)) {
      prefix = window.location.origin + appRootPath();
    } else if (typeof window !== "undefined") {
      // file:// (single-file HTML) nie ma sensownego originu — QR ze skrawka
      // ma otwierać wersję hostowaną (kamera telefonu → przeglądarka).
      prefix = PUBLIC_APP_URL;
    } else {
      prefix = "https://example.invalid/";
    }
  }
  // Zapewniamy końcowy slash
  if (!prefix.endsWith("/")) prefix += "/";

  const compact = toCompact(payload);
  const json = JSON.stringify(compact);
  const compressed = await deflateRaw(utf8ToBytes(json));
  const b64 = bytesToB64Url(compressed);
  return `${prefix}#${FRAGMENT_KEY_COMPRESSED}=${b64}`;
}

/**
 * Wyciąga ShardPayload z dowolnego formatu wejściowego: surowy JSON
 * (kompaktowy lub pełny legacy), URL z fragmentem #z=... / #s=..., albo
 * sam fragment "z=..." / "s=...". Zwraca null jeśli nie pasuje.
 */
export async function parseShardFromText(text: string): Promise<ShardPayload | null> {
  const payload = await parseShardUnvalidated(text);
  // Rzuca z czytelnym powodem, jeżeli skrawek jest uszkodzony/spreparowany.
  if (payload) validateShard(payload);
  return payload;
}

async function parseShardUnvalidated(text: string): Promise<ShardPayload | null> {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 1. Pełny URL z fragmentem
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const frag = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
      const payload = await decodeFragment(frag);
      if (payload) return payload;
    } catch {
      /* not a valid URL — fall through */
    }
  }

  // 2. Sam fragment (np. "z=ABCD" / "s=ABCD" / "#z=ABCD")
  const stripped = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  const fromFrag = await decodeFragment(stripped);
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

async function decodeFragment(frag: string): Promise<ShardPayload | null> {
  const params = new URLSearchParams(frag);

  // 1) Spróbuj nowego skompresowanego formatu `z=`
  const z = params.get(FRAGMENT_KEY_COMPRESSED);
  if (z) {
    try {
      const compressed = b64UrlToBytes(z);
      const decompressed = await inflateRaw(compressed);
      const json = bytesToUtf8(decompressed);
      const obj = JSON.parse(json);
      const parsed = tryParseObject(obj);
      if (parsed) return parsed;
    } catch {
      /* spadamy do kolejnej próby */
    }
  }

  // 2) Legacy plain `s=` (base64 surowego JSON-a, bez kompresji)
  const s = params.get(FRAGMENT_KEY_LEGACY_PLAIN);
  if (s) {
    try {
      const bytes = b64UrlToBytes(s);
      const json = bytesToUtf8(bytes);
      const obj = JSON.parse(json);
      const parsed = tryParseObject(obj);
      if (parsed) return parsed;
    } catch {
      /* nic */
    }
  }

  return null;
}

/**
 * Sprawdza czy aktualna lokalizacja ma w hashu shard do auto-importu.
 * Zwraca payload + funkcję do wyczyszczenia hasha (po zaimportowaniu).
 */
export async function takePendingShardFromLocation(): Promise<{
  payload: ShardPayload;
  clear: () => void;
} | null> {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash;
  if (!hash) return null;
  // HashRouter może znormalizować "#z=..." do "#/z=..."
  const stripped = hash.replace(/^#/, "").replace(/^\//, "");
  if (!/^(z|s)=/.test(stripped)) return null;
  const payload = await decodeFragment(stripped);
  if (!payload) return null;
  validateShard(payload);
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
