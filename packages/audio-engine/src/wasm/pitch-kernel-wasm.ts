export interface PitchWasmKernel {
  lerp(a: number, b: number, t: number): number;
  mixHann(s0: number, w0: number, s1: number, w1: number): number;
  backend: 'wasm' | 'js-fallback';
}

/**
 * Binário WebAssembly auto-contido (zero fetch externo, 100% offline):
 * - func 0 `lerp(a: f32, b: f32, t: f32) -> f32` = a + (b - a) * t
 * - func 1 `mix_hann(s0: f32, w0: f32, s1: f32, w1: f32) -> f32` = s0 * w0 + s1 * w1
 */
export const PITCH_KERNEL_WASM_BYTES = new Uint8Array([
  // Header WASM v1
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  // Section 1 (Type): 16 bytes -> 2 assinaturas
  0x01, 0x10, 0x02,
  // Type 0: (f32, f32, f32) -> f32
  0x60, 0x03, 0x7d, 0x7d, 0x7d, 0x01, 0x7d,
  // Type 1: (f32, f32, f32, f32) -> f32
  0x60, 0x04, 0x7d, 0x7d, 0x7d, 0x7d, 0x01, 0x7d,
  // Section 3 (Function): [type 0, type 1]
  0x03, 0x03, 0x02, 0x00, 0x01,
  // Section 7 (Export): "lerp" -> func 0, "mix_hann" -> func 1
  0x07, 0x13, 0x02,
  0x04, 0x6c, 0x65, 0x72, 0x70, 0x00, 0x00,
  0x08, 0x6d, 0x69, 0x78, 0x5f, 0x68, 0x61, 0x6e, 0x6e, 0x00, 0x01,
  // Section 10 (Code): 29 bytes -> 2 corpos
  0x0a, 0x1d, 0x02,
  // Body 0 (13 bytes): a + (b - a) * t
  0x0d, 0x00, 0x20, 0x00, 0x20, 0x01, 0x20, 0x00, 0x93, 0x20, 0x02, 0x94, 0x92, 0x0b,
  // Body 1 (13 bytes): s0 * w0 + s1 * w1
  0x0d, 0x00, 0x20, 0x00, 0x20, 0x01, 0x94, 0x20, 0x02, 0x20, 0x03, 0x94, 0x92, 0x0b,
]);

export function createJsFallbackKernel(): PitchWasmKernel {
  return {
    backend: 'js-fallback',
    lerp(a: number, b: number, t: number): number {
      return a + (b - a) * t;
    },
    mixHann(s0: number, w0: number, s1: number, w1: number): number {
      return s0 * w0 + s1 * w1;
    },
  };
}

interface WasmKernelExports {
  lerp(a: number, b: number, t: number): number;
  mix_hann(s0: number, w0: number, s1: number, w1: number): number;
}

export async function instantiatePitchWasmKernel(
  bytes: Uint8Array = PITCH_KERNEL_WASM_BYTES,
): Promise<PitchWasmKernel> {
  if (typeof WebAssembly === 'undefined' || typeof WebAssembly.instantiate !== 'function') {
    return createJsFallbackKernel();
  }

  try {
    const bufferCopy = new Uint8Array(bytes).buffer;
    const result = await WebAssembly.instantiate(bufferCopy, {});
    const exportsObj = result.instance.exports as unknown as Partial<WasmKernelExports>;
    if (typeof exportsObj.lerp === 'function' && typeof exportsObj.mix_hann === 'function') {
      const { lerp, mix_hann } = exportsObj;
      return {
        backend: 'wasm',
        lerp,
        mixHann: mix_hann,
      };
    }
    return createJsFallbackKernel();
  } catch {
    return createJsFallbackKernel();
  }
}
