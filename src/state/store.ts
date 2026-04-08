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
import {
  appendMessage,
  getSettings,
  listChats,
  listMessages,
  loadChat,
  markNonceSeen,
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
  unsubscribe?: () => void;
};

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
};

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  chats: {},
  globalRelays: DEFAULT_RELAYS,
  transport: null,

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
      await get().openChat(c.chat.groupId);
    }
  },

  async loadAllChats() {
    const stored = await listChats();
    const runtime: Record<string, ChatRuntime> = {};
    for (const c of stored) {
      const id = identityFromSeed(base32ToBytes(c.mySeedB32));
      runtime[c.groupId] = {
        chat: c,
        identity: id,
        messages: await listMessages(c.groupId, 500),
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
      runtime = {
        chat: stored,
        identity: id,
        messages: await listMessages(groupId, 500),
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
        const dup = await markNonceSeen(groupId, packet.nonce);
        if (dup) return;
        const decrypted = decryptMessage({
          manifest: runtime!.chat.manifest,
          groupId,
          mySlug: runtime!.chat.mySlug,
          myId: runtime!.identity,
          packet,
        });
        const stored: StoredMessage = {
          id: decrypted.nonce,
          groupId,
          fromSlug: decrypted.fromSlug,
          text: decrypted.plaintext,
          ts: decrypted.ts,
          direction: "in",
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
    set((s) => ({ chats: { ...s.chats, [groupId]: runtime! } }));
  },

  closeChat(groupId: string) {
    const r = get().chats[groupId];
    if (!r) return;
    r.unsubscribe?.();
    set((s) => {
      const next = { ...s.chats };
      next[groupId] = { ...r, unsubscribe: undefined };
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
    await markNonceSeen(groupId, packet.nonce);
    set((s) => {
      const cur = s.chats[groupId];
      if (!cur) return s;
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
    await dbDeleteChat(groupId);
    set((s) => {
      const next = { ...s.chats };
      delete next[groupId];
      return { chats: next };
    });
  },
}));
