import { describe, it, expect, beforeEach } from "vitest";
import { MockNostrTransport, mockBus } from "./nostr.mock";
import { identityFromSeed } from "@/crypto/keys";
import { buildManifest, computeGroupId, computeTopicId } from "@/crypto/manifest";
import { encryptMessage, decryptMessage } from "@/crypto/envelope";

describe("transport mock end-to-end", () => {
  beforeEach(() => mockBus.reset());

  it("dwie instancje transportu wymieniają zaszyfrowaną wiadomość przez wspólny topic", async () => {
    const idA = identityFromSeed(new Uint8Array(32).fill(10));
    const idB = identityFromSeed(new Uint8Array(32).fill(20));
    const manifest = buildManifest({
      slugs: ["alice", "bob"],
      identities: [idA, idB],
      relays: ["mock://"],
    });
    const gid = computeGroupId(manifest);
    const topic = computeTopicId(gid);

    const txA = new MockNostrTransport(["mock://"]);
    const txB = new MockNostrTransport(["mock://"]);

    const received: string[] = [];
    txB.subscribe(topic, (env) => {
      const packet = JSON.parse(env.packetJson);
      const msg = decryptMessage({
        manifest,
        groupId: gid,
        mySlug: "bob",
        myId: idB,
        packet,
      });
      received.push(msg.plaintext);
    });

    const packet = encryptMessage({
      manifest,
      groupId: gid,
      senderSlug: "alice",
      senderId: idA,
      plaintext: "hello bob",
    });
    await txA.publish(topic, JSON.stringify(packet));

    expect(received).toEqual(["hello bob"]);

    txA.close();
    txB.close();
  });

  it("trzecia strona subskrybująca ten sam topic, ale spoza grupy, nie potrafi odszyfrować", async () => {
    const idA = identityFromSeed(new Uint8Array(32).fill(1));
    const idB = identityFromSeed(new Uint8Array(32).fill(2));
    const idEve = identityFromSeed(new Uint8Array(32).fill(99));

    const manifest = buildManifest({
      slugs: ["alice", "bob"],
      identities: [idA, idB],
      relays: ["mock://"],
    });
    const gid = computeGroupId(manifest);
    const topic = computeTopicId(gid);

    const txA = new MockNostrTransport(["mock://"]);
    const txEve = new MockNostrTransport(["mock://"]);

    let eveSawSomething = false;
    let eveDecrypted = false;
    txEve.subscribe(topic, (env) => {
      eveSawSomething = true;
      try {
        const packet = JSON.parse(env.packetJson);
        decryptMessage({
          manifest,
          groupId: gid,
          mySlug: "eve",
          myId: idEve,
          packet,
        });
        eveDecrypted = true;
      } catch {
        /* expected */
      }
    });

    const packet = encryptMessage({
      manifest,
      groupId: gid,
      senderSlug: "alice",
      senderId: idA,
      plaintext: "secret",
    });
    await txA.publish(topic, JSON.stringify(packet));

    expect(eveSawSomething).toBe(true); // metadata visible
    expect(eveDecrypted).toBe(false); // ale treść nie

    txA.close();
    txEve.close();
  });
});
