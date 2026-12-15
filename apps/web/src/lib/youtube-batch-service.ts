import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_ADMIN_PROFILE } from './admin-profile';
import { DomainError } from './bar-service';
import {
  type ComposerPortalService,
  type ComposerTrackRecord,
  getComposerPortalService,
} from './composer-service';
import { cancelLocalGpuTrackJob } from './local-gpu-runner';
import { findRepoRoot } from './local-media-storage';
import { type LyricsSearchResult, searchTrackLyrics } from './lyrics-lookup';
import {
  downloadYouTubeAudioToLocalMedia,
  extractYouTubeVideoId,
  inspectYouTubeSource,
  isValidYouTubeUrl,
  type YouTubeDownloadResult,
  type YouTubePlaylistEntry,
  type YouTubePlaylistPreview,
} from './youtube-downloader';

export type YouTubeBatchStatus = 'running' | 'completed' | 'cancelled' | 'interrupted';

export type YouTubeBatchItemStatus =
  | 'pending'
  | 'downloading'
  | 'fetching_lyrics'
  | 'processing_gpu'
  | 'done'
  | 'failed'
  | 'skipped';

export type YouTubeLyricsSource = 'lrclib' | 'lyrics.ovh' | 'whisper-auto' | 'none';

export interface YouTubeBatchItem {
  index: number;
  videoId: string;
  url: string;
  title: string;
  artistDisplay: string;
  durationSec: number | null;
  status: YouTubeBatchItemStatus;
  trackId: string | null;
  lyricsSource: YouTubeLyricsSource;
  message: string;
  error: string | null;
  updatedAt: string;
}

export interface YouTubeBatchJob {
  id: string;
  sourceUrl: string;
  isPlaylist: boolean;
  playlistTitle: string;
  genre: string;
  language: string;
  skipExisting: boolean;
  autoProcess: boolean;
  status: YouTubeBatchStatus;
  cancelRequested: boolean;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
  items: YouTubeBatchItem[];
}

export interface YouTubePlaylistPreviewWithStatus extends YouTubePlaylistPreview {
  sourceUrl: string;
  newCount: number;
  existingCount: number;
  entries: Array<
    YouTubePlaylistEntry & {
      alreadyImported: boolean;
      existingTrackId: string | null;
    }
  >;
}

export interface StartYouTubeBatchInput {
  url: string;
  genre?: string;
  language?: string;
  maxItems?: number;
  skipExisting?: boolean;
  autoProcess?: boolean;
}

export interface YouTubeBatchServiceDeps {
  composerService: ComposerPortalService;
  inspectSource: (url: string, maxItems?: number) => Promise<YouTubePlaylistPreview>;
  downloadAudio: (
    trackId: string,
    ownerId: string,
    youtubeUrl: string,
  ) => Promise<YouTubeDownloadResult>;
  lookupLyrics: (query: {
    title: string;
    artist?: string;
    durationMs?: number | null;
  }) => Promise<LyricsSearchResult>;
  cancelGpuJob: (trackId: string) => boolean;
  stateFilePath: string;
  gpuPollIntervalMs: number;
  maxWaitPerTrackMs: number;
}

const MAX_PERSISTED_BATCHES = 20;

export function getDefaultYouTubeBatchStateFilePath(): string {
  const override = process.env.SPOTKE_YOUTUBE_BATCH_FILE?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(findRepoRoot(), 'data', 'youtube-batches.json');
}

function findMatchingTrack(
  entry: Pick<YouTubePlaylistEntry, 'videoId' | 'url'>,
  tracks: readonly ComposerTrackRecord[],
): ComposerTrackRecord | null {
  const cleanEntryUrl = entry.url.trim().replace(/\/+$/, '');
  const targetVideoId = entry.videoId.trim() || extractYouTubeVideoId(cleanEntryUrl) || '';

  for (const track of tracks) {
    if (!track.sourceUrl) continue;
    const cleanSource = track.sourceUrl.trim().replace(/\/+$/, '');
    if (cleanSource === cleanEntryUrl) {
      return track;
    }
    if (targetVideoId) {
      const sourceVideoId = extractYouTubeVideoId(cleanSource);
      if (sourceVideoId && sourceVideoId === targetVideoId) {
        return track;
      }
    }
  }
  return null;
}

export class YouTubeBatchService {
  private readonly deps: YouTubeBatchServiceDeps;
  private readonly batches = new Map<string, YouTubeBatchJob>();
  private readonly cancelledBatches = new Set<string>();
  private batchChain: Promise<void> = Promise.resolve();

  constructor(deps?: Partial<YouTubeBatchServiceDeps>) {
    this.deps = {
      composerService: deps?.composerService ?? getComposerPortalService(),
      inspectSource: deps?.inspectSource ?? inspectYouTubeSource,
      downloadAudio: deps?.downloadAudio ?? downloadYouTubeAudioToLocalMedia,
      lookupLyrics: deps?.lookupLyrics ?? searchTrackLyrics,
      cancelGpuJob: deps?.cancelGpuJob ?? cancelLocalGpuTrackJob,
      stateFilePath: deps?.stateFilePath ?? getDefaultYouTubeBatchStateFilePath(),
      gpuPollIntervalMs: deps?.gpuPollIntervalMs ?? 1_000,
      maxWaitPerTrackMs: deps?.maxWaitPerTrackMs ?? 35 * 60_000,
    };
    this.loadPersistedBatches();
  }

  private loadPersistedBatches(): void {
    try {
      if (!existsSync(this.deps.stateFilePath)) return;
      const raw = readFileSync(this.deps.stateFilePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw) as { batches?: YouTubeBatchJob[] };
      if (!Array.isArray(parsed.batches)) return;

      const nowIso = new Date().toISOString();
      for (const batch of parsed.batches.slice(0, MAX_PERSISTED_BATCHES)) {
        if (batch.status === 'running') {
          batch.status = 'interrupted';
          batch.finishedAt = nowIso;
          batch.updatedAt = nowIso;
          for (const item of batch.items) {
            if (
              item.status === 'pending' ||
              item.status === 'downloading' ||
              item.status === 'fetching_lyrics' ||
              item.status === 'processing_gpu'
            ) {
              item.status = 'failed';
              item.error = 'Servidor reiniciado durante o lote.';
              item.message = 'Interrompido pelo reinício do servidor';
              item.updatedAt = nowIso;
            }
          }
        }
        this.batches.set(batch.id, batch);
      }
    } catch {
      // Ignora arquivo corrompido para não travar inicialização
    }
  }

  private persistBatches(): void {
    try {
      const sorted = this.listBatches().slice(0, MAX_PERSISTED_BATCHES);
      const dir = path.dirname(this.deps.stateFilePath);
      mkdirSync(dir, { recursive: true });
      const tmpPath = `${this.deps.stateFilePath}.tmp`;
      writeFileSync(
        tmpPath,
        JSON.stringify({ version: 1, batches: sorted }, null, 2),
        'utf8',
      );
      renameSync(tmpPath, this.deps.stateFilePath);
    } catch {
      // Não derruba processamento em lote caso gravação em disco falhe
    }
  }

  listBatches(): YouTubeBatchJob[] {
    return Array.from(this.batches.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((b) => ({
        ...b,
        items: b.items.map((item) => ({ ...item })),
      }));
  }

  getBatch(batchId: string): YouTubeBatchJob {
    const found = this.batches.get(batchId);
    if (!found) {
      throw new DomainError('Lote de importação não encontrado.', 404, 'BATCH_NOT_FOUND');
    }
    return {
      ...found,
      items: found.items.map((item) => ({ ...item })),
    };
  }

  async previewSource(
    rawUrl: string,
    maxItems = 50,
  ): Promise<YouTubePlaylistPreviewWithStatus> {
    const cleanUrl = rawUrl.trim();
    if (!isValidYouTubeUrl(cleanUrl)) {
      throw new DomainError(
        'Link inválido. Cole uma URL de vídeo ou playlist do YouTube.',
        400,
        'INVALID_YOUTUBE_URL',
      );
    }

    const preview = await this.deps.inspectSource(cleanUrl, maxItems);
    const existingTracks = this.deps.composerService.listTracks();

    let newCount = 0;
    let existingCount = 0;
    const entries = preview.entries.map((entry) => {
      const match = findMatchingTrack(entry, existingTracks);
      if (match) {
        existingCount++;
      } else {
        newCount++;
      }
      return {
        ...entry,
        alreadyImported: Boolean(match),
        existingTrackId: match?.id ?? null,
      };
    });

    return {
      ...preview,
      sourceUrl: cleanUrl,
      newCount,
      existingCount,
      entries,
    };
  }

  async startBatch(input: StartYouTubeBatchInput): Promise<YouTubeBatchJob> {
    const cleanUrl = input.url.trim();
    const maxItems = Math.max(1, Math.min(200, Math.round(input.maxItems ?? 50)));
    const skipExisting = input.skipExisting ?? true;
    const autoProcess = input.autoProcess ?? true;
    const genre = (input.genre ?? 'Repertório').trim() || 'Repertório';
    const language = (input.language ?? 'auto').trim() || 'auto';

    const preview = await this.deps.inspectSource(cleanUrl, maxItems);
    const nowIso = new Date().toISOString();
    const batchId = randomUUID();

    const batch: YouTubeBatchJob = {
      id: batchId,
      sourceUrl: cleanUrl,
      isPlaylist: preview.isPlaylist,
      playlistTitle: preview.playlistTitle,
      genre,
      language,
      skipExisting,
      autoProcess,
      status: 'running',
      cancelRequested: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      finishedAt: null,
      items: preview.entries.map((entry, idx) => ({
        index: idx + 1,
        videoId: entry.videoId || extractYouTubeVideoId(entry.url) || '',
        url: entry.url,
        title: entry.title,
        artistDisplay: entry.artistDisplay,
        durationSec: entry.durationSec,
        status: 'pending',
        trackId: null,
        lyricsSource: 'none',
        message: 'Aguardando na fila do lote...',
        error: null,
        updatedAt: nowIso,
      })),
    };

    this.batches.set(batchId, batch);
    this.persistBatches();

    this.batchChain = this.batchChain
      .catch(() => undefined)
      .then(() => this.processBatch(batchId));

    return this.getBatch(batchId);
  }

  cancelBatch(batchId: string): YouTubeBatchJob {
    const batch = this.batches.get(batchId);
    if (!batch) {
      throw new DomainError('Lote de importação não encontrado.', 404, 'BATCH_NOT_FOUND');
    }

    if (batch.status !== 'running') {
      return this.getBatch(batchId);
    }

    batch.cancelRequested = true;
    batch.updatedAt = new Date().toISOString();
    this.cancelledBatches.add(batchId);

    const activeProcessing = batch.items.find(
      (item) => item.status === 'processing_gpu' && item.trackId,
    );
    if (activeProcessing?.trackId) {
      this.deps.cancelGpuJob(activeProcessing.trackId);
    }

    this.persistBatches();
    return this.getBatch(batchId);
  }

  private async waitForTrackGpuCompletion(
    batch: YouTubeBatchJob,
    item: YouTubeBatchItem,
    trackId: string,
  ): Promise<void> {
    const startedAt = Date.now();
    while (true) {
      if (batch.cancelRequested || this.cancelledBatches.has(batch.id)) {
        this.deps.cancelGpuJob(trackId);
        throw new Error('Processamento cancelado pelo operador.');
      }

      const track = this.deps.composerService.getTrackById(trackId);
      if (track.status === 'ready_for_review' || track.status === 'published') {
        return;
      }

      if (track.status === 'blocked_copyright') {
        throw new Error('Faixa bloqueada por direitos autorais.');
      }

      if (track.processingProgress?.stage === 'failed') {
        throw new Error(track.processingProgress.message || 'Falha no processamento GPU.');
      }

      if (track.status === 'draft') {
        throw new Error('Processamento não pôde ser concluído e voltou para rascunho.');
      }

      if (track.processingProgress) {
        item.message = `${track.processingProgress.percent}% — ${track.processingProgress.message}`;
        item.updatedAt = new Date().toISOString();
      }

      if (Date.now() - startedAt > this.deps.maxWaitPerTrackMs) {
        this.deps.cancelGpuJob(trackId);
        throw new Error('Tempo limite excedido aguardando a GTX 1050 Ti.');
      }

      await new Promise((resolve) => setTimeout(resolve, this.deps.gpuPollIntervalMs));
    }
  }

  private async processBatch(batchId: string): Promise<void> {
    const batch = this.batches.get(batchId);
    if (!batch) return;

    const markRemainingSkipped = () => {
      const ts = new Date().toISOString();
      for (const pending of batch.items) {
        if (pending.status === 'pending') {
          pending.status = 'skipped';
          pending.message = 'Cancelado pelo operador.';
          pending.updatedAt = ts;
        }
      }
    };

    try {
      for (const item of batch.items) {
        if (batch.cancelRequested || this.cancelledBatches.has(batchId)) {
          markRemainingSkipped();
          batch.status = 'cancelled';
          break;
        }

        const existing = batch.skipExisting
          ? findMatchingTrack(item, this.deps.composerService.listTracks())
          : null;

        if (existing) {
          item.status = 'skipped';
          item.trackId = existing.id;
          item.message = 'Já existe no estúdio (pulada).';
          item.updatedAt = new Date().toISOString();
          batch.updatedAt = item.updatedAt;
          this.persistBatches();
          continue;
        }

        let createdTrackId: string | null = null;
        try {
          item.status = 'downloading';
          item.message = 'Baixando MP3 do YouTube...';
          item.updatedAt = new Date().toISOString();
          batch.updatedAt = item.updatedAt;
          this.persistBatches();

          const ownerId = DEFAULT_ADMIN_PROFILE.handle;
          const draft = this.deps.composerService.createTrackDraft(
            ownerId,
            {
              title: item.title,
              artistDisplay: item.artistDisplay,
              genre: batch.genre,
              rawLyricsText: '',
              hasSeparateInstrumental: false,
              uploadFilename: 'youtube.mp3',
              uploadContentType: 'audio/mpeg',
              uploadSizeBytes: 1_024_000,
              isOriginal: false,
              origin: {
                rightsSource: 'bar_repertoire',
                uploadedBy: ownerId,
                authorizedAt: new Date().toISOString(),
                notes: 'Importado em lote via YouTube para revisão no estúdio',
              },
            },
            '',
            batch.language,
            undefined,
            [{ name: item.artistDisplay }],
            item.url,
          );
          createdTrackId = draft.track.id;
          item.trackId = createdTrackId;

          const dl = await this.deps.downloadAudio(createdTrackId, ownerId, item.url);
          item.title = dl.title;
          item.artistDisplay = dl.artistDisplay;
          if (dl.durationMs > 0) {
            item.durationSec = Math.round(dl.durationMs / 1000);
          }

          this.deps.composerService.updateTrackMetadata(createdTrackId, {
            title: dl.title,
            artistDisplay: dl.artistDisplay,
            artists: [{ name: dl.artistDisplay }],
            durationMs: dl.durationMs,
            sourceUrl: dl.sourceUrl || item.url,
          });

          if (batch.cancelRequested || this.cancelledBatches.has(batchId)) {
            await this.deps.composerService.deleteTrack(createdTrackId).catch(() => undefined);
            item.trackId = null;
            item.status = 'skipped';
            item.message = 'Cancelado pelo operador.';
            markRemainingSkipped();
            batch.status = 'cancelled';
            break;
          }

          item.status = 'fetching_lyrics';
          item.message = 'Buscando letra sincronizável online...';
          item.updatedAt = new Date().toISOString();
          batch.updatedAt = item.updatedAt;

          let foundLyricsText = '';
          let lyricsSource: YouTubeLyricsSource = 'whisper-auto';
          try {
            const lookup = await this.deps.lookupLyrics({
              title: dl.title,
              artist: dl.artistDisplay,
              durationMs: dl.durationMs,
            });
            if (lookup.best && lookup.best.lyrics.trim().length >= 10) {
              foundLyricsText = lookup.best.lyrics.trim();
              lyricsSource = lookup.best.source;
            }
          } catch {
            // Segue para transcrição automática via Whisper
          }

          item.lyricsSource = lyricsSource;
          if (foundLyricsText) {
            this.deps.composerService.updateTrackMetadata(createdTrackId, {
              rawLyricsText: foundLyricsText,
            });
          }

          if (!batch.autoProcess) {
            item.status = 'done';
            item.message = foundLyricsText
              ? 'Áudio baixado e letra salva (pronto para processar).'
              : 'Áudio baixado (sem letra prévia — pronto para processar).';
            item.updatedAt = new Date().toISOString();
            batch.updatedAt = item.updatedAt;
            this.persistBatches();
            continue;
          }

          item.status = 'processing_gpu';
          item.message = foundLyricsText
            ? `Letra (${lyricsSource}) encontrada. Convertendo na GTX 1050 Ti...`
            : 'Letra não encontrada online. Transcrevendo e convertendo na GTX 1050 Ti...';
          item.updatedAt = new Date().toISOString();
          batch.updatedAt = item.updatedAt;
          this.persistBatches();

          await this.deps.composerService.startTrackProcessing(createdTrackId, {
            rawLyricsText: foundLyricsText,
            allowAutoTranscribe: true,
            title: dl.title,
            artistDisplay: dl.artistDisplay,
            genre: batch.genre,
            language: batch.language,
            isOriginal: false,
          });

          await this.waitForTrackGpuCompletion(batch, item, createdTrackId);

          item.status = 'done';
          item.message =
            lyricsSource === 'whisper-auto'
              ? 'Pronta para revisar (letra transcrita pelo Whisper).'
              : `Pronta para revisar (letra via ${lyricsSource}).`;
          item.updatedAt = new Date().toISOString();
          batch.updatedAt = item.updatedAt;
          this.persistBatches();
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Falha inesperada ao processar faixa.';

          if (batch.cancelRequested || this.cancelledBatches.has(batchId)) {
            if (createdTrackId) {
              const maybeTrack = this.deps.composerService
                .listTracks()
                .find((t) => t.id === createdTrackId);
              if (maybeTrack && maybeTrack.status === 'draft' && !maybeTrack.hasRealAudio) {
                await this.deps.composerService.deleteTrack(createdTrackId).catch(() => undefined);
                item.trackId = null;
              }
            }
            item.status = 'skipped';
            item.message = 'Cancelado pelo operador.';
            item.updatedAt = new Date().toISOString();
            markRemainingSkipped();
            batch.status = 'cancelled';
            break;
          }

          // Remove rascunho vazio se o erro ocorreu antes de concluir o download
          if (createdTrackId && item.status === 'downloading') {
            await this.deps.composerService.deleteTrack(createdTrackId).catch(() => undefined);
            item.trackId = null;
          }

          item.status = 'failed';
          item.error = message;
          item.message = message;
          item.updatedAt = new Date().toISOString();
          batch.updatedAt = item.updatedAt;
          this.persistBatches();
        }
      }

      if (batch.status === 'running') {
        batch.status =
          batch.cancelRequested || this.cancelledBatches.has(batchId)
            ? 'cancelled'
            : 'completed';
      }
    } finally {
      this.cancelledBatches.delete(batchId);
      const endIso = new Date().toISOString();
      batch.finishedAt = endIso;
      batch.updatedAt = endIso;
      this.persistBatches();
    }
  }
}

const globalForYoutubeBatch = globalThis as unknown as {
  __spotkeYoutubeBatchService?: YouTubeBatchService;
};

export function getYouTubeBatchService(): YouTubeBatchService {
  if (!globalForYoutubeBatch.__spotkeYoutubeBatchService) {
    globalForYoutubeBatch.__spotkeYoutubeBatchService = new YouTubeBatchService();
  } else if (
    Object.getPrototypeOf(globalForYoutubeBatch.__spotkeYoutubeBatchService) !==
    YouTubeBatchService.prototype
  ) {
    Object.setPrototypeOf(
      globalForYoutubeBatch.__spotkeYoutubeBatchService,
      YouTubeBatchService.prototype,
    );
  }
  return globalForYoutubeBatch.__spotkeYoutubeBatchService;
}
