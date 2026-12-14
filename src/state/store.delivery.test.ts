// @vitest-environment node
//
// Testy integracyjne niezawodności dostarczania: dwie (albo trzy) pełne
// instancje aplikacji (store + IndexedDB + transport) rozmawiają przez
// lokalny relay Nostr, a my psujemy sieć po drodze.
import "fake-indexeddb/auto";
import { describe, it, expect, afterEach } from "vitest";
import { createAppStore, type ShardPayload, CHUNK_CHARS } from "./store";
import { createDb } from "@/storage/db";
import { NostrTransport, type TransportOptions } from "@/transport/nostr";
import { computeTopicId } from "@/crypto/manifest";
import { encryptMessage } from "@/crypto/envelope";
import { identityFromSeed } from "@/crypto/keys";
import { base32ToBytes, bytesToB64 } from "@/crypto/encoding";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import { WebSocket as WS } from "ws";
// @ts-expect-error - .mjs bez deklaracji typów
import { TestRelay } from "../../scripts/test-relay.mjs";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, timeoutMs = 5000, label = ""): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (cond()) return;
    await sleep(25);
  }
  throw new Error("waitFor timeout " + label);
}

const FAST_TRANSPORT: TransportOptions = {
  // Jawnie `ws`: globalny WebSocket jest w Node dopiero od v22, a CI
  // (release.yml) uruchamia testy na Node 20.
  WebSocketImpl: WS as unknown as typeof WebSocket,
  backoffMs: [50, 100, 200],
  publishTimeoutMs: 800,
  pingIntervalMs: 300,
  pingTimeoutMs: 400,
  connectTimeoutMs: 500,
  resubscribeDelayMs: 100,
};

const FAST_TIMING = {
  ackDelayMs: 50,
  resendDelaysMs: [300, 600],
  failedRetryBaseMs: 200,
  failedRetryMaxMs: 500,
  helloMinIntervalMs: 200,
  pacedPublishMs: 5,
  pumpIntervalMs: 100,
};

let dbCounter = 0;
const stores: ReturnType<typeof createAppStore>[] = [];
const relays: any[] = [];

async function startRelay(opts: Record<string, unknown> = {}) {
  const r = await new TestRelay(opts).start();
  relays.push(r);
  return r;
}

async function makeUser(relayUrl: string, dbPrefix?: string, database?: ReturnType<typeof createDb>) {
  const prefix = dbPrefix ?? `t${Date.now()}-${dbCounter++}`;
  const db = database ?? createDb(prefix);
  await db.saveSettings({ globalRelays: [relayUrl] });
  const store = createAppStore({
    db,
    createTransport: (urls) => new NostrTransport(urls, FAST_TRANSPORT),
    lifecycleListeners: false,
    timing: FAST_TIMING,
  });
  stores.push(store);
  await store.getState().init();
  return { store, prefix };
}

function group(slugs: string[], relayUrl: string) {
  // createGroup jest czystą funkcją — dowolna instancja się nada
  const tmp = createAppStore({ lifecycleListeners: false, db: createDb("tmp-gen") });
  const gen = tmp.getState().createGroup(slugs, [relayUrl]);
  const shard = (slug: string) => gen.shards.find((s) => s.mySlug === slug) as ShardPayload;
  return { gen, shard };
}

const msgs = (s: ReturnType<typeof createAppStore>, gid: string) =>
  s.getState().chats[gid]?.messages ?? [];
const texts = (s: ReturnType<typeof createAppStore>, gid: string) => msgs(s, gid).map((m) => m.text);
const statusOf = (s: ReturnType<typeof createAppStore>, gid: string, text: string) =>
  msgs(s, gid).find((m) => m.text === text)?.status;

afterEach(async () => {
  for (const s of stores.splice(0)) s.getState().shutdown();
  for (const r of relays.splice(0)) await r.stop();
});

describe("dostarczanie wiadomości (store + transport + relay)", () => {
  it("uzupełnia historię drugiej instalacji tego samego skrawka po ACK i restarcie", async () => {
    const relay = await startRelay({ maxMessageBytes: 64 * 1024 });
    const { shard } = group(["alice", "bob"], relay.url);
    const a = await makeUser(relay.url);
    const b = await makeUser(relay.url);
    const gid = await a.store.getState().importShard(shard("alice"));
    await b.store.getState().importShard(shard("bob"));
    const long = "żółć🎵".repeat(4_000);
    await a.store.getState().sendMessage(gid, "pierwsza");
    await b.store.getState().sendMessage(gid, long);
    await waitFor(() => statusOf(a.store, gid, "pierwsza") === "delivered");
    await waitFor(() => statusOf(b.store, gid, long) === "delivered", 8000);
    b.store.getState().shutdown();
    a.store.getState().shutdown();

    const second = await makeUser(relay.url);
    await second.store.getState().importShard(shard("alice"));
    await makeUser(relay.url, a.prefix);
    await waitFor(() => texts(second.store, gid).length === 2, 8000, "sync own archive");
    expect(texts(second.store, gid)).toEqual(expect.arrayContaining(["pierwsza", long]));
    expect(msgs(second.store, gid).find(m => m.text === long)?.direction).toBe("in");
    expect(relay.stats.rejected).toBe(0);
  });

  it("nie potwierdza tekstu, którego nie zapisała baza odbiorcy", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const database = createDb("quota-test");
    let full = true;
    const flaky = { ...database, appendMessage: async (m: Parameters<typeof database.appendMessage>[0]) => {
      if (full) throw Error("quota");
      await database.appendMessage(m);
    } };
    const a = await makeUser(relay.url);
    const b = await makeUser(relay.url, "quota-test", flaky);
    const gid = await a.store.getState().importShard(shard("alice"));
    await b.store.getState().importShard(shard("bob"));
    await waitFor(() => relay.subscriptionCount() >= 2);
    await a.store.getState().sendMessage(gid, "zapis");
    await sleep(600);
    expect(statusOf(a.store, gid, "zapis")).toBe("sent");
    full = false;
    a.store.getState().retryMessage(gid, msgs(a.store, gid)[0].id);
    await waitFor(() => statusOf(a.store, gid, "zapis") === "delivered");
    expect((await database.listMessages(gid)).map(m => m.text)).toEqual(["zapis"]);
  });

  it("traktuje wklejony przykład sygnalizacji jak zwykły tekst", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const a = await makeUser(relay.url);
    const b = await makeUser(relay.url);
    const gid = await a.store.getState().importShard(shard("alice"));
    await b.store.getState().importShard(shard("bob"));
    const text = '{"_q":"signal","sid":"example","from":"alice","to":"bob","type":"call","payload":{}}';
    await a.store.getState().sendMessage(gid, text);
    await waitFor(() => statusOf(a.store, gid, text) === "delivered");
    expect(texts(b.store, gid)).toEqual([text]);
    expect(b.store.getState().rtcSessions).toEqual({});
  });

  it("dwie niekompletne kopie pliku nie składają się na fałszywe potwierdzenie", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const a = await makeUser(relay.url);
    const gid = await a.store.getState().importShard(shard("alice"));
    let recover = false;
    for (let device = 0; device < 2; device++) {
      const db = createDb("parts-test-" + device);
      const b = await makeUser(relay.url, undefined, { ...db, putChunk: async c => {
        if (!recover && c.i % 2 !== device) throw Error("quota");
        await db.putChunk(c);
      } });
      await b.store.getState().importShard(shard("bob"));
    }
    await waitFor(() => relay.subscriptionCount() >= 3);
    const text = "m".repeat(CHUNK_CHARS * 2 + 1);
    await a.store.getState().sendMessage(gid, text);
    await sleep(600);
    expect(statusOf(a.store, gid, text)).toBe("sent");
    recover = true;
    a.store.getState().retryMessage(gid, msgs(a.store, gid)[0].id);
    await waitFor(() => statusOf(a.store, gid, text) === "delivered");
  });

  it("uzupełnia starszy wpis między stronami archiwum z identycznym czasem wiadomości", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const first = await makeUser(relay.url);
    const gid = await first.store.getState().importShard(shard("alice"));
    const archive = createDb(first.prefix);
    first.store.getState().shutdown();
    const second = await makeUser(relay.url);
    await second.store.getState().importShard(shard("alice"));
    const partial = createDb(second.prefix);
    second.store.getState().shutdown();
    const ts = Date.now() - 10 * 86400_000;
    for (let i = 0; i < 68; i++) {
      const row = { groupId: gid, id: i.toString(16).padStart(32, "0"), fromSlug: "bob",
        ts, direction: "in" as const, text: "wiadomość " + i };
      await archive.appendMessage(row);
      if (i !== 64) await partial.appendMessage(row);
    }
    const restored = await makeUser(relay.url, second.prefix);
    await makeUser(relay.url, first.prefix);
    await waitFor(() => texts(restored.store, gid).length === 68);
    expect((await partial.listMessages(gid)).map(m => m.text)).toContain("wiadomość 64");
  });

  it("wznawia zapis historii po przerwaniu między transakcjami nadawcy", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const prefix = "stage-restart";
    const db = createDb(prefix);
    const a = await makeUser(relay.url, prefix, {
      ...db, insertHistoryMessage: async () => { throw Error("disk full"); },
      appendMessage: async () => { throw Error("disk full"); },
    });
    const gid = await a.store.getState().importShard(shard("alice"));
    await a.store.getState().sendMessage(gid, "zapis po restarcie");
    a.store.getState().shutdown();
    expect(await db.listMessages(gid)).toHaveLength(0);
    expect(await db.stagedMessages()).toHaveLength(1);
    const recovered = await makeUser(relay.url, prefix);
    expect(texts(recovered.store, gid)).toEqual(["zapis po restarcie"]);
    expect(await db.stagedMessages()).toHaveLength(0);
    const b = await makeUser(relay.url);
    await b.store.getState().importShard(shard("bob"));
    await waitFor(() => statusOf(recovered.store, gid, "zapis po restarcie") === "delivered");
  });
  it("wiadomość dochodzi i nadawca widzi potwierdzenie doręczenia (✓✓)", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const { store: alice } = await makeUser(relay.url);
    const { store: bob } = await makeUser(relay.url);
    const gid = await alice.getState().importShard(shard("alice"));
    await bob.getState().importShard(shard("bob"));
    await waitFor(() => relay.subscriptionCount() >= 2);

    await alice.getState().sendMessage(gid, "cześć bob");
    await waitFor(() => texts(bob, gid).includes("cześć bob"), 3000, "bob receives");
    await waitFor(() => statusOf(alice, gid, "cześć bob") === "delivered", 3000, "ack");
    expect(msgs(alice, gid)[0].ackedBy).toEqual(["bob"]);

    await bob.getState().sendMessage(gid, "hej alice");
    await waitFor(() => texts(alice, gid).includes("hej alice"));
    await waitFor(() => statusOf(bob, gid, "hej alice") === "delivered");
  });

  it("odbiorca offline w chwili wysyłki dostaje wiadomość, gdy wróci online", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const { store: alice } = await makeUser(relay.url);
    const gid = await alice.getState().importShard(shard("alice"));
    await waitFor(() => relay.subscriptionCount() >= 1);

    await alice.getState().sendMessage(gid, "jesteś tam?");
    await waitFor(() => statusOf(alice, gid, "jesteś tam?") === "sent");
    await sleep(1200); // timed resends się wyczerpały, bob nadal offline
    expect(statusOf(alice, gid, "jesteś tam?")).toBe("sent");

    // bob odpala aplikację dopiero teraz
    const { store: bob } = await makeUser(relay.url);
    await bob.getState().importShard(shard("bob"));
    await waitFor(() => texts(bob, gid).includes("jesteś tam?"), 4000, "late delivery via hello");
    await waitFor(() => statusOf(alice, gid, "jesteś tam?") === "delivered");
  });

  it("wysłane przy padniętym relayu → 'failed', potem samo się doręcza po powrocie relaya", async () => {
    const relay = await startRelay();
    const port = relay.port;
    const { shard } = group(["alice", "bob"], relay.url);
    const { store: alice } = await makeUser(relay.url);
    const { store: bob } = await makeUser(relay.url);
    const gid = await alice.getState().importShard(shard("alice"));
    await bob.getState().importShard(shard("bob"));
    await waitFor(() => relay.subscriptionCount() >= 2);

    await relay.stop();
    await alice.getState().sendMessage(gid, "wysłane w ciemno");
    expect(statusOf(alice, gid, "wysłane w ciemno")).toBe("failed");
    expect(msgs(alice, gid)[0].error).toMatch(/no relay accepted/);

    const relay2 = await startRelay({ port });
    await waitFor(() => texts(bob, gid).includes("wysłane w ciemno"), 5000, "auto retry");
    await waitFor(() => statusOf(alice, gid, "wysłane w ciemno") === "delivered");
    expect(relay2.stats.events).toBeGreaterThan(0);
  });

  it("zerwane połączenia (blip sieci) nie gubią kolejnych wiadomości", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const { store: alice } = await makeUser(relay.url);
    const { store: bob } = await makeUser(relay.url);
    const gid = await alice.getState().importShard(shard("alice"));
    await bob.getState().importShard(shard("bob"));
    await waitFor(() => relay.subscriptionCount() >= 2);

    for (let i = 0; i < 3; i++) {
      relay.dropAll();
      await alice.getState().sendMessage(gid, `po zerwaniu ${i}`);
    }
    await waitFor(
      () => [0, 1, 2].every((i) => texts(bob, gid).includes(`po zerwaniu ${i}`)),
      6000,
      "all after drops",
    );
    await waitFor(() => msgs(alice, gid).every((m) => m.status === "delivered"), 4000);
  });

  it("duży plik (> limit eventu relaya) jest dzielony na kawałki i składany", async () => {
    const relay = await startRelay({ maxMessageBytes: 64 * 1024 });
    const { shard } = group(["alice", "bob"], relay.url);
    const { store: alice } = await makeUser(relay.url);
    const { store: bob } = await makeUser(relay.url);
    const gid = await alice.getState().importShard(shard("alice"));
    await bob.getState().importShard(shard("bob"));
    await waitFor(() => relay.subscriptionCount() >= 2);

    const data = bytesToB64(crypto.getRandomValues(new Uint8Array(60_000)));
    const payload = JSON.stringify({ _q: "file", id: "f1", name: "a.bin", mime: "application/octet-stream", size: 60_000, data });
    expect(payload.length).toBeGreaterThan(CHUNK_CHARS * 4);
    await alice.getState().sendMessage(gid, payload);
    await waitFor(() => texts(bob, gid).includes(payload), 8000, "chunked file");
    await waitFor(() => msgs(alice, gid)[0].status === "delivered", 4000);
    expect(msgs(alice, gid)[0].progress?.done).toBe(msgs(alice, gid)[0].progress?.total);
    expect(relay.stats.rejected).toBe(0);
  });

  it("złośliwy event z cudzym nonce nie blokuje prawdziwej wiadomości", async () => {
    const relay = await startRelay();
    const { gen, shard } = group(["alice", "bob"], relay.url);
    const { store: bob } = await makeUser(relay.url);
    const gid = await bob.getState().importShard(shard("bob"));
    await waitFor(() => relay.subscriptionCount() >= 1);

    const aliceId = identityFromSeed(base32ToBytes(shard("alice").mySeed));
    const real = encryptMessage({ manifest: gen.manifest, groupId: gid, senderSlug: "alice", senderId: aliceId, plaintext: "prawdziwa" });
    const fake = { ...real, ct: real.ct.slice(0, -4) + "aaaa" }; // zły podpis
    const topic = computeTopicId(gid);
    const ev = (packet: unknown) =>
      finalizeEvent(
        { kind: 20000, content: bytesToB64(new TextEncoder().encode(JSON.stringify(packet))), tags: [["t", topic]], created_at: Math.floor(Date.now() / 1000) },
        generateSecretKey(),
      );
    relay.inject(ev(fake)); // atakujący pierwszy
    relay.inject(ev(real));
    await waitFor(() => texts(bob, gid).includes("prawdziwa"), 3000, "real after fake");
  });

  it("niedoręczona wiadomość przeżywa restart aplikacji nadawcy (trwała skrzynka nadawcza)", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const a1 = await makeUser(relay.url);
    const gid = await a1.store.getState().importShard(shard("alice"));
    await a1.store.getState().sendMessage(gid, "przed restartem");
    await waitFor(() => statusOf(a1.store, gid, "przed restartem") === "sent");
    a1.store.getState().shutdown(); // "zamknięcie karty"

    const a2 = await makeUser(relay.url, a1.prefix); // ta sama baza
    expect(statusOf(a2.store, gid, "przed restartem")).toBe("sent");
    const { store: bob } = await makeUser(relay.url);
    await bob.getState().importShard(shard("bob"));
    await waitFor(() => texts(bob, gid).includes("przed restartem"), 4000, "after sender restart");
    await waitFor(() => statusOf(a2.store, gid, "przed restartem") === "delivered");
  });

  it("w grupie 3 osób status pokazuje, kto potwierdził", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob", "carol"], relay.url);
    const { store: alice } = await makeUser(relay.url);
    const { store: bob } = await makeUser(relay.url);
    const gid = await alice.getState().importShard(shard("alice"));
    await bob.getState().importShard(shard("bob"));
    await waitFor(() => relay.subscriptionCount() >= 2);
    await alice.getState().sendMessage(gid, "do wszystkich");
    await waitFor(() => (msgs(alice, gid)[0].ackedBy ?? []).includes("bob"));
    expect(statusOf(alice, gid, "do wszystkich")).toBe("sent"); // carol jeszcze nie
    const { store: carol } = await makeUser(relay.url);
    await carol.getState().importShard(shard("carol"));
    await waitFor(() => statusOf(alice, gid, "do wszystkich") === "delivered", 4000);
    expect(texts(carol, gid)).toContain("do wszystkich");
    // bob nie dostał duplikatu przy ponowieniu dla carol
    expect(texts(bob, gid).filter((t) => t === "do wszystkich").length).toBe(1);
  });

  it("wiadomości sterujące (ack/hello) nie trafiają do historii", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const { store: alice } = await makeUser(relay.url);
    const { store: bob } = await makeUser(relay.url);
    const gid = await alice.getState().importShard(shard("alice"));
    await bob.getState().importShard(shard("bob"));
    await waitFor(() => relay.subscriptionCount() >= 2);
    await alice.getState().sendMessage(gid, "x");
    await waitFor(() => statusOf(alice, gid, "x") === "delivered");
    await sleep(300);
    expect(texts(alice, gid)).toEqual(["x"]);
    expect(texts(bob, gid)).toEqual(["x"]);
  });
});

describe("import skrawka", () => {
  it("odczytuje poprzednią stronę historii po restarcie także przy równych znacznikach czasu", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const first = await makeUser(relay.url);
    const gid = await first.store.getState().importShard(shard("alice"));
    first.store.getState().shutdown();
    const db = createDb(first.prefix);
    const ts = Date.now();
    await Promise.all(Array.from({ length: 505 }, (_, i) =>
      db.appendMessage({ groupId: gid, fromSlug: "bob", direction: "in", text: "historia", ts, id: String(i).padStart(4, "0") })
    ));
    const second = await makeUser(relay.url, first.prefix);
    expect(msgs(second.store, gid)).toHaveLength(500);
    await second.store.getState().loadOlder(gid);
    expect(new Set(msgs(second.store, gid).map(m => m.id)).size).toBe(505);
    expect(second.store.getState().chats[gid].olderBefore).toBeUndefined();
  });
  it("odrzuca spreparowany seed i nie psuje bazy", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const { store, prefix } = await makeUser(relay.url);
    await expect(store.getState().importShard({ ...shard("alice"), mySeed: "aa" })).rejects.toThrow();
    // kolejne uruchomienie aplikacji nadal działa
    store.getState().shutdown();
    const again = await makeUser(relay.url, prefix);
    expect(again.store.getState().initialized).toBe(true);
  });

  it("nie nadpisuje istniejącego czatu innym skrawkiem tej samej grupy", async () => {
    const relay = await startRelay();
    const { shard } = group(["alice", "bob"], relay.url);
    const { store } = await makeUser(relay.url);
    const gid = await store.getState().importShard(shard("alice"));
    await expect(store.getState().importShard(shard("bob"))).rejects.toThrow(/już na tym urządzeniu/);
    expect(store.getState().chats[gid].chat.mySlug).toBe("alice");
    // ten sam skrawek drugi raz — OK (idempotentnie)
    await expect(store.getState().importShard(shard("alice"))).resolves.toBe(gid);
  });
});

describe("sygnalizacja połączeń", () => {
  it("członek grupy nie może podszyć się pod innego w sygnale 'call'", async () => {
    const relay = await startRelay();
    const { gen, shard } = group(["alice", "bob", "mallory"], relay.url);
    const { store: bob } = await makeUser(relay.url);
    const gid = await bob.getState().importShard(shard("bob"));
    await waitFor(() => relay.subscriptionCount() >= 1);
    const malloryId = identityFromSeed(base32ToBytes(shard("mallory").mySeed));
    const topic = computeTopicId(gid);
    const injectSignal = (from: string, sid: string) => {
      const plaintext = JSON.stringify({ _q: "signal", sid, from, to: "bob", type: "call", payload: { type: "offer", sdp: "x" } });
      const packet = encryptMessage({ manifest: gen.manifest, groupId: gid, senderSlug: "mallory", senderId: malloryId, plaintext });
      relay.inject(
        finalizeEvent(
          { kind: 20000, content: bytesToB64(new TextEncoder().encode(JSON.stringify(packet))), tags: [["t", topic]], created_at: Math.floor(Date.now() / 1000) },
          generateSecretKey(),
        ),
      );
    };
    injectSignal("alice", "spoofed1"); // mallory udaje alice
    injectSignal("mallory", "honest1"); // mallory jako ona sama
    await waitFor(() => !!bob.getState().rtcSessions["honest1"], 3000, "honest call");
    expect(bob.getState().rtcSessions["spoofed1"]).toBeUndefined();
    expect(bob.getState().rtcSessions["honest1"].peerSlug).toBe("mallory");
  });
});

