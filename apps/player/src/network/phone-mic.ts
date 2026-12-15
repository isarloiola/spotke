/**
 * Receptor EXPERIMENTAL do microfone do celular (WebRTC).
 * Exceção autorizada ao AGENTS.md §3: a voz do celular chega por rede e tem atraso
 * perceptível. O motor de áudio (`@spotke/audio-engine`) continua sem capturar microfone;
 * aqui apenas REPRODUZIMOS o stream remoto recebido, com ganho ajustável.
 */
export interface PhoneMicSignal {
  clientId: string;
  role: 'phone' | 'player';
  kind: 'offer' | 'answer' | 'candidate' | 'hangup';
  data?: unknown;
}

export interface PhoneMicReceiverOptions {
  sendSignal: (msg: Omit<PhoneMicSignal, 'role'>) => Promise<void>;
  onStatus?: (live: boolean) => void;
}

export class PhoneMicReceiver {
  private pc: RTCPeerConnection | null = null;
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private activeClientId: string | null = null;
  private gainValue = 1;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private hasRemote = false;

  constructor(private readonly options: PhoneMicReceiverOptions) {}

  setGain(value: number): void {
    this.gainValue = Math.max(0, Math.min(2, value));
    if (this.gain && this.ctx) {
      this.gain.gain.setTargetAtTime(this.gainValue, this.ctx.currentTime, 0.015);
    }
  }

  async handleSignal(msg: PhoneMicSignal): Promise<void> {
    if (msg.role !== 'phone') return;

    if (msg.kind === 'offer') {
      // Um celular por vez: nova oferta substitui a anterior.
      this.teardown(true);
      this.activeClientId = msg.clientId;
      await this.acceptOffer(msg.data as RTCSessionDescriptionInit);
      return;
    }

    if (msg.clientId !== this.activeClientId || !this.pc) return;

    if (msg.kind === 'candidate') {
      const cand = msg.data as RTCIceCandidateInit;
      if (this.hasRemote) await this.pc.addIceCandidate(cand).catch(() => undefined);
      else this.pendingCandidates.push(cand);
    } else if (msg.kind === 'hangup') {
      this.teardown(false);
    }
  }

  dispose(): void {
    this.teardown(true);
  }

  private async acceptOffer(offer: RTCSessionDescriptionInit): Promise<void> {
    const clientId = this.activeClientId;
    if (!clientId) return;

    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    this.pc = pc;

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        void this.options
          .sendSignal({ clientId, kind: 'candidate', data: e.candidate.toJSON() })
          .catch(() => undefined);
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      // Menor buffer possível para reduzir atraso (quando suportado pelo navegador).
      const receiver = e.receiver as RTCRtpReceiver & {
        jitterBufferTarget?: number | null;
        playoutDelayHint?: number;
      };
      try {
        receiver.jitterBufferTarget = 0;
        receiver.playoutDelayHint = 0;
      } catch {
        // não suportado
      }

      // Chrome só entrega áudio remoto se ele estiver ligado a um elemento de mídia.
      const el = new Audio();
      el.srcObject = stream;
      el.muted = true;
      void el.play().catch(() => undefined);
      this.audioEl = el;

      const ctx = new AudioContext({ latencyHint: 'interactive' });
      void ctx.resume();
      const source = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      gain.gain.value = this.gainValue;
      source.connect(gain);
      gain.connect(ctx.destination);
      this.ctx = ctx;
      this.source = source;
      this.gain = gain;
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') this.options.onStatus?.(true);
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.options.onStatus?.(false);
      }
    };

    await pc.setRemoteDescription(offer);
    this.hasRemote = true;
    for (const c of this.pendingCandidates) await pc.addIceCandidate(c).catch(() => undefined);
    this.pendingCandidates = [];

    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await this.options.sendSignal({
      clientId,
      kind: 'answer',
      data: { type: answer.type, sdp: answer.sdp },
    });
  }

  private teardown(notifyPhone: boolean): void {
    const clientId = this.activeClientId;
    if (notifyPhone && clientId && this.pc) {
      void this.options.sendSignal({ clientId, kind: 'hangup' }).catch(() => undefined);
    }
    this.source?.disconnect();
    this.gain?.disconnect();
    void this.ctx?.close().catch(() => undefined);
    if (this.audioEl) {
      this.audioEl.srcObject = null;
      this.audioEl = null;
    }
    this.pc?.close();
    this.pc = null;
    this.ctx = null;
    this.gain = null;
    this.source = null;
    this.activeClientId = null;
    this.pendingCandidates = [];
    this.hasRemote = false;
    this.options.onStatus?.(false);
  }
}
