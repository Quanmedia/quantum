/**
 * Thin WebRTC wrapper for voice calls.
 *
 * Signalling travels through the authenticated Quantum packet transport.
 */

const STUN_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
  { urls: "stun:stun3.l.google.com:19302" },
];

// Credentials stay in this tab's memory. LAN-only calls never contact an ICE server.
let turnServer: RTCIceServer | null = null;
export function getTurnServer() { return turnServer; }
export function setTurnServer(url: string, username: string, credential: string) {
  const uri = url.trim();
  if (!uri) { turnServer = null; return; }
  if (!/^turns?:[^\s/@?#]+(?:\?transport=(?:tcp|udp))?$/i.test(uri) || !username || !credential) {
    throw new Error("Podaj adres turn: lub turns:, użytkownika i hasło.");
  }
  // Validate URI/credentials with the implementation that will use them.
  const config = { urls: uri, username, credential };
  new RTCPeerConnection({ iceServers: [config] }).close();
  turnServer = config;
}

export type PeerEvents = {
  onIceCandidate: (candidate: RTCIceCandidate) => void;
  onTrack?: (track: MediaStreamTrack, stream: MediaStream) => void;
  onStateChange?: (state: RTCPeerConnectionState) => void;
};

export class PeerConnection {
  pc: RTCPeerConnection;

  private waiting: RTCIceCandidateInit[] = [];
  constructor(events: PeerEvents, lanOnly = false) {
    const iceServers = lanOnly ? [] : [...STUN_SERVERS, ...(turnServer ? [turnServer] : [])];
    this.pc = new RTCPeerConnection({ iceServers });

    this.pc.onicecandidate = (e) => {
      if (e.candidate) events.onIceCandidate(e.candidate);
    };

    this.pc.ontrack = (e) => {
      events.onTrack?.(e.track, e.streams[0]);
    };

    this.pc.onconnectionstatechange = () => {
      events.onStateChange?.(this.pc.connectionState);
    };
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    return this.gatherDescription();
  }

  async acceptOffer(offer: RTCSessionDescriptionInit): Promise<RTCSessionDescriptionInit> {
    await this.pc.setRemoteDescription(offer);
    await this.addWaitingCandidates();
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    return this.gatherDescription();
  }

  async acceptAnswer(answer: RTCSessionDescriptionInit): Promise<void> {
    await this.pc.setRemoteDescription(answer);
    await this.addWaitingCandidates();
  }

  // Include early host candidates in SDP. This also reaches older clients
  // that drop trickled candidates received before the user answers.
  private async gatherDescription(): Promise<RTCSessionDescriptionInit> {
    if (this.pc.iceGatheringState !== "complete") {
      await new Promise<void>(resolve => {
        const done = () => {
          clearTimeout(timer);
          this.pc.removeEventListener("icegatheringstatechange", changed);
          resolve();
        };
        const changed = () => { if (this.pc.iceGatheringState === "complete") done(); };
        const timer = setTimeout(done, 3000);
        this.pc.addEventListener("icegatheringstatechange", changed);
        changed();
      });
    }
    if (!this.pc.localDescription) throw new Error("Brak lokalnego opisu połączenia.");
    return this.pc.localDescription.toJSON();
  }

  private async addWaitingCandidates() {
    for (const candidate of this.waiting.splice(0)) await this.addIceCandidate(candidate);
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc.remoteDescription) {
      if (this.waiting.length < 64) this.waiting.push(candidate);
      return;
    }
    try {
      await this.pc.addIceCandidate(candidate);
    } catch {
      // Ignore candidates that arrive after close / in wrong state —
      // this is normal during rapid negotiation.
    }
  }

  addTrack(track: MediaStreamTrack, stream: MediaStream): void {
    this.pc.addTrack(track, stream);
  }

  get connectionState(): RTCPeerConnectionState {
    return this.pc.connectionState;
  }

  close(): void {
    this.waiting.length = 0;
    this.pc.onconnectionstatechange = this.pc.ontrack = this.pc.onicecandidate = null;
    try {
      this.pc.close();
    } catch {
      /* noop */
    }
  }
}

/** Request microphone access. Throws if denied. */
export async function getMicStream(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  });
}
