import { randomUUID } from 'node:crypto';
import {
  createSpotkePackage,
  lyricsDocumentSchema,
  trackOriginSchema,
  type CreateSpotkePackageTrackInput,
  type PackageExportMode,
  type SpotkePackageManifest,
} from '@spotke/shared';
import { DomainError } from './bar-service';
import {
  getComposerPortalService,
  type ComposerPortalService,
  type ComposerTrackRecord,
} from './composer-service';
import { hasLocalMediaFile, readLocalMediaFile } from './local-media-storage';
import type { CatalogExportRecord, TrackTombstoneRecord } from './studio-persistence';

export interface ExportSkippedTrack {
  trackId: string;
  title: string;
  artistDisplay: string;
  status: string;
  reason: string;
}

export interface ExportPreviewResult {
  targetBarId: string | null;
  targetBarName: string | null;
  mode: Exclude<PackageExportMode, 'backup'>;
  nextCatalogVersion: number;
  lastExportForBar: CatalogExportRecord | null;
  eligibleTotal: number;
  tracksToInclude: Array<{
    trackId: string;
    title: string;
    artistDisplay: string;
    trackVersion: number;
    hasGuideVocal: boolean;
    hasCover: boolean;
    changeKind: 'new' | 'updated' | 'full';
  }>;
  tombstonesToInclude: TrackTombstoneRecord[];
  skippedTracks: ExportSkippedTrack[];
}

export interface ExportPackageResult {
  bytes: Uint8Array;
  filename: string;
  manifest: SpotkePackageManifest;
  record: CatalogExportRecord;
}

function buildBarSocialLinks(track: ComposerTrackRecord) {
  const igHandle = track.composerHandle?.trim();
  const instagram =
    track.socialLinks?.instagram?.trim() ||
    (igHandle ? `https://instagram.com/${igHandle.replace(/^@/, '')}` : undefined);
  return {
    instagram: instagram || undefined,
    spotify: track.socialLinks?.spotify?.trim() || undefined,
    tiktok: track.socialLinks?.tiktok?.trim() || undefined,
  };
}

function sanitizeFilenameSlug(input: string): string {
  const slug = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'demo';
}

export class CatalogExportService {
  constructor(private readonly composerServiceProvider: () => ComposerPortalService = getComposerPortalService) {}

  private resolveTargetBar(targetBarId: string | null | undefined): {
    barId: string | null;
    barName: string | null;
    licenseExpiresAt?: string;
  } {
    const clean = targetBarId?.trim() || null;
    if (!clean) {
      return { barId: null, barName: 'Demonstração Spotkê' };
    }

    const barService = this.composerServiceProvider().getBarService();
    const byIdOrSlug = barService
      .listBars()
      .find((b) => b.id === clean || b.slug === clean);

    if (!byIdOrSlug) {
      throw new DomainError('Bar de destino não encontrado.', 404, 'BAR_NOT_FOUND');
    }

    return {
      barId: byIdOrSlug.id,
      barName: byIdOrSlug.name,
    };
  }

  private reconstructBarKnownState(targetBarId: string | null): {
    knownTracks: Map<string, number>;
    deliveredTombstones: Map<string, number>;
    lastExport: CatalogExportRecord | null;
  } {
    const history = this.composerServiceProvider().listExportHistory(targetBarId);
    const knownTracks = new Map<string, number>();
    const deliveredTombstones = new Map<string, number>();

    for (const exp of history) {
      if (exp.mode === 'full') {
        knownTracks.clear();
        deliveredTombstones.clear();
      }
      for (const item of exp.includedTracks) {
        knownTracks.set(item.trackId, item.trackVersion);
        deliveredTombstones.delete(item.trackId);
      }
      for (const tombId of exp.tombstoneTrackIds) {
        knownTracks.delete(tombId);
        deliveredTombstones.set(tombId, exp.catalogVersion);
      }
    }

    return {
      knownTracks,
      deliveredTombstones,
      lastExport: history[history.length - 1] ?? null,
    };
  }

  private async evaluateTrackEligibility(track: ComposerTrackRecord): Promise<{
    eligible: boolean;
    reason?: string;
    hasGuideVocal?: boolean;
    hasCover?: boolean;
  }> {
    if (track.status !== 'published') {
      return {
        eligible: false,
        reason: `Status atual "${track.status}" — apenas músicas publicadas podem ser exportadas.`,
      };
    }

    const parsedOrigin = trackOriginSchema.safeParse(track.origin);
    if (!parsedOrigin.success) {
      return {
        eligible: false,
        reason: 'Origem/autorização não registrada (titular ou repertório do bar obrigatório).',
      };
    }

    const parsedLyrics = lyricsDocumentSchema.safeParse(track.lyrics);
    if (!parsedLyrics.success) {
      return {
        eligible: false,
        reason: 'Letra sincronizada ausente ou inválida.',
      };
    }

    const mediaRoot = this.composerServiceProvider().getMediaRoot();
    const instKey = track.instrumentalKey ?? `tracks/${track.id}/instrumental.m4a`;
    const hasInst = await hasLocalMediaFile(instKey, mediaRoot);
    if (!hasInst) {
      return {
        eligible: false,
        reason: `Arquivo de áudio (${instKey}) não encontrado no armazenamento local.`,
      };
    }

    const vocalKey = track.vocalsKey ?? `tracks/${track.id}/vocals.m4a`;
    const coverKey = track.coverKey ?? `tracks/${track.id}/cover.jpg`;
    const [hasGuideVocal, hasCover] = await Promise.all([
      hasLocalMediaFile(vocalKey, mediaRoot),
      hasLocalMediaFile(coverKey, mediaRoot),
    ]);

    return {
      eligible: true,
      hasGuideVocal,
      hasCover,
    };
  }

  async previewExport(options: {
    targetBarId?: string | null;
    mode?: 'full' | 'delta';
  }): Promise<ExportPreviewResult> {
    const mode: 'full' | 'delta' = options.mode === 'delta' ? 'delta' : 'full';
    const target = this.resolveTargetBar(options.targetBarId);
    const service = this.composerServiceProvider();
    const allTracks = service.listTracks();
    const allTombstones = service.listTombstones();
    const { knownTracks, deliveredTombstones, lastExport } = this.reconstructBarKnownState(
      target.barId,
    );

    const eligibleTracks: Array<{
      track: ComposerTrackRecord;
      hasGuideVocal: boolean;
      hasCover: boolean;
    }> = [];
    const skippedTracks: ExportSkippedTrack[] = [];

    for (const track of allTracks) {
      const check = await this.evaluateTrackEligibility(track);
      if (check.eligible) {
        eligibleTracks.push({
          track,
          hasGuideVocal: Boolean(check.hasGuideVocal),
          hasCover: Boolean(check.hasCover),
        });
      } else {
        skippedTracks.push({
          trackId: track.id,
          title: track.title,
          artistDisplay: track.artistDisplay,
          status: track.status,
          reason: check.reason ?? 'Inelegível para exportação.',
        });
      }
    }

    const tracksToInclude: ExportPreviewResult['tracksToInclude'] = [];
    for (const item of eligibleTracks) {
      const { track, hasGuideVocal, hasCover } = item;
      if (mode === 'full') {
        tracksToInclude.push({
          trackId: track.id,
          title: track.title,
          artistDisplay: track.artistDisplay,
          trackVersion: track.catalogVersion,
          hasGuideVocal,
          hasCover,
          changeKind: 'full',
        });
        continue;
      }

      const knownVer = knownTracks.get(track.id);
      if (knownVer === undefined) {
        tracksToInclude.push({
          trackId: track.id,
          title: track.title,
          artistDisplay: track.artistDisplay,
          trackVersion: track.catalogVersion,
          hasGuideVocal,
          hasCover,
          changeKind: 'new',
        });
      } else if (track.catalogVersion > knownVer) {
        tracksToInclude.push({
          trackId: track.id,
          title: track.title,
          artistDisplay: track.artistDisplay,
          trackVersion: track.catalogVersion,
          hasGuideVocal,
          hasCover,
          changeKind: 'updated',
        });
      }
    }

    const tombstonesToInclude = allTombstones.filter((tomb) => {
      if (knownTracks.has(tomb.trackId)) return true;
      const deliveredAtVersion = deliveredTombstones.get(tomb.trackId);
      if (deliveredAtVersion === undefined) {
        // Só propaga remoção histórica se houver exportações prévias ou modo delta explícito
        return Boolean(lastExport);
      }
      return tomb.trackVersion > deliveredAtVersion;
    });

    return {
      targetBarId: target.barId,
      targetBarName: target.barName,
      mode,
      nextCatalogVersion: service.peekNextCatalogVersion(),
      lastExportForBar: lastExport,
      eligibleTotal: eligibleTracks.length,
      tracksToInclude,
      tombstonesToInclude,
      skippedTracks,
    };
  }

  async exportPackage(options: {
    targetBarId?: string | null;
    mode?: 'full' | 'delta';
    createdBy?: string;
    licenseExpiresAt?: string | null;
  }): Promise<ExportPackageResult> {
    const preview = await this.previewExport({
      targetBarId: options.targetBarId,
      mode: options.mode,
    });

    if (preview.tracksToInclude.length === 0 && preview.tombstonesToInclude.length === 0) {
      throw new DomainError(
        preview.mode === 'delta'
          ? 'Nenhuma faixa nova, alterada ou removida desde a última exportação para este bar.'
          : 'Nenhuma faixa publicada com origem registrada e áudio disponível para exportar.',
        400,
        'NOTHING_TO_EXPORT',
      );
    }

    const service = this.composerServiceProvider();
    const mediaRoot = service.getMediaRoot();
    const packageTracks: CreateSpotkePackageTrackInput[] = [];

    for (const item of preview.tracksToInclude) {
      const track = service.getTrackById(item.trackId);
      const instKey = track.instrumentalKey ?? `tracks/${track.id}/instrumental.m4a`;
      const vocalKey = track.vocalsKey ?? `tracks/${track.id}/vocals.m4a`;
      const coverKey = track.coverKey ?? `tracks/${track.id}/cover.jpg`;

      const [instBytes, vocalBytes, coverBytes] = await Promise.all([
        readLocalMediaFile(instKey, mediaRoot),
        readLocalMediaFile(vocalKey, mediaRoot),
        readLocalMediaFile(coverKey, mediaRoot),
      ]);

      if (!instBytes || instBytes.byteLength === 0) {
        throw new DomainError(
          `Arquivo instrumental.m4a ausente para "${track.title}".`,
          409,
          'MEDIA_MISSING',
        );
      }
      if (!track.lyrics || !track.origin) {
        throw new DomainError(
          `Faixa "${track.title}" sem letra ou origem/autorização registrada.`,
          409,
          'TRACK_INCOMPLETE',
        );
      }

      packageTracks.push({
        trackId: track.id,
        title: track.title,
        artistDisplay: track.artistDisplay,
        composerHandle: track.composerHandle,
        genre: track.genre,
        musicalKey: track.detectedMusicalKey ?? track.musicalKey ?? 'Original',
        durationMs: track.durationMs ?? track.lyrics.durationMs,
        trackVersion: track.catalogVersion,
        isOriginal: track.isOriginal,
        lufsIntegrated: track.lufsIntegrated ?? -14,
        language: track.language || track.lyrics.language || 'pt-BR',
        origin: track.origin,
        socialLinks: buildBarSocialLinks(track),
        lyrics: track.lyrics,
        instrumentalBytes: instBytes,
        guideVocalBytes: vocalBytes && vocalBytes.byteLength > 0 ? vocalBytes : null,
        coverBytes: coverBytes && coverBytes.byteLength > 0 ? coverBytes : null,
      });
    }

    const packageId = randomUUID();
    const createdAt = new Date().toISOString();
    const createdBy = options.createdBy?.trim() || 'Estúdio Spotkê (Local)';
    const catalogVersion = preview.nextCatalogVersion;

    const created = await createSpotkePackage({
      packageId,
      createdAt,
      createdBy,
      catalogVersion,
      mode: preview.mode,
      targetBarId: preview.targetBarId,
      targetBarName: preview.targetBarName,
      licenseNotice: options.licenseExpiresAt
        ? {
            expiresAt: options.licenseExpiresAt,
            barName: preview.targetBarName ?? undefined,
            message: 'Renovação mensal cadastrada no pacote.',
          }
        : null,
      tracks: packageTracks,
      tombstones: preview.tombstonesToInclude.map((t) => ({
        trackId: t.trackId,
        trackVersion: t.trackVersion,
        removedAt: t.removedAt,
        reason: t.reason,
      })),
    });

    const record: CatalogExportRecord = {
      packageId,
      targetBarId: preview.targetBarId,
      targetBarName: preview.targetBarName,
      catalogVersion,
      mode: preview.mode,
      createdBy,
      includedTracks: packageTracks.map((t) => ({
        trackId: t.trackId,
        trackVersion: t.trackVersion,
        title: t.title,
      })),
      tombstoneTrackIds: preview.tombstonesToInclude.map((t) => t.trackId),
      trackCount: packageTracks.length,
      tombstoneCount: preview.tombstonesToInclude.length,
      fileSizeBytes: created.sizeBytes,
      createdAt,
    };

    service.recordExport(record);

    const barSlug = sanitizeFilenameSlug(preview.targetBarName ?? 'demo');
    const filename = `spotke-${barSlug}-v${catalogVersion}-${preview.mode}.spotke`;

    return {
      bytes: created.bytes,
      filename,
      manifest: created.manifest,
      record,
    };
  }
}

const globalForExport = globalThis as unknown as {
  __spotkeCatalogExportService?: CatalogExportService;
};

export function getCatalogExportService(): CatalogExportService {
  if (!globalForExport.__spotkeCatalogExportService) {
    globalForExport.__spotkeCatalogExportService = new CatalogExportService();
  } else if (
    Object.getPrototypeOf(globalForExport.__spotkeCatalogExportService) !==
    CatalogExportService.prototype
  ) {
    Object.setPrototypeOf(
      globalForExport.__spotkeCatalogExportService,
      CatalogExportService.prototype,
    );
  }
  return globalForExport.__spotkeCatalogExportService;
}
