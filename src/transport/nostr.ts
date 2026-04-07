import {
  SimplePool,
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  type Event as NostrEvent,
} from "nostr-tools";
import { bytesToB64, b64ToBytes, bytesToUtf8 } from "@/crypto/encoding";

export type RelayStatus = { url: string; connected: boolean };

export type IncomingEnvelope = {
  topicHex: string;
  packetJson: string; // odbase64owany content
  receivedAt: number;
};

const KIND_QUANTUM = 20000; // ephemeral

/**
 * Cienki adapter na nostr-tools SimplePool. Każde publish() używa świeżo
 * wygenerowanego Nostr keypair, więc relay nie widzi powiązań nadawcy.
 * Subskrypcja jest filtrowana po tagu `t` = topicHex.
 */
export class NostrTransport {
  private pool: SimplePool;
  private relays: string[];
  private subs = new Map<string, () => void>();

  constructor(relays: string[]) {
    this.pool = new SimplePool();
    this.relays = [...relays];
  }

  setRelays(relays: string[]): void {
    this.relays = [...relays];
  }

  getRelays(): string[] {
    return [...this.relays];
  }

  getStatus(): RelayStatus[] {
    // SimplePool nie eksponuje statusu połączeń bezpośrednio - zwracamy listę z optymistyczną flagą.
    return this.relays.map((url) => ({ url, connected: true }));
  }

  async publish(topicHex: string, packetJson: string): Promise<void> {
    const sk = generateSecretKey();
    const pk = getPublicKey(sk);
    const event = finalizeEvent(
      {
        kind: KIND_QUANTUM,
        content: bytesToB64(new TextEncoder().encode(packetJson)),
        tags: [["t", topicHex]],
        created_at: Math.floor(Date.now() / 1000),
        pubkey: pk,
      } as any,
      sk,
    );
    // pool.publish returns one Promise per relay. We need at least ONE
    // relay to accept; otherwise the message is lost. If they all reject,
    // surface a real error so the caller can show it in the UI instead of
    // silently dropping the message.
    const results = await Promise.allSettled(this.pool.publish(this.relays, event));
    const successes = results.filter((r) => r.status === "fulfilled");
    if (successes.length === 0) {
      const reasons = results
        .map((r) => (r.status === "rejected" ? String(r.reason) : ""))
        .filter(Boolean)
        .join("; ");
      throw new Error(`no relay accepted the message: ${reasons || "all rejected"}`);
    }
  }

  subscribe(topicHex: string, onEvent: (e: IncomingEnvelope) => void): () => void {
    if (this.subs.has(topicHex)) this.subs.get(topicHex)!();

    // nostr-tools v2 subscribeMany takes a SINGLE Filter object, not an
    // array. Passing an array silently breaks matching: the filter is
    // never satisfied and no events are delivered. This was the cause of
    // "two users joined but messages do not flow".
    //
    // Also: do NOT set `since` here. For ephemeral kinds (20000-29999)
    // relays do not store events, so a `since` filter makes some
    // implementations treat the subscription as a one-shot historical
    // query that returns nothing and closes. We want a long-lived
    // streaming subscription that picks up future events.
    const sub = this.pool.subscribeMany(
      this.relays,
      {
        kinds: [KIND_QUANTUM],
        "#t": [topicHex],
      },
      {
        onevent: (ev: NostrEvent) => {
          try {
            const json = bytesToUtf8(b64ToBytes(ev.content));
            onEvent({ topicHex, packetJson: json, receivedAt: Date.now() });
          } catch {
            /* malformed event - ignore */
          }
        },
      },
    );

    const unsub = () => {
      try {
        sub.close();
      } catch {
        /* noop */
      }
      this.subs.delete(topicHex);
    };
    this.subs.set(topicHex, unsub);
    return unsub;
  }

  close(): void {
    for (const u of this.subs.values()) u();
    this.subs.clear();
    try {
      this.pool.close(this.relays);
    } catch {
      /* noop */
    }
  }
}
