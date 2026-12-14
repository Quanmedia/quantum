import { xchacha20poly1305 } from "@noble/ciphers/chacha";
import { randomBytes } from "@noble/hashes/utils";
import { b64ToBytes, bytesToB64, bytesToUtf8, utf8ToBytes } from "@/crypto/encoding";
import { historyTopicId, kdf } from "@/crypto/kdf";
import { randomId } from "@/media/types";
import type { Db, StoredChat, StoredMessage } from "@/storage/db";
import type { NostrTransport } from "@/transport/nostr";

// Devices that share a paper shard also share this authenticated, encrypted
// history channel. The group transport cannot read or authorize these frames.
const PAGE = 64;
const PIECE = 4096;
const MAX_TEXT = 2_000_000;
const DEVICE_ID = /^[a-f0-9]{24}$/;
type Frame = Record<string, unknown>;

export function subscribeDeviceHistory(
  chat: StoredChat, seed: Uint8Array, transport: NostrTransport, db: Db,
  onMessage: (message: StoredMessage) => void,
) {
  const { groupId, mySlug } = chat;
  const topic = historyTopicId(seed, groupId);
  const key = kdf(seed, "quantum-history-key-v1:" + groupId, 32);
  const local = randomId(); // ephemeral, encrypted, never a public device identifier
  const syncing = new Set<string>();
  const pending = new Map<string, { peer: string; resolve: (f: Frame) => void; reject: () => void }>();
  let closed = false;
  let announced = 0;
  const validKey = (k: unknown): k is string =>
    typeof k === "string" && k.startsWith(groupId + ":") && k.length < 200;

  async function send(peer: string, data: Frame) {
    if (closed) throw Error("history closed");
    const nonce = randomBytes(24);
    const plain = utf8ToBytes(JSON.stringify({ ...data, from: local, to: peer, at: Date.now() }));
    const encrypted = xchacha20poly1305(key, nonce).encrypt(plain);
    await transport.publish(topic, JSON.stringify([bytesToB64(nonce), bytesToB64(encrypted)]));
  }

  async function request(peer: string, data: Frame): Promise<Frame> {
    for (let attempt = 0; attempt < 3 && !closed; attempt++) {
      const id = randomId();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await new Promise<Frame>((resolve, reject) => {
          pending.set(id, { peer, resolve, reject });
          timer = setTimeout(reject, 5000);
          void send(peer, { ...data, id }).catch(reject);
        });
      } catch {
        // A lost request or response is safe to repeat (all reads are idempotent).
      } finally {
        clearTimeout(timer);
        pending.delete(id);
      }
    }
    throw Error("history peer unavailable");
  }

  async function pull(peer: string) {
    if (syncing.has(peer) || syncing.size >= 8) return;
    syncing.add(peer);
    try {
      let after = "";
      while (!closed) {
        const { keys } = await request(peer, { op: "list", after });
        if (!Array.isArray(keys) || keys.length > PAGE) return;
        for (const k of keys) {
          if (!validKey(k) || k <= after) return;
          after = k;
          if (await db.readMessage(k)) continue;
          let text = "";
          while (!closed) {
            const part = await request(peer, { op: "read", k, offset: text.length });
            if (part.gone === true) break;
            if (typeof part.text !== "string" || part.text.length > PIECE ||
                typeof part.length !== "number" || !Number.isSafeInteger(part.length) ||
                part.length > MAX_TEXT || part.length < text.length + part.text.length) return;
            text += part.text;
            if (text.length < part.length && part.text.length === PIECE) continue;
            if (text.length !== part.length || typeof part.slug !== "string" ||
                !chat.manifest.participants.some(p => p.slug === part.slug) ||
                typeof part.ts !== "number" || !Number.isSafeInteger(part.ts) ||
                typeof part.mid !== "string" || part.mid.length > 128) return;
            const outgoing = part.slug === mySlug;
            const row: StoredMessage = {
              groupId, id: part.mid, ts: part.ts, text, fromSlug: part.slug,
              direction: outgoing ? "out" : "in",
              status: outgoing && part.delivered === true ? "delivered" : undefined,
            };
            if (db.messageKey(row) !== k || closed) return;
            if (await db.insertHistoryMessage(row)) onMessage(row);
            break;
          }
        }
        if (keys.length < PAGE) return;
      }
    } finally {
      syncing.delete(peer);
    }
  }

  async function receive(json: string) {
    if (closed || json.length > 64 * 1024) return;
    const [n, c] = JSON.parse(json);
    if (typeof n !== "string" || n.length !== 32 || typeof c !== "string") return;
    const bytes = xchacha20poly1305(key, b64ToBytes(n)).decrypt(b64ToBytes(c));
    const f: Frame = JSON.parse(bytesToUtf8(bytes));
    const peer = f.from;
    if (typeof peer !== "string" || !DEVICE_ID.test(peer) || peer === local ||
        typeof f.at !== "number" || Math.abs(Date.now() - f.at) > 3600_000) return;
    if (f.op === "hello" && f.to === "*") {
      void send(peer, { op: "ready" }).catch(() => undefined);
      return pull(peer);
    }
    if (f.to !== local) return;
    if (f.op === "ready") return pull(peer);
    if (typeof f.id !== "string" || !DEVICE_ID.test(f.id)) return;
    if (f.op === "response") {
      const rpc = pending.get(f.id);
      if (rpc?.peer === peer) rpc.resolve(f);
      return;
    }
    const reply = (data: Frame) => send(peer, { ...data, op: "response", id: f.id });
    if (f.op === "list" && (f.after === "" || validKey(f.after))) {
      return reply({ keys: await db.messageKeys(groupId, f.after, PAGE) });
    }
    if (f.op === "read" && validKey(f.k) && typeof f.offset === "number" &&
        Number.isSafeInteger(f.offset) && f.offset >= 0 && f.offset <= MAX_TEXT) {
      const row = await db.readMessage(f.k);
      if (!row || row.groupId !== groupId) return reply({ gone: true });
      return reply({ mid: row.id, ts: row.ts, slug: row.fromSlug, length: row.text.length,
        delivered: row.status === "delivered", text: row.text.slice(f.offset, f.offset + PIECE) });
    }
  }

  const unsubscribe = transport.subscribe(topic, e => {
    void receive(e.packetJson).catch(() => undefined);
  });
  return {
    announce() {
      if (Date.now() - announced < 1000) return;
      announced = Date.now();
      void send("*", { op: "hello" }).catch(() => undefined);
    },
    close() {
      closed = true;
      unsubscribe();
      for (const rpc of pending.values()) rpc.reject();
      pending.clear();
    },
  };
}
