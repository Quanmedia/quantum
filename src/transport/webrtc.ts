/**
 * Thin WebRTC wrapper for voice calls.
 *
 * Uses only free STUN servers (no TURN — paid; ~10 % of users behind
 * symmetric NAT won't connect, and that's an accepted trade-off).
 *
 * Signaling happens through the existing Nostr encrypted transport —
 * this module only wraps RTCPeerConnection lifecycle.
 */

const STUN_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
  { urls: "stun:stun3.l.google.com:19302" },
];

export type PeerEvents = {
  onIceCandidate: (candidate: RTCIceCandidate) => void;
  onTrack?: (track: MediaStreamTrack, stream: MediaStream) => void;
  onStateChange?: (state: RTCPeerConnectionState) => void;
};

export class PeerConnection {
  pc: RTCPeerConnection;

  constructor(events: PeerEvents) {
    this.pc = new RTCPeerConnection({ iceServers: STUN_SERVERS });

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
    return offer;
  }

  async acceptOffer(offer: RTCSessionDescriptionInit): Promise<RTCSessionDescriptionInit> {
    await this.pc.setRemoteDescription(offer);
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    return answer;
  }

  async acceptAnswer(answer: RTCSessionDescriptionInit): Promise<void> {
    await this.pc.setRemoteDescription(answer);
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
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
