import { describe, it, expect } from "vitest";
import { identityFromSeed } from "./keys";
import { buildManifest } from "./manifest";
import { buildShardUrl, parseShardFromText } from "./shardUrl";
import { bytesToB64Url, utf8ToBytes } from "./encoding";
import type { ShardPayload } from "@/state/store";

function makeShard(participantCount: number, mineIndex = 0): ShardPayload {
  const slugs = Array.from({ length: participantCount }, (_, i) => `slot${i + 1}`);
  const ids = slugs.map((_, i) => identityFromSeed(new Uint8Array(32).fill(i + 1)));
  const manifest = buildManifest({
    slugs,
    identities: ids,
    relays: ["wss://relay1.example.com", "wss://relay2.example.com"],
  });
  // mySlug must match a participant slug; manifest sorts participants alphabetically
  const mySlug = manifest.participants[mineIndex].slug;
  return {
    v: 1,
    kind: "quantum-shard",
    mySlug,
    mySeed: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", // 52-char base32
    manifest,
  };
}

describe("shardUrl", () => {
  it("buildShardUrl emituje fragment #z=", async () => {
    const shard = makeShard(2);
    const url = await buildShardUrl(shard, "https://example.invalid/q/");
    expect(url).toMatch(/^https:\/\/example\.invalid\/q\/#z=/);
    expect(url).not.toMatch(/#s=/);
  });

  it("roundtrip: build → parse zwraca identyczny shard", async () => {
    const shard = makeShard(4, 1);
    const url = await buildShardUrl(shard, "https://example.invalid/q/");
    const parsed = await parseShardFromText(url);
    expect(parsed).not.toBeNull();
    expect(parsed?.mySlug).toBe(shard.mySlug);
    expect(parsed?.mySeed).toBe(shard.mySeed);
    expect(parsed?.manifest.participants).toEqual(shard.manifest.participants);
    expect(parsed?.manifest.relays).toEqual(shard.manifest.relays);
    expect(parsed?.manifest.createdAt).toBe(shard.manifest.createdAt);
  });

  it("kompresuje payload — 12-osobowa grupa daje URL znacznie krótszy niż 2000 chars", async () => {
    const shard = makeShard(12);
    const url = await buildShardUrl(shard, "https://example.invalid/q/");
    // Bez kompresji byłoby ~2500 chars. Z deflate-raw spadek do ~800-1200.
    // Ustawiam liberalny próg na 1500 — powyżej tego coś poszło nie tak.
    expect(url.length).toBeLessThan(1500);
  });

  it("parseShardFromText akceptuje legacy plain `s=` URL (backward compat)", async () => {
    const shard = makeShard(2);
    // Ręcznie buduję legacy URL: kompaktowy JSON → base64url, bez deflate
    const compact = {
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
    const json = JSON.stringify(compact);
    const b64 = bytesToB64Url(utf8ToBytes(json));
    const legacyUrl = `https://example.invalid/q/#s=${b64}`;

    const parsed = await parseShardFromText(legacyUrl);
    expect(parsed).not.toBeNull();
    expect(parsed?.mySlug).toBe(shard.mySlug);
    expect(parsed?.manifest.participants).toEqual(shard.manifest.participants);
  });

  it("parseShardFromText zwraca null dla śmieci", async () => {
    expect(await parseShardFromText("")).toBeNull();
    expect(await parseShardFromText("not a url and not json")).toBeNull();
    expect(await parseShardFromText("https://example.com/#z=invalidbase64!!!"))
      .toBeNull();
  });

  it("parseShardFromText akceptuje surowy fragment bez prefiksu URL", async () => {
    const shard = makeShard(3);
    const url = await buildShardUrl(shard, "https://example.invalid/q/");
    // Wytnij sam fragment "z=..."
    const frag = url.split("#")[1];
    const parsed = await parseShardFromText(frag);
    expect(parsed).not.toBeNull();
    expect(parsed?.mySlug).toBe(shard.mySlug);
  });
});
