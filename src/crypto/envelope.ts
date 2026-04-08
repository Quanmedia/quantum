import { ed25519, x25519 } from "@noble/curves/ed25519";
import { xchacha20poly1305 } from "@noble/ciphers/chacha";
import { blake2b } from "@noble/hashes/blake2b";
import { randomBytes } from "@noble/hashes/utils";
import {
  base32ToBytes,
  bytesToBase32,
  bytesToHex,
  bytesToUtf8,
  canonicalJSONStringify,
  hexToBytes,
  utf8ToBytes,
} from "./encoding";
import { kdf } from "./kdf";
import { generateIdentity, type Identity } from "./keys";
import { findParticipant, type GroupManifest } from "./manifest";

export type EncryptedPacket = {
  v: 1;
  gid: string; // hex group id (do filtrowania off-band)
  ts: number; // unix ms (do anti-replay)
  nonce: string; // hex 16B unique
  ephX: string; // base32 32B ephemeral xPub
  bodyNonce: string; // base32 24B XChaCha20 nonce dla ct
  recipients: { slug: string; ek: string }[]; // posortowane po slug
  ct: string; // base32 ciphertext
  fromSlug: string;
  sig: string; // base32 64B Ed25519 nad blake2b(canonicalJSON(packet bez sig))
};

export type DecryptedMessage = {
  fromSlug: string;
  plaintext: string;
  ts: number;
  nonce: string;
};

const WRAP_INFO = "quantum-wrap-v1";

function digestForSig(packet: Omit<EncryptedPacket, "sig">): Uint8Array {
  return blake2b(utf8ToBytes(canonicalJSONStringify(packet)), { dkLen: 32 });
}

function deriveHeaderNonce(ephXPub: Uint8Array, recipientXPub: Uint8Array): Uint8Array {
  const data = new Uint8Array(ephXPub.length + recipientXPub.length);
  data.set(ephXPub, 0);
  data.set(recipientXPub, ephXPub.length);
  return blake2b(data, { dkLen: 24 });
}

export function encryptMessage(args: {
  manifest: GroupManifest;
  groupId: string;
  senderSlug: string;
  senderId: Identity;
  plaintext: string;
}): EncryptedPacket {
  const { manifest, groupId, senderSlug, senderId, plaintext } = args;
  const sender = findParticipant(manifest, senderSlug);
  if (!sender) throw new Error("sender not in manifest");

  const K = randomBytes(32);
  const bodyNonce = randomBytes(24);
  const ct = xchacha20poly1305(K, bodyNonce).encrypt(utf8ToBytes(plaintext));

  const eph = generateIdentity();
  const ephXPub = eph.kem.xPub;

  const recipients: { slug: string; ek: string }[] = [];
  // Nadawca też dostaje własną kopertę - dzięki temu ta sama tożsamość
  // otwarta w innej karcie / na innym urządzeniu potrafi odszyfrować
  // własną wiadomość z echa z relaya.
  for (const p of manifest.participants) {
    const recipientXPub = base32ToBytes(p.xPub);
    const shared = x25519.getSharedSecret(eph.kem.xPriv, recipientXPub);
    const wrapKey = kdf(shared, WRAP_INFO, 32);
    const headerNonce = deriveHeaderNonce(ephXPub, recipientXPub);
    const ek = xchacha20poly1305(wrapKey, headerNonce).encrypt(K);
    recipients.push({ slug: p.slug, ek: bytesToBase32(ek) });
  }
  recipients.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  const unsigned: Omit<EncryptedPacket, "sig"> = {
    v: 1,
    gid: groupId,
    ts: Date.now(),
    nonce: bytesToHex(randomBytes(16)),
    ephX: bytesToBase32(ephXPub),
    bodyNonce: bytesToBase32(bodyNonce),
    recipients,
    ct: bytesToBase32(ct),
    fromSlug: senderSlug,
  };

  const digest = digestForSig(unsigned);
  const sig = ed25519.sign(digest, senderId.sig.edPriv);

  return { ...unsigned, sig: bytesToBase32(sig) };
}

export function decryptMessage(args: {
  manifest: GroupManifest;
  groupId: string;
  mySlug: string;
  myId: Identity;
  packet: EncryptedPacket;
}): DecryptedMessage {
  const { manifest, groupId, mySlug, myId, packet } = args;

  if (packet.v !== 1) throw new Error("unsupported packet version");
  if (packet.gid !== groupId) throw new Error("group id mismatch");

  const sender = findParticipant(manifest, packet.fromSlug);
  if (!sender) throw new Error("unknown sender slug");

  // 1. Weryfikacja podpisu nadawcy
  const { sig, ...unsigned } = packet;
  void unsigned; // satisfy linter
  const unsignedPacket: Omit<EncryptedPacket, "sig"> = {
    v: packet.v,
    gid: packet.gid,
    ts: packet.ts,
    nonce: packet.nonce,
    ephX: packet.ephX,
    bodyNonce: packet.bodyNonce,
    recipients: packet.recipients,
    ct: packet.ct,
    fromSlug: packet.fromSlug,
  };
  const digest = digestForSig(unsignedPacket);
  const sigBytes = base32ToBytes(sig);
  const senderEdPub = base32ToBytes(sender.edPub);
  if (!ed25519.verify(sigBytes, digest, senderEdPub)) {
    throw new Error("invalid signature");
  }

  // 2. Znajdź swoją kopertę
  const myEntry = packet.recipients.find((r) => r.slug === mySlug);
  if (!myEntry) {
    throw new Error("not addressed to me");
  }

  // 3. ECDH + odszyfrowanie wrap key
  const ephXPub = base32ToBytes(packet.ephX);
  const shared = x25519.getSharedSecret(myId.kem.xPriv, ephXPub);
  const wrapKey = kdf(shared, WRAP_INFO, 32);
  const headerNonce = deriveHeaderNonce(ephXPub, myId.kem.xPub);
  const K = xchacha20poly1305(wrapKey, headerNonce).decrypt(base32ToBytes(myEntry.ek));

  // 4. Odszyfrowanie ciała
  const bodyNonce = base32ToBytes(packet.bodyNonce);
  const ct = base32ToBytes(packet.ct);
  const plaintextBytes = xchacha20poly1305(K, bodyNonce).decrypt(ct);

  return {
    fromSlug: packet.fromSlug,
    plaintext: bytesToUtf8(plaintextBytes),
    ts: packet.ts,
    nonce: packet.nonce,
  };
}

/** Sprawdza, czy timestamp pakietu nie jest oczywiście podstawiony. */
export function isFresh(ts: number, maxAgeMs = 7 * 24 * 60 * 60 * 1000, maxFutureMs = 5 * 60 * 1000): boolean {
  const now = Date.now();
  if (ts < now - maxAgeMs) return false;
  if (ts > now + maxFutureMs) return false;
  return true;
}

/** Pomocnik do testów / debug. */
export function packetToJson(p: EncryptedPacket): string {
  return canonicalJSONStringify(p);
}

export function packetFromJson(s: string): EncryptedPacket {
  return JSON.parse(s) as EncryptedPacket;
}

export function hexNonce(): string {
  return bytesToHex(randomBytes(16));
}

// re-export for convenience
export { hexToBytes };
