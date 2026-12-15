import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  parseAndValidateSpotkePackage,
  SpotkePackageError,
  type LyricsDocument,
  type TrackOrigin,
} from '@spotke/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { BarOperationsService } from '../lib/bar-service';
import {
  buildDigitalContractText,
  ComposerPortalService,
  DIGITAL_CONTRACT_VERSION,
  sha256Hex,
} from '../lib/composer-service';
import { CatalogExportService } from '../lib/package-export-service';
import { createMemoryPackageStores, importSpotkePackage } from '../../../../apps/player/src/storage/package-manager';

function makeLyricsDoc(trackId: string, text: string): LyricsDocument {
  const words = text.split(' ').map((word, idx) => ({
    text: word,
    t0: 1_000 + idx * 500,
    t1: 1_450 + idx * 500,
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
        startMs: 1_000,
        endMs: 1_000 + words.length * 500,
        text,
        words,
      },
    ],
  };
}

describe('Fluxo E2E Local-First: PC (Exportar .spotke) -> Player do Bar (Importar Offline)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupIsolatedStudio() {
    const root = mkdtempSync(path.join(tmpdir(), 'spotke-e2e-'));
    tempDirs.push(root);
    const stateFilePath = path.join(root, 'studio-state.json');
    const mediaRoot = path.join(root, 'media');
    mkdirSync(mediaRoot, { recursive: true });

    const barService = new BarOperationsService();
    const composer = new ComposerPortalService({
      persistToDisk: true,
      stateFilePath,
      mediaRoot,
      barService,
    });
    const exporter = new CatalogExportService(() => composer);

    return { root, stateFilePath, mediaRoot, barService, composer, exporter };
  }

  async function createProcessedPublishedTrack(
    ctx: ReturnType<typeof setupIsolatedStudio>,
    params: {
      title: string;
      artistDisplay: string;
      lyricsText: string;
      origin: TrackOrigin;
      includeGuideVocal: boolean;
      includeCover?: boolean;
    },
  ) {
    const { track } = ctx.composer.createTrackDraft('composer-local-1', {
      title: params.title,
      artistDisplay: params.artistDisplay,
      genre: 'Sertanejo / Modão',
      isOriginal: params.origin.rightsSource === 'artist_owner',
      rawLyricsText: params.lyricsText,
      uploadFilename: 'faixa.mp3',
      uploadContentType: 'audio/mpeg',
      uploadSizeBytes: 5_000_000,
      hasSeparateInstrumental: false,
      origin: params.origin,
    });

    await ctx.composer.startTrackProcessing(track.id);
    const trackDir = path.join(ctx.mediaRoot, 'tracks', track.id);
    mkdirSync(trackDir, { recursive: true });
    writeFileSync(path.join(trackDir, 'instrumental.m4a'), Buffer.from(`M4A_INST_${params.title}`));
    if (params.includeGuideVocal) {
      writeFileSync(path.join(trackDir, 'vocals.m4a'), Buffer.from(`M4A_VOC_${params.title}`));
    }
    if (params.includeCover) {
      await ctx.composer.saveCoverImage(track.id, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]));
    }

    ctx.composer.updateTrackLyrics(track.id, makeLyricsDoc(track.id, params.lyricsText));

    const contractText = buildDigitalContractText({
      title: params.title,
      artistDisplay: params.artistDisplay,
      ecadAffiliated: false,
    });
    return ctx.composer.publishTrack(
      track.id,
      '11111111-1111-4111-8111-111111111111',
      '127.0.0.1',
      {
        contractVersion: DIGITAL_CONTRACT_VERSION,
        contractSha256: sha256Hex(contractText),
        ecadAssociationDeclared: false,
        oneStopConfirmed: true,
        splits: [
          { recipientProfileId: '11111111-1111-4111-8111-111111111111', shareBps: 10_000 },
        ],
        origin: params.origin,
      },
    );
  }

  it('cobre os 5 critérios: 3 músicas limpas, reimportação idempotente, delta de letra, tombstone, corrupção de 1 byte e elegibilidade', async () => {
    const studio = setupIsolatedStudio();
    const targetBar = studio.barService.getBarBySlug('bar-piloto');

    // Faixa em rascunho não pode entrar no pacote .spotke
    const draftOnly = studio.composer.createTrackDraft('composer-draft', {
      title: 'Rascunho Não Publicado',
      artistDisplay: 'Alguém',
      genre: 'Pop',
      isOriginal: true,
      rawLyricsText: 'Letra que ainda não foi publicada nos bares',
      uploadFilename: 'rascunho.wav',
      uploadContentType: 'audio/wav',
      uploadSizeBytes: 1_000_000,
      hasSeparateInstrumental: false,
    });

    const t1 = await createProcessedPublishedTrack(studio, {
      title: 'Moda da Varanda',
      artistDisplay: 'João da Viola',
      lyricsText: 'Luz da varanda clareou o salão',
      origin: {
        uploadedBy: 'Isar Loiola',
        rightsSource: 'artist_owner',
        authorizedAt: '2026-12-14T20:00:00.000Z',
      },
      includeGuideVocal: true,
      includeCover: true,
    });

    const t2 = await createProcessedPublishedTrack(studio, {
      title: 'Samba Sem Guia',
      artistDisplay: 'Marina Ribeiro',
      lyricsText: 'Bate na palma da mão o samba bom',
      origin: {
        uploadedBy: 'Bar Piloto',
        rightsSource: 'bar_repertoire',
        authorizedAt: '2026-12-14T20:05:00.000Z',
      },
      includeGuideVocal: false,
    });

    const t3 = await createProcessedPublishedTrack(studio, {
      title: 'Noite de Lua',
      artistDisplay: 'Banda Estrada Real',
      lyricsText: 'Acende o letreiro na madrugada',
      origin: {
        uploadedBy: 'Isar Loiola',
        rightsSource: 'artist_owner',
        authorizedAt: '2026-12-14T20:10:00.000Z',
      },
      includeGuideVocal: true,
    });

    // Prévia deve listar 3 elegíveis e excluir o rascunho + seed sintético
    const preview1 = await studio.exporter.previewExport({ targetBarId: targetBar.id, mode: 'full' });
    expect(preview1.tracksToInclude).toHaveLength(3);
    expect(preview1.skippedTracks.some((s) => s.trackId === draftOnly.track.id)).toBe(true);

    // 1. Exportar 3 músicas e importar numa instalação limpa offline
    const exportFull = await studio.exporter.exportPackage({
      targetBarId: targetBar.id,
      mode: 'full',
      createdBy: 'PC do Isar',
    });
    const pkg1File = path.join(studio.root, exportFull.filename);
    writeFileSync(pkg1File, exportFull.bytes);
    expect(existsSync(pkg1File)).toBe(true);

    const playerStores = createMemoryPackageStores();
    const import1 = await importSpotkePackage(new Uint8Array(readFileSync(pkg1File)), playerStores);
    expect(import1.added).toBe(3);
    expect(import1.updated).toBe(0);
    expect(import1.removed).toBe(0);
    expect(import1.ignored).toBe(0);
    expect(playerStores.dumpTracks()).toHaveLength(3);

    // 2. Importar o mesmo pacote de novo -> 0 duplicadas
    const importRepeat = await importSpotkePackage(exportFull.bytes, playerStores);
    expect(importRepeat.added).toBe(0);
    expect(importRepeat.updated).toBe(0);
    expect(importRepeat.removed).toBe(0);
    expect(importRepeat.ignored).toBe(3);
    expect(playerStores.dumpTracks()).toHaveLength(3);

    // Sem alterações -> exportar delta deve recusar com NOTHING_TO_EXPORT
    await expect(
      studio.exporter.exportPackage({ targetBarId: targetBar.id, mode: 'delta' }),
    ).rejects.toThrow(/Nenhuma faixa nova/i);

    // 3. Alterar 1 letra -> exportar delta -> só ela entra e só ela atualiza no bar
    studio.composer.updateTrackLyrics(t2.id, makeLyricsDoc(t2.id, 'Verso novo atualizado no estúdio'));
    const exportDeltaEdit = await studio.exporter.exportPackage({
      targetBarId: targetBar.id,
      mode: 'delta',
    });
    expect(exportDeltaEdit.record.trackCount).toBe(1);
    expect(exportDeltaEdit.record.includedTracks[0]?.trackId).toBe(t2.id);

    const importDeltaEdit = await importSpotkePackage(exportDeltaEdit.bytes, playerStores);
    expect(importDeltaEdit.added).toBe(0);
    expect(importDeltaEdit.updated).toBe(1);
    expect(importDeltaEdit.removed).toBe(0);
    expect(importDeltaEdit.ignored).toBe(0);
    expect(
      playerStores.dumpTracks().find((t) => t.trackId === t2.id)?.lyrics.lines[0]?.text,
    ).toBe('Verso novo atualizado no estúdio');
    expect(
      playerStores.dumpTracks().find((t) => t.trackId === t1.id)?.lyrics.lines[0]?.text,
    ).toBe('Luz da varanda clareou o salão');

    // 4. Remover 1 faixa (t3) no PC -> exportar delta (tombstone) -> some do player do bar
    await studio.composer.deleteTrack(t3.id);
    const exportDeltaRemove = await studio.exporter.exportPackage({
      targetBarId: targetBar.id,
      mode: 'delta',
    });
    expect(exportDeltaRemove.record.trackCount).toBe(0);
    expect(exportDeltaRemove.record.tombstoneCount).toBe(1);
    expect(exportDeltaRemove.record.tombstoneTrackIds).toEqual([t3.id]);

    const importDeltaRemove = await importSpotkePackage(exportDeltaRemove.bytes, playerStores);
    expect(importDeltaRemove.removed).toBe(1);
    expect(playerStores.dumpTracks()).toHaveLength(2);
    expect(playerStores.dumpTracks().some((t) => t.trackId === t3.id)).toBe(false);

    // 5. Corromper 1 byte do arquivo .spotke (no payload de áudio dentro do ZIP) -> recusado e catálogo intacto
    const catalogBeforeCorrupt = playerStores.dumpTracks();
    const corrupted = exportDeltaEdit.bytes.slice();
    const sig = Buffer.from('M4A_INST_Samba Sem Guia', 'utf8');
    const offset = Buffer.from(corrupted).indexOf(sig);
    expect(offset).toBeGreaterThan(0);
    corrupted[offset + 5] = ((corrupted[offset + 5] ?? 0) ^ 0x01) & 0xff;
    await expect(parseAndValidateSpotkePackage(corrupted)).rejects.toBeInstanceOf(
      SpotkePackageError,
    );
    await expect(importSpotkePackage(corrupted, playerStores)).rejects.toMatchObject({
      code: 'CHECKSUM_MISMATCH',
    });
    expect(playerStores.dumpTracks()).toEqual(catalogBeforeCorrupt);

    // Persistência: recarregar ComposerPortalService do mesmo arquivo preserva histórico e versão
    const reloadedComposer = new ComposerPortalService({
      persistToDisk: true,
      stateFilePath: studio.stateFilePath,
      mediaRoot: studio.mediaRoot,
      barService: new BarOperationsService(),
    });
    expect(reloadedComposer.listExportHistory(targetBar.id)).toHaveLength(3);
    expect(reloadedComposer.peekNextCatalogVersion()).toBe(4);
    expect(reloadedComposer.listTombstones().some((t) => t.trackId === t3.id)).toBe(true);
  });
});
