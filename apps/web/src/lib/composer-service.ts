import { createHash, randomUUID } from 'node:crypto';
import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  lyricsDocumentSchema,
  publishTrackInputSchema,
  TARGET_LOUDNESS_LUFS,
  TARGET_TRUE_PEAK_DBTP,
  trackOriginSchema,
  type AudioJobStatus,
  type AudioJobType,
  type AudioPipelineWebhookPayload,
  type CreateTrackInput,
  type LyricsDocument,
  type PublishTrackInput,
  type TrackOrigin,
  type TrackSplitInput,
  type TrackStatus,
} from '@spotke/shared';
import {
  getArtistDirectoryService,
  normalizeInstagramHandle,
  type ArtistProfileRecord,
} from './artist-directory';
import { type BarOperationsService, DomainError, getBarOperationsService } from './bar-service';
import { normalizeSearchText } from './catalog-search';
import {
  buildSimulatedLyricsDocument,
  dispatchAudioPipelineJob,
} from './job-queue';
import {
  cancelLocalGpuTrackJob,
  enqueueLocalGpuTrackJob,
  type LocalGpuAnalysisResult,
  type LocalGpuProcessingProgress,
  type TrackSyncReport,
} from './local-gpu-runner';
import {
  deleteLocalTrackMedia,
  findLocalGpuWorkerPaths,
  getLocalMediaRoot,
  getLocalMediaSize,
  hasLocalMediaFile,
  saveLocalMediaFile,
} from './local-media-storage';
import { createR2PresignedPutUrl } from './r2-storage';
import {
  getDefaultStudioStateFilePath,
  loadStudioStateFromFile,
  saveStudioStateToFile,
  type CatalogExportRecord,
  type TrackTombstoneRecord,
} from './studio-persistence';

export interface ComposerAudioJobRecord {
  id: string;
  trackId: string;
  jobType: AudioJobType;
  status: AudioJobStatus;
  fingerprintProvider?: string;
  fingerprintMatch?: Record<string, unknown>;
  errorMessage?: string;
  createdAt: string;
  finishedAt?: string;
}

export interface TrackContractRecord {
  id: string;
  trackId: string;
  signerProfileId: string;
  contractVersion: string;
  contractSha256: string;
  ecadAssociationDeclared: boolean;
  oneStopConfirmed: boolean;
  signedIp: string;
  signedAt: string;
}

export interface TrackArtistCredit {
  name: string;
  instagramHandle?: string;
  spotifyUrl?: string;
  tiktokUrl?: string;
  pictureUrl?: string;
}

export function formatArtistsDisplay(artists: readonly TrackArtistCredit[]): string {
  const names = artists.map((a) => a.name.trim()).filter(Boolean);
  if (names.length === 0) return '';
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

function normalizeArtistCredits(
  artists?: readonly TrackArtistCredit[],
): TrackArtistCredit[] {
  if (!artists || artists.length === 0) return [];
  const seen = new Set<string>();
  const out: TrackArtistCredit[] = [];
  for (const item of artists) {
    const cleanName = item?.name?.trim();
    if (!cleanName) continue;
    const normKey = normalizeSearchText(cleanName);
    if (!normKey || seen.has(normKey)) continue;
    seen.add(normKey);
    out.push({
      name: cleanName,
      instagramHandle: item.instagramHandle
        ? normalizeInstagramHandle(item.instagramHandle) || undefined
        : undefined,
      spotifyUrl: item.spotifyUrl?.trim() || undefined,
      tiktokUrl: item.tiktokUrl?.trim() || undefined,
      pictureUrl: item.pictureUrl?.trim() || undefined,
    });
  }
  return out;
}

export interface ComposerTrackRecord {
  id: string;
  ownerId: string;
  title: string;
  artistDisplay: string;
  artists?: TrackArtistCredit[];
  composerHandle: string;
  genre: string;
  language: string;
  sourceUrl?: string | null;
  isOriginal: boolean;
  socialLinks?: {
    instagram?: string;
    spotify?: string;
    tiktok?: string;
  };
  defaultPitchSemitones: number;
  musicalKey: string;
  detectedMusicalKey: string | null;
  detectedBpm: number | null;
  waveformPeaks: number[] | null;
  alignmentMethod: string | null;
  syncReport: TrackSyncReport | null;
  hasRealAudio: boolean;
  rawLyricsText: string;
  hasSeparateInstrumental: boolean;
  providedInstrumentalKey: string | null;
  processingProgress: LocalGpuProcessingProgress | null;
  status: TrackStatus;
  durationMs: number | null;
  lufsIntegrated: number | null;
  truePeakDbtp: number | null;
  rawAudioKey: string | null;
  instrumentalKey: string | null;
  vocalsKey: string | null;
  lyricsKey: string | null;
  coverKey: string | null;
  verticalVideoKey: string | null;
  verticalVideoStatus: 'idle' | 'queued' | 'ready';
  origin: TrackOrigin | null;
  lyrics: LyricsDocument | null;
  splits: TrackSplitInput[];
  contract: TrackContractRecord | null;
  jobs: ComposerAudioJobRecord[];
  catalogVersion: number;
  createdAt: string;
  updatedAt: string;
}

export const DIGITAL_CONTRACT_VERSION = 'spotke-licenciamento-v1.0';

export function buildDigitalContractText(params: {
  title: string;
  artistDisplay: string;
  ecadAffiliated: boolean;
}): string {
  return [
    `TERMO DE LICENCIAMENTO DE OBRA, FONOGRAMA E SINCRONIZAÇÃO — ${DIGITAL_CONTRACT_VERSION}`,
    `Obra/Fonograma: "${params.title}" — ${params.artistDisplay}`,
    '1. O Titular declara deter 100% dos direitos patrimoniais ou autorização expressa dos coautores (one-stop) para uso da obra musical, fonograma e sincronização da letra (Lei nº 9.610/98).',
    '2. Autoriza a reprodução pública interativa em estabelecimentos assinantes do Spotkê (Player do Bar e Web App da Mesa) e a geração de vídeo promocional vertical.',
    `3. Declaração de gestão coletiva (ECAD): ${
      params.ecadAffiliated
        ? 'Titular declara vínculo ativo com associação de gestão coletiva (UBC/Abramus/etc.).'
        : 'Titular declara gestão individual direta, sem vínculo associativo com entidades integrantes do ECAD.'
    }`,
    '4. A remuneração ocorre proporcionalmente sobre o Pool de Receita mensal de cada bar assinante conforme os splits cadastrados (10.000 bps = 100,00%), sujeita à carência antifraude de 45 a 60 dias.',
  ].join('\n');
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function buildBarTrackSocialLinks(track: ComposerTrackRecord): {
  instagram?: string;
  spotify?: string;
  tiktok?: string;
} {
  const igHandle = normalizeInstagramHandle(track.composerHandle);
  const instagram =
    track.socialLinks?.instagram?.trim() ||
    (igHandle ? `https://instagram.com/${igHandle.replace(/^@/, '')}` : undefined);
  const spotify = track.socialLinks?.spotify?.trim() || undefined;
  const tiktok = track.socialLinks?.tiktok?.trim() || undefined;
  return { instagram, spotify, tiktok };
}

export interface ComposerPortalServiceOptions {
  persistToDisk?: boolean;
  stateFilePath?: string;
  mediaRoot?: string;
  barService?: BarOperationsService;
}

export class ComposerPortalService {
  private readonly tracks = new Map<string, ComposerTrackRecord>();
  private readonly tombstones = new Map<string, TrackTombstoneRecord>();
  private readonly exports: CatalogExportRecord[] = [];
  private nextCatalogVersion = 1;
  private lastStateMtimeMs = 0;
  private readonly persistToDisk: boolean;
  private readonly stateFilePath: string;
  private readonly mediaRoot?: string;
  private readonly barServiceProvider: () => BarOperationsService;

  constructor(options?: ComposerPortalServiceOptions) {
    const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
    this.persistToDisk = options?.persistToDisk ?? (Boolean(options?.stateFilePath) || !isTestEnv);
    this.stateFilePath = options?.stateFilePath ?? getDefaultStudioStateFilePath();
    this.mediaRoot = options?.mediaRoot;
    this.barServiceProvider = () => options?.barService ?? getBarOperationsService();

    if (this.persistToDisk) {
      this.hydrateFromDisk();
    }
  }

  getMediaRoot(): string | undefined {
    return this.mediaRoot;
  }

  getBarService(): BarOperationsService {
    return this.barServiceProvider();
  }

  private hydrateFromDisk(): void {
    const state = loadStudioStateFromFile(this.stateFilePath);
    this.tracks.clear();
    this.tombstones.clear();
    this.exports.length = 0;
    this.nextCatalogVersion = state.nextCatalogVersion;

    if (state.customBars.length > 0) {
      this.barServiceProvider().hydrateCustomBars(state.customBars);
    }

    for (const tomb of state.tombstones) {
      if (tomb?.trackId) {
        this.tombstones.set(tomb.trackId, tomb);
      }
    }

    for (const exp of state.exports) {
      if (exp?.packageId) {
        this.exports.push(exp);
      }
    }

    for (const track of state.tracks) {
      if (!track?.id) continue;
      // Recupera jobs que estavam rodando caso o processo tenha reiniciado no meio
      const recovered =
        track.status === 'processing'
          ? {
              ...track,
              status: 'draft' as TrackStatus,
              processingProgress: {
                stage: 'interrupted',
                percent: 0,
                message: 'Processamento interrompido ao reiniciar o servidor. Reenvie para continuar.',
              },
            }
          : track;

      this.tracks.set(recovered.id, recovered);

      if (recovered.status === 'published' && recovered.lyrics) {
        this.syncTrackToBarCatalog(recovered);
      }
    }

    const recoveredOrphans = this.recoverOrphanedTracksFromDisk();
    if (recoveredOrphans > 0) {
      this.persistState();
    } else if (existsSync(this.stateFilePath)) {
      try {
        this.lastStateMtimeMs = statSync(this.stateFilePath).mtimeMs;
      } catch {
        // Ignora
      }
    }
  }

  private syncFromDiskIfChanged(): void {
    if (!this.persistToDisk) return;
    for (const track of this.tracks.values()) {
      if (track.status === 'processing') return;
    }
    try {
      if (!existsSync(this.stateFilePath)) return;
      const diskMtime = statSync(this.stateFilePath).mtimeMs;
      if (diskMtime > this.lastStateMtimeMs) {
        this.hydrateFromDisk();
      }
    } catch {
      // Ignora leitura concorrente transitória
    }
  }

  private findRawAudioForTrack(
    mediaRoot: string,
    trackId: string,
  ): { ownerId: string; filename: string; rawAudioKey: string } | null {
    const rawRoot = path.join(mediaRoot, 'raw');
    if (!existsSync(rawRoot)) return null;

    try {
      const ownerEntries = readdirSync(rawRoot, { withFileTypes: true });
      for (const ownerEntry of ownerEntries) {
        if (!ownerEntry.isDirectory() || !/^[a-zA-Z0-9._-]+$/.test(ownerEntry.name)) continue;
        const candidateDir = path.join(rawRoot, ownerEntry.name, trackId);
        if (!existsSync(candidateDir)) continue;
        const files = readdirSync(candidateDir, { withFileTypes: true });
        const audioFile = files.find(
          (f) => f.isFile() && !f.name.endsWith('.tmp') && !f.name.endsWith('.part'),
        );
        if (audioFile && /^[a-zA-Z0-9._-]+$/.test(audioFile.name)) {
          return {
            ownerId: ownerEntry.name,
            filename: audioFile.name,
            rawAudioKey: `raw/${ownerEntry.name}/${trackId}/${audioFile.name}`,
          };
        }
      }
    } catch {
      return null;
    }

    return null;
  }

  private inferRecoveredTrackMetadata(
    trackId: string,
    rawFilename: string | null,
    lyrics: LyricsDocument,
  ): {
    title: string;
    artistDisplay: string;
    composerHandle: string;
    genre: string;
    isOriginal: boolean;
    socialLinks?: ComposerTrackRecord['socialLinks'];
  } {
    const cleanFilename = (rawFilename ?? '')
      .replace(/\.[^.]+$/, '')
      .replace(/downloaded[_\s-]+by[_\s-]+.+$/i, '')
      .replace(/\b(clipe\s+oficial|official\s+video|lyric\s+video|audio\s+oficial|ao\s+vivo)\b/gi, ' ')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const artists = getArtistDirectoryService().searchLocal('', 200);
    const normalizedFilename = normalizeSearchText(cleanFilename);
    let matchedArtist: ArtistProfileRecord | undefined;

    if (normalizedFilename) {
      const sortedArtists = [...artists].sort(
        (a, b) => b.normalizedName.length - a.normalizedName.length,
      );
      matchedArtist = sortedArtists.find(
        (artist) => artist.normalizedName && normalizedFilename.includes(artist.normalizedName),
      );
    }

    let titleCandidate = cleanFilename;
    if (matchedArtist && titleCandidate) {
      const escapedTokens = matchedArtist.normalizedName
        .split(/\s+/)
        .filter(Boolean)
        .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      if (escapedTokens.length > 0) {
        const pattern = new RegExp(`\\b${escapedTokens.join('\\s+')}\\b`, 'gi');
        titleCandidate = titleCandidate.replace(pattern, ' ').replace(/\s+/g, ' ').trim();
      }
    }

    if (titleCandidate && titleCandidate === titleCandidate.toUpperCase()) {
      titleCandidate = titleCandidate
        .toLowerCase()
        .replace(/\b\w/g, (ch) => ch.toUpperCase());
    }

    const firstLyricLine = lyrics.lines[0]?.text?.trim() ?? '';
    const title =
      titleCandidate.length >= 2
        ? titleCandidate.slice(0, 140)
        : firstLyricLine.length >= 2
          ? firstLyricLine.slice(0, 60)
          : `Faixa recuperada (${trackId.slice(0, 8)})`;

    if (matchedArtist) {
      const handle = normalizeInstagramHandle(matchedArtist.instagramHandle) || '@compositor';
      return {
        title,
        artistDisplay: matchedArtist.name,
        composerHandle: handle,
        genre: matchedArtist.genre || 'Gospel / Worship',
        isOriginal: matchedArtist.isOriginal,
        socialLinks: {
          instagram: handle ? `https://instagram.com/${handle.replace(/^@/, '')}` : undefined,
          spotify: matchedArtist.spotifyUrl || undefined,
          tiktok: matchedArtist.tiktokUrl || undefined,
        },
      };
    }

    return {
      title,
      artistDisplay: 'Artista Recuperado',
      composerHandle: '@compositor',
      genre: 'Sertanejo / Modão',
      isOriginal: false,
    };
  }

  private recoverOrphanedTracksFromDisk(): number {
    const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
    if (isTestEnv && !this.mediaRoot) {
      return 0;
    }

    const mediaRoot = path.resolve(this.mediaRoot ?? getLocalMediaRoot());
    const tracksDir = path.join(mediaRoot, 'tracks');
    if (!existsSync(tracksDir)) {
      return 0;
    }

    let recoveredCount = 0;
    let entries: Dirent[];
    try {
      entries = readdirSync(tracksDir, { withFileTypes: true });
    } catch {
      return 0;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const trackId = entry.name;
      if (!/^[a-zA-Z0-9._-]+$/.test(trackId)) continue;
      if (this.tracks.has(trackId) || this.tombstones.has(trackId)) continue;

      const trackDir = path.join(tracksDir, trackId);
      const analysisPath = path.join(trackDir, 'analysis.json');
      const instrumentalPath = path.join(trackDir, 'instrumental.m4a');
      if (!existsSync(analysisPath) || !existsSync(instrumentalPath)) continue;

      let parsed: Partial<LocalGpuAnalysisResult>;
      try {
        const rawJson = readFileSync(analysisPath, 'utf8').replace(/^\uFEFF/, '');
        parsed = JSON.parse(rawJson) as Partial<LocalGpuAnalysisResult>;
      } catch {
        continue;
      }

      const lyricsParsed = lyricsDocumentSchema.safeParse({
        ...(parsed.lyrics ?? {}),
        trackId,
      });
      if (!lyricsParsed.success) continue;

      const lyrics = lyricsParsed.data;
      const rawLyricsPath = path.join(trackDir, 'raw_lyrics.txt');
      let rawLyricsText = lyrics.lines.map((line) => line.text).join('\n');
      if (existsSync(rawLyricsPath)) {
        try {
          const text = readFileSync(rawLyricsPath, 'utf8').replace(/^\uFEFF/, '').trim();
          if (text.length > 0) {
            rawLyricsText = text;
          }
        } catch {
          // Usa fallback montado a partir das linhas sincronizadas
        }
      }

      const hasVocals = existsSync(path.join(trackDir, 'vocals.m4a'));
      const hasCover = existsSync(path.join(trackDir, 'cover.jpg'));
      const rawAudioInfo = this.findRawAudioForTrack(mediaRoot, trackId);
      const inferred = this.inferRecoveredTrackMetadata(
        trackId,
        rawAudioInfo?.filename ?? null,
        lyrics,
      );

      const fileStat = statSync(analysisPath);
      const updatedAt = fileStat.mtime.toISOString();
      const createdAt =
        fileStat.birthtimeMs > 0 && fileStat.birthtimeMs <= fileStat.mtimeMs
          ? fileStat.birthtime.toISOString()
          : updatedAt;

      const detectedMusicalKey =
        typeof parsed.detectedMusicalKey === 'string' && parsed.detectedMusicalKey.trim()
          ? parsed.detectedMusicalKey.trim()
          : 'Do Maior (C)';

      const record: ComposerTrackRecord = {
        id: trackId,
        ownerId: rawAudioInfo?.ownerId ?? 'composer-demo-1',
        title: inferred.title,
        artistDisplay: inferred.artistDisplay,
        composerHandle: inferred.composerHandle,
        genre: inferred.genre,
        language:
          typeof parsed.language === 'string' && parsed.language.trim()
            ? parsed.language.trim()
            : lyrics.language || 'pt-BR',
        isOriginal: inferred.isOriginal,
        socialLinks: inferred.socialLinks,
        defaultPitchSemitones: 0,
        musicalKey: detectedMusicalKey,
        detectedMusicalKey,
        detectedBpm: typeof parsed.detectedBpm === 'number' ? parsed.detectedBpm : null,
        waveformPeaks: Array.isArray(parsed.waveformPeaks) ? parsed.waveformPeaks : null,
        alignmentMethod: typeof parsed.alignmentMethod === 'string' ? parsed.alignmentMethod : null,
        syncReport: parsed.syncReport ?? null,
        hasRealAudio: true,
        rawLyricsText,
        hasSeparateInstrumental: false,
        providedInstrumentalKey: null,
        processingProgress: {
          stage: 'completed',
          percent: 100,
          message: 'Faixa recuperada automaticamente do disco local (áudio e letra preservados).',
          usedGpu: Boolean(parsed.usedGpu),
        },
        status: 'ready_for_review',
        durationMs: typeof parsed.durationMs === 'number' ? parsed.durationMs : lyrics.durationMs,
        lufsIntegrated:
          typeof parsed.lufsIntegrated === 'number' ? parsed.lufsIntegrated : TARGET_LOUDNESS_LUFS,
        truePeakDbtp:
          typeof parsed.truePeakDbtp === 'number' ? parsed.truePeakDbtp : TARGET_TRUE_PEAK_DBTP,
        rawAudioKey: rawAudioInfo?.rawAudioKey ?? null,
        instrumentalKey: `tracks/${trackId}/instrumental.m4a`,
        vocalsKey: hasVocals ? `tracks/${trackId}/vocals.m4a` : null,
        lyricsKey: `tracks/${trackId}/lyrics.json`,
        coverKey: hasCover ? `tracks/${trackId}/cover.jpg` : null,
        verticalVideoKey: null,
        verticalVideoStatus: 'idle',
        origin: null,
        lyrics,
        splits: [],
        contract: null,
        jobs: [],
        catalogVersion: 1,
        createdAt,
        updatedAt,
      };

      this.tracks.set(trackId, record);
      recoveredCount += 1;
    }

    return recoveredCount;
  }

  persistState(): void {
    if (!this.persistToDisk) return;
    try {
      saveStudioStateToFile(this.stateFilePath, {
        version: 1,
        nextCatalogVersion: this.nextCatalogVersion,
        tracks: Array.from(this.tracks.values()),
        tombstones: Array.from(this.tombstones.values()),
        exports: [...this.exports],
        customBars: this.barServiceProvider().getCustomBars(),
      });
      if (existsSync(this.stateFilePath)) {
        this.lastStateMtimeMs = statSync(this.stateFilePath).mtimeMs;
      }
    } catch {
      // Evita falha fatal se houver bloqueio transitório de arquivo no Windows
    }
  }

  private syncTrackToBarCatalog(track: ComposerTrackRecord): void {
    if (!track.lyrics) return;
    this.barServiceProvider().upsertPublishedTrack({
      trackId: track.id,
      title: track.title,
      artistDisplay: track.artistDisplay,
      composerHandle: track.composerHandle,
      genre: track.genre,
      isOriginal: track.isOriginal,
      durationMs: track.durationMs ?? track.lyrics.durationMs,
      catalogVersion: track.catalogVersion,
      defaultPitchSemitones: 0,
      musicalKey: track.detectedMusicalKey ?? track.musicalKey,
      detectedMusicalKey: track.detectedMusicalKey ?? undefined,
      detectedBpm: track.detectedBpm ?? undefined,
      hasRealAudio: track.hasRealAudio,
      instrumentalUrl: track.hasRealAudio
        ? `/api/v1/tracks/${track.id}/media?stem=instrumental`
        : undefined,
      vocalsUrl: track.hasRealAudio
        ? `/api/v1/tracks/${track.id}/media?stem=vocals`
        : undefined,
      lyricsSnippet: track.lyrics.lines.map((l) => l.text).join(' '),
      lyrics: track.lyrics,
      socialLinks: buildBarTrackSocialLinks(track),
    });
  }

  listTombstones(): TrackTombstoneRecord[] {
    return Array.from(this.tombstones.values()).sort((a, b) =>
      b.removedAt.localeCompare(a.removedAt),
    );
  }

  listExportHistory(targetBarId?: string | null): CatalogExportRecord[] {
    const items =
      targetBarId === undefined
        ? this.exports
        : this.exports.filter((e) => (e.targetBarId ?? null) === (targetBarId ?? null));
    return [...items].sort((a, b) => a.catalogVersion - b.catalogVersion);
  }

  peekNextCatalogVersion(): number {
    return this.nextCatalogVersion;
  }

  recordExport(record: CatalogExportRecord): void {
    this.exports.push(record);
    this.nextCatalogVersion = Math.max(this.nextCatalogVersion + 1, record.catalogVersion + 1);
    this.persistState();
  }

  listTracks(ownerId?: string): ComposerTrackRecord[] {
    this.syncFromDiskIfChanged();
    const all = Array.from(this.tracks.values());
    const filtered = ownerId ? all.filter((t) => t.ownerId === ownerId) : all;
    return filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getTrackById(trackId: string): ComposerTrackRecord {
    this.syncFromDiskIfChanged();
    const track = this.tracks.get(trackId);
    if (!track) {
      throw new DomainError('Música não encontrada.', 404, 'TRACK_NOT_FOUND');
    }
    return track;
  }

  async deleteTrack(trackId: string): Promise<{
    deletedTrackId: string;
    removedFromComposer: boolean;
    removedFromBarCatalog: boolean;
    tombstoneCreated: boolean;
  }> {
    const composerTrack = this.tracks.get(trackId);
    const removedFromBarCatalog = this.barServiceProvider().removeTrack(trackId);

    if (!composerTrack && !removedFromBarCatalog) {
      throw new DomainError('Música não encontrada.', 404, 'TRACK_NOT_FOUND');
    }

    const wasEverExported = this.exports.some((exp) =>
      exp.includedTracks.some((t) => t.trackId === trackId),
    );
    const shouldCreateTombstone =
      composerTrack?.status === 'published' || removedFromBarCatalog || wasEverExported;

    let tombstoneCreated = false;
    if (shouldCreateTombstone) {
      this.tombstones.set(trackId, {
        trackId,
        trackVersion: (composerTrack?.catalogVersion ?? 1) + 1,
        removedAt: new Date().toISOString(),
        reason: `Faixa "${composerTrack?.title ?? trackId}" removida do catálogo`,
      });
      tombstoneCreated = true;
    }

    if (composerTrack) {
      cancelLocalGpuTrackJob(trackId);
      this.tracks.delete(trackId);
      await deleteLocalTrackMedia(
        trackId,
        [composerTrack.rawAudioKey, composerTrack.providedInstrumentalKey, composerTrack.coverKey],
        this.mediaRoot,
      );
    } else {
      await deleteLocalTrackMedia(trackId, [], this.mediaRoot);
    }

    this.persistState();

    return {
      deletedTrackId: trackId,
      removedFromComposer: Boolean(composerTrack),
      removedFromBarCatalog,
      tombstoneCreated,
    };
  }

  async saveCoverImage(trackId: string, bytes: Uint8Array): Promise<ComposerTrackRecord> {
    const track = this.getTrackById(trackId);
    const coverKey = `tracks/${track.id}/cover.jpg`;
    await saveLocalMediaFile(coverKey, bytes, this.mediaRoot);
    track.coverKey = coverKey;
    track.updatedAt = new Date().toISOString();
    if (track.status === 'published') {
      track.catalogVersion += 1;
    }
    this.persistState();
    return track;
  }

  createTrackDraft(
    ownerId: string,
    input: CreateTrackInput,
    composerHandle = '',
    language = 'auto',
    socialLinks?: {
      spotify?: string | null;
      tiktok?: string | null;
    },
    artists?: TrackArtistCredit[],
    sourceUrl?: string | null,
  ) {
    const trackId = randomUUID();
    const safeName = input.uploadFilename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const rawAudioKey = `raw/${ownerId}/${trackId}/${safeName}`;
    const presigned = createR2PresignedPutUrl({
      objectKey: rawAudioKey,
      contentType: input.uploadContentType,
    });

    let providedInstrumentalKey: string | null = null;
    let instrumentalUpload: ReturnType<typeof createR2PresignedPutUrl> | null = null;
    if (input.hasSeparateInstrumental && input.providedInstrumentalFilename) {
      const safeInstName = input.providedInstrumentalFilename.replace(/[^a-zA-Z0-9._-]/g, '_');
      providedInstrumentalKey = `raw/${ownerId}/${trackId}/inst_${safeInstName}`;
      instrumentalUpload = createR2PresignedPutUrl({
        objectKey: providedInstrumentalKey,
        contentType: input.providedInstrumentalContentType ?? input.uploadContentType,
      });
    }

    const normalizedArtists = normalizeArtistCredits(artists);
    const effectiveArtistDisplay =
      normalizedArtists.length > 0
        ? formatArtistsDisplay(normalizedArtists)
        : input.artistDisplay.trim();
    const primaryHandle = normalizedArtists.find((a) => a.instagramHandle)?.instagramHandle ?? '';
    const primarySpotify = normalizedArtists.find((a) => a.spotifyUrl)?.spotifyUrl;
    const primaryTiktok = normalizedArtists.find((a) => a.tiktokUrl)?.tiktokUrl;

    const normalizedHandle = normalizeInstagramHandle(composerHandle || primaryHandle);
    const spotify = socialLinks?.spotify?.trim() || primarySpotify || undefined;
    const tiktok = socialLinks?.tiktok?.trim() || primaryTiktok || undefined;
    const instagram = normalizedHandle
      ? `https://instagram.com/${normalizedHandle.replace(/^@/, '')}`
      : undefined;

    try {
      const directory = getArtistDirectoryService();
      if (normalizedArtists.length > 0) {
        for (const artist of normalizedArtists) {
          if (artist.name.length >= 2) {
            directory.upsertArtist({
              name: artist.name,
              instagramHandle: artist.instagramHandle ?? '',
              spotifyUrl: artist.spotifyUrl ?? '',
              tiktokUrl: artist.tiktokUrl ?? '',
              pictureUrl: artist.pictureUrl ?? '',
              genre: input.genre,
              isOriginal: input.isOriginal ?? true,
            });
          }
        }
      } else if (effectiveArtistDisplay.length >= 2) {
        directory.upsertArtist({
          name: effectiveArtistDisplay,
          instagramHandle: normalizedHandle,
          spotifyUrl: spotify ?? '',
          tiktokUrl: tiktok ?? '',
          genre: input.genre,
          isOriginal: input.isOriginal ?? true,
        });
      }
    } catch {
      // Não bloqueia criação do rascunho caso o diretório local falhe
    }

    const nowIso = new Date().toISOString();
    const record: ComposerTrackRecord = {
      id: trackId,
      ownerId,
      title: input.title,
      artistDisplay: effectiveArtistDisplay,
      artists:
        normalizedArtists.length > 0
          ? normalizedArtists
          : effectiveArtistDisplay
            ? [
                {
                  name: effectiveArtistDisplay,
                  instagramHandle: normalizedHandle || undefined,
                  spotifyUrl: spotify,
                  tiktokUrl: tiktok,
                },
              ]
            : undefined,
      composerHandle: normalizedHandle,
      genre: input.genre,
      language: language.trim() || 'auto',
      sourceUrl: sourceUrl?.trim() || null,
      isOriginal: input.isOriginal ?? true,
      socialLinks:
        instagram || spotify || tiktok
          ? {
              instagram,
              spotify,
              tiktok,
            }
          : undefined,
      defaultPitchSemitones: 0,
      musicalKey: input.musicalKey?.trim() || 'Original',
      detectedMusicalKey: null,
      detectedBpm: null,
      waveformPeaks: null,
      alignmentMethod: null,
      syncReport: null,
      hasRealAudio: false,
      rawLyricsText: input.rawLyricsText,
      hasSeparateInstrumental: input.hasSeparateInstrumental ?? false,
      providedInstrumentalKey,
      processingProgress: null,
      status: 'draft',
      durationMs: null,
      lufsIntegrated: null,
      truePeakDbtp: null,
      rawAudioKey,
      instrumentalKey: null,
      vocalsKey: null,
      lyricsKey: null,
      coverKey: null,
      verticalVideoKey: null,
      verticalVideoStatus: 'idle',
      origin: input.origin ?? null,
      lyrics: null,
      splits: [],
      contract: null,
      jobs: [],
      catalogVersion: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.tracks.set(trackId, record);
    this.tombstones.delete(trackId);
    this.persistState();

    return {
      track: record,
      upload: presigned,
      instrumentalUpload,
    };
  }

  private applyLocalGpuSuccess(
    trackId: string,
    jobId: string,
    analysis: LocalGpuAnalysisResult,
    preservePublished = false,
  ): void {
    const track = this.tracks.get(trackId);
    if (!track) return;
    const nowIso = new Date().toISOString();
    const job = track.jobs.find((j) => j.id === jobId);
    if (job) {
      job.status = 'succeeded';
      job.finishedAt = nowIso;
    }

    track.durationMs = analysis.durationMs;
    track.lufsIntegrated = analysis.lufsIntegrated;
    track.truePeakDbtp = analysis.truePeakDbtp;
    track.detectedMusicalKey = analysis.detectedMusicalKey;
    track.detectedBpm = analysis.detectedBpm;
    track.musicalKey = analysis.detectedMusicalKey;
    track.defaultPitchSemitones = 0;
    track.waveformPeaks = analysis.waveformPeaks;
    if (analysis.language && analysis.language.trim()) {
      track.language = analysis.language.trim();
    }
    if (
      analysis.transcribedRawLyrics &&
      analysis.transcribedRawLyrics.trim() &&
      (!track.rawLyricsText || track.rawLyricsText.trim().length < 10)
    ) {
      track.rawLyricsText = analysis.transcribedRawLyrics.trim();
    }
    track.alignmentMethod = analysis.alignmentMethod ?? null;
    track.syncReport = analysis.syncReport ?? null;
    track.hasRealAudio = true;
    track.instrumentalKey = `tracks/${track.id}/instrumental.m4a`;
    track.vocalsKey = `tracks/${track.id}/vocals.m4a`;
    track.lyricsKey = `tracks/${track.id}/lyrics.json`;
    track.lyrics = lyricsDocumentSchema.parse(analysis.lyrics);
    track.status = preservePublished ? 'published' : 'ready_for_review';
    const autoTranscribed = analysis.alignmentMethod === 'whisper-auto-transcribe';
    const syncedByAi =
      autoTranscribed ||
      analysis.alignmentMethod === 'whisper-verified-align' ||
      analysis.alignmentMethod === 'whisper-forced-align';
    track.processingProgress = {
      stage: 'completed',
      percent: 100,
      message: autoTranscribed
        ? 'Letra transcrita e sincronizada automaticamente por IA (Whisper)!'
        : syncedByAi
          ? 'Sincronização automática verificada por IA (Whisper) concluída!'
          : analysis.usedGpu
            ? 'Separação concluída na GTX 1050 Ti!'
            : 'Separação e análise concluídas!',
      usedGpu: analysis.usedGpu,
    };
    track.updatedAt = nowIso;

    if (preservePublished && track.lyrics) {
      track.catalogVersion += 1;
      this.syncTrackToBarCatalog(track);
    }
    this.persistState();
  }

  private applyLocalGpuFailure(trackId: string, jobId: string, errorMessage: string): void {
    const track = this.tracks.get(trackId);
    if (!track) return;
    const nowIso = new Date().toISOString();
    const job = track.jobs.find((j) => j.id === jobId);
    if (job) {
      job.status = 'failed';
      job.errorMessage = errorMessage;
      job.finishedAt = nowIso;
    }
    track.status = 'draft';
    track.processingProgress = {
      stage: 'failed',
      percent: 0,
      message: errorMessage,
      error: errorMessage,
    };
    track.updatedAt = nowIso;
    this.persistState();
  }

  async startTrackProcessing(
    trackId: string,
    options?: {
      simulateCommercialBlock?: boolean;
      allowAutoTranscribe?: boolean;
      rawLyricsText?: string;
      title?: string;
      artistDisplay?: string;
      composerHandle?: string;
      genre?: string;
      language?: string;
      isOriginal?: boolean;
      spotifyUrl?: string | null;
      tiktokUrl?: string | null;
    },
  ): Promise<{ track: ComposerTrackRecord; job: ComposerAudioJobRecord; target: string }> {
    const track = this.getTrackById(trackId);
    if (!track.rawAudioKey) {
      throw new DomainError('Áudio bruto não informado.', 400, 'RAW_AUDIO_MISSING');
    }

    if (typeof options?.rawLyricsText === 'string') {
      track.rawLyricsText = options.rawLyricsText.trim();
    }
    if (typeof options?.title === 'string' && options.title.trim()) {
      track.title = options.title.trim();
    }
    if (typeof options?.artistDisplay === 'string' && options.artistDisplay.trim()) {
      track.artistDisplay = options.artistDisplay.trim();
    }
    if (typeof options?.composerHandle === 'string') {
      track.composerHandle = normalizeInstagramHandle(options.composerHandle);
    }
    if (typeof options?.genre === 'string' && options.genre.trim()) {
      track.genre = options.genre.trim();
    }
    if (typeof options?.language === 'string' && options.language.trim()) {
      track.language = options.language.trim();
    }
    if (typeof options?.isOriginal === 'boolean') {
      track.isOriginal = options.isOriginal;
    }
    if (
      options?.composerHandle !== undefined ||
      options?.spotifyUrl !== undefined ||
      options?.tiktokUrl !== undefined
    ) {
      track.socialLinks = {
        ...(track.socialLinks ?? {}),
        instagram: track.composerHandle
          ? `https://instagram.com/${track.composerHandle.replace(/^@/, '')}`
          : undefined,
        spotify: options?.spotifyUrl?.trim() || track.socialLinks?.spotify,
        tiktok: options?.tiktokUrl?.trim() || track.socialLinks?.tiktok,
      };
    }

    if (!options?.allowAutoTranscribe && (!track.rawLyricsText || track.rawLyricsText.trim().length < 10)) {
      throw new DomainError(
        'Cole a letra completa da música (mínimo 10 caracteres) antes de sincronizar.',
        400,
        'LYRICS_REQUIRED',
      );
    }

    if (track.artistDisplay.trim().length >= 2) {
      try {
        getArtistDirectoryService().upsertArtist({
          name: track.artistDisplay,
          instagramHandle: track.composerHandle,
          spotifyUrl: track.socialLinks?.spotify ?? '',
          tiktokUrl: track.socialLinks?.tiktok ?? '',
          genre: track.genre,
          isOriginal: track.isOriginal,
        });
      } catch {
        // Não bloqueia processamento se gravação em disco falhar
      }
    }

    const nowIso = new Date().toISOString();
    const job: ComposerAudioJobRecord = {
      id: randomUUID(),
      trackId: track.id,
      jobType: 'stem_and_align',
      status: 'queued',
      createdAt: nowIso,
    };

    track.status = 'processing';
    track.jobs.unshift(job);
    track.updatedAt = nowIso;

    // Se há arquivo real salvo em disco + venv local GPU (fora do runner de testes), processa na GTX 1050 Ti!
    const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
    if (!isTestEnv && !options?.simulateCommercialBlock && !process.env.AUDIO_PIPELINE_URL) {
      const uploadedSize = await getLocalMediaSize(track.rawAudioKey);
      const worker = findLocalGpuWorkerPaths();
      if (uploadedSize !== null && uploadedSize >= 1024 && worker) {
        const queued = enqueueLocalGpuTrackJob(
          {
            jobId: job.id,
            trackId: track.id,
            rawAudioKey: track.rawAudioKey,
            rawLyricsText: track.rawLyricsText,
            providedInstrumentalKey: track.providedInstrumentalKey,
            language: track.language,
          },
          {
            onProgress: (progress) => {
              const targetTrack = this.tracks.get(track.id);
              if (targetTrack) {
                targetTrack.processingProgress = progress;
                targetTrack.updatedAt = new Date().toISOString();
              }
            },
            onComplete: (analysis) => {
              this.applyLocalGpuSuccess(track.id, job.id, analysis);
            },
            onError: (message) => {
              this.applyLocalGpuFailure(track.id, job.id, message);
            },
          },
        );
        if (queued) {
          return {
            track: this.getTrackById(track.id),
            job,
            target: 'local-gpu-1050ti',
          };
        }
      }
    }

    const dispatch = await dispatchAudioPipelineJob({
      jobId: job.id,
      trackId: track.id,
      rawAudioKey: track.rawAudioKey,
      rawLyricsText: track.rawLyricsText,
      hasSeparateInstrumental: track.hasSeparateInstrumental,
    });

    if (dispatch.target === 'local-simulator') {
      if (options?.simulateCommercialBlock) {
        this.handlePipelineWebhook({
          jobId: job.id,
          trackId: track.id,
          jobType: 'stem_and_align',
          status: 'succeeded',
          blockedCopyright: true,
          fingerprintProvider: 'acrcloud',
          fingerprintMatch: {
            confidence: 0.94,
            matchedTitle: 'Fonograma Comercial Detectado',
            matchedArtist: 'Gravadora Terceira',
          },
        });
      } else {
        if (options?.allowAutoTranscribe && (!track.rawLyricsText || track.rawLyricsText.trim().length < 10)) {
          track.rawLyricsText = 'Letra transcrita automaticamente pela IA (revisão pendente)';
        }
        const durationMs = track.durationMs ?? 165_000;
        this.handlePipelineWebhook({
          jobId: job.id,
          trackId: track.id,
          jobType: 'stem_and_align',
          status: 'succeeded',
          blockedCopyright: false,
          fingerprintProvider: 'acrcloud',
          durationMs,
          lufsIntegrated: TARGET_LOUDNESS_LUFS,
          truePeakDbtp: TARGET_TRUE_PEAK_DBTP,
          instrumentalKey: `tracks/${track.id}/instrumental.m4a`,
          vocalsKey: `tracks/${track.id}/vocals.m4a`,
          lyricsKey: `tracks/${track.id}/lyrics.json`,
        });
      }
    }

    this.persistState();

    return {
      track: this.getTrackById(track.id),
      job,
      target: dispatch.target,
    };
  }

  async realignTrackWithAi(
    trackId: string,
    overrideLyricsText?: string,
  ): Promise<{
    track: ComposerTrackRecord;
    job: ComposerAudioJobRecord;
  }> {
    const track = this.getTrackById(trackId);
    if (track.status === 'blocked_copyright') {
      throw new DomainError(
        'Faixa bloqueada por direitos autorais não pode ser re-sincronizada.',
        403,
        'TRACK_BLOCKED_COPYRIGHT',
      );
    }
    if (track.status === 'processing') {
      throw new DomainError(
        'Esta música já está em processamento na GPU.',
        409,
        'TRACK_ALREADY_PROCESSING',
      );
    }

    const vocalsKey = `tracks/${track.id}/vocals.m4a`;
    const hasVocals = await hasLocalMediaFile(vocalsKey);
    if (!hasVocals) {
      throw new DomainError(
        'Arquivo de voz separado (vocals.m4a) não encontrado para re-sincronização.',
        409,
        'VOCALS_MISSING',
      );
    }

    const worker = findLocalGpuWorkerPaths();
    if (!worker) {
      throw new DomainError(
        'Ambiente local GPU (local-1050ti) indisponível neste servidor.',
        503,
        'LOCAL_GPU_UNAVAILABLE',
      );
    }

    const trimmedOverride = overrideLyricsText?.trim();
    const latestLyricsText =
      trimmedOverride && trimmedOverride.length > 0
        ? trimmedOverride
        : track.lyrics && track.lyrics.lines.length > 0
          ? track.lyrics.lines.map((l) => l.text).join('\n')
          : track.rawLyricsText;

    if (trimmedOverride && trimmedOverride.length > 0) {
      track.rawLyricsText = trimmedOverride;
    }

    const wasPublished = track.status === 'published';
    const nowIso = new Date().toISOString();
    const job: ComposerAudioJobRecord = {
      id: randomUUID(),
      trackId: track.id,
      jobType: 'stem_and_align',
      status: 'queued',
      createdAt: nowIso,
    };

    track.status = 'processing';
    track.jobs.unshift(job);
    track.updatedAt = nowIso;

    enqueueLocalGpuTrackJob(
      {
        jobId: job.id,
        trackId: track.id,
        rawAudioKey: track.rawAudioKey ?? vocalsKey,
        rawLyricsText: latestLyricsText,
        alignOnly: true,
        language: track.language,
      },
      {
        onProgress: (progress) => {
          const targetTrack = this.tracks.get(track.id);
          if (targetTrack) {
            targetTrack.processingProgress = progress;
            targetTrack.updatedAt = new Date().toISOString();
          }
        },
        onComplete: (analysis) => {
          this.applyLocalGpuSuccess(track.id, job.id, analysis, wasPublished);
        },
        onError: (message) => {
          this.applyLocalGpuFailure(track.id, job.id, message);
          if (wasPublished) {
            const targetTrack = this.tracks.get(track.id);
            if (targetTrack) {
              targetTrack.status = 'published';
            }
          }
        },
      },
    );

    return {
      track: this.getTrackById(track.id),
      job,
    };
  }

  handlePipelineWebhook(payload: AudioPipelineWebhookPayload): ComposerTrackRecord {
    const track = this.getTrackById(payload.trackId);
    const nowIso = new Date().toISOString();

    let job = track.jobs.find((j) => j.id === payload.jobId);
    if (!job) {
      job = {
        id: payload.jobId,
        trackId: track.id,
        jobType: payload.jobType,
        status: payload.status,
        createdAt: nowIso,
      };
      track.jobs.unshift(job);
    }

    job.status = payload.status;
    job.finishedAt = nowIso;
    job.fingerprintProvider = payload.fingerprintProvider;
    job.fingerprintMatch = payload.fingerprintMatch;
    job.errorMessage = payload.errorMessage;

    if (payload.status === 'failed') {
      if (payload.jobType === 'vertical_video') {
        track.verticalVideoStatus = 'idle';
      } else {
        track.status = 'draft';
      }
      track.updatedAt = nowIso;
      this.persistState();
      return track;
    }

    if (payload.jobType === 'vertical_video') {
      track.verticalVideoKey =
        payload.verticalVideoKey ?? `tracks/${track.id}/kit_vertical_9x16.mp4`;
      track.verticalVideoStatus = 'ready';
      track.updatedAt = nowIso;
      this.persistState();
      return track;
    }

    if (payload.blockedCopyright) {
      track.status = 'blocked_copyright';
      track.updatedAt = nowIso;
      this.persistState();
      return track;
    }

    const durationMs = payload.durationMs ?? track.durationMs ?? 180_000;
    track.durationMs = durationMs;
    track.lufsIntegrated = payload.lufsIntegrated ?? TARGET_LOUDNESS_LUFS;
    track.truePeakDbtp = payload.truePeakDbtp ?? TARGET_TRUE_PEAK_DBTP;
    track.instrumentalKey = payload.instrumentalKey ?? track.instrumentalKey;
    track.vocalsKey = payload.vocalsKey ?? track.vocalsKey;
    track.lyricsKey = payload.lyricsKey ?? track.lyricsKey;
    track.lyrics =
      track.lyrics ?? buildSimulatedLyricsDocument(track.id, track.rawLyricsText, durationMs);
    track.status = 'ready_for_review';
    track.updatedAt = nowIso;
    this.persistState();

    return track;
  }

  updateTrackLyrics(
    trackId: string,
    lyrics: LyricsDocument,
    tuning?: { defaultPitchSemitones?: number; musicalKey?: string },
  ): ComposerTrackRecord {
    const track = this.getTrackById(trackId);
    if (track.status === 'blocked_copyright') {
      throw new DomainError(
        'Faixa bloqueada por direitos autorais não pode ser editada.',
        403,
        'TRACK_BLOCKED_COPYRIGHT',
      );
    }

    const validated = lyricsDocumentSchema.parse({
      ...lyrics,
      trackId: track.id,
    });
    track.lyrics = validated;
    track.durationMs = validated.durationMs;
    if (typeof tuning?.defaultPitchSemitones === 'number') {
      track.defaultPitchSemitones = tuning.defaultPitchSemitones;
    }
    if (typeof tuning?.musicalKey === 'string' && tuning.musicalKey.trim()) {
      track.musicalKey = tuning.musicalKey.trim();
    }
    track.updatedAt = new Date().toISOString();
    if (track.status === 'published') {
      track.catalogVersion += 1;
      this.syncTrackToBarCatalog(track);
    }
    this.persistState();
    return track;
  }

  updateTrackMetadata(
    trackId: string,
    patch: {
      title?: string;
      artistDisplay?: string;
      artists?: TrackArtistCredit[];
      composerHandle?: string;
      genre?: string;
      language?: string;
      isOriginal?: boolean;
      spotifyUrl?: string | null;
      tiktokUrl?: string | null;
      origin?: TrackOrigin | null;
      sourceUrl?: string | null;
      durationMs?: number | null;
      rawLyricsText?: string;
    },
  ): ComposerTrackRecord {
    const track = this.getTrackById(trackId);
    if (track.status === 'blocked_copyright') {
      throw new DomainError(
        'Faixa bloqueada por direitos autorais não pode ser editada.',
        403,
        'TRACK_BLOCKED_COPYRIGHT',
      );
    }

    if (typeof patch.title === 'string' && patch.title.trim()) {
      track.title = patch.title.trim();
    }
    if (typeof patch.sourceUrl === 'string') {
      track.sourceUrl = patch.sourceUrl.trim() || null;
    }
    if (typeof patch.durationMs === 'number' && Number.isFinite(patch.durationMs) && patch.durationMs > 0) {
      track.durationMs = Math.round(patch.durationMs);
    }
    if (typeof patch.rawLyricsText === 'string') {
      track.rawLyricsText = patch.rawLyricsText.trim();
    }
    const normalizedArtists = patch.artists ? normalizeArtistCredits(patch.artists) : null;
    if (normalizedArtists && normalizedArtists.length > 0) {
      track.artists = normalizedArtists;
      track.artistDisplay =
        typeof patch.artistDisplay === 'string' && patch.artistDisplay.trim()
          ? patch.artistDisplay.trim()
          : formatArtistsDisplay(normalizedArtists);
    } else if (typeof patch.artistDisplay === 'string' && patch.artistDisplay.trim()) {
      track.artistDisplay = patch.artistDisplay.trim();
    }
    if (typeof patch.composerHandle === 'string') {
      const normalized = normalizeInstagramHandle(patch.composerHandle);
      track.composerHandle = normalized;
    }
    if (typeof patch.genre === 'string' && patch.genre.trim()) {
      track.genre = patch.genre.trim();
    }
    if (typeof patch.language === 'string' && patch.language.trim()) {
      track.language = patch.language.trim();
    }
    if (typeof patch.isOriginal === 'boolean') {
      track.isOriginal = patch.isOriginal;
    }
    if (patch.origin) {
      track.origin = trackOriginSchema.parse(patch.origin);
    }

    const nextLinks = { ...(track.socialLinks ?? {}) };
    if (typeof patch.composerHandle === 'string') {
      nextLinks.instagram = track.composerHandle
        ? `https://instagram.com/${track.composerHandle.replace(/^@/, '')}`
        : undefined;
    }
    if (patch.spotifyUrl !== undefined) {
      nextLinks.spotify = patch.spotifyUrl?.trim() || undefined;
    }
    if (patch.tiktokUrl !== undefined) {
      nextLinks.tiktok = patch.tiktokUrl?.trim() || undefined;
    }
    track.socialLinks = nextLinks;
    track.updatedAt = new Date().toISOString();

    try {
      const directory = getArtistDirectoryService();
      if (normalizedArtists && normalizedArtists.length > 0) {
        for (const artist of normalizedArtists) {
          if (artist.name.length >= 2) {
            directory.upsertArtist({
              name: artist.name,
              instagramHandle: artist.instagramHandle ?? '',
              spotifyUrl: artist.spotifyUrl ?? '',
              tiktokUrl: artist.tiktokUrl ?? '',
              pictureUrl: artist.pictureUrl ?? '',
              genre: track.genre,
              isOriginal: track.isOriginal,
            });
          }
        }
      } else if (track.artistDisplay.trim().length >= 2) {
        directory.upsertArtist({
          name: track.artistDisplay,
          instagramHandle: track.composerHandle,
          spotifyUrl: nextLinks.spotify ?? '',
          tiktokUrl: nextLinks.tiktok ?? '',
          genre: track.genre,
          isOriginal: track.isOriginal,
        });
      }
    } catch {
      // Não bloqueia edição da faixa se gravação em disco falhar
    }

    if (track.status === 'published' && track.lyrics) {
      track.catalogVersion += 1;
      this.syncTrackToBarCatalog(track);
    }
    this.persistState();

    return track;
  }

  publishTrack(
    trackId: string,
    signerProfileId: string,
    signedIp: string,
    input: PublishTrackInput,
  ): ComposerTrackRecord {
    const track = this.getTrackById(trackId);
    if (track.status === 'blocked_copyright') {
      throw new DomainError(
        'Não é possível publicar uma música bloqueada por copyright.',
        403,
        'TRACK_BLOCKED_COPYRIGHT',
      );
    }
    if (!track.lyrics || !track.durationMs) {
      throw new DomainError(
        'Conclua o processamento e a revisão da letra antes de publicar.',
        409,
        'TRACK_NOT_READY',
      );
    }

    const validated = publishTrackInputSchema.parse(input);

    const nowIso = new Date().toISOString();
    const contract: TrackContractRecord = {
      id: randomUUID(),
      trackId: track.id,
      signerProfileId,
      contractVersion: validated.contractVersion,
      contractSha256: validated.contractSha256,
      ecadAssociationDeclared: validated.ecadAssociationDeclared,
      oneStopConfirmed: validated.oneStopConfirmed,
      signedIp,
      signedAt: nowIso,
    };

    track.splits = validated.splits;
    track.contract = contract;
    track.origin =
      validated.origin ??
      track.origin ?? {
        uploadedBy: track.artistDisplay,
        rightsSource: track.isOriginal ? 'artist_owner' : 'bar_repertoire',
        authorizedAt: nowIso,
      };
    track.status = 'published';
    track.catalogVersion += 1;
    track.updatedAt = nowIso;

    // Disponibiliza imediatamente no catálogo pesquisável dos bares (ex.: /m/bar-piloto).
    this.syncTrackToBarCatalog(track);
    this.persistState();

    return track;
  }

  /**
   * Publica em 1 clique uma faixa pronta para revisão usando os padrões do administrador do estúdio.
   */
  quickPublishTrack(
    trackId: string,
    adminHandle = 'hokage22b',
    signedIp = '127.0.0.1',
  ): ComposerTrackRecord {
    const track = this.getTrackById(trackId);
    if (track.status === 'published') {
      if (track.lyrics) {
        this.syncTrackToBarCatalog(track);
      }
      return track;
    }

    if (track.status === 'blocked_copyright') {
      throw new DomainError(
        'Não é possível publicar uma música bloqueada por copyright.',
        403,
        'TRACK_BLOCKED_COPYRIGHT',
      );
    }

    const durationMs = track.durationMs ?? track.lyrics?.durationMs ?? null;
    if (!track.lyrics || !durationMs) {
      throw new DomainError(
        'Conclua o processamento e a revisão da letra antes de publicar.',
        409,
        'TRACK_NOT_READY',
      );
    }
    track.durationMs = durationMs;

    const cleanAdmin = adminHandle.trim() || 'hokage22b';
    const emailLocal = cleanAdmin.replace(/[^a-zA-Z0-9._-]/g, '').toLowerCase() || 'admin';
    const contractText = buildDigitalContractText({
      title: track.title,
      artistDisplay: track.artistDisplay,
      ecadAffiliated: false,
    });

    return this.publishTrack(
      track.id,
      '11111111-1111-4111-8111-111111111111',
      signedIp,
      {
        contractVersion: DIGITAL_CONTRACT_VERSION,
        contractSha256: sha256Hex(contractText),
        ecadAssociationDeclared: false,
        oneStopConfirmed: true,
        splits: [{ invitedEmail: `${emailLocal}@spotke.local`, shareBps: 10_000 }],
        origin: track.origin ?? {
          uploadedBy: cleanAdmin,
          rightsSource: track.isOriginal ? 'artist_owner' : 'bar_repertoire',
          authorizedAt: new Date().toISOString(),
        },
      },
    );
  }

  /**
   * Publica todas as faixas prontas para revisão e re-sincroniza o catálogo publicado com o cardápio do bar.
   */
  syncAllReadyTracksToCatalog(
    adminHandle = 'hokage22b',
    signedIp = '127.0.0.1',
  ): {
    publishedCount: number;
    syncedCount: number;
    tracks: ComposerTrackRecord[];
  } {
    let publishedCount = 0;
    let syncedCount = 0;

    for (const track of this.tracks.values()) {
      const durationMs = track.durationMs ?? track.lyrics?.durationMs ?? null;
      if (track.status === 'ready_for_review' && track.lyrics && durationMs) {
        this.quickPublishTrack(track.id, adminHandle, signedIp);
        publishedCount += 1;
        syncedCount += 1;
      } else if (track.status === 'published' && track.lyrics) {
        this.syncTrackToBarCatalog(track);
        syncedCount += 1;
      }
    }

    return {
      publishedCount,
      syncedCount,
      tracks: this.listTracks(),
    };
  }

  /**
   * Solicita geracao do Kit Video Karaoke Vertical 9:16 (Reels/TikTok) para uma musica publicada.
   */
  requestVerticalKit(trackId: string): {
    track: ComposerTrackRecord;
    job: ComposerAudioJobRecord;
  } {
    const track = this.getTrackById(trackId);
    if (track.status !== 'published' || !track.lyrics || !track.instrumentalKey) {
      throw new DomainError(
        'Publique a música antes de gerar o Kit Vídeo Karaokê 9:16.',
        409,
        'TRACK_NOT_PUBLISHED',
      );
    }

    const nowIso = new Date().toISOString();
    const job: ComposerAudioJobRecord = {
      id: randomUUID(),
      trackId: track.id,
      jobType: 'vertical_video',
      status: 'queued',
      createdAt: nowIso,
    };
    track.jobs.unshift(job);
    track.verticalVideoStatus = 'queued';
    track.updatedAt = nowIso;

    // Em ambiente local sem worker GPU remoto, finaliza o kit em modo simulado.
    if (!process.env.AUDIO_PIPELINE_URL) {
      this.handlePipelineWebhook({
        jobId: job.id,
        trackId: track.id,
        jobType: 'vertical_video',
        status: 'succeeded',
        blockedCopyright: false,
        verticalVideoKey: `tracks/${track.id}/kit_vertical_9x16.mp4`,
      });
    }

    return {
      track: this.getTrackById(track.id),
      job,
    };
  }
}

const globalForComposer = globalThis as unknown as {
  __spotkeComposerService?: ComposerPortalService;
};

export function getComposerPortalService(): ComposerPortalService {
  if (!globalForComposer.__spotkeComposerService) {
    globalForComposer.__spotkeComposerService = new ComposerPortalService();
  } else if (
    Object.getPrototypeOf(globalForComposer.__spotkeComposerService) !==
    ComposerPortalService.prototype
  ) {
    Object.setPrototypeOf(
      globalForComposer.__spotkeComposerService,
      ComposerPortalService.prototype,
    );
  }
  return globalForComposer.__spotkeComposerService;
}
