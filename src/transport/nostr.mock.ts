import type { IncomingEnvelope, RelayStatus } from "./nostr";

/**
 * In-process pub/sub spinający kilka instancji NostrTransport w jednym procesie
 * bez sieci. Wykorzystywane w testach end-to-end szyfrowania.
 */
class MockBus {
  private listeners = new Map<string, Set<(e: IncomingEnvelope) => void>>();

  publish(topicHex: string, packetJson: string) {
    const set = this.listeners.get(topicHex);
    if (!set) return;
    for (const fn of set) {
      fn({ topicHex, packetJson, receivedAt: Date.now(), relay: "mock://" });
    }
  }

  subscribe(topicHex: string, fn: (e: IncomingEnvelope) => void): () => void {
    if (!this.listeners.has(topicHex)) this.listeners.set(topicHex, new Set());
    this.listeners.get(topicHex)!.add(fn);
    return () => {
      this.listeners.get(topicHex)?.delete(fn);
    };
  }

  reset() {
    this.listeners.clear();
  }
}

export const mockBus = new MockBus();

export class MockNostrTransport {
  private relays: string[];
  private subs = new Map<string, () => void>();

  constructor(relays: string[]) {
    this.relays = [...relays];
  }

  setRelays(relays: string[]): void {
    this.relays = [...relays];
  }

  getRelays(): string[] {
    return [...this.relays];
  }

  getStatus(): RelayStatus[] {
    return this.relays.map((url) => ({
      url,
      connected: true,
      state: "open" as const,
      subscribed: true,
      attempts: 0,
    }));
  }

  async publish(topicHex: string, packetJson: string): Promise<void> {
    mockBus.publish(topicHex, packetJson);
  }

  subscribe(topicHex: string, onEvent: (e: IncomingEnvelope) => void): () => void {
    if (this.subs.has(topicHex)) this.subs.get(topicHex)!();
    const unsub = mockBus.subscribe(topicHex, onEvent);
    this.subs.set(topicHex, unsub);
    return unsub;
  }

  close(): void {
    for (const u of this.subs.values()) u();
    this.subs.clear();
  }
}
