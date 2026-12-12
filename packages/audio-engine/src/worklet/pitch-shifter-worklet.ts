import { PITCH_KERNEL_WASM_BYTES } from '../wasm/pitch-kernel-wasm.js';

export const PITCH_SHIFTER_WORKLET_NAME = 'spotke-pitch-shifter';

/**
 * Código auto-contido do AudioWorkletProcessor carregado via Blob URL para funcionar
 * 100% offline em PWA (sem dependência de rede ou caminho estático externo).
 */
const WORKLET_PROCESSOR_SOURCE = `
class SpotkeOverlapAddChannel {
  constructor(bufferSize) {
    this.size = bufferSize;
    this.mask = bufferSize - 1;
    this.ring = new Float32Array(bufferSize);
    this.writeIndex = 0;
    this.phase0 = 0;
    this.phase1 = 0.5;
  }

  readInterp(delay, lerpFn) {
    const pos = this.writeIndex - delay;
    const base = Math.floor(pos);
    const frac = pos - base;
    const s0 = this.ring[base & this.mask] || 0;
    const s1 = this.ring[(base + 1) & this.mask] || 0;
    return lerpFn(s0, s1, frac);
  }
}

class SpotkePitchShifterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: 'pitchRatio',
        defaultValue: 1,
        minValue: 0.75,
        maxValue: 1.35,
        automationRate: 'k-rate',
      },
    ];
  }

  constructor(options) {
    super();
    this.channels = [new SpotkeOverlapAddChannel(2048), new SpotkeOverlapAddChannel(2048)];
    this.wasmBackend = 'js-fallback';
    this.lerpFn = (a, b, t) => a + (b - a) * t;
    this.mixHannFn = (s0, w0, s1, w1) => s0 * w0 + s1 * w1;

    const wasmBytes = options && options.processorOptions && options.processorOptions.wasmBytes;
    if (wasmBytes && typeof WebAssembly !== 'undefined') {
      WebAssembly.instantiate(new Uint8Array(wasmBytes).buffer, {})
        .then((res) => {
          const ex = res.instance.exports;
          if (typeof ex.lerp === 'function' && typeof ex.mix_hann === 'function') {
            this.lerpFn = ex.lerp;
            this.mixHannFn = ex.mix_hann;
            this.wasmBackend = 'wasm';
            this.port.postMessage({ type: 'kernel-ready', backend: 'wasm' });
          }
        })
        .catch(() => {
          this.port.postMessage({ type: 'kernel-ready', backend: 'js-fallback' });
        });
    }
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const ratioArr = parameters.pitchRatio;
    const pitchRatio = ratioArr && ratioArr.length > 0 ? ratioArr[0] : 1;
    const isPassthrough = Math.abs(pitchRatio - 1) < 0.0001;

    while (this.channels.length < output.length) {
      this.channels.push(new SpotkeOverlapAddChannel(2048));
    }

    for (let ch = 0; ch < output.length; ch++) {
      const outCh = output[ch];
      const inCh = input && input[ch] ? input[ch] : input && input[0] ? input[0] : null;
      const state = this.channels[ch];
      if (!inCh) {
        outCh.fill(0);
        continue;
      }

      if (isPassthrough) {
        for (let i = 0; i < outCh.length; i++) {
          const sample = inCh[i];
          state.ring[state.writeIndex & state.mask] = sample;
          state.writeIndex = (state.writeIndex + 1) & state.mask;
          outCh[i] = sample;
        }
        continue;
      }

      const phaseStep = (1 - pitchRatio) / state.size;
      for (let i = 0; i < outCh.length; i++) {
        state.ring[state.writeIndex & state.mask] = inCh[i];
        const s0 = state.readInterp(state.phase0 * state.size, this.lerpFn);
        const s1 = state.readInterp(state.phase1 * state.size, this.lerpFn);
        const w0 = 0.5 * (1 - Math.cos(2 * Math.PI * state.phase0));
        const w1 = 0.5 * (1 - Math.cos(2 * Math.PI * state.phase1));
        outCh[i] = this.mixHannFn(s0, w0, s1, w1);
        state.writeIndex = (state.writeIndex + 1) & state.mask;
        state.phase0 = (state.phase0 + phaseStep + 1) % 1;
        state.phase1 = (state.phase0 + 0.5) % 1;
      }
    }

    return true;
  }
}

registerProcessor('${PITCH_SHIFTER_WORKLET_NAME}', SpotkePitchShifterProcessor);
`;

export function createPitchShifterWorkletBlobUrl(): string {
  const blob = new Blob([WORKLET_PROCESSOR_SOURCE], { type: 'application/javascript' });
  return URL.createObjectURL(blob);
}

export function getPitchKernelWasmBytesCopy(): Uint8Array {
  return new Uint8Array(PITCH_KERNEL_WASM_BYTES);
}
