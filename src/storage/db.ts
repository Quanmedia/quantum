import { get, set, setMany, del, keys, getMany, createStore, type UseStore } from "idb-keyval";
import type { GroupManifest } from "@/crypto/manifest";

export type StoredChat = {
  groupId: string;
  manifest: GroupManifest;
  mySlug: string;
  mySeedB32: string; // base32 32B - z którego odtwarzamy Identity
  nicks: Record<string, string>; // slug → user-defined display name
  extraRelays: string[]; // dodatkowe relaye spoza manifestu
  createdAt: number;
  lastSeenTs: number;
};

/**
 * Stan doręczenia wiadomości wychodzącej:
 *   sending   — zapisana lokalnie, trwa publikacja
 *   sent      — przynajmniej jeden relay przyjął (✓)
 *   delivered — wszyscy odbiorcy potwierdzili odbiór (✓✓)
 *   failed    — żaden relay nie przyjął; ponawiamy automatycznie
 */
export type MessageStatus = "sending" | "sent" | "delivered" | "failed";

export type StoredMessage = {
  id: string; // = packet.nonce (albo id paczki chunków dla dużych plików)
  groupId: string;
  fromSlug: string;
  text: string;
  ts: number;
  direction: "in" | "out";
  status?: MessageStatus;
  ackedBy?: string[]; // sluggi, które potwierdziły odbiór
  error?: string; // ostatni powód odrzucenia przez relaye
  progress?: { done: number; total: number }; // wysyłka w kawałkach
};

/**
 * Wpis w skrzynce nadawczej: zaszyfrowany pakiet, który jeszcze nie został
 * potwierdzony przez wszystkich odbiorców. Ponawiany po reconnect /
 * gdy odbiorca ogłosi obecność ("hello"). Przechowujemy GOTOWY pakiet —
 * ten sam nonce przy ponowieniu = odbiorca deduplikuje.
 */
export type OutboxEntry = {
  key: string; // groupId:nonce
  groupId: string;
  nonce: string;
  messageId: string; // id wiadomości w UI (dla chunków: id paczki)
  packetJson: string;
  pending: string[]; // sluggi, które jeszcze nie potwierdziły
  createdAt: number;
  lastAttemptAt: number;
  attempts: number;
  published: boolean; // czy jakikolwiek relay kiedykolwiek przyjął
  lastError?: string; // powód ostatniej nieudanej publikacji
};

/** Kawałek dużej wiadomości (plik/głosówka) odebrany od nadawcy. */
export type StoredChunk = {
  nonce?: string; // older stored parts have no receipt id
  groupId: string;
  cid: string;
  i: number;
  n: number;
  d: string;
  fromSlug: string;
  ts: number;
};

export type Settings = {
  globalRelays: string[];
};

export type Db = ReturnType<typeof createDb>;

// idb-keyval limitation: each createStore call must use a unique database
// name. Calling createStore("quantum", "chats") then createStore("quantum",
// "messages") opens DB v1 (with the "chats" store) twice — the second call
// gets a handle that has no "messages" store, and any transaction throws
// NotFoundError. Fix by giving each logical store its own database.
export function createDb(prefix = "quantum") {
  let stores: Record<string, UseStore> | null = null;
  const s = () => {
    if (!stores) {
      stores = {
        chats: createStore(`${prefix}-chats`, "kv"),
        messages: createStore(`${prefix}-messages`, "kv"),
        nonces: createStore(`${prefix}-nonces`, "kv"),
        settings: createStore(`${prefix}-settings`, "kv"),
        outbox: createStore(`${prefix}-outbox`, "kv"),
        chunks: createStore(`${prefix}-chunks`, "kv"),
      };
    }
    return stores;
  };

  async function keysWithPrefix(store: UseStore, p: string): Promise<string[]> {
    const ks = (await keys(store)) as string[];
    return ks.filter((k) => typeof k === "string" && k.startsWith(p));
  }

  function messageKey(m: Pick<StoredMessage, "groupId" | "ts" | "id">): string {
    // klucz: groupId:padded_ts:id - dzięki padowaniu naturalne sortowanie po keys()
    const padded = Math.max(0, Math.floor(m.ts)).toString().padStart(16, "0");
    return `${m.groupId}:${padded}:${m.id}`;
  }

  return {
    // ---------- chats ----------
    async saveChat(c: StoredChat): Promise<void> {
      await set(c.groupId, c, s().chats);
    },
    async loadChat(groupId: string): Promise<StoredChat | undefined> {
      return get<StoredChat>(groupId, s().chats);
    },
    async listChats(): Promise<StoredChat[]> {
      const ks = (await keys(s().chats)) as string[];
      const vals = await getMany<StoredChat>(ks, s().chats);
      const out = vals.filter((v): v is StoredChat => !!v && typeof v === "object");
      out.sort((a, b) => b.createdAt - a.createdAt);
      return out;
    },
    async deleteChat(groupId: string): Promise<void> {
      await del(groupId, s().chats);
      for (const store of [s().messages, s().nonces, s().outbox, s().chunks]) {
        for (const k of await keysWithPrefix(store, groupId + ":")) await del(k, store);
      }
    },

    // ---------- messages ----------
    messageKey,
    async appendMessage(m: StoredMessage): Promise<void> {
      await set(messageKey(m), m, s().messages);
    },
    async listMessages(groupId: string, limit = 1000, before?: string): Promise<StoredMessage[]> {
      const prefix = groupId + ":";
      const range = IDBKeyRange.bound(prefix, before ?? (prefix + "\uffff"), true, true);
      return s().messages("readonly", store => new Promise<StoredMessage[]>((resolve, reject) => {
        const rows: StoredMessage[] = [];
        const request = store.openCursor(range, "prev");
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor || rows.length >= limit) { resolve(rows.reverse()); return; }
          rows.push(cursor.value as StoredMessage);
          cursor.continue();
        };
        request.onerror = () => reject(request.error);
      }));
    },

    async insertHistoryMessage(m: StoredMessage): Promise<boolean> {
      // The live receive path or another tab can write the same record during a pull.
      return s().messages("readwrite", store => new Promise<boolean>((resolve, reject) => {
        let added = false;
        const key = messageKey(m);
        const exists = store.count(key);
        exists.onsuccess = () => {
          if (!exists.result) {
            store.add(m, key);
            added = true;
          }
        };
        store.transaction.oncomplete = () => resolve(added);
        store.transaction.onabort = store.transaction.onerror = () => reject(store.transaction.error);
      }));
    },
    async messageKeys(groupId: string, after = "", limit = 64): Promise<string[]> {
      const prefix = groupId + ":";
      if (after && !after.startsWith(prefix)) throw new Error("invalid history cursor");
      const range = IDBKeyRange.bound(after || prefix, prefix + "\uffff", true);
      return s().messages("readonly", store => new Promise<string[]>((resolve, reject) => {
        const request = store.getAllKeys(range, limit);
        request.onsuccess = () => resolve(request.result as string[]);
        request.onerror = () => reject(request.error);
      }));
    },
    async readMessage(key: string): Promise<StoredMessage | undefined> {
      return get(key, s().messages);
    },
    // ---------- outbox ----------
    async stageOutgoing(message: StoredMessage, entries: OutboxEntry[]): Promise<void> {
      const batch: [string, StoredMessage | OutboxEntry][] = entries.map(e => [e.key, e]);
      batch.push([message.groupId + ":stage:" + message.id, message]);
      await setMany(batch, s().outbox);
    },
    async clearStage(message: StoredMessage) {
      await del(message.groupId + ":stage:" + message.id, s().outbox);
    },
    async stagedMessages(): Promise<StoredMessage[]> {
      const markers = (await keys(s().outbox)).filter(k => typeof k === "string" && k.includes(":stage:"));
      return (await getMany<StoredMessage>(markers, s().outbox)).filter((m): m is StoredMessage => !!m);
    },
    async putOutbox(e: OutboxEntry): Promise<void> {
      await set(e.key, e, s().outbox);
    },
    async deleteOutbox(key: string): Promise<void> {
      await del(key, s().outbox);
    },
    async listOutbox(): Promise<OutboxEntry[]> {
      const ks = (await keys(s().outbox)).filter(k => typeof k === "string" && !k.includes(":stage:"));
      const vals = await getMany<OutboxEntry>(ks, s().outbox);
      return vals.filter((v): v is OutboxEntry => !!v);
    },

    // ---------- chunks (odbiór dużych wiadomości) ----------
    async putChunk(c: StoredChunk): Promise<void> {
      await set(`${c.groupId}:${c.cid}:${c.i}`, c, s().chunks);
    },
    async listChunks(groupId: string, cid: string): Promise<StoredChunk[]> {
      const ks = await keysWithPrefix(s().chunks, `${groupId}:${cid}:`);
      const vals = await getMany<StoredChunk>(ks, s().chunks);
      return vals.filter((v): v is StoredChunk => !!v);
    },
    async deleteChunks(groupId: string, cid: string): Promise<void> {
      for (const k of await keysWithPrefix(s().chunks, `${groupId}:${cid}:`)) {
        await del(k, s().chunks);
      }
    },

    // ---------- nonces (legacy anti-replay, tylko sprzątanie) ----------
    async pruneOldNonces(maxAgeMs = 7 * 24 * 60 * 60 * 1000): Promise<void> {
      const ks = (await keys(s().nonces)) as string[];
      const now = Date.now();
      for (const k of ks) {
        const v = await get<number>(k, s().nonces);
        if (v && now - v > maxAgeMs) await del(k, s().nonces);
      }
    },

    // ---------- settings ----------
    async getSettings(): Promise<Settings | undefined> {
      return get<Settings>("settings", s().settings);
    },
    async saveSettings(st: Settings): Promise<void> {
      await set("settings", st, s().settings);
    },

    async clearAll(): Promise<void> {
      for (const store of Object.values(s())) {
        const ks = await keys(store);
        for (const k of ks) await del(k as string, store);
      }
    },
  };
}

// Domyślna instancja (aplikacja). Testy tworzą własne przez createDb(prefix).
export const db = createDb("quantum");

export const saveChat = db.saveChat;
export const loadChat = db.loadChat;
export const listChats = db.listChats;
export const deleteChat = db.deleteChat;
export const appendMessage = db.appendMessage;
export const listMessages = db.listMessages;
export const pruneOldNonces = db.pruneOldNonces;
export const getSettings = db.getSettings;
export const saveSettings = db.saveSettings;
export const clearAll = db.clearAll;
