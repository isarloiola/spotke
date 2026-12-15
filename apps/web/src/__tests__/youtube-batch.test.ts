import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BarOperationsService } from '../lib/bar-service';
import { ComposerPortalService } from '../lib/composer-service';
import { extractYouTubeVideoId, isValidYouTubeUrl } from '../lib/youtube-downloader';
import { YouTubeBatchService } from '../lib/youtube-batch-service';

function createIsolatedStudio() {
  const dir = mkdtempSync(path.join(tmpdir(), 'spotke-yt-batch-'));
  const barService = new BarOperationsService();
  const stateFile = path.join(dir, 'studio-state.json');
  const batchFile = path.join(dir, 'youtube-batches.json');
  const composerService = new ComposerPortalService({
    barService,
    stateFilePath: stateFile,
    mediaRoot: dir,
  });
  return { dir, composerService, batchFile };
}

describe('YouTubeBatchService e URL helpers', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('valida URLs permitidas do YouTube e extrai videoId em formatos watch, youtu.be e shorts', () => {
    expect(isValidYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(isValidYouTubeUrl('https://www.youtube.com/playlist?list=PL123456')).toBe(true);
    expect(isValidYouTubeUrl('https://youtu.be/abc123XYZ')).toBe(true);
    expect(isValidYouTubeUrl('https://music.youtube.com/watch?v=m1234567890')).toBe(true);
    expect(isValidYouTubeUrl('https://evil.example.com/watch?v=123')).toBe(false);
    expect(isValidYouTubeUrl('javascript:alert(1)')).toBe(false);

    expect(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1')).toBe(
      'dQw4w9WgXcQ',
    );
    expect(extractYouTubeVideoId('https://youtu.be/abc123XYZ?t=12')).toBe('abc123XYZ');
    expect(extractYouTubeVideoId('https://www.youtube.com/shorts/short999')).toBe('short999');
  });

  it('processa playlist sequencialmente, usa fallback Whisper quando nao acha letra, isola falhas e pula duplicatas', async () => {
    const { dir, composerService, batchFile } = createIsolatedStudio();
    tempDirs.push(dir);

    const downloadMock = vi.fn(async (trackId: string, ownerId: string, youtubeUrl: string) => {
      if (youtubeUrl.includes('vid-fail')) {
        throw new Error('Vídeo privado ou indisponível no YouTube.');
      }
      const isThird = youtubeUrl.includes('vid-3');
      return {
        rawAudioKey: `raw/${ownerId}/${trackId}/youtube.mp3`,
        title: isThird ? 'Instrumental Rara' : 'Primeira Musica',
        artistDisplay: isThird ? 'Banda Sem Letra' : 'Artista Um',
        durationMs: 145_000,
        fileSizeBytes: 256_000,
        sourceUrl: youtubeUrl,
        videoId: isThird ? 'vid-3' : 'vid-1',
      };
    });

    const lookupLyricsMock = vi.fn(async (q: { title: string }) => {
      if (q.title.includes('Primeira')) {
        return {
          best: {
            id: 'lyr-1',
            title: 'Primeira Musica',
            artist: 'Artista Um',
            album: 'Album',
            durationSec: 145,
            lyrics: 'Verso um da musica\nVerso dois da musica\nRefrao para cantar junto',
            source: 'lrclib' as const,
          },
          candidates: [],
        };
      }
      return { best: null, candidates: [] };
    });

    const batchService = new YouTubeBatchService({
      composerService,
      stateFilePath: batchFile,
      gpuPollIntervalMs: 5,
      inspectSource: async () => ({
        isPlaylist: true,
        playlistTitle: 'Playlist Teste Bar',
        totalFound: 3,
        entries: [
          {
            videoId: 'vid-1',
            url: 'https://www.youtube.com/watch?v=vid-1',
            rawTitle: 'Artista Um - Primeira Musica (Clipe Oficial)',
            title: 'Primeira Musica',
            artistDisplay: 'Artista Um',
            durationSec: 145,
          },
          {
            videoId: 'vid-fail',
            url: 'https://www.youtube.com/watch?v=vid-fail',
            rawTitle: 'Video Privado',
            title: 'Video Privado',
            artistDisplay: 'Outro Artista',
            durationSec: 120,
          },
          {
            videoId: 'vid-3',
            url: 'https://www.youtube.com/watch?v=vid-3',
            rawTitle: 'Banda Sem Letra - Instrumental Rara',
            title: 'Instrumental Rara',
            artistDisplay: 'Banda Sem Letra',
            durationSec: 145,
          },
        ],
      }),
      downloadAudio: downloadMock,
      lookupLyrics: lookupLyricsMock,
      lookupArtist: vi.fn(async (name: string) => ({
        id: `art-${name.toLowerCase().replace(/\s+/g, '-')}`,
        name,
        normalizedName: name.toLowerCase(),
        instagramHandle: '@artista_teste',
        spotifyUrl: 'https://open.spotify.com/artist/test123',
        tiktokUrl: 'https://tiktok.com/@artista_teste',
        genre: 'Sertanejo',
        pictureUrl: '',
        isOriginal: false,
        source: 'deezer+wikidata' as const,
        updatedAt: new Date().toISOString(),
      })),
      cancelGpuJob: () => true,
    });

    const started = await batchService.startBatch({
      url: 'https://www.youtube.com/playlist?list=PLTEST',
      genre: 'Sertanejo',
      language: 'pt-BR',
      skipExisting: true,
      autoProcess: true,
    });

    // Aguarda conclusão em background
    let current = batchService.getBatch(started.id);
    for (let i = 0; i < 100 && current.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 15));
      current = batchService.getBatch(started.id);
    }

    expect(current.status).toBe('completed');
    expect(current.items[0]?.status).toBe('done');
    expect(current.items[0]?.lyricsSource).toBe('lrclib');
    expect(current.items[1]?.status).toBe('failed');
    expect(current.items[1]?.trackId).toBeNull();
    expect(current.items[2]?.status).toBe('done');
    expect(current.items[2]?.lyricsSource).toBe('whisper-auto');

    // Faixas salvas ficam prontas para revisão (nunca publicadas direto) e atribuídas a hokage22b
    const tracks = composerService.listTracks();
    expect(tracks).toHaveLength(2);
    expect(tracks.every((t) => t.status === 'ready_for_review')).toBe(true);
    expect(tracks.every((t) => t.origin?.uploadedBy === 'hokage22b')).toBe(true);
    expect(tracks[0]?.socialLinks?.spotify).toBe('https://open.spotify.com/artist/test123');
    expect(tracks[0]?.composerHandle).toBe('@artista_teste');

    // Deduplicação por (artistDisplay, title) mesmo sem sourceUrl
    const secondRun = await batchService.startBatch({
      url: 'https://www.youtube.com/playlist?list=PLTEST',
      skipExisting: true,
      autoProcess: true,
    });
    let secondCurrent = batchService.getBatch(secondRun.id);
    for (let i = 0; i < 100 && secondCurrent.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 15));
      secondCurrent = batchService.getBatch(secondRun.id);
    }

    expect(secondCurrent.status).toBe('completed');
    expect(secondCurrent.items[0]?.status).toBe('skipped');
    expect(secondCurrent.items[1]?.status).toBe('failed');
    expect(secondCurrent.items[2]?.status).toBe('skipped');
    expect(composerService.listTracks()).toHaveLength(2);

    // Nova URL diferente para música com mesmo (Artista, Título) também é pulada
    const manualTrack = composerService.createTrackDraft(
      'hokage22b',
      {
        title: 'Musica Manual',
        artistDisplay: 'MORADA',
        genre: 'Gospel',
        rawLyricsText: 'Verso um manual longo o suficiente',
        uploadFilename: 'manual.mp3',
        uploadContentType: 'audio/mpeg',
        uploadSizeBytes: 2048,
      },
      '@morada',
    );
    expect(manualTrack.track.sourceUrl).toBeNull();
    const previewManual = await new YouTubeBatchService({
      composerService,
      stateFilePath: batchFile,
      inspectSource: async () => ({
        isPlaylist: false,
        playlistTitle: 'Teste Dup',
        totalFound: 1,
        entries: [
          {
            videoId: 'new-yt-id',
            url: 'https://www.youtube.com/watch?v=new-yt-id',
            rawTitle: 'MORADA - Música Manual [Clipe Oficial]',
            title: 'Música Manual',
            artistDisplay: 'MORADA',
            durationSec: 200,
          },
        ],
      }),
    }).previewSource('https://www.youtube.com/watch?v=new-yt-id');
    expect(previewManual.existingCount).toBe(1);
    expect(previewManual.entries[0]?.alreadyImported).toBe(true);
  });

  it('cancela lote em andamento e marca faixas pendentes como skipped', async () => {
    const { dir, composerService, batchFile } = createIsolatedStudio();
    tempDirs.push(dir);

    let releaseFirstDownload: (() => void) | null = null;
    const downloadMock = vi.fn(
      (trackId: string, ownerId: string, youtubeUrl: string) =>
        new Promise<{
          rawAudioKey: string;
          title: string;
          artistDisplay: string;
          durationMs: number;
          fileSizeBytes: number;
          sourceUrl: string;
          videoId: string;
        }>((resolve) => {
          releaseFirstDownload = () =>
            resolve({
              rawAudioKey: `raw/${ownerId}/${trackId}/youtube.mp3`,
              title: 'Faixa 1',
              artistDisplay: 'Artista 1',
              durationMs: 120_000,
              fileSizeBytes: 100_000,
              sourceUrl: youtubeUrl,
              videoId: 'v1',
            });
        }),
    );

    const batchService = new YouTubeBatchService({
      composerService,
      stateFilePath: batchFile,
      gpuPollIntervalMs: 5,
      inspectSource: async () => ({
        isPlaylist: true,
        playlistTitle: 'Playlist Cancelamento',
        totalFound: 2,
        entries: [
          {
            videoId: 'v1',
            url: 'https://www.youtube.com/watch?v=v1',
            rawTitle: 'Artista 1 - Faixa 1',
            title: 'Faixa 1',
            artistDisplay: 'Artista 1',
            durationSec: 120,
          },
          {
            videoId: 'v2',
            url: 'https://www.youtube.com/watch?v=v2',
            rawTitle: 'Artista 2 - Faixa 2',
            title: 'Faixa 2',
            artistDisplay: 'Artista 2',
            durationSec: 120,
          },
        ],
      }),
      downloadAudio: downloadMock,
      lookupLyrics: async () => ({ best: null, candidates: [] }),
      lookupArtist: async () => null,
      cancelGpuJob: () => true,
    });

    const started = await batchService.startBatch({
      url: 'https://www.youtube.com/playlist?list=PLCANCEL',
      autoProcess: true,
    });

    // Aguarda iniciar o download da primeira faixa
    for (let i = 0; i < 40 && !releaseFirstDownload; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(releaseFirstDownload).not.toBeNull();

    batchService.cancelBatch(started.id);
    releaseFirstDownload!();

    let current = batchService.getBatch(started.id);
    for (let i = 0; i < 100 && current.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 15));
      current = batchService.getBatch(started.id);
    }

    expect(current.status).toBe('cancelled');
    expect(current.items[0]?.status).toBe('skipped');
    expect(current.items[1]?.status).toBe('skipped');
  });
});
