// Minimalny relay Nostr do testów (unit + E2E). NIE do produkcji.
//
// Obsługuje: EVENT (z OK), REQ (filtry kinds/#t/since/until/ids/limit),
// CLOSE, EOSE. Eventy ephemeral (20000-29999) są tylko rozgłaszane,
// pozostałe są też przechowywane. Ma "dźwignie" do symulowania awarii:
//   - dropAll()          zrywa wszystkie połączenia (blip sieci / restart relaya)
//   - setBlackhole(true) połączenia wiszą, ale nic nie jest dostarczane
//                        (half-open TCP — typowe na mobilkach po uśpieniu)
//   - maxMessageBytes    odrzuca za duże eventy jak strfry ("invalid: too large")
//   - stop()/start()     relay znika z sieci / wraca na tym samym porcie
//
// Uruchomienie standalone:  node scripts/test-relay.mjs 7777
import { WebSocketServer } from "ws";
import { verifyEvent } from "nostr-tools/pure";

function matchFilter(f, ev) {
  if (f.ids && !f.ids.includes(ev.id)) return false;
  if (f.kinds && !f.kinds.includes(ev.kind)) return false;
  if (f.authors && !f.authors.includes(ev.pubkey)) return false;
  if (f.since && ev.created_at < f.since) return false;
  if (f.until && ev.created_at > f.until) return false;
  for (const k of Object.keys(f)) {
    if (k[0] === "#") {
      const tag = k.slice(1);
      const want = f[k];
      if (!ev.tags.some((t) => t[0] === tag && want.includes(t[1]))) return false;
    }
  }
  return true;
}

export class TestRelay {
  constructor({ port = 0, maxMessageBytes = 128 * 1024, verify = true } = {}) {
    this.port = port;
    this.maxMessageBytes = maxMessageBytes;
    this.verify = verify;
    this.blackhole = false;
    this.stored = [];
    this.clients = new Set();
    this.stats = { events: 0, rejected: 0, reqs: 0, connections: 0 };
    this.wss = null;
  }

  get url() {
    return `ws://127.0.0.1:${this.port}`;
  }

  async start() {
    await new Promise((resolve, reject) => {
      this.wss = new WebSocketServer({ port: this.port, host: "127.0.0.1" }, resolve);
      this.wss.once("error", reject);
    });
    this.port = this.wss.address().port;
    this.wss.on("connection", (ws) => this._onConnection(ws));
    return this;
  }

  async stop() {
    if (!this.wss) return;
    for (const c of this.clients) c.ws.terminate();
    this.clients.clear();
    await new Promise((r) => this.wss.close(() => r()));
    this.wss = null;
  }

  dropAll() {
    for (const c of this.clients) c.ws.terminate();
    this.clients.clear();
  }

  /** Relay wysyła CLOSED dla wszystkich subskrypcji (np. rate limit). */
  closeSubs(reason = "rate-limited: slow down") {
    for (const c of this.clients) {
      for (const subId of c.subs.keys()) this._send(c, ["CLOSED", subId, reason]);
      c.subs.clear();
    }
  }

  /** Wstrzyknięcie surowego eventu do subskrybentów (np. sfałszowanego). */
  inject(ev) {
    for (const c of this.clients) {
      for (const [subId, filters] of c.subs) {
        if (filters.some((f) => matchFilter(f, ev))) this._send(c, ["EVENT", subId, ev]);
      }
    }
  }

  setBlackhole(on) {
    this.blackhole = on;
  }

  subscriptionCount() {
    let n = 0;
    for (const c of this.clients) n += c.subs.size;
    return n;
  }

  _send(client, msg) {
    if (this.blackhole) return;
    if (client.ws.readyState === 1) client.ws.send(JSON.stringify(msg));
  }

  _onConnection(ws) {
    const client = { ws, subs: new Map() };
    this.clients.add(client);
    this.stats.connections++;
    ws.on("close", () => this.clients.delete(client));
    ws.on("error", () => this.clients.delete(client));
    ws.on("message", (raw) => {
      if (this.blackhole) return;
      const text = raw.toString();
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        return this._send(client, ["NOTICE", "invalid: bad json"]);
      }
      if (!Array.isArray(msg)) return;
      const [type] = msg;
      if (type === "EVENT") {
        const ev = msg[1];
        if (text.length > this.maxMessageBytes) {
          this.stats.rejected++;
          return this._send(client, ["OK", ev?.id ?? "", false, "invalid: event too large"]);
        }
        if (this.verify && !verifyEvent(ev)) {
          this.stats.rejected++;
          return this._send(client, ["OK", ev?.id ?? "", false, "invalid: bad signature"]);
        }
        this.stats.events++;
        const ephemeral = ev.kind >= 20000 && ev.kind < 30000;
        if (!ephemeral) this.stored.push(ev);
        this._send(client, ["OK", ev.id, true, ""]);
        for (const c of this.clients) {
          for (const [subId, filters] of c.subs) {
            if (filters.some((f) => matchFilter(f, ev))) this._send(c, ["EVENT", subId, ev]);
          }
        }
      } else if (type === "REQ") {
        const [, subId, ...filters] = msg;
        this.stats.reqs++;
        client.subs.set(subId, filters);
        for (const f of filters) {
          let hits = this.stored.filter((ev) => matchFilter(f, ev));
          if (f.limit) hits = hits.slice(-f.limit);
          for (const ev of hits) this._send(client, ["EVENT", subId, ev]);
        }
        this._send(client, ["EOSE", subId]);
      } else if (type === "CLOSE") {
        client.subs.delete(msg[1]);
      }
    });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] || 7777);
  const relay = new TestRelay({ port, maxMessageBytes: Number(process.env.MAX_BYTES || 64 * 1024) });
  await relay.start();
  console.log(`test relay listening on ${relay.url}`);
}
