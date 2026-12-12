import { PITCH_MAX_SEMITONES, PITCH_MIN_SEMITONES } from '@spotke/shared';
import { createJsFallbackKernel, type PitchWasmKernel } from '../wasm/pitch-kernel-wasm.js';

export function clampPitchSemitones(semitones: number): number {
  const rounded = Math.round(semitones);
  return Math.max(PITCH_MIN_SEMITONES, Math.min(PITCH_MAX_SEMITONES, rounded));
}

export function semitonesToPitchRatio(semitones: number): number {
  const clamped = Math.max(PITCH_MIN_SEMITONES, Math.min(PITCH_MAX_SEMITONES, semitones));
  if (clamped === 0) return 1;
  return Math.pow(2, clamped / 12);
}

/**
 * Processador mono de pitch shifting em tempo real baseado em Overlap-Add (janela de Hann)
 * com ring buffer duplo, mantendo a duração e o BPM originais inalterados.
 */
export class OverlapAddPitchShifter {
  private readonly bufferSize: number;
  private readonly bufferMask: number;
  private readonly halfWindow: number;
  private readonly ring: Float32Array;
  private writeIndex = 0;
  private phase0 = 0;
  private phase1: number;
  private kernel: PitchWasmKernel;

  constructor(bufferSize = 2048, kernel: PitchWasmKernel = createJsFallbackKernel()) {
    // Garante potência de 2 para indexação rápida por máscara bit a bit.
    const size = Math.max(512, 1 << Math.ceil(Math.log2(bufferSize)));
    this.bufferSize = size;
    this.bufferMask = size - 1;
    this.halfWindow = size >> 1;
    this.ring = new Float32Array(size);
    this.phase1 = this.halfWindow;
    this.kernel = kernel;
  }

  setKernel(kernel: PitchWasmKernel): void {
    this.kernel = kernel;
  }

  reset(): void {
    this.ring.fill(0);
    this.writeIndex = 0;
    this.phase0 = 0;
    this.phase1 = this.halfWindow;
  }

  private readInterpolated(delaySamples: number): number {
    const readPos = this.writeIndex - delaySamples;
    const base = Math.floor(readPos);
    const frac = readPos - base;
    const idx0 = base & this.bufferMask;
    const idx1 = (base + 1) & this.bufferMask;
    const s0 = this.ring[idx0] ?? 0;
    const s1 = this.ring[idx1] ?? 0;
    return this.kernel.lerp(s0, s1, frac);
  }

  processBlock(input: Float32Array, output: Float32Array, pitchRatio: number): void {
    const length = Math.min(input.length, output.length);

    if (Math.abs(pitchRatio - 1) < 1e-4) {
      for (let i = 0; i < length; i++) {
        const sample = input[i] ?? 0;
        this.ring[this.writeIndex & this.bufferMask] = sample;
        this.writeIndex = (this.writeIndex + 1) & this.bufferMask;
        output[i] = sample;
      }
      return;
    }

    const phaseStep = (1 - pitchRatio) / this.bufferSize;

    for (let i = 0; i < length; i++) {
      const sample = input[i] ?? 0;
      this.ring[this.writeIndex & this.bufferMask] = sample;

      const delay0 = this.phase0 * this.bufferSize;
      const delay1 = this.phase1 * this.bufferSize;

      const out0 = this.readInterpolated(delay0);
      const out1 = this.readInterpolated(delay1);

      // Janela triangular/Hann complementar cuja soma é constante (= 1.0)
      const w0 = 0.5 * (1 - Math.cos(2 * Math.PI * this.phase0));
      const w1 = 0.5 * (1 - Math.cos(2 * Math.PI * this.phase1));

      output[i] = this.kernel.mixHann(out0, w0, out1, w1);

      this.writeIndex = (this.writeIndex + 1) & this.bufferMask;
      this.phase0 = (this.phase0 + phaseStep + 1) % 1;
      this.phase1 = (this.phase0 + 0.5) % 1;
    }
  }
}
