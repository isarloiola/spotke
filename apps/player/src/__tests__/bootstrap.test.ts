import { generateUuidV4 } from '@spotke/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFallbackBootstrapResult } from '../pilot/bootstrap.js';
import { requestPersistentStorageAndInspect } from '../storage/opfs.js';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('Resiliência de boot do Player ("Preparando palco...")', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('gera UUID v4 válido mesmo sem crypto.randomUUID (contexto HTTP na LAN)', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: (arr: Uint8Array) => {
        for (let i = 0; i < arr.length; i++) arr[i] = (i * 37 + 13) & 0xff;
        return arr;
      },
    });

    const id = generateUuidV4();
    expect(id).toMatch(UUID_V4_RE);
  });

  it('não trava quando navigator.storage.persist ou OPFS demora para responder', async () => {
    vi.stubGlobal('navigator', {
      storage: {
        persist: () => new Promise<boolean>(() => undefined),
        getDirectory: () => new Promise(() => undefined),
        estimate: () => new Promise(() => undefined),
      },
    });

    const diag = await requestPersistentStorageAndInspect(30);
    expect(diag.persisted).toBe(false);
    expect(diag.backend).toBe('indexeddb-fallback');
  });

  it('fornece fallback seguro caso o IndexedDB falhe no boot', () => {
    const fb = createFallbackBootstrapResult();
    expect(fb.config.barSlug).toBe('bar-piloto');
    expect(fb.promotions.length).toBeGreaterThan(0);
    expect(Array.isArray(fb.catalog)).toBe(true);
    expect(Array.isArray(fb.queue)).toBe(true);
  });
});
