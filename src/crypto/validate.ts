import { base32ToBytes, bytesToBase32 } from "./encoding";
import { identityFromSeed } from "./keys";
import { SLUG_REGEX, type GroupManifest } from "./manifest";

/**
 * Ścisła walidacja danych przychodzących z zewnątrz (skrawki z QR/URL,
 * pakiety z relayów). Wszystko, co jest podpisywane albo hashowane, musi
 * mieć jednoznaczną postać — inaczej różne bajty mogą dawać ten sam sens
 * (albo odwrotnie) i rozjeżdżają się deduplikacja / weryfikacja.
 */

export const MAX_PARTICIPANTS = 8;
export const MAX_MANIFEST_RELAYS = 16;

/** base32 w postaci kanonicznej (małe litery, bez paddingu) o zadanej długości. */
export function strictBase32(s: unknown, byteLen?: number): Uint8Array {
  if (typeof s !== "string" || s.length === 0) throw new Error("expected base32 string");
  const bytes = base32ToBytes(s);
  if (bytesToBase32(bytes) !== s) throw new Error("non-canonical base32");
  if (byteLen !== undefined && bytes.length !== byteLen) {
    throw new Error(`expected ${byteLen} bytes, got ${bytes.length}`);
  }
  return bytes;
}

export function isRelayUrlAllowed(url: string): boolean {
  if (typeof url !== "string" || url.length > 256) return false;
  try {
    const u = new URL(url);
    if (u.protocol === "wss:") return true;
    // ws:// tylko lokalnie (dev / testy / własny relay na localhoście)
    return u.protocol === "ws:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

export function validateManifest(m: unknown): asserts m is GroupManifest {
  if (!m || typeof m !== "object") throw new Error("manifest: not an object");
  const mm = m as Record<string, unknown>;
  if (mm.v !== 1) throw new Error("manifest: unsupported version");
  if (!Number.isSafeInteger(mm.createdAt)) throw new Error("manifest: bad createdAt");
  if (!Array.isArray(mm.participants)) throw new Error("manifest: no participants");
  const ps = mm.participants as unknown[];
  if (ps.length < 2 || ps.length > MAX_PARTICIPANTS) {
    throw new Error(`manifest: participants must be 2..${MAX_PARTICIPANTS}`);
  }
  let prev = "";
  for (const p of ps) {
    if (!p || typeof p !== "object") throw new Error("manifest: bad participant");
    const pp = p as Record<string, unknown>;
    if (typeof pp.slug !== "string" || !SLUG_REGEX.test(pp.slug)) {
      throw new Error("manifest: bad slug");
    }
    if (pp.slug <= prev) throw new Error("manifest: participants not sorted/unique");
    prev = pp.slug;
    strictBase32(pp.edPub, 32);
    strictBase32(pp.xPub, 32);
  }
  if (!Array.isArray(mm.relays) || mm.relays.length > MAX_MANIFEST_RELAYS) {
    throw new Error("manifest: bad relays");
  }
  for (const r of mm.relays) if (typeof r !== "string") throw new Error("manifest: bad relay");
}

export type ValidShard = {
  v: 1;
  kind: "quantum-shard";
  mySlug: string;
  mySeed: string;
  manifest: GroupManifest;
};

/**
 * Pełna walidacja skrawka. Najważniejsze: seed MUSI wyprowadzać dokładnie
 * te klucze publiczne, które są w manifeście dla `mySlug`. Bez tego
 * spreparowany link mógł zapisać do bazy śmieciowy seed (aplikacja
 * przestawała się uruchamiać) albo podmienić seed istniejącego czatu.
 */
export function validateShard(s: unknown): asserts s is ValidShard {
  if (!s || typeof s !== "object") throw new Error("shard: not an object");
  const ss = s as Record<string, unknown>;
  if (ss.v !== 1 || ss.kind !== "quantum-shard") throw new Error("shard: invalid header");
  validateManifest(ss.manifest);
  if (typeof ss.mySlug !== "string") throw new Error("shard: bad slug");
  const me = (ss.manifest as GroupManifest).participants.find((p) => p.slug === ss.mySlug);
  if (!me) throw new Error("shard: mySlug not in manifest");
  const seed = strictBase32(ss.mySeed, 32);
  const id = identityFromSeed(seed);
  if (bytesToBase32(id.sig.edPub) !== me.edPub || bytesToBase32(id.kem.xPub) !== me.xPub) {
    throw new Error("shard: seed does not match manifest keys (corrupted or tampered)");
  }
}
