import { describe, it, expect } from "vitest";
import { identityFromSeed } from "./keys";
import {
  buildManifest,
  computeGroupId,
  computeTopicId,
  validateSlug,
  findParticipant,
} from "./manifest";

function makeIds(n: number) {
  return Array.from({ length: n }, (_, i) =>
    identityFromSeed(new Uint8Array(32).fill(i + 1)),
  );
}

describe("validateSlug", () => {
  it("akceptuje sluggi a-z 0-9 _-", () => {
    expect(validateSlug("alice")).toBe(true);
    expect(validateSlug("bob_42")).toBe(true);
    expect(validateSlug("ko-szmir")).toBe(true);
  });
  it("odrzuca duże litery, polskie znaki, za krótkie / za długie", () => {
    expect(validateSlug("Alice")).toBe(false);
    expect(validateSlug("łukasz")).toBe(false);
    expect(validateSlug("a")).toBe(false);
    expect(validateSlug("a".repeat(33))).toBe(false);
    expect(validateSlug("")).toBe(false);
  });
});

describe("buildManifest + computeGroupId", () => {
  it("group_id jest deterministyczny niezależnie od kolejności wejścia", () => {
    const ids = makeIds(3);
    const m1 = buildManifest({
      slugs: ["alice", "bob", "carol"],
      identities: [ids[0], ids[1], ids[2]],
      relays: ["wss://r1", "wss://r2"],
    });
    const m2 = buildManifest({
      slugs: ["carol", "alice", "bob"],
      identities: [ids[2], ids[0], ids[1]],
      relays: ["wss://r1", "wss://r2"],
    });
    // createdAt może się różnić; porównujemy tylko participants i relays
    expect(m1.participants).toEqual(m2.participants);
    // Po wyrównaniu createdAt, group_id jest identyczny
    m2.createdAt = m1.createdAt;
    expect(computeGroupId(m1)).toBe(computeGroupId(m2));
  });

  it("dwa różne sety relayów → dwa różne group_id", () => {
    const ids = makeIds(2);
    const a = buildManifest({
      slugs: ["alice", "bob"],
      identities: ids,
      relays: ["wss://r1"],
    });
    const b = buildManifest({
      slugs: ["alice", "bob"],
      identities: ids,
      relays: ["wss://r2"],
    });
    b.createdAt = a.createdAt;
    expect(computeGroupId(a)).not.toBe(computeGroupId(b));
  });

  it("topicId jest deterministyczną funkcją group_id", () => {
    const ids = makeIds(2);
    const m = buildManifest({ slugs: ["a1", "b2"], identities: ids, relays: ["wss://r"] });
    const gid = computeGroupId(m);
    expect(computeTopicId(gid)).toBe(computeTopicId(gid));
    expect(computeTopicId(gid).length).toBe(32); // 16 bajtów hex
  });

  it("findParticipant zwraca po slug", () => {
    const ids = makeIds(2);
    const m = buildManifest({ slugs: ["alice", "bob"], identities: ids, relays: [] });
    expect(findParticipant(m, "alice")?.slug).toBe("alice");
    expect(findParticipant(m, "ghost")).toBeUndefined();
  });

  it("rzuca przy duplikacie sluga", () => {
    const ids = makeIds(2);
    expect(() =>
      buildManifest({ slugs: ["alice", "alice"], identities: ids, relays: [] }),
    ).toThrow();
  });

  it("rzuca przy mniej niż 2 uczestnikach", () => {
    const ids = makeIds(1);
    expect(() => buildManifest({ slugs: ["solo"], identities: ids, relays: [] })).toThrow();
  });
});
