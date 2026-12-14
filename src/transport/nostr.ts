import {
  finalizeEvent,
  generateSecretKey,
  getEventHash,
  type Event as NostrEvent,
} from "nostr-tools/pure";
import { bytesToB64, b64ToBytes, bytesToUtf8 } from "@/crypto/encoding";
import { computeTopicId } from "@/crypto/manifest";
import { historyTopicId } from "@/crypto/kdf";
import type { ChatRuntime } from "@/state/store";
import { LanLink, readLanCode } from "./lan";

/**
 * Transport Nostr z własną pulą połączeń.
 *
 * Wcześniej używaliśmy `SimplePool` z nostr-tools, ale w trybie domyślnym:
 *   - po zerwaniu WebSocketu (uśpienie telefonu, zmiana sieci, restart
 *     relaya) subskrypcja była zamykana NA ZAWSZE — nic jej nie odnawiało,
 *     więc wiadomości przestawały dochodzić aż do przeładowania strony;
 *   - `publish()` przy błędzie połączenia zwracał *resolved* string zamiast
 *     odrzucenia, więc wysyłka "udawała sukces", gdy żaden relay nie działał;
 *   - nie było żadnej informacji o realnym stanie połączeń.
 *
 * Ta implementacja:
 *   - trzyma jedno połączenie na relay, z reconnectem (backoff + jitter);
 *   - po każdym (re)connect od nowa wysyła REQ ze WSZYSTKIMI tematami;
 *   - wykrywa "półotwarte" połączenia pingiem (REQ z pustym filtrem → EOSE);
 *   - `publish()` rozwiązuje się po pierwszym `OK true`, a odrzuca dopiero
 *     gdy WSZYSTKIE relaye odmówiły / nie odpowiedziały;
 *   - eksponuje realny status relayów (UI + diagnostyka).
 */

export type RelayState = "connecting" | "open" | "closed";

export type RelayStatus = {
  url: string;
  lanTopic?: string;
  connected: boolean;
  state: RelayState;
  /** Relay potwierdził (EOSE) aktualną subskrypcję — odbieramy na żywo. */
  subscribed: boolean;
  lastError?: string;
  lastOkAt?: number; // ostatni zaakceptowany publish
  attempts: number; // nieudane próby połączenia z rzędu
};

export type IncomingEnvelope = {
  topicHex: string;
  packetJson: string; // odbase64owany content
  receivedAt: number;
  relay: string;
};

export type PublishResult = {
  ok: string[]; // relaye, które zaakceptowały (stan w chwili rozwiązania)
  failed: { url: string; reason: string }[];
};

export type TransportOptions = {
  WebSocketImpl?: typeof WebSocket;
  /** Czas, po jakim publish na danym relayu uznajemy za nieudany. */
  publishTimeoutMs?: number;
  /** Co ile ms sprawdzać żywotność otwartego połączenia. */
  pingIntervalMs?: number;
  /** Ile czekać na odpowiedź na ping zanim uznamy połączenie za martwe. */
  pingTimeoutMs?: number;
  /** Kolejne opóźnienia reconnectu (ms). Ostatnia wartość jest powtarzana. */
  backoffMs?: number[];
  /** Max rozmiar treści eventu jaki przyjmiemy od relaya. */
  maxIncomingBytes?: number;
  /** Ile czekać na otwarcie WebSocketu, zanim uznamy próbę za nieudaną. */
  connectTimeoutMs?: number;
  /** Po ilu ms ponowić REQ, gdy relay zamknął subskrypcję (CLOSED). */
  resubscribeDelayMs?: number;
};

export const KIND_QUANTUM = 20000; // ephemeral

const DEFAULTS: Required<Omit<TransportOptions, "WebSocketImpl">> = {
  publishTimeoutMs: 8000,
  pingIntervalMs: 30_000,
  pingTimeoutMs: 10_000,
  backoffMs: [1000, 2000, 4000, 8000, 15_000, 30_000, 60_000],
  maxIncomingBytes: 2 * 1024 * 1024,
  connectTimeoutMs: 10_000,
  resubscribeDelayMs: 20_000,
};

const SEEN_EVENT_CAP = 4000;

type PendingPublish = {
  resolve: () => void;
  reject: (reason: string) => void;
  timer: ReturnType<typeof setTimeout>;
};

type Waiter = { resolve: () => void; reject: (reason: string) => void };

/**
 * Odpina handlery porzucanego socketu. `onerror` dostaje no-op zamiast null:
 * niektóre implementacje (np. `ws` w Node) przy close() w stanie CONNECTING
 * emitują "error" — bez słuchacza byłby to nieobsłużony wyjątek.
 */
function detachSocket(ws: WebSocket): void {
  ws.onopen = null;
  ws.onmessage = null;
  ws.onclose = null;
  ws.onerror = () => undefined;
}

let subCounter = 0;
function nextSubId(prefix: string): string {
  subCounter = (subCounter + 1) % 1_000_000;
  return `${prefix}${Date.now().toString(36)}${subCounter.toString(36)}`;
}

class RelayConnection {
  readonly url: string;
  state: RelayState = "closed";
  lastError?: string;
  lastOkAt?: number;
  attempts = 0;

  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pingDeadline: ReturnType<typeof setTimeout> | null = null;
  private pingSubId: string | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private eoseTimer: ReturnType<typeof setTimeout> | null = null;
  private subConfirmed = false;
  private lastRecvAt = 0;
  private closedByUs = false;
  private subId: string | null = null;
  private resubTimer: ReturnType<typeof setTimeout> | null = null;
  private pending = new Map<string, PendingPublish>();
  private openWaiters: Waiter[] = [];

  constructor(
    url: string,
    private pool: NostrTransport,
    private opts: Required<Omit<TransportOptions, "WebSocketImpl">>,
    private WS: typeof WebSocket,
  ) {
    this.url = url;
  }

  connect(): void {
    if (this.closedByUs) return;
    if (this.state === "open" || this.state === "connecting") return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.setState("connecting");
    let ws: WebSocket;
    try {
      ws = new this.WS(this.url);
    } catch (err) {
      this.lastError = "invalid url: " + String(err);
      this.handleClose();
      return;
    }
    this.ws = ws;
    // Niektóre implementacje (np. undici w Node) przy odmowie połączenia
    // emitują tylko `error` bez `close`, a niektóre sieci "wieszają" handshake
    // w nieskończoność — w obu przypadkach sami zamykamy próbę.
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (this.ws !== ws || this.state !== "connecting") return;
      this.lastError = "connection timeout";
      this.forceReconnect();
    }, this.opts.connectTimeoutMs);
    ws.onopen = () => {
      if (this.ws !== ws) return;
      if (this.connectTimer) clearTimeout(this.connectTimer);
      this.connectTimer = null;
      this.attempts = 0;
      this.lastError = undefined;
      this.lastRecvAt = Date.now();
      this.setState("open");
      this.sendReq();
      this.startPing();
      const waiters = this.openWaiters;
      this.openWaiters = [];
      waiters.forEach((w) => w.resolve());
    };
    ws.onmessage = (ev: MessageEvent) => {
      if (this.ws !== ws) return;
      this.lastRecvAt = Date.now();
      this.onMessage(typeof ev.data === "string" ? ev.data : String(ev.data));
    };
    ws.onerror = () => {
      if (this.ws !== ws) return;
      if (this.state === "connecting") {
        this.lastError = "connection failed";
        this.forceReconnect();
      } else {
        this.lastError = this.lastError || "websocket error";
      }
    };
    ws.onclose = (ev: CloseEvent) => {
      if (this.ws !== ws) return;
      if (ev && ev.code && ev.code !== 1000 && !this.lastError) {
        this.lastError = `closed (${ev.code}${ev.reason ? ": " + ev.reason : ""})`;
      }
      this.handleClose();
    };
  }

  /** Natychmiastowa próba połączenia (np. po powrocie aplikacji z tła). */
  kick(): void {
    if (this.closedByUs) return;
    if (this.state === "closed") {
      this.attempts = 0;
      this.connect();
    } else if (this.state === "open") {
      this.ping();
    }
  }

  close(): void {
    this.closedByUs = true;
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    this.failAllPending("relay removed");
    if (ws) {
      detachSocket(ws);
      try {
        ws.close();
      } catch {
        /* noop */
      }
    }
    this.setState("closed");
  }

  /** Wysyła przygotowany event i czeka na `OK`. */
  async publish(event: NostrEvent, deadline: number): Promise<void> {
    if (this.closedByUs) throw "relay removed";
    if (this.state !== "open") {
      this.kick();
      await this.waitOpen(deadline);
    }
    const ws = this.ws;
    if (!ws || this.state !== "open") throw this.lastError || "not connected";
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.pending.delete(event.id);
          reject("timeout (no OK from relay)");
        },
        Math.max(500, deadline - Date.now()),
      );
      this.pending.set(event.id, { resolve, reject, timer });
      try {
        ws.send(JSON.stringify(["EVENT", event]));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(event.id);
        reject("send failed: " + String(err));
      }
    });
  }

  /** Ponownie wysyła REQ z aktualnym zbiorem tematów (po zmianie tematów). */
  sendReq(): void {
    if (this.state !== "open" || !this.ws) return;
    if (this.resubTimer) {
      clearTimeout(this.resubTimer);
      this.resubTimer = null;
    }
    if (this.subId) {
      this.sendRaw(["CLOSE", this.subId]);
      this.subId = null;
    }
    this.subConfirmed = false;
    const topics = this.pool.topicList();
    if (topics.length === 0) return;
    this.subId = nextSubId("q");
    this.sendRaw(["REQ", this.subId, { kinds: [KIND_QUANTUM], "#t": topics }]);
    // Relay MUSI odpowiedzieć EOSE (albo CLOSED) na każdy REQ. Brak
    // odpowiedzi = REQ zginął po drodze / połączenie jest martwe.
    if (this.eoseTimer) clearTimeout(this.eoseTimer);
    const expected = this.subId;
    this.eoseTimer = setTimeout(() => {
      this.eoseTimer = null;
      if (this.subId !== expected || this.state !== "open") return;
      this.lastError = "no EOSE for subscription (stalled)";
      this.forceReconnect();
    }, this.opts.pingTimeoutMs);
  }

  status(): RelayStatus {
    return {
      url: this.url,
      connected: this.state === "open",
      state: this.state,
      subscribed: this.state === "open" && this.subConfirmed,
      lastError: this.lastError,
      lastOkAt: this.lastOkAt,
      attempts: this.attempts,
    };
  }

  // ---- internals ----

  private waitOpen(deadline: number): Promise<void> {
    if (this.state === "open") return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const w: Waiter = { resolve, reject };
      const timer = setTimeout(
        () => {
          this.openWaiters = this.openWaiters.filter((x) => x !== w);
          reject(this.lastError || "connection timeout");
        },
        Math.max(0, deadline - Date.now()),
      );
      w.resolve = () => {
        clearTimeout(timer);
        resolve();
      };
      w.reject = (r) => {
        clearTimeout(timer);
        reject(r);
      };
      this.openWaiters.push(w);
    });
  }

  private sendRaw(msg: unknown): void {
    try {
      this.ws?.send(JSON.stringify(msg));
    } catch {
      /* socket dying — onclose handles it */
    }
  }

  private onMessage(raw: string): void {
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!Array.isArray(msg)) return;
    const [type] = msg;
    switch (type) {
      case "EVENT": {
        if (msg[1] !== this.subId) return;
        this.pool.handleEvent(msg[2], this.url);
        return;
      }
      case "OK": {
        const p = this.pending.get(msg[1]);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(msg[1]);
        if (msg[2] === true) {
          this.lastOkAt = Date.now();
          p.resolve();
        } else {
          const reason = String(msg[3] || "rejected");
          // Zapamiętujemy powód odmowy dla diagnostyki (np. "too large",
          // "rate-limited", "ephemeral event expired" przy złym zegarze).
          this.lastError = "rejected: " + reason;
          this.pool.emitStatus();
          p.reject(reason);
        }
        return;
      }
      case "EOSE": {
        if (msg[1] === this.pingSubId) this.pingAnswered();
        else if (msg[1] === this.subId) {
          if (this.eoseTimer) clearTimeout(this.eoseTimer);
          this.eoseTimer = null;
          if (!this.subConfirmed) {
            this.subConfirmed = true;
            this.pool.emitStatus();
            this.pool.emitSubscribed(this.url);
          }
        }
        return;
      }
      case "CLOSED": {
        if (msg[1] === this.pingSubId) {
          this.pingAnswered();
          return;
        }
        if (msg[1] !== this.subId) return;
        // Relay zamknął naszą subskrypcję (rate limit, auth, restart...).
        // Nie poddajemy się — ponawiamy REQ po chwili.
        this.subId = null;
        this.subConfirmed = false;
        if (this.eoseTimer) clearTimeout(this.eoseTimer);
        this.eoseTimer = null;
        this.lastError = "subscription closed: " + String(msg[2] || "");
        this.pool.emitStatus();
        if (this.resubTimer) clearTimeout(this.resubTimer);
        this.resubTimer = setTimeout(() => {
          this.resubTimer = null;
          this.sendReq();
        }, this.opts.resubscribeDelayMs);
        return;
      }
      case "NOTICE":
      default:
        return;
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (Date.now() - this.lastRecvAt >= this.opts.pingIntervalMs) this.ping();
    }, this.opts.pingIntervalMs);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.pingDeadline) clearTimeout(this.pingDeadline);
    this.pingTimer = null;
    this.pingDeadline = null;
    this.pingSubId = null;
  }

  /**
   * Wykrywanie półotwartych połączeń: pusty REQ (ids nie istnieje) musi
   * dostać EOSE/CLOSED. Jeżeli nie dostanie w `pingTimeoutMs`, zamykamy
   * socket i wchodzimy w reconnect.
   */
  ping(): void {
    if (this.state !== "open" || this.pingDeadline) return;
    this.pingSubId = nextSubId("p");
    this.sendRaw(["REQ", this.pingSubId, { ids: ["0".repeat(64)], limit: 1 }]);
    this.pingDeadline = setTimeout(() => {
      this.pingDeadline = null;
      this.lastError = "ping timeout (connection stalled)";
      this.forceReconnect();
    }, this.opts.pingTimeoutMs);
  }

  private pingAnswered(): void {
    if (this.pingDeadline) clearTimeout(this.pingDeadline);
    this.pingDeadline = null;
    if (this.pingSubId) this.sendRaw(["CLOSE", this.pingSubId]);
    this.pingSubId = null;
  }

  private forceReconnect(): void {
    const ws = this.ws;
    if (ws) {
      detachSocket(ws);
      try {
        ws.close();
      } catch {
        /* noop */
      }
    }
    this.handleClose();
  }

  private handleClose(): void {
    this.subConfirmed = false;
    if (this.eoseTimer) clearTimeout(this.eoseTimer);
    this.eoseTimer = null;
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = null;
    this.ws = null;
    this.subId = null;
    this.stopPing();
    if (this.resubTimer) clearTimeout(this.resubTimer);
    this.resubTimer = null;
    this.failAllPending(this.lastError || "connection closed");
    this.setState("closed");
    if (this.closedByUs) return;
    const b = this.opts.backoffMs;
    const base = b[Math.min(this.attempts, b.length - 1)];
    this.attempts++;
    const delay = Math.round(base * (1 + Math.random() * 0.3));
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private failAllPending(reason: string): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(reason);
    }
    this.pending.clear();
    // Oczekujący na otwarcie dalej czekają (do swojego deadline) — reconnect
    // może jeszcze zdążyć. Odrzucamy ich tylko przy zamknięciu przez nas.
    if (this.closedByUs) {
      const ws = this.openWaiters;
      this.openWaiters = [];
      ws.forEach((w) => w.reject(reason));
    }
  }

  private clearTimers(): void {
    this.stopPing();
    if (this.eoseTimer) clearTimeout(this.eoseTimer);
    this.eoseTimer = null;
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = null;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.resubTimer) clearTimeout(this.resubTimer);
    this.reconnectTimer = null;
    this.resubTimer = null;
  }

  private setState(s: RelayState): void {
    if (this.state === s) return;
    this.state = s;
    this.pool.emitStatus();
    if (s === "open") this.pool.emitConnected(this.url);
  }
}

export class NostrTransport {
  private readonly lan = new Map<string, LanLink>();
  private readonly lanHistory = new Map<string, LanLink>();
  private wantedRelays: string[] = [];
  lanOnly = false;
  private conns = new Map<string, RelayConnection>();
  private topics = new Map<string, Set<(e: IncomingEnvelope) => void>>();
  private seenEvents = new Set<string>();
  private statusListeners = new Set<(s: RelayStatus[]) => void>();
  private connectListeners = new Set<(url: string) => void>();
  private subscribedListeners = new Set<(url: string) => void>();
  private opts: Required<Omit<TransportOptions, "WebSocketImpl">>;
  private WS: typeof WebSocket;
  private closed = false;

  constructor(relays: string[], options: TransportOptions = {}) {
    const { WebSocketImpl, ...rest } = options;
    this.opts = { ...DEFAULTS, ...rest };
    this.WS = WebSocketImpl ?? WebSocket;
    this.lanOnly = typeof location !== "undefined" && location.protocol === "file:";
    try {
      const saved = localStorage.getItem("quantum.lanOnly");
      if (saved !== null) this.lanOnly = saved === "1";
    } catch { /* Storage restrictions can apply to file://. */ }
    if (typeof window !== "undefined") window.addEventListener("storage", this.syncLanMode);
    this.setRelays(relays);
  }

  setLanOnly(value: boolean) {
    try { localStorage.setItem("quantum.lanOnly", value ? "1" : "0"); } catch { /* tab only */ }
    this.lanOnly = value;
    this.setRelays(this.wantedRelays);
  }

  private syncLanMode = (event: StorageEvent) => {
    if (event.key !== "quantum.lanOnly") return;
    this.lanOnly = event.newValue === "1";
    this.setRelays(this.wantedRelays);
  };

  lanLink(topic: string) { return this.lan.get(topic); }

  async pairLan(chat: ChatRuntime, target: string, raw?: string): Promise<string> {
    const topic = computeTopicId(chat.chat.groupId);
    if (this.closed || !this.topics.has(topic)) throw new Error("Otwórz ponownie rozmowę.");
    const code = raw !== undefined ? readLanCode(raw, chat) : undefined;
    const old = this.lan.get(topic);
    if (code?.type === "answer") {
      if (!old) throw new Error("Najpierw utwórz zaproszenie na tym urządzeniu.");
      await old.finish(code);
      return "";
    }
    if (old) throw new Error("Zakończ poprzednią sesję LAN.");
    const peer = code?.from ?? target;
    if (!chat.chat.manifest.participants.some(p => p.slug === peer)) throw new Error("Wybierz uczestnika.");
    const url = "LAN @" + peer;
    const historyTopic = peer === chat.chat.mySlug ? historyTopicId(chat.identity.seed, chat.chat.groupId) : undefined;
    const link = new LanLink(chat, frame => {
      const history = frame.startsWith("H");
      const topicHex = history ? historyTopic : topic;
      if (!topicHex) return;
      const packetJson = history ? frame.slice(1) : frame;
      for (const fn of this.topics.get(topicHex) ?? []) fn({ packetJson, topicHex, receivedAt: Date.now(), relay: url });
    }, () => {
      this.emitStatus();
      this.emitSubscribed(url);
    }, () => {
      if (this.lan.get(topic) === link) this.lan.delete(topic);
      if (historyTopic && this.lanHistory.get(historyTopic) === link) this.lanHistory.delete(historyTopic);
      this.emitStatus();
    }, peer, code);
    this.lan.set(topic, link);
    if (historyTopic) this.lanHistory.set(historyTopic, link);
    this.emitStatus();
    try { return await link.makeCode(code); }
    catch (error) { link.close(); throw error; }
  }

  setRelays(relays: string[]): void {
    this.wantedRelays = relays;
    const wanted = new Set((this.lanOnly ? [] : relays).map(normalizeRelayUrl).filter((u): u is string => !!u));
    for (const [url, c] of this.conns) {
      if (!wanted.has(url)) {
        c.close();
        this.conns.delete(url);
      }
    }
    for (const url of wanted) {
      if (!this.conns.has(url)) {
        const c = new RelayConnection(url, this, this.opts, this.WS);
        this.conns.set(url, c);
        if (!this.closed) c.connect();
      }
    }
    this.emitStatus();
  }

  getRelays(): string[] {
    return [...this.conns.keys()];
  }

  getStatus(): RelayStatus[] {
    const result = [...this.conns.values()].map((c) => c.status());
    for (const [lanTopic, link] of this.lan) result.push({
      url: "LAN @" + link.target, lanTopic, connected: link.open, subscribed: link.open,
      state: link.open ? "open" : "connecting", attempts: 0,
    });
    return result;
  }

  connectedCount(): number {
    let n = 0;
    for (const link of this.lan.values()) if (link.open) n++;
    for (const c of this.conns.values()) if (c.state === "open") n++;
    return n;
  }

  onStatusChange(fn: (s: RelayStatus[]) => void): () => void {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  /** Wołane gdy dowolny relay przejdzie w stan open (także po reconnect). */
  onRelayConnected(fn: (url: string) => void): () => void {
    this.connectListeners.add(fn);
    return () => this.connectListeners.delete(fn);
  }

  /**
   * Wołane, gdy relay potwierdzi (EOSE) subskrypcję — od tej chwili
   * odbieramy wiadomości z tego relaya. Dobre miejsce na "hello" do
   * pozostałych uczestników (żeby dosłali to, co przegapiliśmy).
   */
  onSubscribed(fn: (url: string) => void): () => void {
    this.subscribedListeners.add(fn);
    return () => this.subscribedListeners.delete(fn);
  }

  subscribedCount(): number {
    return this.getStatus().filter((s) => s.subscribed).length;
  }

  /** Wymuś natychmiastowe połączenie / sprawdzenie wszystkich relayów. */
  reconnectNow(): void {
    for (const c of this.conns.values()) c.kick();
  }

  async publish(topicHex: string, packetJson: string): Promise<PublishResult> {
    if (this.closed) throw new Error("transport closed");
    const conns = this.lanOnly ? [] : [...this.conns.values()];
    const historyLink = this.lanHistory.get(topicHex);
    const link = historyLink ?? this.lan.get(topicHex);
    let direct = false;
    if (link?.open) {
      try { link.send(historyLink ? "H" + packetJson : packetJson); direct = true; }
      catch (error) { if (!conns.length) throw error; }
    }
    if (!conns.length && direct) return { ok: ["LAN"], failed: [] };
    if (!conns.length) throw new Error("brak dostępnego łącza");
    const sk = generateSecretKey();
    const event = finalizeEvent(
      {
        kind: KIND_QUANTUM,
        content: bytesToB64(new TextEncoder().encode(packetJson)),
        tags: [["t", topicHex]],
        created_at: Math.floor(Date.now() / 1000),
      },
      sk,
    );
    // Własne echo nie musi wracać przez pełną ścieżkę.
    this.rememberEvent(event.id);

    const deadline = Date.now() + this.opts.publishTimeoutMs;
    const result: PublishResult = { ok: [], failed: [] };
    const attempts = conns.map((c) =>
      c.publish(event, deadline).then(
        () => {
          result.ok.push(c.url);
        },
        (reason) => {
          result.failed.push({ url: c.url, reason: String(reason) });
          throw reason;
        },
      ),
    );
    try {
      if (direct) attempts.push(Promise.resolve().then(() => { result.ok.push("LAN"); }));
      await Promise.any(attempts);
      return { ok: [...result.ok], failed: [...result.failed] };
    } catch {
      const reasons = result.failed.map((f) => `${f.url}: ${f.reason}`).join("; ");
      throw new Error(`no relay accepted the message (${reasons || "all rejected"})`);
    }
  }

  /**
   * Subskrypcja tematu. Wszystkie tematy są łączone w JEDEN REQ na relay
   * (mniej subskrypcji = mniej szans na limity relayów).
   */
  subscribe(topicHex: string, onEvent: (e: IncomingEnvelope) => void): () => void {
    let set = this.topics.get(topicHex);
    const isNewTopic = !set;
    if (!set) {
      set = new Set();
      this.topics.set(topicHex, set);
    }
    set.add(onEvent);
    if (isNewTopic) this.resubscribeAll();
    return () => {
      const s = this.topics.get(topicHex);
      if (!s) return;
      s.delete(onEvent);
      if (s.size === 0) {
        this.lan.get(topicHex)?.close();
        this.topics.delete(topicHex);
        this.resubscribeAll();
      }
    };
  }

  close(): void {
    if (typeof window !== "undefined") window.removeEventListener("storage", this.syncLanMode);
    this.closed = true;
    for (const link of this.lan.values()) link.close();
    for (const c of this.conns.values()) c.close();
    this.conns.clear();
    this.topics.clear();
    this.statusListeners.clear();
    this.connectListeners.clear();
    this.subscribedListeners.clear();
  }

  // ---- used by RelayConnection ----

  topicList(): string[] {
    return [...this.topics.keys()].sort();
  }

  emitStatus(): void {
    if (this.statusListeners.size === 0) return;
    const s = this.getStatus();
    for (const fn of this.statusListeners) {
      try {
        fn(s);
      } catch {
        /* listener error */
      }
    }
  }

  emitSubscribed(url: string): void {
    for (const fn of this.subscribedListeners) {
      try {
        fn(url);
      } catch {
        /* listener error */
      }
    }
  }

  emitConnected(url: string): void {
    for (const fn of this.connectListeners) {
      try {
        fn(url);
      } catch {
        /* listener error */
      }
    }
  }

  handleEvent(ev: unknown, relayUrl: string): void {
    if (!isPlausibleEvent(ev)) return;
    if (ev.kind !== KIND_QUANTUM) return;
    if (ev.content.length > this.opts.maxIncomingBytes) return;
    // Dedup po id eventu, ALE dopiero po sprawdzeniu, że id to faktycznie
    // hash treści. Inaczej złośliwy relay mógłby wysłać śmieć z cudzym id
    // i "zatkać" dedup prawdziwej wiadomości przychodzącej innym relayem.
    if (this.seenEvents.has(ev.id)) return;
    if (getEventHash(ev) !== ev.id) return;
    const topicTag = ev.tags.find((t) => t[0] === "t" && this.topics.has(t[1]));
    if (!topicTag) return;
    this.rememberEvent(ev.id);
    let json: string;
    try {
      json = ev.content.startsWith("{") ? ev.content : bytesToUtf8(b64ToBytes(ev.content));
    } catch {
      return;
    }
    const listeners = this.topics.get(topicTag[1]);
    if (!listeners) return;
    const env: IncomingEnvelope = {
      topicHex: topicTag[1],
      packetJson: json,
      receivedAt: Date.now(),
      relay: relayUrl,
    };
    for (const fn of listeners) {
      try {
        fn(env);
      } catch {
        /* listener error */
      }
    }
  }

  // ---- internals ----

  private resubscribeAll(): void {
    for (const c of this.conns.values()) c.sendReq();
  }

  private rememberEvent(id: string): void {
    this.seenEvents.add(id);
    if (this.seenEvents.size > SEEN_EVENT_CAP) {
      const oldest = this.seenEvents.values().next().value;
      if (oldest !== undefined) this.seenEvents.delete(oldest);
    }
  }
}

export function normalizeRelayUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!/^wss?:\/\//i.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    // "wss://relay.damus.io/" i "wss://relay.damus.io" to ten sam relay
    let s = `${u.protocol}//${u.host}${u.pathname}`;
    if (s.endsWith("/")) s = s.slice(0, -1);
    return s;
  } catch {
    return null;
  }
}

function isPlausibleEvent(ev: unknown): ev is NostrEvent {
  if (!ev || typeof ev !== "object") return false;
  const e = ev as Record<string, unknown>;
  return (
    typeof e.id === "string" &&
    typeof e.pubkey === "string" &&
    typeof e.kind === "number" &&
    typeof e.content === "string" &&
    typeof e.created_at === "number" &&
    typeof e.sig === "string" &&
    Array.isArray(e.tags) &&
    e.tags.every((t) => Array.isArray(t) && t.every((x) => typeof x === "string"))
  );
}
