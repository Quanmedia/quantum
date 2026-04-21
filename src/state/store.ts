import { create } from "zustand";
import { identityFromSeed, exportSeed, type Identity } from "@/crypto/keys";
import { generateIdentity } from "@/crypto/keys";
import {
  buildManifest,
  computeGroupId,
  computeTopicId,
  type GroupManifest,
} from "@/crypto/manifest";
import {
  decryptMessage,
  encryptMessage,
  isFresh,
  type EncryptedPacket,
} from "@/crypto/envelope";
import { base32ToBytes } from "@/crypto/encoding";
import { NostrTransport } from "@/transport/nostr";
import { DEFAULT_RELAYS } from "@/transport/relays";
import { isPresenceMessage, isSignalMessage } from "@/media/parse";
import {
  fileToBase64,
  randomId,
  type PresencePayload,
  type SignalPayload,
} from "@/media/types";
import { PeerConnection, getMicStream } from "@/transport/webrtc";
import {
  appendMessage,
  getSettings,
  listChats,
  listMessages,
  loadChat,
  pruneOldNonces,
  saveChat,
  saveSettings,
  deleteChat as dbDeleteChat,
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

type ChatRuntime = {
  chat: StoredChat;
  identity: Identity;
  messages: StoredMessage[];
  // Per-karta dedup obejrzanych nonce. Scoped na tab (in-memory), a nie
  // na IndexedDB - inaczej kiedy ta sama tożsamość jest otwarta w kilku
  // kartach, jedna karta wygrywa atomowy insert w IDB i sąsiednie karty
  // nigdy nie aktualizują swojego Zustand state.
  seenNonces: Set<string>;
  // Ostatnio widziane timestampy per slug (in-memory, per-tab). UI wylicza
  // z tego "online/offline" porównując z Date.now() - ONLINE_THRESHOLD_MS.
  presence: Record<string, number>;
  unsubscribe?: () => void;
  presenceTimer?: ReturnType<typeof setInterval>;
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

// Limit wielkości seenNonces - isFresh odcina i tak >7 dni, więc parę
// tysięcy wpisów w zupełności pokrywa okno anti-replay.
const SEEN_NONCES_CAP = 5000;

// Heartbeat wysyłany co tyle ms przez otwarty czat.
const PRESENCE_HEARTBEAT_MS = 25_000;
// Peer jest uznawany za online jeżeli widzieliśmy od niego cokolwiek
// (heartbeat lub wiadomość) w ciągu ostatnich tylu ms.
export const PRESENCE_ONLINE_THRESHOLD_MS = 60_000;

function rememberNonce(runtime: ChatRuntime, nonce: string): void {
  if (runtime.seenNonces.has(nonce)) return;
  runtime.seenNonces.add(nonce);
  if (runtime.seenNonces.size > SEEN_NONCES_CAP) {
    // Set zachowuje kolejność wstawiania - usuwamy najstarszy wpis.
    const oldest = runtime.seenNonces.values().next().value;
    if (oldest !== undefined) runtime.seenNonces.delete(oldest);
  }
}

// Aktualizuje timestamp obecności dla peera i wpycha nowy obiekt presence
// do Zustand, żeby UI się re-renderował. Wołane zarówno z heartbeatów
// presence jak i ze zwykłych wiadomości / signali.
function bumpPresence(
  setState: (fn: (s: AppState) => Partial<AppState> | AppState) => void,
  groupId: string,
  slug: string,
  ts: number,
): void {
  setState((s) => {
    const cur = s.chats[groupId];
    if (!cur) return s;
    const prev = cur.presence[slug] || 0;
    if (prev >= ts) return s;
    return {
      chats: {
        ...s.chats,
        [groupId]: { ...cur, presence: { ...cur.presence, [slug]: ts } },
      },
    };
  });
}

type AppState = {
  initialized: boolean;
  chats: Record<string, ChatRuntime>;
  globalRelays: string[];
  transport: NostrTransport | null;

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
  setNick: (groupId: string, slug: string, nick: string) => Promise<void>;
  deleteChat: (groupId: string) => Promise<void>;

  // Media & voice calls
  rtcSessions: Record<string, RtcSession>;
  sendFile: (groupId: string, file: File) => Promise<void>;
  sendVoice: (groupId: string, blob: Blob, duration: number) => Promise<void>;
  startCall: (groupId: string, targetSlug: string) => Promise<void>;
  answerCall: (sessionId: string) => Promise<void>;
  endCall: (sessionId: string) => void;
  toggleMute: (sessionId: string) => void;
};

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  chats: {},
  globalRelays: DEFAULT_RELAYS,
  transport: null,
  rtcSessions: {},

  async init() {
    if (get().initialized) return;
    const settings = await getSettings();
    const relays = settings?.globalRelays?.length ? settings.globalRelays : DEFAULT_RELAYS;
    set({ globalRelays: relays });
    get().initTransport();
    await get().loadAllChats();
    pruneOldNonces().catch(() => undefined);
    set({ initialized: true });
  },

  initTransport() {
    const t = get().transport;
    if (t) t.close();
    set({ transport: new NostrTransport(get().globalRelays) });
  },

  async setGlobalRelays(relays: string[]) {
    await saveSettings({ globalRelays: relays });
    set({ globalRelays: relays });
    get().initTransport();
    // re-subscribe wszystkie otwarte czaty
    const open = Object.values(get().chats);
    for (const c of open) {
      c.unsubscribe?.();
      if (c.presenceTimer) clearInterval(c.presenceTimer);
      await get().openChat(c.chat.groupId);
    }
  },

  async loadAllChats() {
    const stored = await listChats();
    const runtime: Record<string, ChatRuntime> = {};
    for (const c of stored) {
      const id = identityFromSeed(base32ToBytes(c.mySeedB32));
      const messages = await listMessages(c.groupId, 500);
      runtime[c.groupId] = {
        chat: c,
        identity: id,
        messages,
        // Zasiej seenNonces id'kami już zapisanych wiadomości - ewentualne
        // powtórne dostarczenie z relaya (replay) jest wtedy odrzucane tanio,
        // bez czekania na dedup w cur.messages.find.
        seenNonces: new Set(messages.map((m) => m.id)),
        presence: {},
      };
    }
    set({ chats: runtime });
  },

  async openChat(groupId: string) {
    const existing = get().chats[groupId];
    if (existing?.unsubscribe) return; // już subskrybowany

    let runtime = existing;
    if (!runtime) {
      const stored = await loadChat(groupId);
      if (!stored) throw new Error("chat not found");
      const id = identityFromSeed(base32ToBytes(stored.mySeedB32));
      const messages = await listMessages(groupId, 500);
      runtime = {
        chat: stored,
        identity: id,
        messages,
        seenNonces: new Set(messages.map((m) => m.id)),
        presence: {},
      };
    }

    const transport = get().transport!;
    const allRelays = Array.from(
      new Set([...runtime.chat.manifest.relays, ...runtime.chat.extraRelays, ...get().globalRelays]),
    );
    transport.setRelays(allRelays);

    const topic = computeTopicId(groupId);
    const unsubscribe = transport.subscribe(topic, async (env) => {
      try {
        const packet = JSON.parse(env.packetJson) as EncryptedPacket;
        if (!isFresh(packet.ts)) return;
        // Dedup per-karta (in-memory). Shared IndexedDB byłoby tu wrogiem:
        // gdy ten sam slot jest otwarty w dwóch kartach, obie odbierają echo
        // z relaya i obie muszą je niezależnie przetworzyć do własnego
        // Zustand state.
        if (runtime!.seenNonces.has(packet.nonce)) return;
        rememberNonce(runtime!, packet.nonce);
        const decrypted = decryptMessage({
          manifest: runtime!.chat.manifest,
          groupId,
          mySlug: runtime!.chat.mySlug,
          myId: runtime!.identity,
          packet,
        });
        // Każda świeża odszyfrowana ramka to dowód obecności nadawcy.
        bumpPresence(set, groupId, decrypted.fromSlug, decrypted.ts);
        // Heartbeat presence — nic więcej do zrobienia, nie zapisujemy.
        if (isPresenceMessage(decrypted.plaintext)) {
          return;
        }
        // Signaling messages (voice calls) — handle separately, not shown in chat
        if (isSignalMessage(decrypted.plaintext)) {
          try {
            const sig = JSON.parse(decrypted.plaintext) as SignalPayload;
            handleSignal(groupId, sig);
          } catch { /* malformed signal */ }
          return;
        }
        const stored: StoredMessage = {
          id: decrypted.nonce,
          groupId,
          fromSlug: decrypted.fromSlug,
          text: decrypted.plaintext,
          ts: decrypted.ts,
          direction: decrypted.fromSlug === runtime!.chat.mySlug ? "out" : "in",
        };
        await appendMessage(stored);
        set((s) => {
          const cur = s.chats[groupId];
          if (!cur) return s;
          // unikamy duplikatów
          if (cur.messages.find((m) => m.id === stored.id)) return s;
          return {
            chats: {
              ...s.chats,
              [groupId]: { ...cur, messages: [...cur.messages, stored] },
            },
          };
        });
      } catch {
        /* invalid packet — drop */
      }
    });

    runtime.unsubscribe = unsubscribe;

    // Presence heartbeat — startujemy po subskrypcji. Robimy jeden ping
    // od razu, żeby inne karty/peer-y zobaczyły nas bez czekania na tick.
    const doPing = () => {
      const r = get().chats[groupId];
      if (!r) return;
      const payload: PresencePayload = { _q: "presence", from: r.chat.mySlug };
      const packet = encryptMessage({
        manifest: r.chat.manifest,
        groupId,
        senderSlug: r.chat.mySlug,
        senderId: r.identity,
        plaintext: JSON.stringify(payload),
      });
      rememberNonce(r, packet.nonce);
      get().transport?.publish(topic, JSON.stringify(packet)).catch(() => undefined);
      // Od razu aktualizujemy własny slug, żeby UI nie migał przed pierwszym echem.
      bumpPresence(set, groupId, r.chat.mySlug, packet.ts);
    };
    doPing();
    runtime.presenceTimer = setInterval(doPing, PRESENCE_HEARTBEAT_MS);

    set((s) => ({ chats: { ...s.chats, [groupId]: runtime! } }));
  },

  closeChat(groupId: string) {
    const r = get().chats[groupId];
    if (!r) return;
    r.unsubscribe?.();
    if (r.presenceTimer) clearInterval(r.presenceTimer);
    set((s) => {
      const next = { ...s.chats };
      next[groupId] = { ...r, unsubscribe: undefined, presenceTimer: undefined };
      return { chats: next };
    });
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
    const idx = gen.manifest.participants.findIndex((p) => p.slug === mySlug);
    if (idx === -1) throw new Error("slug not in manifest");
    // tożsamości są w kolejności z `slugs`, ale manifest sortuje participants - musimy znaleźć po slug w shards
    const myShard = gen.shards.find((s) => s.mySlug === mySlug);
    if (!myShard) throw new Error("shard not found");
    return get().importShard(myShard);
  },

  async importShard(payload: ShardPayload) {
    if (payload.kind !== "quantum-shard" || payload.v !== 1) {
      throw new Error("invalid shard payload");
    }
    // groupId nie jest w shardzie — liczymy z manifestu
    const groupId = computeGroupId(payload.manifest);
    // sanity check: slug z shardu musi być w manifeście
    const participant = payload.manifest.participants.find((p) => p.slug === payload.mySlug);
    if (!participant) {
      throw new Error("mySlug not in manifest (corrupted or tampered)");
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
    await saveChat(stored);
    await get().loadAllChats();
    await get().openChat(groupId);
    return groupId;
  },

  async sendMessage(groupId: string, text: string) {
    const r = get().chats[groupId];
    if (!r) throw new Error("chat not open");
    const packet = encryptMessage({
      manifest: r.chat.manifest,
      groupId,
      senderSlug: r.chat.mySlug,
      senderId: r.identity,
      plaintext: text,
    });
    // Zaznaczamy nonce jako widziany ZANIM opublikujemy - relay może
    // echo'nąć pakiet z powrotem do naszego własnego subscribe callback
    // zanim skończymy optymistyczny update, a nie chcemy żeby echo
    // przeleciało przez pełną ścieżkę przetwarzania drugi raz.
    rememberNonce(r, packet.nonce);

    const topic = computeTopicId(groupId);
    const transport = get().transport!;
    await transport.publish(topic, JSON.stringify(packet));

    const stored: StoredMessage = {
      id: packet.nonce,
      groupId,
      fromSlug: r.chat.mySlug,
      text,
      ts: packet.ts,
      direction: "out",
    };
    await appendMessage(stored);
    set((s) => {
      const cur = s.chats[groupId];
      if (!cur) return s;
      // belt-and-suspenders: gdyby echo z innej strony zdążyło dodać
      // wiadomość zanim optymistyczny update trafi do store.
      if (cur.messages.find((m) => m.id === stored.id)) return s;
      return {
        chats: {
          ...s.chats,
          [groupId]: { ...cur, messages: [...cur.messages, stored] },
        },
      };
    });
  },

  async setNick(groupId: string, slug: string, nick: string) {
    const r = get().chats[groupId];
    if (!r) return;
    const updated: StoredChat = {
      ...r.chat,
      nicks: { ...r.chat.nicks, [slug]: nick },
    };
    await saveChat(updated);
    set((s) => ({
      chats: { ...s.chats, [groupId]: { ...r, chat: updated } },
    }));
  },

  async deleteChat(groupId: string) {
    const r = get().chats[groupId];
    r?.unsubscribe?.();
    if (r?.presenceTimer) clearInterval(r.presenceTimer);
    await dbDeleteChat(groupId);
    set((s) => {
      const next = { ...s.chats };
      delete next[groupId];
      return { chats: next };
    });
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

    const sendSig = (type: SignalPayload["type"], payload: unknown) => {
      const msg: SignalPayload = {
        _q: "signal", sid,
        from: r.chat.mySlug, to: targetSlug,
        type, payload,
      };
      get().sendMessage(groupId, JSON.stringify(msg)).catch(() => undefined);
    };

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
        if (state === "disconnected" || state === "failed") {
          get().endCall(sid);
        }
      },
    });

    localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
    const offer = await pc.createOffer();

    const session: RtcSession = {
      id: sid, groupId, peerSlug: targetSlug,
      direction: "out", state: "ringing",
      pc, localStream, remoteStream: null, muted: false,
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

    const sendSig = (type: SignalPayload["type"], payload: unknown) => {
      const msg: SignalPayload = {
        _q: "signal", sid: sessionId,
        from: r.chat.mySlug, to: session.peerSlug,
        type, payload,
      };
      get().sendMessage(session.groupId, JSON.stringify(msg)).catch(() => undefined);
    };

    const pc = new PeerConnection({
      onIceCandidate: (c) => sendSig("ice", c.toJSON()),
      onTrack: (_track, stream) => {
        set((s) => ({
          rtcSessions: {
            ...s.rtcSessions,
            [sessionId]: { ...s.rtcSessions[sessionId], remoteStream: stream, state: "connected" as const },
          },
        }));
      },
      onStateChange: (state) => {
        if (state === "disconnected" || state === "failed") {
          get().endCall(sessionId);
        }
      },
    });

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

    // Send hangup signal to the peer
    const r = get().chats[session.groupId];
    if (r && session.state !== "ended") {
      const msg: SignalPayload = {
        _q: "signal", sid: sessionId,
        from: r.chat.mySlug, to: session.peerSlug,
        type: "hangup", payload: null,
      };
      get().sendMessage(session.groupId, JSON.stringify(msg)).catch(() => undefined);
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
    session.localStream.getAudioTracks().forEach((t) => { t.enabled = !muted; });
    set((s) => ({
      rtcSessions: {
        ...s.rtcSessions,
        [sessionId]: { ...s.rtcSessions[sessionId], muted },
      },
    }));
  },
}));

// ---- WebRTC signaling handler (hoisted, called from subscriber) ----

function handleSignal(groupId: string, sig: SignalPayload): void {
  const state = useAppStore.getState();
  const mySlug = state.chats[groupId]?.chat.mySlug;
  if (!mySlug || sig.to !== mySlug) return;

  switch (sig.type) {
    case "call": {
      const session: RtcSession = {
        id: sig.sid,
        groupId,
        peerSlug: sig.from,
        direction: "in",
        state: "ringing",
        pc: null,
        localStream: null,
        remoteStream: null,
        muted: false,
        offer: sig.payload as RTCSessionDescriptionInit,
      };
      useAppStore.setState((s) => ({
        rtcSessions: { ...s.rtcSessions, [sig.sid]: session },
      }));
      break;
    }
    case "answer-sdp": {
      const session = state.rtcSessions[sig.sid];
      if (!session?.pc) return;
      session.pc.acceptAnswer(sig.payload as RTCSessionDescriptionInit);
      useAppStore.setState((s) => ({
        rtcSessions: {
          ...s.rtcSessions,
          [sig.sid]: { ...s.rtcSessions[sig.sid], state: "connecting" as const },
        },
      }));
      break;
    }
    case "ice": {
      const session = state.rtcSessions[sig.sid];
      if (!session?.pc) return;
      session.pc.addIceCandidate(sig.payload as RTCIceCandidateInit);
      break;
    }
    case "hangup": {
      const session = state.rtcSessions[sig.sid];
      if (!session) return;
      session.pc?.close();
      session.localStream?.getTracks().forEach((t) => t.stop());
      useAppStore.setState((s) => ({
        rtcSessions: {
          ...s.rtcSessions,
          [sig.sid]: { ...s.rtcSessions[sig.sid], state: "ended" as const, pc: null },
        },
      }));
      setTimeout(() => {
        useAppStore.setState((s) => {
          const next = { ...s.rtcSessions };
          delete next[sig.sid];
          return { rtcSessions: next };
        });
      }, 2000);
      break;
    }
  }
}
