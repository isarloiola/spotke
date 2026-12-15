import { createSpotkePackage, type LyricsDocument } from '@spotke/shared';
import { DualStemKaraokeEngine } from '@spotke/audio-engine';
import { describe, expect, it, vi } from 'vitest';
import {
  createMemoryPackageStores,
  exportLocalLibraryBackup,
  importSpotkePackage,
} from '../storage/package-manager.js';

function makeLyrics(trackId: string, lineText = 'Cantando no bar sem internet'): LyricsDocument {
  const words = lineText.split(' ').map((word, idx) => ({
    text: word,
    t0: 1000 + idx * 450,
    t1: 1400 + idx * 450,
  }));
  return {
    schemaVersion: 1,
    trackId,
    language: 'pt-BR',
    durationMs: 180_000,
    instrumentalBreaks: [],
    lines: [
      {
        index: 0,
        startMs: 1000,
        endMs: 1000 + words.length * 450,
        text: lineText,
        words,
      },
    ],
  };
}

function createFakeAudioBytes(tag: number, size = 128): Uint8Array {
  const arr = new Uint8Array(size);
  arr.fill(tag);
  return arr;
}

describe('Player Local-First (.spotke importação transacional, idempotência, tombstone e backup)', () => {
  const T1 = '11111111-1111-4111-8111-111111111101';
  const T2 = '22222222-2222-4222-8222-222222222202';
  const T3 = '33333333-3333-4333-8333-333333333303';
  const BAR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';

  it('executa ciclo completo: 3 músicas limpas -> reimporta sem duplicar -> delta 1 letra -> tombstone remove -> 1 byte corrompido recusa -> backup restaura', async () => {
    const stores = createMemoryPackageStores();

    // 1. Pacote completo inicial com 3 músicas (2 com guia vocal, 1 só instrumental)
    const pkg1 = await createSpotkePackage({
      createdBy: 'Estúdio Isar',
      catalogVersion: 1,
      mode: 'full',
      targetBarId: BAR_ID,
      targetBarName: 'Bar do Zé',
      tracks: [
        {
          trackId: T1,
          title: 'Moda da Varanda',
          artistDisplay: 'João da Viola',
          composerHandle: '@joaodaviola',
          genre: 'Sertanejo',
          musicalKey: 'Sol Maior (G)',
          durationMs: 180_000,
          trackVersion: 1,
          origin: {
            uploadedBy: 'João da Viola',
            rightsSource: 'artist_owner',
            authorizedAt: '2026-12-14T20:00:00.000Z',
          },
          lyrics: makeLyrics(T1, 'Verso original da moda'),
          instrumentalBytes: createFakeAudioBytes(11),
          guideVocalBytes: createFakeAudioBytes(12),
          coverBytes: createFakeAudioBytes(13, 32),
        },
        {
          trackId: T2,
          title: 'Samba da Esquina',
          artistDisplay: 'Marina Ribeiro',
          genre: 'Samba',
          durationMs: 180_000,
          trackVersion: 1,
          origin: {
            uploadedBy: 'Bar do Zé',
            rightsSource: 'bar_repertoire',
            authorizedAt: '2026-12-14T20:05:00.000Z',
          },
          lyrics: makeLyrics(T2, 'Palma da mão no pandeiro'),
          instrumentalBytes: createFakeAudioBytes(21),
          guideVocalBytes: createFakeAudioBytes(22),
        },
        {
          trackId: T3,
          title: 'Choro Instrumental',
          artistDisplay: 'Regional Carioca',
          genre: 'Choro',
          durationMs: 180_000,
          trackVersion: 1,
          origin: {
            uploadedBy: 'Bar do Zé',
            rightsSource: 'bar_repertoire',
            authorizedAt: '2026-12-14T20:10:00.000Z',
          },
          lyrics: makeLyrics(T3, 'Cavaquinho chorando na sala'),
          instrumentalBytes: createFakeAudioBytes(31),
          guideVocalBytes: null,
        },
      ],
    });

    const res1 = await importSpotkePackage(pkg1.bytes, stores);
    expect(res1.added).toBe(3);
    expect(res1.updated).toBe(0);
    expect(res1.removed).toBe(0);
    expect(res1.ignored).toBe(0);
    expect(stores.dumpTracks()).toHaveLength(3);

    // Verifica que todas as 3 carregam no motor WebAudio offline (inclusive a sem guide-vocal)
    for (const track of stores.dumpTracks()) {
      const inst = await stores.media.loadAsset(track.trackId, 'instrumental', track.mediaRevision);
      const voc = await stores.media.loadAsset(track.trackId, 'vocals', track.mediaRevision);
      expect(inst).not.toBeNull();

      const mockCtx = {
        state: 'running',
        currentTime: 0,
        destination: {},
        resume: vi.fn(async () => undefined),
        close: vi.fn(async () => undefined),
        decodeAudioData: vi.fn(async () => ({
          duration: 180,
          length: 44100 * 180,
          numberOfChannels: 2,
          sampleRate: 44100,
        })),
        createGain: vi.fn(() => ({ gain: { value: 1, setTargetAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() })),
        createBufferSource: vi.fn(() => ({
          buffer: null,
          onended: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        })),
      } as unknown as AudioContext;

      const toAb = (bytes: Uint8Array): ArrayBuffer => {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        return copy.buffer;
      };
      const engine = new DualStemKaraokeEngine({ createAudioContext: () => mockCtx });
      await engine.loadStems(toAb(inst!), voc ? toAb(voc) : null);
      await engine.play();
      expect(engine.getState().status).toBe('playing');
      await engine.dispose();
    }

    // 2. Importar o mesmo pacote novamente: 0 duplicadas, 3 ignoradas
    const res2 = await importSpotkePackage(pkg1.bytes, stores);
    expect(res2.added).toBe(0);
    expect(res2.updated).toBe(0);
    expect(res2.removed).toBe(0);
    expect(res2.ignored).toBe(3);
    expect(stores.dumpTracks()).toHaveLength(3);

    // 3. Alterar 1 letra -> exportar pacote delta só com ela (v2) -> só ela atualiza
    const deltaUpdate = await createSpotkePackage({
      createdBy: 'Estúdio Isar',
      catalogVersion: 2,
      mode: 'delta',
      targetBarId: BAR_ID,
      targetBarName: 'Bar do Zé',
      tracks: [
        {
          trackId: T1,
          title: 'Moda da Varanda',
          artistDisplay: 'João da Viola',
          composerHandle: '@joaodaviola',
          genre: 'Sertanejo',
          musicalKey: 'Sol Maior (G)',
          durationMs: 180_000,
          trackVersion: 2,
          origin: {
            uploadedBy: 'João da Viola',
            rightsSource: 'artist_owner',
            authorizedAt: '2026-12-14T20:00:00.000Z',
          },
          lyrics: makeLyrics(T1, 'Letra corrigida no estúdio'),
          instrumentalBytes: createFakeAudioBytes(11),
          guideVocalBytes: createFakeAudioBytes(12),
        },
      ],
    });

    const res3 = await importSpotkePackage(deltaUpdate.bytes, stores);
    expect(res3.added).toBe(0);
    expect(res3.updated).toBe(1);
    expect(res3.removed).toBe(0);
    expect(res3.ignored).toBe(0);

    const updatedT1 = stores.dumpTracks().find((t) => t.trackId === T1);
    expect(updatedT1?.lyrics.lines[0]?.text).toBe('Letra corrigida no estúdio');
    expect(updatedT1?.trackVersion).toBe(2);

    // 4. Remover 1 faixa (T3) via tombstone -> some do catálogo e do storage
    const deltaRemove = await createSpotkePackage({
      createdBy: 'Estúdio Isar',
      catalogVersion: 3,
      mode: 'delta',
      targetBarId: BAR_ID,
      targetBarName: 'Bar do Zé',
      tracks: [],
      tombstones: [
        {
          trackId: T3,
          trackVersion: 2,
          reason: 'Removida pelo catálogo',
        },
      ],
    });

    const res4 = await importSpotkePackage(deltaRemove.bytes, stores);
    expect(res4.added).toBe(0);
    expect(res4.updated).toBe(0);
    expect(res4.removed).toBe(1);
    expect(stores.dumpTracks()).toHaveLength(2);
    expect(stores.dumpTracks().some((t) => t.trackId === T3)).toBe(false);
    expect(await stores.media.loadAsset(T3, 'instrumental')).toBeNull();

    // 5. Corromper 1 byte do arquivo .spotke (no stream de áudio de T1 dentro do ZIP):
    // importação deve ser recusada com CHECKSUM_MISMATCH e catálogo anterior segue intacto (2 faixas)
    const snapshotBeforeCorrupt = stores.dumpTracks();
    const corruptedBytes = pkg1.bytes.slice();
    // Localiza os bytes brutos (level 0 STORE) do instrumental de T1 (sequência de 0x0b)
    let targetOffset = -1;
    for (let i = 0; i < corruptedBytes.length - 16; i++) {
      if (
        corruptedBytes[i] === 11 &&
        corruptedBytes[i + 1] === 11 &&
        corruptedBytes[i + 2] === 11 &&
        corruptedBytes[i + 3] === 11 &&
        corruptedBytes[i + 8] === 11
      ) {
        targetOffset = i + 4;
        break;
      }
    }
    expect(targetOffset).toBeGreaterThan(0);
    corruptedBytes[targetOffset] = ((corruptedBytes[targetOffset] ?? 0) ^ 0x01) & 0xff;

    await expect(importSpotkePackage(corruptedBytes, stores)).rejects.toMatchObject({
      name: 'SpotkePackageError',
      code: 'CHECKSUM_MISMATCH',
    });
    expect(stores.dumpTracks()).toEqual(snapshotBeforeCorrupt);

    // 6. Exportar backup e restaurar em outra máquina limpa
    const backup = await exportLocalLibraryBackup(stores);
    expect(backup.trackCount).toBe(2);

    const freshMachine = createMemoryPackageStores();
    const restoreRes = await importSpotkePackage(backup.bytes, freshMachine);
    expect(restoreRes.added).toBe(2);
    expect(freshMachine.dumpTracks()).toHaveLength(2);
    expect(
      freshMachine.dumpTracks().find((t) => t.trackId === T1)?.lyrics.lines[0]?.text,
    ).toBe('Letra corrigida no estúdio');
  });

  it('mantém rollback transacional intacto se ocorrer falha no meio da gravação de mídia ou commit', async () => {
    const stores = createMemoryPackageStores();
    const basePkg = await createSpotkePackage({
      createdBy: 'Estúdio',
      catalogVersion: 1,
      tracks: [
        {
          trackId: T1,
          title: 'Faixa Estável',
          artistDisplay: 'Artista A',
          genre: 'Sertanejo',
          durationMs: 180_000,
          trackVersion: 1,
          origin: {
            uploadedBy: 'Artista A',
            rightsSource: 'artist_owner',
            authorizedAt: '2026-12-14T20:00:00.000Z',
          },
          lyrics: makeLyrics(T1),
          instrumentalBytes: createFakeAudioBytes(99),
        },
      ],
    });
    await importSpotkePackage(basePkg.bytes, stores);

    // Simula falha de disco ao gravar a 2ª faixa de uma atualização
    const pkgUpgrade = await createSpotkePackage({
      createdBy: 'Estúdio',
      catalogVersion: 2,
      tracks: [
        {
          trackId: T1,
          title: 'Faixa Atualizada',
          artistDisplay: 'Artista A',
          genre: 'Sertanejo',
          durationMs: 180_000,
          trackVersion: 2,
          origin: {
            uploadedBy: 'Artista A',
            rightsSource: 'artist_owner',
            authorizedAt: '2026-12-14T20:00:00.000Z',
          },
          lyrics: makeLyrics(T1, 'Verso novo que não pode ficar pela metade'),
          instrumentalBytes: createFakeAudioBytes(77),
        },
        {
          trackId: T2,
          title: 'Faixa Que Vai Falhar',
          artistDisplay: 'Artista B',
          genre: 'Pop',
          durationMs: 180_000,
          trackVersion: 1,
          origin: {
            uploadedBy: 'Artista B',
            rightsSource: 'artist_owner',
            authorizedAt: '2026-12-14T20:00:00.000Z',
          },
          lyrics: makeLyrics(T2),
          instrumentalBytes: createFakeAudioBytes(88),
        },
      ],
    });

    const origSave = stores.media.saveAsset.bind(stores.media);
    let writeCount = 0;
    const assetsBefore = stores.dumpAssets().size;
    const faultyStores = {
      ...stores,
      media: {
        ...stores.media,
        async saveAsset(trackId: string, kind: 'instrumental' | 'vocals' | 'cover', bytes: Uint8Array, rev: string) {
          writeCount += 1;
          if (writeCount >= 2) {
            throw new Error('Disco cheio durante gravação do pacote');
          }
          return origSave(trackId, kind, bytes, rev);
        },
      },
    };

    await expect(importSpotkePackage(pkgUpgrade.bytes, faultyStores)).rejects.toThrow(/Disco cheio/);
    // Catálogo antigo continua v1 intacto e staging foi limpo
    expect(stores.dumpTracks()).toHaveLength(1);
    expect(stores.dumpTracks()[0]?.title).toBe('Faixa Estável');
    expect(stores.dumpTracks()[0]?.trackVersion).toBe(1);
    expect(stores.dumpAssets().size).toBe(assetsBefore);
  });
});
