import { ed25519, x25519 } from "@noble/curves/ed25519";
import { blake2b } from "@noble/hashes/blake2b";
import { randomBytes } from "@noble/hashes/utils";
import { bytesToBase32, base32ToBytes, utf8ToBytes } from "./encoding";

export type SigKeyPair = { edPriv: Uint8Array; edPub: Uint8Array };
export type KemKeyPair = { xPriv: Uint8Array; xPub: Uint8Array };

export type Identity = {
  seed: Uint8Array; // 32B – z tego deterministycznie wyprowadzamy obie pary
  sig: SigKeyPair;
  kem: KemKeyPair;
};

/** Generuje świeży 32-bajtowy seed i z niego deterministycznie pełną tożsamość. */
export function generateIdentity(): Identity {
  return identityFromSeed(randomBytes(32));
}

/**
 * Z 32-bajtowego seeda buduje:
 *   ed25519 secret = blake2b(seed || "ed", 32)
 *   x25519  secret = blake2b(seed || "kem", 32)
 * Dzięki temu na kartce trzymamy tylko 32 bajty per slot.
 */
export function identityFromSeed(seed: Uint8Array): Identity {
  if (seed.length !== 32) throw new Error("seed must be 32 bytes");

  const edSeed = derive(seed, "ed");
  const xSeed = derive(seed, "kem");

  const edPub = ed25519.getPublicKey(edSeed);
  const xPub = x25519.getPublicKey(xSeed);

  return {
    seed,
    sig: { edPriv: edSeed, edPub },
    kem: { xPriv: xSeed, xPub },
  };
}

function derive(seed: Uint8Array, tag: string): Uint8Array {
  const tagBytes = utf8ToBytes(tag);
  const data = new Uint8Array(seed.length + tagBytes.length);
  data.set(seed, 0);
  data.set(tagBytes, seed.length);
  return blake2b(data, { dkLen: 32 });
}

/** Eksportuje seed do base32 (do QR / mnemonic / backup). */
export function exportSeed(id: Identity): string {
  return bytesToBase32(id.seed);
}

/** Importuje tożsamość z base32 seeda. */
export function importSeed(b32: string): Identity {
  return identityFromSeed(base32ToBytes(b32));
}
