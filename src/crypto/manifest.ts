import { blake2b } from "@noble/hashes/blake2b";
import {
  bytesToBase32,
  bytesToHex,
  canonicalJSONStringify,
  utf8ToBytes,
} from "./encoding";
import type { Identity } from "./keys";

export type ParticipantPublic = {
  slug: string;
  edPub: string; // base32
  xPub: string; // base32
};

export type GroupManifest = {
  v: 1;
  createdAt: number; // unix seconds
  participants: ParticipantPublic[]; // sorted by slug
  relays: string[]; // initial discovery list
};

export type GroupId = string; // hex blake2b(canonicalJSON(manifest), 32)

export const SLUG_REGEX = /^[a-z0-9_-]{2,32}$/;

export function validateSlug(slug: string): boolean {
  return SLUG_REGEX.test(slug);
}

export function buildManifest(input: {
  slugs: string[];
  identities: Identity[];
  relays: string[];
}): GroupManifest {
  if (input.slugs.length !== input.identities.length) {
    throw new Error("slugs and identities length mismatch");
  }
  if (input.slugs.length < 2) {
    throw new Error("group must have at least 2 participants");
  }
  const seen = new Set<string>();
  for (const s of input.slugs) {
    if (!validateSlug(s)) throw new Error("invalid slug: " + s);
    if (seen.has(s)) throw new Error("duplicate slug: " + s);
    seen.add(s);
  }
  const participants: ParticipantPublic[] = input.slugs.map((slug, i) => ({
    slug,
    edPub: bytesToBase32(input.identities[i].sig.edPub),
    xPub: bytesToBase32(input.identities[i].kem.xPub),
  }));
  participants.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

  return {
    v: 1,
    createdAt: Math.floor(Date.now() / 1000),
    participants,
    relays: [...input.relays],
  };
}

export function computeGroupId(m: GroupManifest): GroupId {
  const canonical = canonicalJSONStringify(m);
  return bytesToHex(blake2b(utf8ToBytes(canonical), { dkLen: 32 }));
}

export function computeTopicId(groupId: GroupId): string {
  const data = utf8ToBytes(groupId + "topic");
  return bytesToHex(blake2b(data, { dkLen: 16 }));
}

export function findParticipant(
  m: GroupManifest,
  slug: string,
): ParticipantPublic | undefined {
  return m.participants.find((p) => p.slug === slug);
}
