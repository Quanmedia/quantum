import { blake2b } from "@noble/hashes/blake2b";
import { utf8ToBytes } from "./encoding";

/**
 * Wąski wrapper na blake2b używany jako KDF do wyprowadzenia klucza
 * symetrycznego ze wspólnego sekretu ECDH. Domyślnie 32B (klucz dla
 * XChaCha20-Poly1305).
 */
export function kdf(shared: Uint8Array, info: string, length = 32): Uint8Array {
  const infoBytes = utf8ToBytes(info);
  const data = new Uint8Array(shared.length + infoBytes.length);
  data.set(shared, 0);
  data.set(infoBytes, shared.length);
  return blake2b(data, { dkLen: length });
}
