import { describe, it, expect } from "vitest";
import { generateIdentity, exportSeed, identityFromSeed } from "./keys";
import { buildManifest } from "./manifest";
import { validateShard, isRelayUrlAllowed, strictBase32 } from "./validate";
import { bytesToBase32 } from "./encoding";

function makeShard() {
  const ids = [generateIdentity(), generateIdentity()];
  const manifest = buildManifest({ slugs: ["alice", "bob"], identities: ids, relays: ["wss://nos.lol"] });
  return { v: 1 as const, kind: "quantum-shard" as const, mySlug: "alice", mySeed: exportSeed(ids[0]), manifest };
}

describe("validateShard", () => {
  it("akceptuje poprawny skrawek", () => {
    expect(() => validateShard(makeShard())).not.toThrow();
  });

  it("odrzuca seed krótszy niż 32 bajty (wcześniej blokował start aplikacji)", () => {
    expect(() => validateShard({ ...makeShard(), mySeed: "aa" })).toThrow();
  });

  it("odrzuca seed niepasujący do kluczy z manifestu (podmiana seeda)", () => {
    const other = exportSeed(identityFromSeed(new Uint8Array(32).fill(7)));
    expect(() => validateShard({ ...makeShard(), mySeed: other })).toThrow(/does not match/);
  });

  it("odrzuca slug spoza manifestu", () => {
    expect(() => validateShard({ ...makeShard(), mySlug: "mallory" })).toThrow();
  });

  it("odrzuca manifest z nieposortowanymi/duplikatami uczestników", () => {
    const s = makeShard();
    const m = { ...s.manifest, participants: [...s.manifest.participants].reverse() };
    expect(() => validateShard({ ...s, manifest: m })).toThrow(/sorted/);
  });

  it("odrzuca zbyt dużą grupę i klucze złej długości", () => {
    const s = makeShard();
    const many = Array.from({ length: 9 }, (_, i) => ({ ...s.manifest.participants[0], slug: `user${i}` }));
    expect(() => validateShard({ ...s, manifest: { ...s.manifest, participants: many } })).toThrow();
    const badKey = { ...s.manifest.participants[0], edPub: bytesToBase32(new Uint8Array(16)) };
    expect(() =>
      validateShard({ ...s, manifest: { ...s.manifest, participants: [badKey, s.manifest.participants[1]] } }),
    ).toThrow();
  });
});

describe("isRelayUrlAllowed", () => {
  it("wss tak, ws tylko localhost", () => {
    expect(isRelayUrlAllowed("wss://nos.lol")).toBe(true);
    expect(isRelayUrlAllowed("ws://127.0.0.1:7777")).toBe(true);
    expect(isRelayUrlAllowed("ws://evil.example")).toBe(false);
    expect(isRelayUrlAllowed("https://nos.lol")).toBe(false);
  });
});

describe("strictBase32", () => {
  it("wymaga postaci kanonicznej", () => {
    const b = bytesToBase32(new Uint8Array([1, 2, 3, 4, 5]));
    expect(strictBase32(b, 5).length).toBe(5);
    expect(() => strictBase32(b.toUpperCase())).toThrow();
    expect(() => strictBase32(b, 4)).toThrow();
  });
});
