import { describe, expect, it } from 'vitest';
import {
  clampPitchSemitones,
  OverlapAddPitchShifter,
  semitonesToPitchRatio,
} from '../dsp/pitch-shifter-dsp.js';
import {
  instantiatePitchWasmKernel,
  PITCH_KERNEL_WASM_BYTES,
} from '../wasm/pitch-kernel-wasm.js';

describe('PitchShifter DSP e Kernel WASM embutido', () => {
  it('instancia o módulo WebAssembly embutido válido e executa lerp/mixHann', async () => {
    expect(WebAssembly.validate(PITCH_KERNEL_WASM_BYTES)).toBe(true);
    const kernel = await instantiatePitchWasmKernel();
    expect(kernel.backend).toBe('wasm');
    expect(kernel.lerp(1, 3, 0.5)).toBeCloseTo(2, 5);
    expect(kernel.mixHann(0.8, 0.25, 0.4, 0.75)).toBeCloseTo(0.5, 5);
  });

  it('limita semitons entre -4 e +4 e calcula razão de frequência musical', () => {
    expect(clampPitchSemitones(-9)).toBe(-4);
    expect(clampPitchSemitones(9)).toBe(4);
    expect(clampPitchSemitones(2.4)).toBe(2);

    expect(semitonesToPitchRatio(0)).toBe(1);
    expect(semitonesToPitchRatio(4)).toBeCloseTo(Math.pow(2, 4 / 12), 6);
    expect(semitonesToPitchRatio(-4)).toBeCloseTo(Math.pow(2, -4 / 12), 6);
  });

  it('faz passthrough bit-exato quando pitchRatio é 1 (0 semitons)', async () => {
    const kernel = await instantiatePitchWasmKernel();
    const shifter = new OverlapAddPitchShifter(1024, kernel);
    const input = new Float32Array([0.1, -0.25, 0.5, -0.75, 0.9]);
    const output = new Float32Array(input.length);

    shifter.processBlock(input, output, 1);
    expect(Array.from(output)).toEqual(Array.from(input));
  });

  it('processa bloco com pitch +3 semitons sem gerar NaN/clipping', async () => {
    const kernel = await instantiatePitchWasmKernel();
    const shifter = new OverlapAddPitchShifter(2048, kernel);
    const input = new Float32Array(4096);
    const output = new Float32Array(4096);

    for (let i = 0; i < input.length; i++) {
      input[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 44100);
    }

    shifter.processBlock(input, output, semitonesToPitchRatio(3));
    for (let i = 0; i < output.length; i++) {
      const sample = output[i] ?? 0;
      expect(Number.isFinite(sample)).toBe(true);
      expect(Math.abs(sample)).toBeLessThanOrEqual(1.01);
    }
  });
});
