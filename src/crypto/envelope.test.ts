import { describe, it, expect } from "vitest";
import { identityFromSeed } from "./keys";
import { buildManifest, computeGroupId } from "./manifest";
import { encryptMessage, decryptMessage, isFresh } from "./envelope";

function setup3() {
  const idA = identityFromSeed(new Uint8Array(32).fill(1));
  const idB = identityFromSeed(new Uint8Array(32).fill(2));
  const idC = identityFromSeed(new Uint8Array(32).fill(3));
  const manifest = buildManifest({
    slugs: ["alice", "bob", "carol"],
    identities: [idA, idB, idC],
    relays: ["wss://example"],
  });
  const gid = computeGroupId(manifest);
  return { idA, idB, idC, manifest, gid };
}

describe("envelope encrypt/decrypt", () => {
  it("3 uczestnicy: A szyfruje, B i C deszyfrują tę samą treść", () => {
    const { idA, idB, idC, manifest, gid } = setup3();
    const packet = encryptMessage({
      manifest,
      groupId: gid,
      senderSlug: "alice",
      senderId: idA,
      plaintext: "wiadomość testowa",
    });

    const onB = decryptMessage({
      manifest,
      groupId: gid,
      mySlug: "bob",
      myId: idB,
      packet,
    });
    const onC = decryptMessage({
      manifest,
      groupId: gid,
      mySlug: "carol",
      myId: idC,
      packet,
    });

    expect(onB.plaintext).toBe("wiadomość testowa");
    expect(onC.plaintext).toBe("wiadomość testowa");
    expect(onB.fromSlug).toBe("alice");
  });

  it("nadawca jest w recipients i potrafi odszyfrować własną wiadomość", () => {
    // ta sama tożsamość (ten sam shard) otwarta w drugiej karcie / na drugim
    // urządzeniu musi umieć odszyfrować echo własnej wiadomości z relaya.
    const { idA, manifest, gid } = setup3();
    const packet = encryptMessage({
      manifest,
      groupId: gid,
      senderSlug: "alice",
      senderId: idA,
      plaintext: "echo do siebie",
    });
    expect(packet.recipients.find((r) => r.slug === "alice")).toBeDefined();
    expect(packet.recipients.length).toBe(3);

    const self = decryptMessage({
      manifest,
      groupId: gid,
      mySlug: "alice",
      myId: idA,
      packet,
    });
    expect(self.plaintext).toBe("echo do siebie");
    expect(self.fromSlug).toBe("alice");
  });

  it("modyfikacja sig → odrzucenie (invalid signature)", () => {
    const { idA, idB, manifest, gid } = setup3();
    const packet = encryptMessage({
      manifest,
      groupId: gid,
      senderSlug: "alice",
      senderId: idA,
      plaintext: "x",
    });
    // flip kilka znaków w środku base32 (ostatni znak może mieć padding bity)
    const mid = Math.floor(packet.sig.length / 2);
    const flipped =
      packet.sig.slice(0, mid) +
      (packet.sig[mid] === "a" ? "b" : "a") +
      (packet.sig[mid + 1] === "c" ? "d" : "c") +
      packet.sig.slice(mid + 2);
    const tampered = { ...packet, sig: flipped };
    expect(() =>
      decryptMessage({
        manifest,
        groupId: gid,
        mySlug: "bob",
        myId: idB,
        packet: tampered,
      }),
    ).toThrow();
  });

  it("modyfikacja ct → AEAD fail", () => {
    const { idA, idB, manifest, gid } = setup3();
    const packet = encryptMessage({
      manifest,
      groupId: gid,
      senderSlug: "alice",
      senderId: idA,
      plaintext: "x",
    });
    // zmieniamy ct ALE musimy też przepuścić sig - więc podpisujemy nowy ct
    // (atakujący nie ma klucza nadawcy więc nie może; tu testujemy ścieżkę gdy
    // adwersarz zmienia sam ciphertext bez ważnego sig - oczekujemy reject sig)
    const tampered = { ...packet, ct: "aaa" + packet.ct.slice(3) };
    expect(() =>
      decryptMessage({
        manifest,
        groupId: gid,
        mySlug: "bob",
        myId: idB,
        packet: tampered,
      }),
    ).toThrow();
  });

  it("pakiet z innym group_id → reject", () => {
    const { idA, idB, manifest, gid } = setup3();
    const packet = encryptMessage({
      manifest,
      groupId: gid,
      senderSlug: "alice",
      senderId: idA,
      plaintext: "x",
    });
    expect(() =>
      decryptMessage({
        manifest,
        groupId: "deadbeef",
        mySlug: "bob",
        myId: idB,
        packet,
      }),
    ).toThrow("group id mismatch");
  });

  it("ktoś spoza grupy nie potrafi odszyfrować", () => {
    const { idA, manifest, gid } = setup3();
    const idD = identityFromSeed(new Uint8Array(32).fill(4));
    const packet = encryptMessage({
      manifest,
      groupId: gid,
      senderSlug: "alice",
      senderId: idA,
      plaintext: "x",
    });
    expect(() =>
      decryptMessage({
        manifest,
        groupId: gid,
        mySlug: "dave",
        myId: idD,
        packet,
      }),
    ).toThrow();
  });

  it("pusta wiadomość i unicode emoji są obsługiwane", () => {
    const { idA, idB, manifest, gid } = setup3();
    for (const text of ["", "🔑🗝️ tajny szyfr", "a".repeat(2000)]) {
      const packet = encryptMessage({
        manifest,
        groupId: gid,
        senderSlug: "alice",
        senderId: idA,
        plaintext: text,
      });
      const out = decryptMessage({
        manifest,
        groupId: gid,
        mySlug: "bob",
        myId: idB,
        packet,
      });
      expect(out.plaintext).toBe(text);
    }
  });

  it("isFresh akceptuje teraz, odrzuca dawno temu i daleko w przyszłości", () => {
    const now = Date.now();
    expect(isFresh(now)).toBe(true);
    expect(isFresh(now - 8 * 24 * 60 * 60 * 1000)).toBe(false);
    // 10 min do przodu = typowy rozjechany zegar → akceptujemy
    expect(isFresh(now + 10 * 60 * 1000)).toBe(true);
    expect(isFresh(now + 2 * 60 * 60 * 1000)).toBe(false);
  });

  describe("ścisła walidacja pakietu", () => {
    function fresh() {
      const { manifest, gid, idA, idB } = setup3();
      const packet = encryptMessage({
        manifest,
        groupId: gid,
        senderSlug: "alice",
        senderId: idA,
        plaintext: "hej",
      });
      const dec = (p: unknown) =>
        decryptMessage({ manifest, groupId: gid, mySlug: "bob", myId: idB, packet: p as any });
      return { packet, dec };
    }

    it("poprawny pakiet przechodzi", () => {
      const { packet, dec } = fresh();
      expect(dec(packet).plaintext).toBe("hej");
    });

    it("odrzuca ts jako string", () => {
      const { packet, dec } = fresh();
      expect(() => dec({ ...packet, ts: String(packet.ts) })).toThrow(/bad ts/);
    });

    it("odrzuca niekanoniczny base32 podpisu (wielkie litery / padding)", () => {
      const { packet, dec } = fresh();
      expect(() => dec({ ...packet, sig: packet.sig.toUpperCase() })).toThrow();
      expect(() => dec({ ...packet, sig: packet.sig + "===" })).toThrow();
    });

    it("odrzuca pakiet zaadresowany tylko do części grupy", () => {
      const { packet, dec } = fresh();
      const partial = { ...packet, recipients: packet.recipients.filter((r) => r.slug !== "carol") };
      expect(() => dec(partial)).toThrow(/recipients/);
    });

    it("odrzuca śmieci zamiast obiektu", () => {
      const { dec } = fresh();
      for (const junk of [null, 1, "x", [], { v: 1 }, { v: 2 }]) {
        expect(() => dec(junk)).toThrow();
      }
    });
  });
});
