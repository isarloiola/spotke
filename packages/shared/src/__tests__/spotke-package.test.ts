import { createHash } from 'node:crypto';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { LyricsDocument } from '../schemas/lyrics.js';
import {
  createSpotkePackage,
  parseAndValidateSpotkePackage,
  sha256Hex,
  sha256HexSync,
  SpotkePackageError,
} from '../package/index.js';

function makeValidLyrics(trackId: string, text = 'Hoje a noite vai brilhar'): LyricsDocument {
  const words = text.split(' ').map((word, idx) => ({
    text: word,
    t0: 1000 + idx * 500,
    t1: 1400 + idx * 500,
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
        endMs: 1000 + words.length * 500,
        text,
        words,
      },
    ],
  };
}

describe('Formato de pacote offline .spotke (ZIP + manifest v1 + SHA-256)', () => {
  it('calcula SHA-256 em JS puro idêntico ao node:crypto e WebCrypto (vetores NIST)', async () => {
    const vectors = ['', 'abc', 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', 'x'.repeat(512)];
    for (const v of vectors) {
      const bytes = strToU8(v);
      const expected = createHash('sha256').update(bytes).digest('hex');
      expect(sha256HexSync(bytes)).toBe(expected);
      expect(await sha256Hex(bytes)).toBe(expected);
    }
  });

  it('empacota 3 faixas (com guia vocal opcional, capa opcional e tombstone) e valida todos os SHA-256', async () => {
    const t1 = '11111111-1111-4111-8111-111111111101';
    const t2 = '22222222-2222-4222-8222-222222222202';
    const t3 = '33333333-3333-4333-8333-333333333303';
    const tRemoved = '44444444-4444-4444-8444-444444444404';

    const pkg = await createSpotkePackage({
      createdBy: 'Estúdio Isar',
      catalogVersion: 7,
      mode: 'full',
      targetBarId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      targetBarName: 'Bar Piloto',
      tracks: [
        {
          trackId: t1,
          title: 'Moda da Varanda',
          artistDisplay: 'João da Viola',
          composerHandle: '@joaodaviola',
          genre: 'Sertanejo',
          musicalKey: 'Sol Maior (G)',
          durationMs: 180_000,
          trackVersion: 2,
          isOriginal: true,
          origin: {
            uploadedBy: 'Isar Loiola',
            rightsSource: 'artist_owner',
            authorizedAt: '2026-12-14T20:00:00.000Z',
          },
          socialLinks: { instagram: 'https://instagram.com/joaodaviola' },
          lyrics: makeValidLyrics(t1, 'Luz da varanda clareou'),
          instrumentalBytes: new Uint8Array([10, 20, 30, 40, 50]),
          guideVocalBytes: new Uint8Array([60, 70, 80, 90]),
          coverBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
        },
        {
          trackId: t2,
          title: 'Instrumental Puro',
          artistDisplay: 'Trio do Choro',
          genre: 'MPB',
          durationMs: 180_000,
          trackVersion: 1,
          isOriginal: false,
          origin: {
            uploadedBy: 'Bar Piloto',
            rightsSource: 'bar_repertoire',
            authorizedAt: '2026-12-14T20:05:00.000Z',
          },
          lyrics: makeValidLyrics(t2, 'Melodia sem guia vocal'),
          instrumentalBytes: new Uint8Array([1, 2, 3, 4, 5, 6, 7]),
          guideVocalBytes: null,
          coverBytes: null,
        },
        {
          trackId: t3,
          title: 'Rock da Esquina',
          artistDisplay: 'Estrada Real',
          genre: 'Rock',
          durationMs: 180_000,
          trackVersion: 3,
          origin: {
            uploadedBy: 'Isar Loiola',
            rightsSource: 'artist_owner',
            authorizedAt: '2026-12-14T20:10:00.000Z',
          },
          lyrics: makeValidLyrics(t3, 'Som na caixa até amanhecer'),
          instrumentalBytes: new Uint8Array(64).fill(9),
          guideVocalBytes: new Uint8Array(32).fill(5),
        },
      ],
      tombstones: [
        {
          trackId: tRemoved,
          trackVersion: 4,
          reason: 'Faixa removida pelo titular',
        },
      ],
    });

    const parsed = await parseAndValidateSpotkePackage(pkg.bytes);
    expect(parsed.manifest.formatVersion).toBe(1);
    expect(parsed.manifest.catalogVersion).toBe(7);
    expect(parsed.manifest.tracks).toHaveLength(4);
    expect(parsed.filesByTrackId.size).toBe(3);
    expect(parsed.filesByTrackId.get(t1)?.guideVocal).toBeDefined();
    expect(parsed.filesByTrackId.get(t1)?.cover).toBeDefined();
    expect(parsed.filesByTrackId.get(t2)?.guideVocal).toBeUndefined();
    expect(parsed.filesByTrackId.get(t2)?.cover).toBeUndefined();
  });

  it('recusa pacote quando 1 byte é corrompido (no arquivo .spotke ou no áudio interno)', async () => {
    const t1 = '11111111-1111-4111-8111-111111111101';
    const pkg = await createSpotkePackage({
      createdBy: 'Estúdio',
      catalogVersion: 1,
      tracks: [
        {
          trackId: t1,
          title: 'Faixa Segura',
          artistDisplay: 'Artista',
          genre: 'Samba',
          durationMs: 180_000,
          trackVersion: 1,
          origin: {
            uploadedBy: 'Artista',
            rightsSource: 'artist_owner',
            authorizedAt: '2026-12-14T20:00:00.000Z',
          },
          lyrics: makeValidLyrics(t1),
          instrumentalBytes: new Uint8Array(256).fill(42),
        },
      ],
    });

    // 1) Corrompe 1 byte diretamente no binário .spotke
    const corruptedZip = pkg.bytes.slice();
    const flipIndex = Math.floor(corruptedZip.length / 2);
    corruptedZip[flipIndex] = ((corruptedZip[flipIndex] ?? 0) ^ 0x01) & 0xff;
    await expect(parseAndValidateSpotkePackage(corruptedZip)).rejects.toBeInstanceOf(
      SpotkePackageError,
    );

    // 2) Adultera 1 byte dentro de instrumental.m4a reempacotando ZIP válido sem atualizar SHA-256
    const rawZip = unzipSync(pkg.bytes);
    const instPath = `tracks/${t1}/instrumental.m4a`;
    const tamperedInst = rawZip[instPath]!.slice();
    tamperedInst[10] = (tamperedInst[10]! ^ 0xff) & 0xff;
    rawZip[instPath] = tamperedInst;
    const tamperedPkg = zipSync(rawZip);

    await expect(parseAndValidateSpotkePackage(tamperedPkg)).rejects.toMatchObject({
      code: 'CHECKSUM_MISMATCH',
    });
  });

  it('recusa pacote com formatVersion desconhecida e rejeita path traversal', async () => {
    const t1 = '11111111-1111-4111-8111-111111111101';
    const pkg = await createSpotkePackage({
      createdBy: 'Estúdio',
      catalogVersion: 1,
      tracks: [
        {
          trackId: t1,
          title: 'Faixa Teste',
          artistDisplay: 'Artista',
          genre: 'Pop',
          durationMs: 180_000,
          trackVersion: 1,
          origin: {
            uploadedBy: 'Artista',
            rightsSource: 'artist_owner',
            authorizedAt: '2026-12-14T20:00:00.000Z',
          },
          lyrics: makeValidLyrics(t1),
          instrumentalBytes: new Uint8Array([1, 2, 3, 4]),
        },
      ],
    });

    const entries = unzipSync(pkg.bytes);
    const manifestObj = JSON.parse(strFromU8(entries['manifest.json']!)) as Record<string, unknown>;
    manifestObj.formatVersion = 99;
    entries['manifest.json'] = strToU8(JSON.stringify(manifestObj));
    const futurePkg = zipSync(entries);

    await expect(parseAndValidateSpotkePackage(futurePkg)).rejects.toMatchObject({
      code: 'UNSUPPORTED_FORMAT_VERSION',
    });

    const traversalEntries = unzipSync(pkg.bytes);
    traversalEntries['../evil.txt'] = strToU8('x');
    await expect(parseAndValidateSpotkePackage(zipSync(traversalEntries))).rejects.toMatchObject({
      code: 'PATH_TRAVERSAL',
    });

    // Proteção anti-ZIP-bomb: recusa quando limite de entradas ou bytes descomprimidos é excedido
    await expect(
      parseAndValidateSpotkePackage(pkg.bytes, { maxEntries: 2 }),
    ).rejects.toMatchObject({ code: 'INVALID_ZIP' });
    await expect(
      parseAndValidateSpotkePackage(pkg.bytes, { maxUncompressedBytes: 10 }),
    ).rejects.toMatchObject({ code: 'INVALID_ZIP' });
  });
});
