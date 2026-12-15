import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  ArtistDirectoryService,
  getArtistDirectoryService,
  normalizeInstagramHandle,
} from '../lib/artist-directory';
import { BarOperationsService, getBarOperationsService } from '../lib/bar-service';
import {
  buildDigitalContractText,
  ComposerPortalService,
  DIGITAL_CONTRACT_VERSION,
  formatArtistsDisplay,
  sha256Hex,
} from '../lib/composer-service';
import { createR2PresignedPutUrl } from '../lib/r2-storage';
import { signPipelinePayload, verifyPipelineSignature } from '../lib/webhook-hmac';

describe('Sprint 3 — Portal do Compositor, Webhook HMAC e Publicação', () => {
  it('executa ciclo completo: rascunho -> processamento -> revisão -> contrato/splits -> catálogo do bar', async () => {
    const composerService = new ComposerPortalService();
    const { track, upload } = composerService.createTrackDraft('composer-1', {
      title: 'Sertanejo da Serra',
      artistDisplay: 'Dupla Raiz',
      genre: 'Sertanejo / Modão',
      isOriginal: true,
      rawLyricsText: 'Amanheceu na serra\nCanta com a viola na mao',
      uploadFilename: 'serra.wav',
      uploadContentType: 'audio/wav',
      uploadSizeBytes: 12_500_000,
      hasSeparateInstrumental: false,
    });

    expect(track.status).toBe('draft');
    expect(upload.objectKey).toContain(track.id);

    const processed = await composerService.startTrackProcessing(track.id);
    expect(processed.track.status).toBe('ready_for_review');
    expect(processed.track.lufsIntegrated).toBe(-14);
    expect(processed.track.lyrics?.lines).toHaveLength(2);

    // Ajuste de letra pelo editor
    const adjustedLyrics = structuredClone(processed.track.lyrics!);
    adjustedLyrics.lines[0]!.section = 'intro-verso';
    const reviewed = composerService.updateTrackLyrics(track.id, adjustedLyrics);
    expect(reviewed.lyrics?.lines[0]?.section).toBe('intro-verso');

    // Contrato digital + splits 70/30
    const contractText = buildDigitalContractText({
      title: reviewed.title,
      artistDisplay: reviewed.artistDisplay,
      ecadAffiliated: false,
    });
    const published = composerService.publishTrack(track.id, '11111111-1111-4111-8111-111111111111', '127.0.0.1', {
      contractVersion: DIGITAL_CONTRACT_VERSION,
      contractSha256: sha256Hex(contractText),
      ecadAssociationDeclared: false,
      oneStopConfirmed: true,
      splits: [
        { recipientProfileId: '11111111-1111-4111-8111-111111111111', shareBps: 7_000 },
        { invitedEmail: 'parceiro@spotke.com.br', shareBps: 3_000 },
      ],
    });

    expect(published.status).toBe('published');
    expect(published.contract?.contractVersion).toBe(DIGITAL_CONTRACT_VERSION);
    expect(published.splits).toHaveLength(2);

    // Deve estar imediatamente pesquisável no catálogo do bar
    const barSearch = await getBarOperationsService().searchCatalog('bar-piloto', {
      q: 'Sertanejo da Serra',
      onlyOriginals: true,
      limit: 10,
      offset: 0,
    });
    expect(barSearch.items.some((i) => i.trackId === track.id)).toBe(true);
  });

  it('bloqueia música comercial por audio fingerprinting e impede publicação', async () => {
    const composerService = new ComposerPortalService();
    const { track } = composerService.createTrackDraft('composer-2', {
      title: 'Cópia Comercial',
      artistDisplay: 'Teste Fraude',
      genre: 'Pop',
      isOriginal: true,
      rawLyricsText: 'Letra qualquer de teste com mais de dez caracteres',
      uploadFilename: 'copia.mp3',
      uploadContentType: 'audio/mpeg',
      uploadSizeBytes: 5_000_000,
      hasSeparateInstrumental: false,
    });

    const result = await composerService.startTrackProcessing(track.id, {
      simulateCommercialBlock: true,
    });
    expect(result.track.status).toBe('blocked_copyright');

    expect(() =>
      composerService.publishTrack(track.id, '11111111-1111-4111-8111-111111111111', '127.0.0.1', {
        contractVersion: DIGITAL_CONTRACT_VERSION,
        contractSha256: 'a'.repeat(64),
        ecadAssociationDeclared: false,
        oneStopConfirmed: true,
        splits: [
          { recipientProfileId: '11111111-1111-4111-8111-111111111111', shareBps: 10_000 },
        ],
      }),
    ).toThrow(/copyright/i);
  });

  it('valida assinatura HMAC-SHA256 com proteção anti-replay e geração SigV4 R2', () => {
    const rawBody = '{"jobId":"j1","status":"succeeded"}';
    const ts = 1_700_000_000;
    const secret = 'segredo-super-forte-32-chars-spotke';
    const sig = signPipelinePayload(rawBody, ts, secret);

    expect(
      verifyPipelineSignature(rawBody, String(ts), sig, secret, { nowSec: ts + 60 }),
    ).toBe(true);
    expect(
      verifyPipelineSignature(rawBody, String(ts), sig, secret, { nowSec: ts + 600 }),
    ).toBe(false);
    expect(
      verifyPipelineSignature(rawBody, String(ts), `${sig}x`, secret, { nowSec: ts + 10 }),
    ).toBe(false);

    // Sem credenciais R2 no ambiente, retorna fallback local-pilot
    const localUrl = createR2PresignedPutUrl({
      objectKey: 'raw/u1/t1/musica.wav',
      contentType: 'audio/wav',
    });
    expect(localUrl.mode).toBe('local-pilot');
  });

  it('exclui faixa do portal e do catálogo do bar, cancelando pedido ativo e promovendo o próximo da fila', async () => {
    const composerService = new ComposerPortalService();
    const barService = getBarOperationsService();

    const { track } = composerService.createTrackDraft('composer-delete-test', {
      title: 'Faixa Temporária Para Excluir',
      artistDisplay: 'Banda Teste Delete',
      genre: 'Sertanejo / Modão',
      isOriginal: true,
      rawLyricsText: 'Primeira linha para testar exclusão\nSegunda linha do refrão',
      uploadFilename: 'temp-delete.wav',
      uploadContentType: 'audio/wav',
      uploadSizeBytes: 2_000_000,
      hasSeparateInstrumental: false,
    });

    await composerService.startTrackProcessing(track.id);
    const contractText = buildDigitalContractText({
      title: track.title,
      artistDisplay: track.artistDisplay,
      ecadAffiliated: false,
    });
    composerService.publishTrack(track.id, '11111111-1111-4111-8111-111111111111', '127.0.0.1', {
      contractVersion: DIGITAL_CONTRACT_VERSION,
      contractSha256: sha256Hex(contractText),
      ecadAssociationDeclared: false,
      oneStopConfirmed: true,
      splits: [
        { recipientProfileId: '11111111-1111-4111-8111-111111111111', shareBps: 10_000 },
      ],
    });

    const firstQueueItem = await barService.enqueueFromMesa('bar-piloto', 'guest-del-1', {
      trackId: track.id,
      singerName: 'Cantor Delete',
      pitchSemitones: 0,
    });
    const secondQueueItem = await barService.enqueueFromMesa('bar-piloto', 'guest-del-2', {
      trackId: '11111111-1111-4111-8111-111111111101',
      singerName: 'Próximo Cantor',
      pitchSemitones: 0,
    });

    expect(firstQueueItem.status).toBe('playing');

    const deletion = await composerService.deleteTrack(track.id);
    expect(deletion).toEqual({
      deletedTrackId: track.id,
      removedFromComposer: true,
      removedFromBarCatalog: true,
      tombstoneCreated: true,
    });
    expect(composerService.listTombstones().some((t) => t.trackId === track.id)).toBe(true);

    expect(() => composerService.getTrackById(track.id)).toThrow(/não encontrada/i);

    const searchAfter = await barService.searchCatalog('bar-piloto', {
      q: 'Faixa Temporária Para Excluir',
      onlyOriginals: true,
      limit: 10,
      offset: 0,
    });
    expect(searchAfter.items.some((i) => i.trackId === track.id)).toBe(false);

    const queueAfter = barService.getQueueSnapshot('bar-piloto');
    expect(queueAfter.nowPlaying?.id).toBe(secondQueueItem.id);

    // Limpa item auxiliar criado neste teste
    await barService.updateQueueItem(secondQueueItem.id, 'cancel');

    await expect(
      composerService.deleteTrack('99999999-9999-4999-8999-999999999999'),
    ).rejects.toThrow(/não encontrada/i);
  });

  it('atualiza título, artista, @Instagram, Spotify/TikTok e salva na base local sem perder a letra sincronizada', async () => {
    const composerService = new ComposerPortalService();
    const { track } = composerService.createTrackDraft('composer-meta-test', {
      title: 'arquivo_youtube_bruto',
      artistDisplay: 'João da Viola',
      genre: 'Sertanejo / Modão',
      isOriginal: true,
      rawLyricsText: 'Primeira frase\nSegunda frase',
      uploadFilename: 'morada.mp3',
      uploadContentType: 'audio/mpeg',
      uploadSizeBytes: 3_000_000,
      hasSeparateInstrumental: false,
    });

    await composerService.startTrackProcessing(track.id);
    const syncedBefore = structuredClone(composerService.getTrackById(track.id).lyrics);

    const updated = composerService.updateTrackMetadata(track.id, {
      title: 'É Tudo Sobre Você',
      artistDisplay: 'MORADA',
      composerHandle: 'https://instagram.com/moradaoficial/',
      genre: 'Gospel / Worship',
      isOriginal: false,
      spotifyUrl: 'https://open.spotify.com/artist/6h1m4Q7a6G7n3bQ',
      tiktokUrl: 'https://tiktok.com/@moradaoficial',
    });

    expect(updated.title).toBe('É Tudo Sobre Você');
    expect(updated.artistDisplay).toBe('MORADA');
    expect(updated.composerHandle).toBe('@moradaoficial');
    expect(updated.isOriginal).toBe(false);
    expect(updated.socialLinks).toEqual({
      instagram: 'https://instagram.com/moradaoficial',
      spotify: 'https://open.spotify.com/artist/6h1m4Q7a6G7n3bQ',
      tiktok: 'https://tiktok.com/@moradaoficial',
    });
    expect(updated.lyrics).toEqual(syncedBefore);

    const directory = new ArtistDirectoryService({ persistToDisk: false });
    expect(directory.searchLocal('')).toHaveLength(0);
    expect(normalizeInstagramHandle('moradaoficial')).toBe('@moradaoficial');
    expect(normalizeInstagramHandle('https://instagram.com/moradaoficial/')).toBe('@moradaoficial');
    directory.upsertArtist({
      name: 'MORADA',
      instagramHandle: '@moradaoficial',
      genre: 'Gospel / Worship',
      isOriginal: false,
    });
    const found = directory.searchLocal('morada');
    expect(found.some((a) => a.name === 'MORADA' && a.instagramHandle === '@moradaoficial')).toBe(
      true,
    );
  });

  it('prioriza correspondência exata na busca online (Deezer + Wikidata) para artistas como Lil Peep', async () => {
    const directory = new ArtistDirectoryService({ persistToDisk: false });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.deezer.com/search/artist')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 999999,
                name: 'Lil Tracy',
                picture_medium: 'https://cdn.example/tracy.jpg',
              },
              {
                id: 11420468,
                name: 'Lil Peep',
                picture_medium: 'https://cdn.example/lilpeep.jpg',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('list=search')) {
        return new Response(
          JSON.stringify({
            query: {
              search: [{ title: 'Q106518999' }, { title: 'Q29388200' }],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('wbgetentities')) {
        return new Response(
          JSON.stringify({
            entities: {
              Q106518999: {
                id: 'Q106518999',
                labels: { en: { value: 'Schemaposse' } },
                claims: {
                  P1902: [{ mainsnak: { datavalue: { value: '2Kk2TenwUmZpirSN1QF5Sw' } } }],
                },
              },
              Q29388200: {
                id: 'Q29388200',
                labels: { en: { value: 'Lil Peep' } },
                claims: {
                  P2003: [{ mainsnak: { datavalue: { value: 'lilpeep' } } }],
                  P1902: [{ mainsnak: { datavalue: { value: '2kCcBybjl3SAtIcwdWpUe3' } } }],
                },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    try {
      const results = await directory.searchOnline('lil peep', 6);
      expect(results.length).toBeGreaterThanOrEqual(2);
      expect(results[0]).toMatchObject({
        name: 'Lil Peep',
        instagramHandle: '@lilpeep',
        spotifyUrl: 'https://open.spotify.com/artist/2kCcBybjl3SAtIcwdWpUe3',
        pictureUrl: 'https://cdn.example/lilpeep.jpg',
        source: 'deezer+wikidata',
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('inicia ComposerPortalService sem músicas fictícias pré-carregadas', () => {
    const composerService = new ComposerPortalService();
    const list = composerService.listTracks();
    expect(list).toHaveLength(0);
    expect(list.some((t) => /João da Viola|Moda da Varanda/i.test(`${t.title} ${t.artistDisplay}`))).toBe(
      false,
    );
  });

  it('registra origem/autorização explícita (artist_owner ou bar_repertoire) ao criar e publicar faixa', async () => {
    const composerService = new ComposerPortalService();
    const { track } = composerService.createTrackDraft('composer-origin-1', {
      title: 'Samba Autorizado',
      artistDisplay: 'Marina Ribeiro',
      genre: 'Samba',
      isOriginal: false,
      rawLyricsText: 'Samba de raiz autorizado para o bar tocar sem parar',
      uploadFilename: 'samba.wav',
      uploadContentType: 'audio/wav',
      uploadSizeBytes: 3_000_000,
      hasSeparateInstrumental: false,
      origin: {
        uploadedBy: 'Bar Piloto',
        rightsSource: 'bar_repertoire',
        authorizedAt: '2026-12-14T21:00:00.000Z',
        notes: 'Termo assinado nº 42',
      },
    });

    expect(track.origin?.rightsSource).toBe('bar_repertoire');
    expect(track.origin?.uploadedBy).toBe('Bar Piloto');

    await composerService.startTrackProcessing(track.id);
    const contractText = buildDigitalContractText({
      title: track.title,
      artistDisplay: track.artistDisplay,
      ecadAffiliated: false,
    });
    const published = composerService.publishTrack(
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
      },
    );

    expect(published.status).toBe('published');
    expect(published.origin?.notes).toBe('Termo assinado nº 42');
  });

  it('recupera automaticamente faixas já processadas em media/tracks sem ressuscitar tombstones', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'spotke-recover-'));
    try {
      const stateFilePath = path.join(root, 'studio-state.json');
      const mediaRoot = path.join(root, 'media');
      const recoveredId = '913dd240-5f5c-4cf5-ba2f-ec6bfa038b96';
      const tombstonedId = '293c3846-3776-461a-8720-91d2117be261';

      writeFileSync(
        stateFilePath,
        JSON.stringify(
          {
            version: 1,
            nextCatalogVersion: 2,
            tracks: [],
            tombstones: [
              {
                trackId: tombstonedId,
                trackVersion: 2,
                removedAt: '2026-12-14T10:00:00.000Z',
                reason: 'Removida pelo compositor',
              },
            ],
            exports: [],
            customBars: [],
          },
          null,
          2,
        ),
        'utf8',
      );

      for (const id of [recoveredId, tombstonedId]) {
        const trackDir = path.join(mediaRoot, 'tracks', id);
        mkdirSync(trackDir, { recursive: true });
        writeFileSync(path.join(trackDir, 'instrumental.m4a'), Buffer.from('FAKE_INST'));
        writeFileSync(path.join(trackDir, 'vocals.m4a'), Buffer.from('FAKE_VOC'));
        writeFileSync(path.join(trackDir, 'raw_lyrics.txt'), 'A porta da casa mais simples\nÉ Você', 'utf8');
        writeFileSync(
          path.join(trackDir, 'analysis.json'),
          JSON.stringify({
            trackId: id,
            durationMs: 436847,
            lufsIntegrated: -14,
            truePeakDbtp: -4.75,
            detectedMusicalKey: 'Do Maior (C)',
            detectedBpm: 92,
            waveformPeaks: [0.1, 0.5, 0.8],
            alignmentMethod: 'whisper-verified-align',
            usedGpu: true,
            lyrics: {
              schemaVersion: 1,
              trackId: id,
              language: 'pt-BR',
              durationMs: 436847,
              instrumentalBreaks: [],
              lines: [
                {
                  index: 0,
                  startMs: 16900,
                  endMs: 20480,
                  text: 'A porta da casa mais simples',
                  words: [{ text: 'A', t0: 16900, t1: 17100 }],
                },
              ],
            },
          }),
          'utf8',
        );
      }

      const rawDir = path.join(mediaRoot, 'raw', 'composer-demo-1', recoveredId);
      mkdirSync(rawDir, { recursive: true });
      writeFileSync(
        path.join(rawDir, '__TUDO_SOBRE_VOC___MORADA_CLIPE_OFICIAL.mp3'),
        Buffer.from('FAKE_MP3'),
      );

      const service = (() => {
        getArtistDirectoryService().upsertArtist({
          name: 'MORADA',
          instagramHandle: '@moradaoficial',
          genre: 'Gospel / Worship',
          isOriginal: false,
        });
        return new ComposerPortalService({
          persistToDisk: true,
          stateFilePath,
          mediaRoot,
          barService: new BarOperationsService(),
        });
      })();

      const list = service.listTracks();
      expect(list.some((t) => t.id === recoveredId)).toBe(true);
      expect(list.some((t) => t.id === tombstonedId)).toBe(false);

      const recovered = service.getTrackById(recoveredId);
      expect(recovered.status).toBe('ready_for_review');
      expect(recovered.hasRealAudio).toBe(true);
      expect(recovered.artistDisplay).toBe('MORADA');
      expect(recovered.composerHandle).toBe('@moradaoficial');
      expect(recovered.instrumentalKey).toBe(`tracks/${recoveredId}/instrumental.m4a`);
      expect(recovered.vocalsKey).toBe(`tracks/${recoveredId}/vocals.m4a`);
      expect(recovered.rawAudioKey).toBe(
        `raw/composer-demo-1/${recoveredId}/__TUDO_SOBRE_VOC___MORADA_CLIPE_OFICIAL.mp3`,
      );
      expect(recovered.lyrics?.lines).toHaveLength(1);
      expect(existsSync(stateFilePath)).toBe(true);

      const saved = JSON.parse(readFileSync(stateFilePath, 'utf8')) as {
        tracks: Array<{ id: string }>;
      };
      expect(saved.tracks.some((t) => t.id === recoveredId)).toBe(true);
      expect(saved.tracks.some((t) => t.id === tombstonedId)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('publica e sincroniza faixas prontas no cardápio do bar via syncAllReadyTracksToCatalog', async () => {
    const barService = new BarOperationsService();
    const composerService = new ComposerPortalService({
      persistToDisk: false,
      barService,
    });

    const { track } = composerService.createTrackDraft(
      'composer-sync-1',
      {
        title: 'Star Shopping',
        artistDisplay: 'Lil Peep',
        genre: 'Rap / Trap',
        isOriginal: false,
        rawLyricsText: 'Wait right here\nI will be back in the morning',
        uploadFilename: 'star_shopping.mp3',
        uploadContentType: 'audio/mpeg',
        uploadSizeBytes: 3_500_000,
        hasSeparateInstrumental: false,
      },
      '@lilpeep',
      'en-US',
    );

    await composerService.startTrackProcessing(track.id);
    expect(composerService.getTrackById(track.id).status).toBe('ready_for_review');

    const syncResult = composerService.syncAllReadyTracksToCatalog('hokage22b');
    expect(syncResult.publishedCount).toBe(1);
    expect(syncResult.syncedCount).toBe(1);

    const publishedTrack = composerService.getTrackById(track.id);
    expect(publishedTrack.status).toBe('published');
    expect(publishedTrack.origin?.uploadedBy).toBe('hokage22b');
    expect(publishedTrack.contract?.contractSha256).toMatch(/^[a-f0-9]{64}$/);

    const catalog = await barService.searchCatalog('bar-piloto', {
      q: 'Star Shopping',
      onlyOriginals: false,
      limit: 20,
      offset: 0,
    });
    expect(catalog.items.some((item) => item.trackId === track.id && item.artistDisplay === 'Lil Peep')).toBe(
      true,
    );
  });

  it('suporta múltiplos artistas por faixa (artists[]) e idioma bilíngue en+es sem perder a letra', async () => {
    expect(formatArtistsDisplay([{ name: 'Lil Peep' }])).toBe('Lil Peep');
    expect(formatArtistsDisplay([{ name: 'Lil Peep' }, { name: 'Lil Tracy' }])).toBe(
      'Lil Peep & Lil Tracy',
    );
    expect(
      formatArtistsDisplay([
        { name: 'Artista A' },
        { name: 'Artista B' },
        { name: 'Artista C' },
      ]),
    ).toBe('Artista A, Artista B & Artista C');

    const composerService = new ComposerPortalService({ persistToDisk: false });
    const { track } = composerService.createTrackDraft(
      'composer-collab-1',
      {
        title: 'Witchblades',
        artistDisplay: 'Lil Peep & Lil Tracy',
        genre: 'Rap / Trap',
        isOriginal: false,
        rawLyricsText: 'Switchblades, cocaine\nDime qué quieres esta noche',
        uploadFilename: 'witchblades.mp3',
        uploadContentType: 'audio/mpeg',
        uploadSizeBytes: 3_000_000,
        hasSeparateInstrumental: false,
      },
      '@lilpeep',
      'en+es',
      undefined,
      [
        { name: 'Lil Peep', instagramHandle: '@lilpeep' },
        { name: 'Lil Tracy', instagramHandle: '@tracyminajj' },
      ],
    );

    expect(track.artistDisplay).toBe('Lil Peep & Lil Tracy');
    expect(track.artists).toHaveLength(2);
    expect(track.language).toBe('en+es');

    const dir = getArtistDirectoryService();
    expect(dir.searchLocal('Lil Peep').some((a) => a.name === 'Lil Peep')).toBe(true);
    expect(dir.searchLocal('Lil Tracy').some((a) => a.name === 'Lil Tracy')).toBe(true);

    await composerService.startTrackProcessing(track.id);
    const lyricsBefore = structuredClone(composerService.getTrackById(track.id).lyrics);

    const updated = composerService.updateTrackMetadata(track.id, {
      artists: [
        { name: 'Lil Peep', instagramHandle: '@lilpeep' },
        { name: 'Lil Tracy', instagramHandle: '@tracyminajj' },
        { name: 'Cold Hart' },
      ],
      language: 'en+es',
    });

    expect(updated.artistDisplay).toBe('Lil Peep, Lil Tracy & Cold Hart');
    expect(updated.artists).toHaveLength(3);
    expect(updated.language).toBe('en+es');
    expect(updated.lyrics).toEqual(lyricsBefore);
  });
});
