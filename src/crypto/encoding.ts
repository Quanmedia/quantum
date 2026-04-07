/**
 * Deterministyczna serializacja JSON i kodeki binarne.
 *
 * canonicalJSONStringify: rekurencyjny sortownik kluczy obiektów. Wynik jest
 * stabilny niezależnie od kolejności wpisywania pól, dzięki czemu hash
 * kanonicznego JSON-a daje deterministyczny groupId / digest do podpisu.
 */

export function canonicalJSONStringify(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("non-finite number not allowed");
    return JSON.stringify(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) {
    return "[" + value.map((v) => canonicalJSONStringify(v)).join(",") + "]";
  }
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    const parts: string[] = [];
    for (const k of keys) {
      const v = (value as Record<string, unknown>)[k];
      if (v === undefined) continue;
      parts.push(JSON.stringify(k) + ":" + canonicalJSONStringify(v));
    }
    return "{" + parts.join(",") + "}";
  }
  throw new Error("unsupported value: " + typeof value);
}

// ---------- hex ----------

export function bytesToHex(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
  return s;
}

export function hexToBytes(s: string): Uint8Array {
  if (s.length % 2 !== 0) throw new Error("invalid hex length");
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = parseInt(s.substr(i * 2, 2), 16);
    if (Number.isNaN(byte)) throw new Error("invalid hex char");
    out[i] = byte;
  }
  return out;
}

// ---------- base32 (RFC 4648, lowercase, no padding) ----------

const B32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const B32_LOOKUP: Record<string, number> = {};
for (let i = 0; i < B32_ALPHABET.length; i++) B32_LOOKUP[B32_ALPHABET[i]] = i;

export function bytesToBase32(b: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (let i = 0; i < b.length; i++) {
    value = (value << 8) | b[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += B32_ALPHABET[(value >>> bits) & 0x1f];
    }
  }
  if (bits > 0) {
    out += B32_ALPHABET[(value << (5 - bits)) & 0x1f];
  }
  return out;
}

export function base32ToBytes(s: string): Uint8Array {
  const clean = s.toLowerCase().replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 5) / 8));
  let bits = 0;
  let value = 0;
  let idx = 0;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (!(c in B32_LOOKUP)) throw new Error("invalid base32 char: " + c);
    value = (value << 5) | B32_LOOKUP[c];
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[idx++] = (value >>> bits) & 0xff;
    }
  }
  return out.slice(0, idx);
}

// ---------- base64 (standard, with padding) ----------

export function bytesToB64(b: Uint8Array): string {
  if (typeof btoa !== "undefined") {
    let s = "";
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s);
  }
  // node fallback
  return Buffer.from(b).toString("base64");
}

export function b64ToBytes(s: string): Uint8Array {
  if (typeof atob !== "undefined") {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(s, "base64"));
}

export function utf8ToBytes(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

export function bytesToUtf8(b: Uint8Array): string {
  return new TextDecoder().decode(b);
}

// ---------- base64url (URL-safe, no padding) ----------

export function bytesToB64Url(b: Uint8Array): string {
  return bytesToB64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64UrlToBytes(s: string): Uint8Array {
  const padded = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  return b64ToBytes(padded + pad);
}
