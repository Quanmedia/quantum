// @vitest-environment node
//
// Testy transportu na prawdziwym WebSocket i lokalnym relayu
// (scripts/test-relay.mjs) — z symulacją awarii sieci.
import { describe, it, expect, afterEach } from "vitest";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";
import { WebSocket as WS } from "ws";
import { NostrTransport, normalizeRelayUrl, type TransportOptions } from "./nostr";
// @ts-expect-error - .mjs bez deklaracji typów
import { TestRelay } from "../../scripts/test-relay.mjs";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(cond: () => boolean, timeoutMs = 3000, stepMs = 20): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (cond()) return;
    await sleep(stepMs);
  }
  throw new Error("waitFor timeout");
}

const FAST: TransportOptions = {
  // Jawnie `ws`: globalny WebSocket jest w Node dopiero od v22, a CI
  // (release.yml) uruchamia testy na Node 20.
  WebSocketImpl: WS as unknown as typeof WebSocket,
  backoffMs: [50, 100, 200],
  publishTimeoutMs: 1500,
  pingIntervalMs: 200,
  pingTimeoutMs: 300,
  connectTimeoutMs: 500,
  resubscribeDelayMs: 100,
};

const relays: any[] = [];
const transports: NostrTransport[] = [];

async function relay(opts: Record<string, unknown> = {}) {
  const r = await new TestRelay(opts).start();
  relays.push(r);
  return r;
}

function transport(urls: string[], opts: TransportOptions = FAST) {
  const t = new NostrTransport(urls, opts);
  transports.push(t);
  return t;
}

afterEach(async () => {
  transports.splice(0).forEach((t) => t.close());
  for (const r of relays.splice(0)) await r.stop();
});

describe("NostrTransport (relay pool)", () => {
  it("dostarcza wiadomość między dwoma klientami", async () => {
    const r = await relay();
    const a = transport([r.url]);
    const b = transport([r.url]);
    const got: string[] = [];
    b.subscribe("aa", (e) => got.push(e.packetJson));
    await waitFor(() => r.subscriptionCount() === 1);
    const res = await a.publish("aa", '{"x":1}');
    expect(res.ok).toEqual([r.url]);
    await waitFor(() => got.length === 1);
    expect(got[0]).toBe('{"x":1}');
  });

  it("odnawia subskrypcję po zerwaniu połączenia (blip sieci)", async () => {
    const r = await relay();
    const a = transport([r.url]);
    const b = transport([r.url]);
    const got: string[] = [];
    b.subscribe("aa", (e) => got.push(e.packetJson));
    await waitFor(() => r.subscriptionCount() === 1);
    r.dropAll();
    await waitFor(() => r.subscriptionCount() === 1 && b.connectedCount() === 1, 3000);
    await a.publish("aa", '{"after":"drop"}');
    await waitFor(() => got.length === 1);
    expect(got).toEqual(['{"after":"drop"}']);
  });

  it("odnawia się po restarcie relaya na tym samym porcie", async () => {
    const r = await relay();
    const port = r.port;
    const b = transport([r.url]);
    const got: string[] = [];
    b.subscribe("aa", (e) => got.push(e.packetJson));
    await waitFor(() => r.subscriptionCount() === 1);
    await r.stop();
    await sleep(300);
    const r2 = await relay({ port });
    await waitFor(() => r2.subscriptionCount() === 1, 3000);
    const a = transport([r2.url]);
    await a.publish("aa", '{"after":"restart"}');
    await waitFor(() => got.length === 1);
  });

  it("publish odrzuca, gdy żaden relay nie działa (zamiast udawać sukces)", async () => {
    const a = transport(["ws://127.0.0.1:1", "ws://127.0.0.1:2"]);
    const t0 = Date.now();
    await expect(a.publish("aa", "{}")).rejects.toThrow(/no relay accepted/);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("publish rozwiązuje się, gdy przynajmniej jeden relay działa", async () => {
    const r = await relay();
    const a = transport(["ws://127.0.0.1:1", r.url]);
    const res = await a.publish("aa", "{}");
    expect(res.ok).toEqual([r.url]);
  });

  it("publish czeka na połączenie, jeśli relay dopiero się łączy", async () => {
    const r = await relay();
    const a = transport([r.url]);
    // natychmiast po konstrukcji stan = connecting
    const res = await a.publish("aa", "{}");
    expect(res.ok.length).toBe(1);
  });

  it("zwraca powód odrzucenia za dużego eventu", async () => {
    const r = await relay({ maxMessageBytes: 4096 });
    const a = transport([r.url]);
    await expect(a.publish("aa", "x".repeat(10_000))).rejects.toThrow(/too large/);
    expect(a.getStatus()[0].lastError).toMatch(/too large/);
  });

  it("wykrywa półotwarte połączenie pingiem i łączy się ponownie", async () => {
    const r = await relay();
    const a = transport([r.url]);
    const b = transport([r.url]);
    const got: string[] = [];
    b.subscribe("aa", (e) => got.push(e.packetJson));
    await waitFor(() => r.subscriptionCount() === 1);
    const connsBefore = r.stats.connections;
    r.setBlackhole(true);
    // ping (200ms) + timeout (300ms) → reconnect
    await waitFor(() => r.stats.connections > connsBefore, 3000);
    r.setBlackhole(false);
    // REQ wysłane w trakcie "czarnej dziury" przepadły — brak EOSE wymusza
    // kolejny reconnect, po którym subskrypcja jest znowu aktywna
    await waitFor(() => b.subscribedCount() === 1, 5000);
    await waitFor(() => a.connectedCount() === 1, 3000);
    const t0 = Date.now();
    await a.publish("aa", '{"after":"blackhole"}');
    await waitFor(() => got.includes('{"after":"blackhole"}'));
    expect(Date.now() - t0).toBeLessThan(1000);
  }, 15_000);

  it("po CLOSED od relaya (rate limit) ponawia REQ", async () => {
    const r = await relay();
    const b = transport([r.url]);
    b.subscribe("aa", () => undefined);
    await waitFor(() => r.subscriptionCount() === 1);
    r.closeSubs("rate-limited: slow down");
    expect(r.subscriptionCount()).toBe(0);
    await waitFor(() => /subscription closed/.test(b.getStatus()[0].lastError ?? ""));
    // po resubscribeDelayMs transport sam wysyła nowy REQ
    await waitFor(() => r.subscriptionCount() === 1);
  });

  it("deduplikuje ten sam event przychodzący z kilku relayów", async () => {
    const r1 = await relay();
    const r2 = await relay();
    const a = transport([r1.url, r2.url]);
    const b = transport([r1.url, r2.url]);
    const got: string[] = [];
    b.subscribe("aa", (e) => got.push(e.packetJson));
    await waitFor(() => r1.subscriptionCount() === 1 && r2.subscriptionCount() === 1);
    await a.publish("aa", '{"once":true}');
    await sleep(300);
    expect(got).toEqual(['{"once":true}']);
  });

  it("ignoruje event ze sfałszowanym id (ochrona deduplikacji)", async () => {
    const r = await relay();
    const b = transport([r.url]);
    const got: string[] = [];
    b.subscribe("aa", (e) => got.push(e.packetJson));
    await waitFor(() => r.subscriptionCount() === 1);
    const real = finalizeEvent(
      { kind: 20000, content: btoa('{"real":1}'), tags: [["t", "aa"]], created_at: Math.floor(Date.now() / 1000) },
      generateSecretKey(),
    );
    r.inject({ ...real, content: btoa('{"fake":1}') }); // to samo id, inna treść
    r.inject(real);
    await waitFor(() => got.length === 1);
    expect(got).toEqual(['{"real":1}']);
  });

  it("łączy wiele tematów w jedną subskrypcję i odpina temat", async () => {
    const r = await relay();
    const a = transport([r.url]);
    const b = transport([r.url]);
    const gotA: string[] = [];
    const gotB: string[] = [];
    b.subscribe("aa", (e) => gotA.push(e.packetJson));
    const unsubB = b.subscribe("bb", (e) => gotB.push(e.packetJson));
    await waitFor(() => r.subscriptionCount() === 1);
    await a.publish("aa", '{"t":"aa"}');
    await a.publish("bb", '{"t":"bb"}');
    await waitFor(() => gotA.length === 1 && gotB.length === 1);
    unsubB();
    await sleep(100);
    await a.publish("bb", '{"t":"bb2"}');
    await sleep(200);
    expect(gotB).toEqual(['{"t":"bb"}']);
  });

  it("setRelays dołącza nowy relay i odłącza usunięty", async () => {
    const r1 = await relay();
    const r2 = await relay();
    const b = transport([r1.url]);
    b.subscribe("aa", () => undefined);
    await waitFor(() => r1.subscriptionCount() === 1);
    b.setRelays([r2.url]);
    await waitFor(() => r2.subscriptionCount() === 1 && r1.clients.size === 0);
    expect(b.getRelays()).toEqual([r2.url]);
  });

  it("normalizeRelayUrl", () => {
    expect(normalizeRelayUrl("wss://Relay.Damus.io/")).toBe("wss://relay.damus.io");
    expect(normalizeRelayUrl(" wss://nos.lol ")).toBe("wss://nos.lol");
    expect(normalizeRelayUrl("https://nos.lol")).toBeNull();
    expect(normalizeRelayUrl("garbage")).toBeNull();
  });
});
