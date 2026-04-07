import { get, set, del, keys, createStore, type UseStore } from "idb-keyval";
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

export type StoredMessage = {
  id: string; // = packet.nonce
  groupId: string;
  fromSlug: string;
  text: string;
  ts: number;
  direction: "in" | "out";
};

// idb-keyval limitation: each createStore call must use a unique database
// name. Calling createStore("quantum", "chats") then createStore("quantum",
// "messages") opens DB v1 (with the "chats" store) twice — the second call
// gets a handle that has no "messages" store, and any transaction throws
// NotFoundError. Fix by giving each logical store its own database.
const chatsStore: UseStore = createStore("quantum-chats", "kv");
const messagesStore: UseStore = createStore("quantum-messages", "kv");
const seenNoncesStore: UseStore = createStore("quantum-nonces", "kv");
const settingsStore: UseStore = createStore("quantum-settings", "kv");

// ---------- chats ----------

export async function saveChat(c: StoredChat): Promise<void> {
  await set(c.groupId, c, chatsStore);
}

export async function loadChat(groupId: string): Promise<StoredChat | undefined> {
  return get<StoredChat>(groupId, chatsStore);
}

export async function listChats(): Promise<StoredChat[]> {
  const ks = await keys(chatsStore);
  const out: StoredChat[] = [];
  for (const k of ks) {
    const v = await get<StoredChat>(k as string, chatsStore);
    if (v) out.push(v);
  }
  out.sort((a, b) => b.createdAt - a.createdAt);
  return out;
}

export async function deleteChat(groupId: string): Promise<void> {
  await del(groupId, chatsStore);
  // wyczyść też wiadomości i nonce
  const msgKeys = await keys(messagesStore);
  for (const k of msgKeys) {
    if ((k as string).startsWith(groupId + ":")) await del(k as string, messagesStore);
  }
  const nonceKeys = await keys(seenNoncesStore);
  for (const k of nonceKeys) {
    if ((k as string).startsWith(groupId + ":")) await del(k as string, seenNoncesStore);
  }
}

// ---------- messages ----------

function messageKey(m: StoredMessage): string {
  // klucz: groupId:padded_ts:id - dzięki padowaniu naturalne sortowanie po keys()
  const padded = m.ts.toString().padStart(16, "0");
  return `${m.groupId}:${padded}:${m.id}`;
}

export async function appendMessage(m: StoredMessage): Promise<void> {
  await set(messageKey(m), m, messagesStore);
}

export async function listMessages(groupId: string, limit = 1000): Promise<StoredMessage[]> {
  const ks = (await keys(messagesStore)) as string[];
  const matching = ks.filter((k) => k.startsWith(groupId + ":")).sort();
  const slice = matching.slice(-limit);
  const out: StoredMessage[] = [];
  for (const k of slice) {
    const m = await get<StoredMessage>(k, messagesStore);
    if (m) out.push(m);
  }
  return out;
}

// ---------- nonces (anti-replay) ----------

export async function markNonceSeen(groupId: string, nonce: string): Promise<boolean> {
  const key = `${groupId}:${nonce}`;
  const existing = await get<number>(key, seenNoncesStore);
  if (existing) return true;
  await set(key, Date.now(), seenNoncesStore);
  return false;
}

export async function pruneOldNonces(maxAgeMs = 7 * 24 * 60 * 60 * 1000): Promise<void> {
  const ks = (await keys(seenNoncesStore)) as string[];
  const now = Date.now();
  for (const k of ks) {
    const v = await get<number>(k, seenNoncesStore);
    if (v && now - v > maxAgeMs) await del(k, seenNoncesStore);
  }
}

// ---------- settings ----------

export type Settings = {
  globalRelays: string[];
};

export async function getSettings(): Promise<Settings | undefined> {
  return get<Settings>("settings", settingsStore);
}

export async function saveSettings(s: Settings): Promise<void> {
  await set("settings", s, settingsStore);
}

export async function clearAll(): Promise<void> {
  for (const store of [chatsStore, messagesStore, seenNoncesStore, settingsStore]) {
    const ks = await keys(store);
    for (const k of ks) await del(k as string, store);
  }
}
