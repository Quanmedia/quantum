import { create } from "zustand";
import { identityFromSeed, exportSeed, type Identity } from "@/crypto/keys";
import { generateIdentity } from "@/crypto/keys";
import {
  buildManifest,
  computeGroupId,
  computeTopicId,
  type GroupManifest,
} from "@/crypto/manifest";
import { decryptMessage, encryptMessage, isFresh } from "@/crypto/envelope";
import { base32ToBytes } from "@/crypto/encoding";
import { isRelayUrlAllowed, validateShard } from "@/crypto/validate";
import { NostrTransport, normalizeRelayUrl, type RelayStatus } from "@/transport/nostr";
import { DEFAULT_RELAYS } from "@/transport/relays";
import { isControl, isSignal, isSignalMessage, parseStructured } from "@/media/parse";
import { fileToBase64, randomId, type SignalPayload } from "@/media/types";
import { PeerConnection, getMicStream } from "@/transport/webrtc";
import {
  db as defaultDb,
  type Db,
  type MessageStatus,
  type OutboxEntry,
  type StoredChat,
  type StoredMessage,
} from "@/storage/db";

export type ShardPayload = {
  v: 1;
  kind: "quantum-shard";
  // groupId jest deterministyczny z manifestu (hash kanonicznego JSON)
  // więc nie przenosimy go w shard — recompute'ujemy przy imporcie.
  // Dzięki temu payload URL / QR jest krótszy.
  mySlug: string;
  mySeed: string; // base32
  manifest: GroupManifest;
};

export type GenerationResult = {
  manifest: GroupManifest;
  groupId: string;
  identities: Identity[];
  shards: ShardPayload[];
};

export type ChatRuntime = {
  chat: StoredChat;
  identity: Identity;
  messages: StoredMessage[];
  // Per-karta dedup obejrzanych nonce. Scoped na tab (in-memory), a nie
  // na IndexedDB - inaczej kiedy ta sama tożsamość jest otwarta w kilku
  // kartach, jedna karta wygrywa atomowy insert w IDB i sąsiednie karty
  // nigdy nie aktualizują swojego Zustand state.
  seenNonces: Set<string>;
  // slug → kiedy ostatnio dostaliśmy od niego cokolwiek (wiadomość, ack, hello)
  lastSeen: Record<string, number>;
};

export type RtcSession = {
  id: string;
  groupId: string;
  peerSlug: string;
  direction: "out" | "in";
  state: "ringing" | "connecting" | "connected" | "ended";
  pc: PeerConnection | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  muted: boolean;
  offer?: RTCSessionDescriptionInit;
};

export type StoreTiming = {
  /** Zbieranie potwierdzeń w paczki. */
  ackDelayMs: number;
  /** Ponowienia już przyjętej przez relay, ale niepotwierdzonej wiadomości. */
  resendDelaysMs: number[];
  /** Ponowienia wiadomości, której żaden relay nie przyjął (backoff od tej wartości). */
  failedRetryBaseMs: number;
  failedRetryMaxMs: number;
  /** Minimalny odstęp między "hello" dla tej samej grupy. */
  helloMinIntervalMs: number;
  /** Odstęp między kolejnymi publikacjami w tle (kawałki plików, ponowienia). */
  pacedPublishMs: number;
  /** Co ile sprawdzać skrzynkę nadawczą. */
  pumpIntervalMs: number;
  /** Po jakim czasie porzucamy niedoręczoną wiadomość (okno isFresh = 7 dni). */
  outboxMaxAgeMs: number;
};

export type StoreDeps = {
  db: Db;
  createTransport: (relays: string[]) => NostrTransport;
  /** Nasłuch visibilitychange / online / focus (wyłączany w testach). */
  lifecycleListeners: boolean;
  timing: StoreTiming;
};

export type StoreOverrides = Partial<Omit<StoreDeps, "timing">> & { timing?: Partial<StoreTiming> };

export const DEFAULT_TIMING: StoreTiming = {
  ackDelayMs: 400,
  resendDelaysMs: [6_000, 20_000],
  failedRetryBaseMs: 3_000,
  failedRetryMaxMs: 30_000,
  helloMinIntervalMs: 15_000,
  pacedPublishMs: 120,
  pumpIntervalMs: 2_000,
  outboxMaxAgeMs: 6.5 * 24 * 60 * 60 * 1000,
};

/**
 * Max długość (znaki) plaintextu w jednym pakiecie. Szyfrowanie + base32 +
 * base64 daje ~2.2x, więc 16k znaków → ~36 KB eventu: bezpiecznie poniżej
 * 64 KB, które odrzuca domyślna konfiguracja strfry (większość relayów).
 * Wcześniej każdy plik/głosówka > ~22 KB był po cichu odrzucany.
 */
export const CHUNK_CHARS = 16_000;
const MAX_CHUNKS = 120;

// Limit wielkości seenNonces - isFresh odcina i tak >7 dni, więc parę
// tysięcy wpisów w zupełności pokrywa okno anti-replay.
const SEEN_NONCES_CAP = 5000;

function rememberNonce(runtime: ChatRuntime, nonce: string): void {
  if (runtime.seenNonces.has(nonce)) return;
  runtime.seenNonces.add(nonce);
  if (runtime.seenNonces.size > SEEN_NONCES_CAP) {
    // Set zachowuje kolejność wstawiania - usuwamy najstarszy wpis.
    const oldest = runtime.seenNonces.values().next().value;
    if (oldest !== undefined) runtime.seenNonces.delete(oldest);
  }
}

export type AppState = {
  initialized: boolean;
  initError: string | null;
  chats: Record<string, ChatRuntime>;
  globalRelays: string[];
  transport: NostrTransport | null;
  relayStatus: RelayStatus[];

  init: () => Promise<void>;
  initTransport: () => void;
  setGlobalRelays: (relays: string[]) => Promise<void>;

  loadAllChats: () => Promise<void>;
  openChat: (groupId: string) => Promise<void>;
  closeChat: (groupId: string) => void;

  createGroup: (slugs: string[], relays: string[]) => GenerationResult;
  saveAndJoinGroup: (gen: GenerationResult, mySlug: string) => Promise<string>;
  importShard: (payload: ShardPayload) => Promise<string>;

  sendMessage: (groupId: string, text: string) => Promise<void>;
  retryMessage: (groupId: string, messageId: string) => void;
  setNick: (groupId: string, slug: string, nick: string) => Promise<void>;
  deleteChat: (groupId: string) => Promise<void>;
  /** Wymuś reconnect + "hello" (np. po powrocie aplikacji z tła). */
  wake: () => void;
  /** Zatrzymuje timery / transport (testy, wylogowanie). */
  shutdown: () => void;

  // Media & voice calls
  rtcSessions: Record<string, RtcSession>;
  sendFile: (groupId: string, file: File) => Promise<void>;
  sendVoice: (groupId: string, blob: Blob, duration: number) => Promise<void>;
  startCall: (groupId: string, targetSlug: string) => Promise<void>;
  answerCall: (sessionId: string) => Promise<void>;
  endCall: (sessionId: string) => void;
  toggleMute: (sessionId: string) => void;
};

type ChunkAssembly = {
  n: number;
  ts: number;
  fromSlug: string;
  parts: Map<number, string>;
  loaded: boolean;
};

export function createAppStore(overrides: StoreOverrides = {}) {
  const deps: StoreDeps = {
    db: overrides.db ?? defaultDb,
    createTransport: overrides.createTransport ?? ((relays) => new NostrTransport(relays)),
    lifecycleListeners: overrides.lifecycleListeners ?? typeof window !== "undefined",
    timing: { ...DEFAULT_TIMING, ...(overrides.timing ?? {}) },
  };
  const { db, timing } = deps;

  // ---- stan poza zustandem (nie powoduje re-renderów) ----
  let initPromise: Promise<void> | null = null;
  const topicUnsubs = new Map<string, () => void>();
  const outbox = new Map<string, OutboxEntry>();
  const inflight = new Set<string>();
  const ackQueues = new Map<string, Set<string>>();
  const ackTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const lastHelloAt = new Map<string, number>();
  const assemblies = new Map<string, ChunkAssembly>();
  const pacedQueue: (() => Promise<void>)[] = [];
  let pacedRunning = false;
  let pumpTimer: ReturnType<typeof setInterval> | null = null;
  let helloDebounce: ReturnType<typeof setTimeout> | null = null;
  const cleanups: (() => void)[] = [];
  let shutDown = false;

  return create<AppState>((set, get) => {
    // ================= helpers =================

    function runtimeOf(groupId: string): ChatRuntime | undefined {
      return get().chats[groupId];
    }

    function othersOf(r: ChatRuntime): string[] {
      return r.chat.manifest.participants.map((p) => p.slug).filter((s) => s !== r.chat.mySlug);
    }

    function relayUnion(): string[] {
      const out = new Set<string>();
      const add = (u: string) => {
        if (!isRelayUrlAllowed(u)) return;
        const n = normalizeRelayUrl(u);
        if (n) out.add(n);
      };
      for (const r of Object.values(get().chats)) {
        r.chat.manifest.relays.forEach(add);
        r.chat.extraRelays.forEach(add);
      }
      get().globalRelays.forEach(add);
      return [...out];
    }

    function syncRelays(): void {
      get().transport?.setRelays(relayUnion());
    }

    function buildRuntime(c: StoredChat, messages: StoredMessage[]): ChatRuntime {
      return {
        chat: c,
        identity: identityFromSeed(base32ToBytes(c.mySeedB32)),
        messages,
        // Zasiej seenNonces id'kami już zapisanych wiadomości - ewentualne
        // powtórne dostarczenie z relaya (replay) jest wtedy odrzucane tanio.
        seenNonces: new Set(messages.map((m) => m.id)),
        lastSeen: {},
      };
    }

    function upsertMessage(groupId: string, msg: StoredMessage): void {
      set((s) => {
        const cur = s.chats[groupId];
        if (!cur) return s;
        const idx = cur.messages.findIndex((m) => m.id === msg.id);
        const messages = [...cur.messages];
        if (idx >= 0) messages[idx] = msg;
        else messages.push(msg);
        return { chats: { ...s.chats, [groupId]: { ...cur, messages } } };
      });
    }

    function touchPresence(groupId: string, slug: string): void {
      const r = runtimeOf(groupId);
      if (!r || slug === r.chat.mySlug) return;
      const now = Date.now();
      // nie re-renderujemy częściej niż co 5 s na osobę
      if (now - (r.lastSeen[slug] ?? 0) < 5000) {
        r.lastSeen[slug] = now;
        return;
      }
      set((s) => {
        const cur = s.chats[groupId];
        if (!cur) return s;
        return {
          chats: {
            ...s.chats,
            [groupId]: { ...cur, lastSeen: { ...cur.lastSeen, [slug]: now } },
          },
        };
      });
    }

    function persistEntry(e: OutboxEntry): void {
      if (!outbox.has(e.key)) return;
      db.putOutbox(e).catch(() => undefined);
    }

    function dropEntry(key: string): void {
      outbox.delete(key);
      db.deleteOutbox(key).catch(() => undefined);
    }

    /** Przelicza status wiadomości wychodzącej na podstawie skrzynki nadawczej. */
    function recomputeMessage(groupId: string, messageId: string): void {
      const r = runtimeOf(groupId);
      if (!r) return;
      const msg = r.messages.find((m) => m.id === messageId);
      if (!msg || msg.direction !== "out") return;
      const entries = [...outbox.values()].filter(
        (e) => e.groupId === groupId && e.messageId === messageId,
      );
      const others = othersOf(r);
      const ackedBy = others.filter((s) => !entries.some((e) => e.pending.includes(s)));
      const unpublished = entries.filter((e) => !e.published);
      const failed = unpublished.find((e) => e.lastError);
      let status: MessageStatus;
      if (ackedBy.length === others.length) status = "delivered";
      else if (unpublished.length === 0) status = "sent";
      else if (failed) status = "failed";
      else status = "sending";
      const next: StoredMessage = {
        ...msg,
        status,
        ackedBy,
        error: status === "failed" ? failed?.lastError : undefined,
        progress: msg.progress
          ? { done: msg.progress.total - unpublished.length, total: msg.progress.total }
          : undefined,
      };
      if (
        next.status === msg.status &&
        next.error === msg.error &&
        (next.ackedBy ?? []).join() === (msg.ackedBy ?? []).join() &&
        next.progress?.done === msg.progress?.done
      ) {
        return;
      }
      upsertMessage(groupId, next);
      db.appendMessage(next).catch(() => undefined);
    }

    // ================= publikacja =================

    async function publishPacket(groupId: string, packetJson: string): Promise<void> {
      const t = get().transport;
      if (!t) throw new Error("transport not ready");
      await t.publish(computeTopicId(groupId), packetJson);
    }

    function enqueuePaced(job: () => Promise<void>): void {
      pacedQueue.push(job);
      if (pacedRunning) return;
      pacedRunning = true;
      void (async () => {
        while (pacedQueue.length && !shutDown) {
          const next = pacedQueue.shift()!;
          await next().catch(() => undefined);
          await new Promise((r) => setTimeout(r, timing.pacedPublishMs));
        }
        pacedRunning = false;
      })();
    }

    /** (Ponowna) publikacja wpisu ze skrzynki nadawczej. */
    async function sendEntry(e: OutboxEntry): Promise<void> {
      if (inflight.has(e.key) || !outbox.has(e.key)) return;
      inflight.add(e.key);
      e.attempts++;
      e.lastAttemptAt = Date.now();
      try {
        await publishPacket(e.groupId, e.packetJson);
        e.published = true;
        e.lastError = undefined;
      } catch (err) {
        e.lastError = err instanceof Error ? err.message : String(err);
      } finally {
        inflight.delete(e.key);
      }
      persistEntry(e);
      recomputeMessage(e.groupId, e.messageId);
    }

    function nextAttemptAt(e: OutboxEntry): number | null {
      if (!e.published) {
        const delay = Math.min(
          timing.failedRetryMaxMs,
          timing.failedRetryBaseMs * 2 ** Math.max(0, e.attempts - 1),
        );
        return e.lastAttemptAt + delay;
      }
      // Przyjęte przez relay, ale brak potwierdzenia: kilka ponowień
      // (odbiorca mógł akurat zgubić połączenie), dalej już tylko na "hello".
      const idx = e.attempts - 1;
      if (idx >= timing.resendDelaysMs.length) return null;
      return e.lastAttemptAt + timing.resendDelaysMs[idx];
    }

    function pumpOutbox(): void {
      const t = get().transport;
      const now = Date.now();
      for (const e of [...outbox.values()]) {
        if (now - e.createdAt > timing.outboxMaxAgeMs) {
          // poza oknem isFresh odbiorca i tak by odrzucił
          dropEntry(e.key);
          const r = runtimeOf(e.groupId);
          const msg = r?.messages.find((m) => m.id === e.messageId);
          if (msg && msg.status !== "delivered" && !e.published) {
            const failed = { ...msg, status: "failed" as const, error: "expired" };
            upsertMessage(e.groupId, failed);
            db.appendMessage(failed).catch(() => undefined);
          }
          continue;
        }
        if (inflight.has(e.key)) continue;
        const at = nextAttemptAt(e);
        if (at === null || at > now) continue;
        // Bez żadnego żywego relaya nie ma sensu próbować — spróbujemy
        // natychmiast po reconnect (onSubscribed).
        if (!t || t.connectedCount() === 0) continue;
        enqueuePaced(() => sendEntry(e));
      }
    }

    function resendPendingFor(groupId: string, slug: string | null): void {
      for (const e of outbox.values()) {
        if (e.groupId !== groupId) continue;
        if (slug !== null && !e.pending.includes(slug)) continue;
        enqueuePaced(() => sendEntry(e));
      }
    }

    async function addToOutbox(
      r: ChatRuntime,
      packet: { nonce: string },
      packetJson: string,
      messageId: string,
    ): Promise<OutboxEntry> {
      const groupId = r.chat.groupId;
      const e: OutboxEntry = {
        key: `${groupId}:${packet.nonce}`,
        groupId,
        nonce: packet.nonce,
        messageId,
        packetJson,
        pending: othersOf(r),
        createdAt: Date.now(),
        lastAttemptAt: 0,
        attempts: 0,
        published: false,
      };
      outbox.set(e.key, e);
      await db.putOutbox(e).catch(() => undefined);
      return e;
    }

    // ================= wiadomości sterujące =================

    function controlText(r: ChatRuntime, type: SignalPayload["type"], payload: unknown): string {
      // Kolejność kluczy ma znaczenie: isSignalMessage sprawdza prefiks.
      const msg: SignalPayload = { _q: "signal", sid: "", from: r.chat.mySlug, to: "*", type, payload };
      return JSON.stringify(msg);
    }

    /** Szyfruje i publikuje wiadomość, która NIE trafia do historii. */
    async function sendEphemeral(groupId: string, plaintext: string): Promise<void> {
      const r = runtimeOf(groupId);
      if (!r) throw new Error("chat not open");
      const packet = encryptMessage({
        manifest: r.chat.manifest,
        groupId,
        senderSlug: r.chat.mySlug,
        senderId: r.identity,
        plaintext,
      });
      rememberNonce(r, packet.nonce);
      await publishPacket(groupId, JSON.stringify(packet));
    }

    function queueAck(groupId: string, nonce: string): void {
      let q = ackQueues.get(groupId);
      if (!q) {
        q = new Set();
        ackQueues.set(groupId, q);
      }
      q.add(nonce);
      if (ackTimers.has(groupId)) return;
      ackTimers.set(
        groupId,
        setTimeout(() => {
          ackTimers.delete(groupId);
          const ids = [...(ackQueues.get(groupId) ?? [])];
          ackQueues.delete(groupId);
          const r = runtimeOf(groupId);
          if (!r || ids.length === 0) return;
          for (let i = 0; i < ids.length; i += 100) {
            const batch = ids.slice(i, i + 100);
            sendEphemeral(groupId, controlText(r, "ack", { ids: batch })).catch(() => {
              // Ack zginął — nadawca i tak ponowi, a my potwierdzimy duplikat.
            });
          }
        }, timing.ackDelayMs),
      );
    }

    function handleAck(groupId: string, fromSlug: string, payload: unknown): void {
      const ids = (payload as { ids?: unknown })?.ids;
      if (!Array.isArray(ids)) return;
      const touched = new Set<string>();
      for (const id of ids.slice(0, 500)) {
        if (typeof id !== "string") continue;
        const e = outbox.get(`${groupId}:${id}`);
        if (!e || !e.pending.includes(fromSlug)) continue;
        e.pending = e.pending.filter((s) => s !== fromSlug);
        // Skoro odbiorca ma pakiet, to któryś relay go przyjął.
        e.published = true;
        e.lastError = undefined;
        if (e.pending.length === 0) dropEntry(e.key);
        else persistEntry(e);
        touched.add(e.messageId);
      }
      for (const mid of touched) recomputeMessage(groupId, mid);
    }

    function sendHello(groupId: string, reply: boolean, force = false): void {
      const r = runtimeOf(groupId);
      if (!r) return;
      const now = Date.now();
      const minGap = reply ? 3000 : timing.helloMinIntervalMs;
      if (!force && now - (lastHelloAt.get(groupId) ?? 0) < minGap) return;
      lastHelloAt.set(groupId, now);
      sendEphemeral(groupId, controlText(r, "hello", { reply })).catch(() => {
        lastHelloAt.delete(groupId);
      });
    }

    function helloAll(): void {
      for (const gid of Object.keys(get().chats)) sendHello(gid, false);
    }

    function handleHello(groupId: string, fromSlug: string, payload: unknown): void {
      // Uczestnik wrócił online: dosyłamy wszystko, czego jeszcze nie
      // potwierdził, i (jeśli to nie była odpowiedź) odpowiadamy własnym
      // hello — żeby on dosłał nam swoje zaległości.
      resendPendingFor(groupId, fromSlug);
      const reply = (payload as { reply?: unknown })?.reply === true;
      if (!reply) sendHello(groupId, true);
    }

    async function handleChunk(
      groupId: string,
      fromSlug: string,
      payload: unknown,
    ): Promise<void> {
      const p = payload as Record<string, unknown> | null;
      if (!p || typeof p !== "object") return;
      const { id, i, n, ts, d } = p;
      if (typeof id !== "string" || !/^[0-9a-f]{8,64}$/.test(id)) return;
      if (!Number.isSafeInteger(i) || !Number.isSafeInteger(n) || !Number.isSafeInteger(ts)) return;
      const ni = i as number;
      const nn = n as number;
      if (nn < 1 || nn > MAX_CHUNKS || ni < 0 || ni >= nn) return;
      if (typeof d !== "string" || d.length > CHUNK_CHARS) return;
      const r = runtimeOf(groupId);
      if (!r) return;
      // Kawałki są przypisane do nadawcy — inny członek nie może "dokleić"
      // swoich kawałków do cudzego pliku.
      const msgId = `${fromSlug}-${id}`;
      if (r.messages.some((m) => m.id === msgId)) return; // już złożone

      const key = `${groupId}:${msgId}`;
      let a = assemblies.get(key);
      if (!a) {
        a = { n: nn, ts: ts as number, fromSlug, parts: new Map(), loaded: false };
        assemblies.set(key, a);
      }
      if (a.n !== nn) return;
      a.parts.set(ni, d);
      await db
        .putChunk({ groupId, cid: msgId, i: ni, n: nn, d, fromSlug, ts: ts as number })
        .catch(() => undefined);
      if (!a.loaded) {
        // po przeładowaniu strony część kawałków może już leżeć w IDB
        a.loaded = true;
        const stored = await db.listChunks(groupId, msgId).catch(() => []);
        for (const c of stored) if (c.n === a.n) a.parts.set(c.i, c.d);
      }
      if (a.parts.size < a.n) return;
      assemblies.delete(key);
      let text = "";
      for (let k = 0; k < a.n; k++) text += a.parts.get(k) ?? "";
      const cur = runtimeOf(groupId);
      if (!cur || cur.messages.some((m) => m.id === msgId)) return;
      const stored: StoredMessage = {
        id: msgId,
        groupId,
        fromSlug,
        text,
        ts: a.ts,
        direction: fromSlug === cur.chat.mySlug ? "out" : "in",
        status: fromSlug === cur.chat.mySlug ? "sent" : undefined,
      };
      cur.seenNonces.add(msgId);
      await db.appendMessage(stored).catch(() => undefined);
      upsertMessage(groupId, stored);
      db.deleteChunks(groupId, msgId).catch(() => undefined);
    }

    // ================= odbiór =================

    async function handleIncoming(groupId: string, packetJson: string): Promise<void> {
      const r = runtimeOf(groupId);
      if (!r) return;
      let packet: unknown;
      try {
        packet = JSON.parse(packetJson);
      } catch {
        return;
      }
      let dec;
      try {
        // Weryfikacja podpisu i pełna walidacja PRZED deduplikacją. Wcześniej
        // nonce był zapamiętywany przed sprawdzeniem podpisu, więc ktokolwiek
        // znający temat (relay!) mógł wysłać śmieć z cudzym nonce i
        // "zablokować" prawdziwą wiadomość przychodzącą innym relayem.
        dec = decryptMessage({
          manifest: r.chat.manifest,
          groupId,
          mySlug: r.chat.mySlug,
          myId: r.identity,
          packet: packet as never,
        });
      } catch {
        return; // invalid packet — drop
      }
      if (!isFresh(dec.ts)) return;
      const me = r.chat.mySlug;
      const fromMe = dec.fromSlug === me;
      touchPresence(groupId, dec.fromSlug);
      const seen = r.seenNonces.has(dec.nonce);

      if (isSignalMessage(dec.plaintext)) {
        const sig = parseStructured(dec.plaintext);
        if (!sig || !isSignal(sig)) return;
        // `from` w treści musi zgadzać się z podpisanym nadawcą — inaczej
        // członek grupy mógłby podszyć się pod kogoś w sygnalizacji połączeń.
        if (sig.from !== dec.fromSlug) return;
        if (isControl(sig)) {
          if (sig.type === "chunk") {
            if (seen) {
              if (!fromMe) queueAck(groupId, dec.nonce);
              return;
            }
            rememberNonce(r, dec.nonce);
            if (!fromMe) queueAck(groupId, dec.nonce);
            await handleChunk(groupId, dec.fromSlug, sig.payload);
            return;
          }
          if (seen || fromMe) return;
          rememberNonce(r, dec.nonce);
          if (sig.type === "ack") handleAck(groupId, dec.fromSlug, sig.payload);
          else if (sig.type === "hello") handleHello(groupId, dec.fromSlug, sig.payload);
          return;
        }
        if (seen) return;
        rememberNonce(r, dec.nonce);
        handleSignal(groupId, sig, dec.fromSlug, dec.ts);
        return;
      }

      if (seen) {
        // Duplikat (np. ponowienie, bo nasz ack zginął) — potwierdź jeszcze raz.
        if (!fromMe) queueAck(groupId, dec.nonce);
        return;
      }
      rememberNonce(r, dec.nonce);
      const stored: StoredMessage = {
        id: dec.nonce,
        groupId,
        fromSlug: dec.fromSlug,
        text: dec.plaintext,
        ts: dec.ts,
        direction: fromMe ? "out" : "in",
        status: fromMe ? "sent" : undefined,
      };
      if (!fromMe) queueAck(groupId, dec.nonce);
      await db.appendMessage(stored).catch(() => undefined);
      set((s) => {
        const cur = s.chats[groupId];
        if (!cur) return s;
        if (cur.messages.some((m) => m.id === stored.id)) return s;
        return {
          chats: { ...s.chats, [groupId]: { ...cur, messages: [...cur.messages, stored] } },
        };
      });
    }

    function subscribeChat(groupId: string): void {
      if (topicUnsubs.has(groupId)) return;
      const t = get().transport;
      if (!t) return;
      const unsub = t.subscribe(computeTopicId(groupId), (env) => {
        void handleIncoming(groupId, env.packetJson);
      });
      topicUnsubs.set(groupId, unsub);
    }

    // ================= WebRTC signaling =================

    function sendSignal(groupId: string, msg: SignalPayload): void {
      sendEphemeral(groupId, JSON.stringify(msg)).catch(() => undefined);
    }

    function handleSignal(groupId: string, sig: SignalPayload, fromSlug: string, ts: number): void {
      const mySlug = get().chats[groupId]?.chat.mySlug;
      if (!mySlug || sig.to !== mySlug) return;
      const session = get().rtcSessions[sig.sid];
      // answer/ice/hangup może wysłać WYŁĄCZNIE druga strona tej rozmowy
      if (sig.type !== "call" && (!session || session.peerSlug !== fromSlug)) return;

      switch (sig.type) {
        case "call": {
          if (session) return; // nie nadpisujemy istniejącej sesji
          // Sygnały nie są zapisywane, więc po przeładowaniu relay mógłby
          // odtworzyć stare zaproszenie (do 7 dni) → "dzwoniący duch".
          if (Math.abs(Date.now() - ts) > 60_000) return;
          const s: RtcSession = {
            id: sig.sid,
            groupId,
            peerSlug: fromSlug,
            direction: "in",
            state: "ringing",
            pc: null,
            localStream: null,
            remoteStream: null,
            muted: false,
            offer: sig.payload as RTCSessionDescriptionInit,
          };
          set((st) => ({ rtcSessions: { ...st.rtcSessions, [sig.sid]: s } }));
          break;
        }
        case "answer-sdp": {
          if (!session?.pc) return;
          session.pc.acceptAnswer(sig.payload as RTCSessionDescriptionInit).catch(() => undefined);
          set((st) => ({
            rtcSessions: {
              ...st.rtcSessions,
              [sig.sid]: { ...st.rtcSessions[sig.sid], state: "connecting" as const },
            },
          }));
          break;
        }
        case "ice": {
          if (!session?.pc) return;
          session.pc.addIceCandidate(sig.payload as RTCIceCandidateInit);
          break;
        }
        case "hangup": {
          if (!session) return;
          session.pc?.close();
          session.localStream?.getTracks().forEach((t) => t.stop());
          set((st) => ({
            rtcSessions: {
              ...st.rtcSessions,
              [sig.sid]: { ...st.rtcSessions[sig.sid], state: "ended" as const, pc: null },
            },
          }));
          setTimeout(() => {
            set((st) => {
              const next = { ...st.rtcSessions };
              delete next[sig.sid];
              return { rtcSessions: next };
            });
          }, 2000);
          break;
        }
      }
    }

    function makePeer(groupId: string, sid: string, peerSlug: string, mySlug: string) {
      const sendSig = (type: SignalPayload["type"], payload: unknown) =>
        sendSignal(groupId, { _q: "signal", sid, from: mySlug, to: peerSlug, type, payload });
      const pc = new PeerConnection({
        onIceCandidate: (c) => sendSig("ice", c.toJSON()),
        onTrack: (_track, stream) => {
          set((s) => ({
            rtcSessions: {
              ...s.rtcSessions,
              [sid]: { ...s.rtcSessions[sid], remoteStream: stream, state: "connected" as const },
            },
          }));
        },
        onStateChange: (state) => {
          if (state === "disconnected" || state === "failed") get().endCall(sid);
        },
      });
      return { pc, sendSig };
    }

    // ================= lifecycle =================

    function wake(): void {
      const t = get().transport;
      if (!t) return;
      t.reconnectNow();
      helloAll();
      pumpOutbox();
    }

    function installLifecycle(): void {
      if (!deps.lifecycleListeners || typeof window === "undefined") return;
      // Telefon uśpiony / karta w tle → WebSockety padają po cichu. Po
      // powrocie natychmiast łączymy się ponownie i prosimy pozostałych o
      // dosłanie tego, co przegapiliśmy.
      const onVisible = () => {
        if (document.visibilityState === "visible") wake();
      };
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("online", wake);
      window.addEventListener("focus", wake);
      window.addEventListener("pageshow", wake);
      cleanups.push(() => {
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("online", wake);
        window.removeEventListener("focus", wake);
        window.removeEventListener("pageshow", wake);
      });
    }

    // ================= public API =================

    return {
      initialized: false,
      initError: null,
      chats: {},
      globalRelays: DEFAULT_RELAYS,
      transport: null,
      relayStatus: [],
      rtcSessions: {},

      init() {
        if (!initPromise) {
          initPromise = (async () => {
            try {
              const settings = await db.getSettings().catch(() => undefined);
              const relays = settings?.globalRelays?.length ? settings.globalRelays : DEFAULT_RELAYS;
              set({ globalRelays: relays });
              await get().loadAllChats();
              for (const e of await db.listOutbox().catch(() => [])) {
                if (get().chats[e.groupId]) outbox.set(e.key, e);
                else db.deleteOutbox(e.key).catch(() => undefined);
              }
              get().initTransport();
              for (const gid of Object.keys(get().chats)) subscribeChat(gid);
              installLifecycle();
              pumpTimer = setInterval(pumpOutbox, timing.pumpIntervalMs);
              db.pruneOldNonces().catch(() => undefined);
              set({ initialized: true, initError: null });
            } catch (err) {
              set({ initError: err instanceof Error ? err.message : String(err) });
              initPromise = null;
              throw err;
            }
          })();
        }
        return initPromise;
      },

      initTransport() {
        const old = get().transport;
        if (old) old.close();
        topicUnsubs.clear();
        const t = deps.createTransport(relayUnion());
        t.onStatusChange((s) => set({ relayStatus: s }));
        t.onSubscribed(() => {
          // Relay potwierdził subskrypcję (pierwszy raz albo po reconnect):
          // od teraz słyszymy grupę, więc to dobry moment na "hello" i na
          // dosłanie wszystkiego, co czekało w skrzynce nadawczej.
          if (helloDebounce) clearTimeout(helloDebounce);
          helloDebounce = setTimeout(() => {
            helloDebounce = null;
            helloAll();
            for (const e of outbox.values()) {
              if (!e.published) enqueuePaced(() => sendEntry(e));
            }
          }, 300);
        });
        set({ transport: t, relayStatus: t.getStatus() });
        for (const gid of Object.keys(get().chats)) subscribeChat(gid);
      },

      async setGlobalRelays(relays: string[]) {
        const clean = Array.from(
          new Set(
            relays
              .filter(isRelayUrlAllowed)
              .map((u) => normalizeRelayUrl(u))
              .filter((u): u is string => !!u),
          ),
        );
        await db.saveSettings({ globalRelays: clean });
        set({ globalRelays: clean });
        syncRelays();
      },

      async loadAllChats() {
        const stored = await db.listChats();
        const runtime: Record<string, ChatRuntime> = {};
        for (const c of stored) {
          // Jeden uszkodzony wpis nie może zablokować startu całej aplikacji.
          try {
            const messages = await db.listMessages(c.groupId, 500);
            runtime[c.groupId] = buildRuntime(c, messages);
          } catch (err) {
            console.error("skipping corrupted chat", c?.groupId, err);
          }
        }
        // Zachowujemy runtime'y już otwartych czatów (ich seenNonces itp.).
        set((s) => {
          const next: Record<string, ChatRuntime> = { ...runtime };
          for (const [gid, r] of Object.entries(s.chats)) if (next[gid]) next[gid] = r;
          return { chats: next };
        });
      },

      async openChat(groupId: string) {
        await get().init();
        if (!get().chats[groupId]) {
          const stored = await db.loadChat(groupId);
          if (!stored) throw new Error("chat not found");
          const messages = await db.listMessages(groupId, 500);
          const r = buildRuntime(stored, messages);
          set((s) => (s.chats[groupId] ? s : { chats: { ...s.chats, [groupId]: r } }));
          syncRelays();
        }
        subscribeChat(groupId);
      },

      closeChat() {
        // Celowo nic nie robimy: wszystkie czaty są subskrybowane w tle,
        // bo wiadomości ephemeral nie czekają na nikogo — zamknięta
        // subskrypcja = zgubione wiadomości.
      },

      createGroup(slugs: string[], relays: string[]): GenerationResult {
        const identities = slugs.map(() => generateIdentity());
        const manifest = buildManifest({ slugs, identities, relays });
        const groupId = computeGroupId(manifest);
        const shards: ShardPayload[] = slugs.map((slug, i) => ({
          v: 1,
          kind: "quantum-shard",
          mySlug: slug,
          mySeed: exportSeed(identities[i]),
          manifest,
        }));
        return { manifest, groupId, identities, shards };
      },

      async saveAndJoinGroup(gen: GenerationResult, mySlug: string) {
        const myShard = gen.shards.find((s) => s.mySlug === mySlug);
        if (!myShard) throw new Error("shard not found");
        return get().importShard(myShard);
      },

      async importShard(payload: ShardPayload) {
        // Pełna walidacja: seed musi wyprowadzać klucze z manifestu itd.
        validateShard(payload);
        await get().init();
        const groupId = computeGroupId(payload.manifest);
        const existing = get().chats[groupId]?.chat ?? (await db.loadChat(groupId));
        if (existing) {
          if (existing.mySeedB32 === payload.mySeed && existing.mySlug === payload.mySlug) {
            await get().openChat(groupId);
            return groupId; // ten sam skrawek drugi raz — nic do roboty
          }
          throw new Error(
            `ta grupa jest już na tym urządzeniu jako @${existing.mySlug}. ` +
              "żeby zaimportować inny skrawek, najpierw usuń ten czat.",
          );
        }
        const stored: StoredChat = {
          groupId,
          manifest: payload.manifest,
          mySlug: payload.mySlug,
          mySeedB32: payload.mySeed,
          nicks: {},
          extraRelays: [],
          createdAt: Date.now(),
          lastSeenTs: 0,
        };
        await db.saveChat(stored);
        const r = buildRuntime(stored, []);
        set((s) => ({ chats: { ...s.chats, [groupId]: r } }));
        syncRelays();
        subscribeChat(groupId);
        return groupId;
      },

      async sendMessage(groupId: string, text: string) {
        await get().init();
        const r = get().chats[groupId];
        if (!r) throw new Error("chat not open");

        if (text.length > CHUNK_CHARS) {
          await sendChunked(r, text);
          return;
        }

        const packet = encryptMessage({
          manifest: r.chat.manifest,
          groupId,
          senderSlug: r.chat.mySlug,
          senderId: r.identity,
          plaintext: text,
        });
        // Zaznaczamy nonce jako widziany ZANIM opublikujemy - echo z relaya
        // (np. z innej karty z tą samą tożsamością) nie dubluje wiadomości.
        rememberNonce(r, packet.nonce);

        // Wiadomość pojawia się w UI od razu (status "wysyłanie"), a jej
        // zaszyfrowany pakiet ląduje w skrzynce nadawczej — jeśli publikacja
        // się nie uda albo odbiorca jest offline, zostanie ponowiona.
        const stored: StoredMessage = {
          id: packet.nonce,
          groupId,
          fromSlug: r.chat.mySlug,
          text,
          ts: packet.ts,
          direction: "out",
          status: "sending",
          ackedBy: [],
        };
        await db.appendMessage(stored);
        upsertMessage(groupId, stored);
        const entry = await addToOutbox(r, packet, JSON.stringify(packet), packet.nonce);
        await sendEntry(entry);
      },

      retryMessage(groupId: string, messageId: string) {
        for (const e of outbox.values()) {
          if (e.groupId === groupId && e.messageId === messageId) {
            enqueuePaced(() => sendEntry(e));
          }
        }
        get().transport?.reconnectNow();
      },

      async setNick(groupId: string, slug: string, nick: string) {
        const r = get().chats[groupId];
        if (!r) return;
        const updated: StoredChat = {
          ...r.chat,
          nicks: { ...r.chat.nicks, [slug]: nick },
        };
        await db.saveChat(updated);
        set((s) => ({
          chats: { ...s.chats, [groupId]: { ...s.chats[groupId], chat: updated } },
        }));
      },

      async deleteChat(groupId: string) {
        topicUnsubs.get(groupId)?.();
        topicUnsubs.delete(groupId);
        for (const [k, e] of outbox) if (e.groupId === groupId) outbox.delete(k);
        await db.deleteChat(groupId);
        set((s) => {
          const next = { ...s.chats };
          delete next[groupId];
          return { chats: next };
        });
        syncRelays();
      },

      wake,

      shutdown() {
        shutDown = true;
        if (pumpTimer) clearInterval(pumpTimer);
        if (helloDebounce) clearTimeout(helloDebounce);
        for (const t of ackTimers.values()) clearTimeout(t);
        ackTimers.clear();
        cleanups.splice(0).forEach((fn) => fn());
        get().transport?.close();
      },

      // ---- Media & voice calls ----

      async sendFile(groupId: string, file: File) {
        const data = await fileToBase64(file);
        const payload = JSON.stringify({
          _q: "file",
          id: randomId(),
          name: file.name,
          mime: file.type || "application/octet-stream",
          size: file.size,
          data,
        });
        await get().sendMessage(groupId, payload);
      },

      async sendVoice(groupId: string, blob: Blob, duration: number) {
        const data = await fileToBase64(blob);
        const payload = JSON.stringify({
          _q: "voice",
          id: randomId(),
          dur: Math.round(duration * 10) / 10,
          mime: blob.type || "audio/webm",
          data,
        });
        await get().sendMessage(groupId, payload);
      },

      async startCall(groupId: string, targetSlug: string) {
        const r = get().chats[groupId];
        if (!r) throw new Error("chat not open");
        const sid = randomId();
        const localStream = await getMicStream();
        const { pc, sendSig } = makePeer(groupId, sid, targetSlug, r.chat.mySlug);
        localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
        const offer = await pc.createOffer();
        const session: RtcSession = {
          id: sid,
          groupId,
          peerSlug: targetSlug,
          direction: "out",
          state: "ringing",
          pc,
          localStream,
          remoteStream: null,
          muted: false,
        };
        set((s) => ({ rtcSessions: { ...s.rtcSessions, [sid]: session } }));
        sendSig("call", offer);
      },

      async answerCall(sessionId: string) {
        const session = get().rtcSessions[sessionId];
        if (!session || session.state !== "ringing" || !session.offer) return;
        const r = get().chats[session.groupId];
        if (!r) return;
        const localStream = await getMicStream();
        const { pc, sendSig } = makePeer(session.groupId, sessionId, session.peerSlug, r.chat.mySlug);
        localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
        const answer = await pc.acceptOffer(session.offer);
        set((s) => ({
          rtcSessions: {
            ...s.rtcSessions,
            [sessionId]: { ...s.rtcSessions[sessionId], state: "connecting" as const, pc, localStream },
          },
        }));
        sendSig("answer-sdp", answer);
      },

      endCall(sessionId: string) {
        const session = get().rtcSessions[sessionId];
        if (!session) return;
        const r = get().chats[session.groupId];
        if (r && session.state !== "ended") {
          sendSignal(session.groupId, {
            _q: "signal",
            sid: sessionId,
            from: r.chat.mySlug,
            to: session.peerSlug,
            type: "hangup",
            payload: null,
          });
        }
        session.pc?.close();
        session.localStream?.getTracks().forEach((t) => t.stop());
        set((s) => ({
          rtcSessions: {
            ...s.rtcSessions,
            [sessionId]: { ...s.rtcSessions[sessionId], state: "ended" as const, pc: null },
          },
        }));
        setTimeout(() => {
          set((s) => {
            const next = { ...s.rtcSessions };
            delete next[sessionId];
            return { rtcSessions: next };
          });
        }, 2000);
      },

      toggleMute(sessionId: string) {
        const session = get().rtcSessions[sessionId];
        if (!session?.localStream) return;
        const muted = !session.muted;
        session.localStream.getAudioTracks().forEach((t) => {
          t.enabled = !muted;
        });
        set((s) => ({
          rtcSessions: {
            ...s.rtcSessions,
            [sessionId]: { ...s.rtcSessions[sessionId], muted },
          },
        }));
      },
    };

    // ================= duże wiadomości =================

    async function sendChunked(r: ChatRuntime, text: string): Promise<void> {
      const groupId = r.chat.groupId;
      const n = Math.ceil(text.length / CHUNK_CHARS);
      if (n > MAX_CHUNKS) throw new Error("wiadomość jest za duża");
      const cid = randomId();
      const ts = Date.now();
      const msgId = `${r.chat.mySlug}-${cid}`;
      const stored: StoredMessage = {
        id: msgId,
        groupId,
        fromSlug: r.chat.mySlug,
        text,
        ts,
        direction: "out",
        status: "sending",
        ackedBy: [],
        progress: { done: 0, total: n },
      };
      rememberNonce(r, msgId);
      await db.appendMessage(stored);
      upsertMessage(groupId, stored);
      // Najpierw WSZYSTKIE kawałki do skrzynki nadawczej, dopiero potem
      // wysyłka — inaczej status/progres liczyłby się z niepełnej listy.
      const entries: OutboxEntry[] = [];
      for (let i = 0; i < n; i++) {
        const d = text.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS);
        const plaintext = controlText(r, "chunk", { id: cid, i, n, ts, d });
        const packet = encryptMessage({
          manifest: r.chat.manifest,
          groupId,
          senderSlug: r.chat.mySlug,
          senderId: r.identity,
          plaintext,
        });
        rememberNonce(r, packet.nonce);
        entries.push(await addToOutbox(r, packet, JSON.stringify(packet), msgId));
      }
      for (const e of entries) enqueuePaced(() => sendEntry(e));
    }
  });
}

export const useAppStore = createAppStore();
