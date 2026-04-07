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
    await Promise.any(this.pool.publish(this.relays, event)).catch(() => {
      // jeśli żaden relay nie przyjął - cicho ignorujemy, UI pokaże status
    });
  }

  subscribe(topicHex: string, onEvent: (e: IncomingEnvelope) => void): () => void {
    if (this.subs.has(topicHex)) this.subs.get(topicHex)!();

    const sub = this.pool.subscribeMany(
      this.relays,
      [
        {
          kinds: [KIND_QUANTUM],
          "#t": [topicHex],
          since: Math.floor(Date.now() / 1000) - 60,
        },
      ] as any,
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
