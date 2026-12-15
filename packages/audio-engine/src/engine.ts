import {
  clampPitchSemitones,
  semitonesToPitchRatio,
} from './dsp/pitch-shifter-dsp.js';
import {
  createPitchShifterWorkletBlobUrl,
  getPitchKernelWasmBytesCopy,
  PITCH_SHIFTER_WORKLET_NAME,
} from './worklet/pitch-shifter-worklet.js';

export type EnginePlaybackStatus = 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'ended';

export interface EngineCapabilities {
  pitchShiftingAvailable: boolean;
  pitchBackend: 'audio-worklet-wasm' | 'audio-worklet-js' | 'bypass-fallback';
}

export interface KaraokeEngineState {
  status: EnginePlaybackStatus;
  currentTimeMs: number;
  durationMs: number;
  vocalGuideGain: number;
  masterVolume: number;
  pitchSemitones: number;
  capabilities: EngineCapabilities;
}

export interface AudioEngineOptions {
  createAudioContext?: () => AudioContext;
  onEnded?: () => void;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Motor Web Audio API de reprodução dual-stem sincronizada (instrumental + guia vocal).
 * Restrição obrigatória de domínio: NUNCA acessa ou roteia microfone via software;
 * microfones entram fisicamente na mesa de som analógica do bar em paralelo com a saída da TV Box.
 */
export class DualStemKaraokeEngine {
  private readonly createAudioContextFactory: () => AudioContext;
  private readonly onEndedCallback?: () => void;
  private readonly listeners = new Set<(state: KaraokeEngineState) => void>();

  private ctx: AudioContext | null = null;
  private instrumentalGain: GainNode | null = null;
  private vocalGain: GainNode | null = null;
  private mixBus: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private pitchWorkletNode: AudioWorkletNode | null = null;
  private workletLoaded = false;

  private instrumentalBuffer: AudioBuffer | null = null;
  private vocalsBuffer: AudioBuffer | null = null;
  private activeInstrumentalSource: AudioBufferSourceNode | null = null;
  private activeVocalsSource: AudioBufferSourceNode | null = null;

  private status: EnginePlaybackStatus = 'idle';
  private durationMs = 0;
  private offsetMs = 0;
  private startedAudioCtxTimeSec = 0;
  private playGeneration = 0;

  private vocalGuideGainValue = 0.25;
  private masterVolumeValue = 0.9;
  private pitchSemitonesValue = 0;
  private capabilities: EngineCapabilities = {
    pitchShiftingAvailable: false,
    pitchBackend: 'bypass-fallback',
  };

  constructor(options: AudioEngineOptions = {}) {
    this.createAudioContextFactory =
      options.createAudioContext ??
      (() => {
        const AudioCtx =
          globalThis.AudioContext ??
          (globalThis as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) {
          throw new Error('Web Audio API indisponível neste navegador.');
        }
        return new AudioCtx({ latencyHint: 'playback' });
      });
    this.onEndedCallback = options.onEnded;
  }

  private async ensureGraph(): Promise<AudioContext> {
    if (this.ctx) {
      return this.ctx;
    }

    const ctx = this.createAudioContextFactory();
    const instrumentalGain = ctx.createGain();
    const vocalGain = ctx.createGain();
    const mixBus = ctx.createGain();
    const masterGain = ctx.createGain();

    instrumentalGain.gain.value = 1;
    vocalGain.gain.value = this.vocalGuideGainValue;
    mixBus.gain.value = 1;
    masterGain.gain.value = this.masterVolumeValue;

    instrumentalGain.connect(mixBus);
    vocalGain.connect(mixBus);

    // Tenta registrar AudioWorklet pós-mix (economiza CPU e preserva fase entre stems).
    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        if (!this.workletLoaded) {
          const blobUrl = createPitchShifterWorkletBlobUrl();
          try {
            await ctx.audioWorklet.addModule(blobUrl);
            this.workletLoaded = true;
          } finally {
            URL.revokeObjectURL(blobUrl);
          }
        }

        const workletNode = new AudioWorkletNode(ctx, PITCH_SHIFTER_WORKLET_NAME, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          processorOptions: {
            wasmBytes: getPitchKernelWasmBytesCopy(),
          },
        });

        workletNode.port.onmessage = (event: MessageEvent<{ type?: string; backend?: string }>) => {
          if (event.data?.type === 'kernel-ready') {
            this.capabilities = {
              pitchShiftingAvailable: true,
              pitchBackend:
                event.data.backend === 'wasm' ? 'audio-worklet-wasm' : 'audio-worklet-js',
            };
            this.emitState();
          }
        };

        const pitchParam = workletNode.parameters.get('pitchRatio');
        if (pitchParam) {
          pitchParam.value = semitonesToPitchRatio(this.pitchSemitonesValue);
        }

        mixBus.connect(workletNode);
        workletNode.connect(masterGain);

        this.pitchWorkletNode = workletNode;
        this.capabilities = {
          pitchShiftingAvailable: true,
          pitchBackend: 'audio-worklet-wasm',
        };
      } catch {
        // Fallback seguro: mantém reprodução dual-stem + controle de guia vocal sem pitch shifting.
        mixBus.connect(masterGain);
        this.capabilities = {
          pitchShiftingAvailable: false,
          pitchBackend: 'bypass-fallback',
        };
      }
    } else {
      mixBus.connect(masterGain);
      this.capabilities = {
        pitchShiftingAvailable: false,
        pitchBackend: 'bypass-fallback',
      };
    }

    masterGain.connect(ctx.destination);

    this.ctx = ctx;
    this.instrumentalGain = instrumentalGain;
    this.vocalGain = vocalGain;
    this.mixBus = mixBus;
    this.masterGain = masterGain;

    return ctx;
  }

  async loadStems(instrumentalData: ArrayBuffer, vocalsData?: ArrayBuffer | null): Promise<void> {
    this.stopSourcesOnly();
    this.status = 'loading';
    this.offsetMs = 0;
    this.durationMs = 0;
    this.emitState();

    const ctx = await this.ensureGraph();
    const hasVocals = Boolean(vocalsData && vocalsData.byteLength > 0);
    const [instBuf, vocBuf] = await Promise.all([
      ctx.decodeAudioData(instrumentalData.slice(0)),
      hasVocals && vocalsData ? ctx.decodeAudioData(vocalsData.slice(0)) : Promise.resolve(null),
    ]);

    this.instrumentalBuffer = instBuf;
    this.vocalsBuffer = vocBuf;
    this.durationMs = Math.round(Math.max(instBuf.duration, vocBuf?.duration ?? 0) * 1000);
    this.offsetMs = 0;
    this.status = 'ready';
    this.emitState();
  }

  async unlockAudio(): Promise<void> {
    const ctx = await this.ensureGraph();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
  }

  async play(): Promise<void> {
    if (!this.instrumentalBuffer) {
      throw new Error('Nenhuma música carregada no motor de áudio.');
    }
    if (this.status === 'playing') return;

    const ctx = await this.ensureGraph();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    if (this.status === 'ended' || this.offsetMs >= this.durationMs) {
      this.offsetMs = 0;
    }

    this.stopSourcesOnly();

    const instSrc = ctx.createBufferSource();
    instSrc.buffer = this.instrumentalBuffer;
    const vocSrc = this.vocalsBuffer ? ctx.createBufferSource() : null;
    if (vocSrc && this.vocalsBuffer) {
      vocSrc.buffer = this.vocalsBuffer;
    }

    if (this.instrumentalGain) {
      instSrc.connect(this.instrumentalGain);
    }
    if (vocSrc && this.vocalGain) {
      vocSrc.connect(this.vocalGain);
    }

    const generation = ++this.playGeneration;
    const startAtSec = ctx.currentTime + 0.02;
    const offsetSec = Math.max(0, this.offsetMs / 1000);

    instSrc.onended = () => {
      if (this.playGeneration !== generation || this.status !== 'playing') {
        return;
      }
      this.offsetMs = this.durationMs;
      this.status = 'ended';
      this.activeInstrumentalSource = null;
      this.activeVocalsSource = null;
      this.emitState();
      this.onEndedCallback?.();
    };

    // Ambos os stems iniciam no mesmo timestamp de hardware para manter sincronismo em fase.
    instSrc.start(startAtSec, offsetSec);
    vocSrc?.start(startAtSec, offsetSec);

    this.activeInstrumentalSource = instSrc;
    this.activeVocalsSource = vocSrc;
    this.startedAudioCtxTimeSec = startAtSec;
    this.status = 'playing';
    this.emitState();
  }

  pause(): void {
    if (this.status !== 'playing') return;
    this.offsetMs = this.getCurrentTimeMs();
    this.playGeneration++;
    this.stopSourcesOnly();
    this.status = 'paused';
    this.emitState();
  }

  async seek(targetMs: number): Promise<void> {
    const clampedMs = Math.max(0, Math.min(this.durationMs, Math.round(targetMs)));
    const wasPlaying = this.status === 'playing';
    this.playGeneration++;
    this.stopSourcesOnly();
    this.offsetMs = clampedMs;
    if (wasPlaying) {
      this.status = 'paused';
      await this.play();
    } else {
      this.status = this.instrumentalBuffer ? 'paused' : 'idle';
      this.emitState();
    }
  }

  stop(): void {
    this.playGeneration++;
    this.stopSourcesOnly();
    this.offsetMs = 0;
    this.status = this.instrumentalBuffer ? 'ready' : 'idle';
    this.emitState();
  }

  setVocalGuideGain(gain: number): void {
    const next = clampUnit(gain);
    this.vocalGuideGainValue = next;
    if (this.vocalGain && this.ctx) {
      this.vocalGain.gain.setTargetAtTime(next, this.ctx.currentTime, 0.015);
    }
    this.emitState();
  }

  setMasterVolume(volume: number): void {
    const next = clampUnit(volume);
    this.masterVolumeValue = next;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(next, this.ctx.currentTime, 0.015);
    }
    this.emitState();
  }

  setPitchSemitones(semitones: number): void {
    const clamped = clampPitchSemitones(semitones);
    this.pitchSemitonesValue = clamped;
    const pitchParam = this.pitchWorkletNode?.parameters.get('pitchRatio');
    if (pitchParam && this.ctx) {
      pitchParam.setValueAtTime(semitonesToPitchRatio(clamped), this.ctx.currentTime);
    }
    this.emitState();
  }

  getCurrentTimeMs(): number {
    if (this.status !== 'playing' || !this.ctx) {
      return this.offsetMs;
    }
    const elapsedSec = Math.max(0, this.ctx.currentTime - this.startedAudioCtxTimeSec);
    return Math.min(this.durationMs, Math.round(this.offsetMs + elapsedSec * 1000));
  }

  getState(): KaraokeEngineState {
    return {
      status: this.status,
      currentTimeMs: this.getCurrentTimeMs(),
      durationMs: this.durationMs,
      vocalGuideGain: this.vocalGuideGainValue,
      masterVolume: this.masterVolumeValue,
      pitchSemitones: this.pitchSemitonesValue,
      capabilities: { ...this.capabilities },
    };
  }

  subscribe(listener: (state: KaraokeEngineState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  async dispose(): Promise<void> {
    this.playGeneration++;
    this.stopSourcesOnly();
    this.pitchWorkletNode?.disconnect();
    this.mixBus?.disconnect();
    this.instrumentalGain?.disconnect();
    this.vocalGain?.disconnect();
    this.masterGain?.disconnect();
    if (this.ctx) {
      await this.ctx.close();
    }
    this.ctx = null;
    this.listeners.clear();
  }

  private stopSourcesOnly(): void {
    if (this.activeInstrumentalSource) {
      this.activeInstrumentalSource.onended = null;
      try {
        this.activeInstrumentalSource.stop();
      } catch {
        // Fonte já encerrada
      }
      this.activeInstrumentalSource.disconnect();
      this.activeInstrumentalSource = null;
    }

    if (this.activeVocalsSource) {
      try {
        this.activeVocalsSource.stop();
      } catch {
        // Fonte já encerrada
      }
      this.activeVocalsSource.disconnect();
      this.activeVocalsSource = null;
    }
  }

  private emitState(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
