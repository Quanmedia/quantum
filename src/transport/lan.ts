import { ed25519 } from "@noble/curves/ed25519";
import { base32ToBytes, bytesToBase32, canonicalJSONStringify, utf8ToBytes } from "@/crypto/encoding";
import type { ChatRuntime } from "@/state/store";

type LanCode = {
  protocol: "quantum-lan-v1";
  groupId: string;
  session: string;
  from: string;
  to: string;
  type: "offer" | "answer";
  sdp: string;
};

const CODE_LIMIT = 48_000;
const PACKET_LIMIT = 2 * 1024 * 1024;
const FRAME_SIZE = 8 * 1024;

function signCode(code: LanCode, chat: ChatRuntime): string {
  const sig = ed25519.sign(utf8ToBytes(canonicalJSONStringify(code)), chat.identity.sig.edPriv);
  return JSON.stringify({ ...code, sig: bytesToBase32(sig) });
}

export function readLanCode(raw: string, chat: ChatRuntime): LanCode {
  if (raw.length > CODE_LIMIT) throw new Error("Kod LAN jest za duży.");
  const { sig, ...code } = JSON.parse(raw);
  if (code.protocol !== "quantum-lan-v1" || code.groupId !== chat.chat.groupId || code.to !== chat.chat.mySlug ||
      typeof code.session !== "string" || !/^[a-z2-7]{26}$/.test(code.session) ||
      (code.type !== "offer" && code.type !== "answer") || typeof code.sdp !== "string" ||
      typeof sig !== "string" || !/^[a-z2-7]{103}$/.test(sig)) {
    throw new Error("Ten kod LAN nie pasuje do rozmowy.");
  }
  const signer = chat.chat.manifest.participants.find(p => p.slug === code.from);
  if (!signer || !ed25519.verify(base32ToBytes(sig), utf8ToBytes(canonicalJSONStringify(code)), base32ToBytes(signer.edPub))) {
    throw new Error("Nieprawidłowy podpis kodu LAN.");
  }
  return code;
}

async function localDescription(pc: RTCPeerConnection, type: "offer" | "answer"): Promise<string> {
  const description = type === "offer" ? await pc.createOffer() : await pc.createAnswer();
  await pc.setLocalDescription(description);
  if (pc.iceGatheringState !== "complete") {
    await new Promise<void>((resolve, reject) => {
      function finish(error?: Error) {
        clearTimeout(timeout);
        pc.removeEventListener("icegatheringstatechange", changed);
        if (error) reject(error);
        else resolve();
      }
      function changed() {
        if (pc.iceGatheringState === "complete") finish();
      }
      const timeout = setTimeout(() => finish(new Error("Upłynął czas wyszukiwania adresów LAN.")), 12_000);
      pc.addEventListener("icegatheringstatechange", changed);
      changed();
    });
  }
  const sdp = pc.localDescription?.sdp;
  if (!sdp || !/^a=candidate:/m.test(sdp)) throw new Error("Przeglądarka nie udostępniła adresu LAN.");
  return sdp;
}

/** One manually negotiated, ordered RTC link for a single chat. Never uses STUN/TURN. */
export class LanLink {
  private readonly pc = new RTCPeerConnection({ iceServers: [] });
  private channel?: RTCDataChannel;
  private readonly session: string;
  private frames = "";
  peer = "";
  code = "";

  constructor(
    private readonly chat: ChatRuntime,
    private readonly receive: (packet: string) => void,
    private readonly changed: () => void,
    private readonly ended: () => void,
    readonly target: string,
    offer?: LanCode,
  ) {
    this.session = offer?.session ?? bytesToBase32(crypto.getRandomValues(new Uint8Array(16)));
    this.pc.onconnectionstatechange = () => {
      if (this.pc.connectionState === "failed") this.close();
    };
    if (offer) {
      this.peer = offer.from;
      this.pc.ondatachannel = e => this.bind(e.channel);
    } else {
      this.bind(this.pc.createDataChannel("quantum-lan-v1"));
    }
  }

  async makeCode(offer?: LanCode) {
    if (offer) await this.pc.setRemoteDescription({ type: "offer", sdp: offer.sdp });
    const type = offer ? "answer" : "offer";
    const sdp = await localDescription(this.pc, type);
    this.code = signCode({ protocol: "quantum-lan-v1", groupId: this.chat.chat.groupId,
      session: this.session, from: this.chat.chat.mySlug, to: this.target, type, sdp }, this.chat);
    return this.code;
  }

  async finish(answer: LanCode) {
    if (answer.type !== "answer" || answer.session !== this.session || answer.from !== this.target || this.pc.signalingState !== "have-local-offer") {
      throw new Error("Odpowiedź nie pasuje do bieżącego zaproszenia.");
    }
    this.peer = answer.from;
    await this.pc.setRemoteDescription({ type: "answer", sdp: answer.sdp });
  }

  get open() { return this.channel?.readyState === "open"; }

  private bind(channel: RTCDataChannel) {
    if (this.channel || channel.label !== "quantum-lan-v1") { channel.close(); return; }
    this.channel = channel;
    channel.onopen = this.changed;
    channel.onclose = () => this.close();
    channel.onmessage = ({ data }) => {
      if (typeof data !== "string" || data.length > FRAME_SIZE + 1 ||
          this.frames.length + data.length > PACKET_LIMIT + 1 || !["+","="].includes(data[0])) {
        this.close();
        return;
      }
      this.frames += data.slice(1);
      if (data[0] === "=") {
        const packet = this.frames;
        this.frames = "";
        this.receive(packet);
      }
    };
  }

  send(packet: string) {
    const channel = this.channel;
    if (!channel || !this.open || packet.length > PACKET_LIMIT || channel.bufferedAmount > PACKET_LIMIT) {
      throw new Error("Łącze LAN jest niedostępne lub zajęte.");
    }
    // Close after a partial send so the next attempt cannot append to an incomplete packet.
    try {
      for (let i = 0; i < packet.length; i += FRAME_SIZE) {
        channel.send((i + FRAME_SIZE >= packet.length ? "=" : "+") + packet.slice(i, i + FRAME_SIZE));
      }
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close() {
    if (this.channel) {
      this.channel.onclose = this.channel.onopen = this.channel.onmessage = null;
      this.channel.close();
    }
    this.pc.onconnectionstatechange = this.pc.ondatachannel = null;
    this.pc.close();
    this.ended();
  }
}
