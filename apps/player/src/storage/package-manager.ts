import {
  createSpotkePackage,
  parseAndValidateSpotkePackage,
  type CreateSpotkePackageTrackInput,
  type PackageLicenseNotice,
  type SpotkePackageManifest,
  type TrackOrigin,
} from '@spotke/shared';
import {
  getPlayerDb,
  type CachedTrackRecord,
  type LocalQueueItem,
  type PlayerConfigState,
} from './db.js';
import {
  deleteStemMedia,
  deleteTrackAssetRevision,
  loadTrackAsset,
  saveTrackAsset,
  type MediaStemKind,
} from './opfs.js';

export interface PlayerImportCommit {
  putTracks: CachedTrackRecord[];
  deleteTrackIds: string[];
  nextConfig: PlayerConfigState;
}

export interface PlayerPackageCatalogStore {
  getAllTracks(): Promise<CachedTrackRecord[]>;
  getConfig(): Promise<PlayerConfigState | undefined>;
  applyImportCommit(commit: PlayerImportCommit): Promise<void>;
  listQueue(): Promise<LocalQueueItem[]>;
}

export interface PlayerPackageMediaStore {
  saveAsset(
    trackId: string,
    kind: MediaStemKind,
    bytes: Uint8Array,
    revision: string,
  ): Promise<void>;
  loadAsset(
    trackId: string,
    kind: MediaStemKind,
    revision?: string,
  ): Promise<Uint8Array | null>;
  deleteRevision(trackId: string, revision?: string): Promise<void>;
  deleteAll(trackId: string): Promise<void>;
}

export interface PlayerPackageStores {
  catalog: PlayerPackageCatalogStore;
  media: PlayerPackageMediaStore;
}

export interface PackageImportSummary {
  packageId: string;
  catalogVersion: number;
  mode: 'full' | 'delta' | 'backup';
  targetBarId: string | null;
  targetBarName: string | null;
  added: number;
  updated: number;
  removed: number;
  ignored: number;
  totalCatalogCount: number;
  warnings: string[];
  manifest: SpotkePackageManifest;
}

export interface PackageBackupResult {
  bytes: Uint8Array;
  filename: string;
  manifest: SpotkePackageManifest;
  trackCount: number;
  sizeBytes: number;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function createDefaultConfig(): PlayerConfigState {
  return {
    key: 'config',
    barName: 'Bar Piloto Spotkê',
    barSlug: 'bar-piloto',
    paired: false,
    pilotSeeded: true,
    importedCatalogVersion: 0,
    importedPackages: [],
  };
}

export function createBrowserPackageStores(): PlayerPackageStores {
  return {
    catalog: {
      async getAllTracks() {
        const db = await getPlayerDb();
        return db.getAll('catalog');
      },
      async getConfig() {
        const db = await getPlayerDb();
        return db.get('player_state', 'config');
      },
      async listQueue() {
        const db = await getPlayerDb();
        return db.getAll('queue');
      },
      async applyImportCommit(commit) {
        const db = await getPlayerDb();
        const tx = db.transaction(['catalog', 'queue', 'player_state'], 'readwrite');
        const catalogStore = tx.objectStore('catalog');
        const queueStore = tx.objectStore('queue');
        const stateStore = tx.objectStore('player_state');

        for (const track of commit.putTracks) {
          await catalogStore.put(track);
        }

        if (commit.deleteTrackIds.length > 0) {
          const deleteSet = new Set(commit.deleteTrackIds);
          for (const id of commit.deleteTrackIds) {
            await catalogStore.delete(id);
          }
          const queueItems = await queueStore.getAll();
          for (const item of queueItems) {
            if (deleteSet.has(item.trackId)) {
              await queueStore.delete(item.id);
            }
          }
        }

        await stateStore.put(commit.nextConfig);
        await tx.done;
      },
    },
    media: {
      async saveAsset(trackId, kind, bytes, revision) {
        await saveTrackAsset(trackId, kind, toArrayBuffer(bytes), revision);
      },
      async loadAsset(trackId, kind, revision) {
        const buf = await loadTrackAsset(trackId, kind, revision);
        return buf ? new Uint8Array(buf) : null;
      },
      async deleteRevision(trackId, revision) {
        await deleteTrackAssetRevision(trackId, revision);
      },
      async deleteAll(trackId) {
        await deleteStemMedia(trackId);
      },
    },
  };
}

export function createMemoryPackageStores(initial?: {
  tracks?: CachedTrackRecord[];
  config?: PlayerConfigState;
}): PlayerPackageStores & {
  dumpTracks(): CachedTrackRecord[];
  dumpAssets(): Map<string, Uint8Array>;
} {
  const catalogMap = new Map<string, CachedTrackRecord>(
    (initial?.tracks ?? []).map((t) => [t.trackId, structuredClone(t)]),
  );
  let config: PlayerConfigState | undefined = initial?.config
    ? structuredClone(initial.config)
    : undefined;
  const queueMap = new Map<string, LocalQueueItem>();
  const assets = new Map<string, Uint8Array>();

  const assetKey = (trackId: string, kind: MediaStemKind, revision?: string) =>
    `${trackId}::${revision ?? 'default'}::${kind}`;

  return {
    catalog: {
      async getAllTracks() {
        return Array.from(catalogMap.values()).map((t) => structuredClone(t));
      },
      async getConfig() {
        return config ? structuredClone(config) : undefined;
      },
      async listQueue() {
        return Array.from(queueMap.values());
      },
      async applyImportCommit(commit) {
        for (const track of commit.putTracks) {
          catalogMap.set(track.trackId, structuredClone(track));
        }
        const deleteSet = new Set(commit.deleteTrackIds);
        for (const id of commit.deleteTrackIds) {
          catalogMap.delete(id);
        }
        for (const [qid, item] of queueMap.entries()) {
          if (deleteSet.has(item.trackId)) {
            queueMap.delete(qid);
          }
        }
        config = structuredClone(commit.nextConfig);
      },
    },
    media: {
      async saveAsset(trackId, kind, bytes, revision) {
        assets.set(assetKey(trackId, kind, revision), bytes.slice());
      },
      async loadAsset(trackId, kind, revision) {
        const exact = assets.get(assetKey(trackId, kind, revision));
        if (exact) return exact.slice();
        const fallback = assets.get(assetKey(trackId, kind));
        return fallback ? fallback.slice() : null;
      },
      async deleteRevision(trackId, revision) {
        for (const kind of ['instrumental', 'vocals', 'cover'] as const) {
          assets.delete(assetKey(trackId, kind, revision));
        }
      },
      async deleteAll(trackId) {
        const prefix = `${trackId}::`;
        for (const key of Array.from(assets.keys())) {
          if (key.startsWith(prefix)) {
            assets.delete(key);
          }
        }
      },
    },
    dumpTracks() {
      return Array.from(catalogMap.values()).map((t) => structuredClone(t));
    },
    dumpAssets() {
      return new Map(assets);
    },
  };
}

export function isLicenseNoticeExpired(
  notice?: PackageLicenseNotice | null,
  nowMs = Date.now(),
): boolean {
  if (!notice?.expiresAt) return false;
  const parsed = Date.parse(notice.expiresAt);
  return Number.isFinite(parsed) && parsed < nowMs;
}

/**
 * Importa um pacote `.spotke` de forma transacional e idempotente:
 * 1) Valida manifest + formatVersion + SHA-256 de todos os arquivos antes de gravar qualquer coisa;
 * 2) Grava os arquivos novos em uma revisão isolada (staging);
 * 3) Faz commit atômico no catálogo local (IndexedDB);
 * 4) Limpa arquivos obsoletos somente após o commit (ou limpa o staging se falhar).
 */
export async function importSpotkePackage(
  archiveBytes: Uint8Array,
  stores: PlayerPackageStores = createBrowserPackageStores(),
): Promise<PackageImportSummary> {
  // Fase 1: Validação integral prévia — qualquer erro rejeita antes de tocar no catálogo
  const validated = await parseAndValidateSpotkePackage(archiveBytes);
  const { manifest, filesByTrackId } = validated;

  const existingTracks = await stores.catalog.getAllTracks();
  const existingById = new Map(existingTracks.map((t) => [t.trackId, t]));
  const currentConfig = (await stores.catalog.getConfig()) ?? createDefaultConfig();

  const warnings: string[] = [];
  if (
    manifest.targetBarId &&
    currentConfig.targetBarId &&
    currentConfig.targetBarId !== manifest.targetBarId
  ) {
    warnings.push(
      `Pacote emitido para outro bar (${manifest.targetBarName ?? manifest.targetBarId}).`,
    );
  }
  if (isLicenseNoticeExpired(manifest.licenseNotice)) {
    warnings.push(
      'Aviso de licença vencida no painel de administração (a reprodução continua liberada).',
    );
  }

  let added = 0;
  let updated = 0;
  let removed = 0;
  let ignored = 0;

  const nowIso = new Date().toISOString();
  const stagedRevisions: Array<{ trackId: string; revision: string }> = [];
  const revisionsToCleanAfterCommit: Array<{ trackId: string; revision?: string }> = [];
  const trackIdsToWipeMediaAfterCommit: string[] = [];
  const putTracks: CachedTrackRecord[] = [];
  const deleteTrackIds: string[] = [];

  try {
    // Fase 2: Planejamento idempotente + staging das mídias novas sob revisão isolada
    for (const entry of manifest.tracks) {
      const local = existingById.get(entry.trackId);
      const localVersion = local ? (local.trackVersion ?? local.catalogVersion ?? 1) : 0;

      if (entry.removed) {
        if (local && entry.trackVersion >= localVersion) {
          deleteTrackIds.push(entry.trackId);
          trackIdsToWipeMediaAfterCommit.push(entry.trackId);
          removed += 1;
        } else {
          ignored += 1;
        }
        continue;
      }

      if (local && entry.trackVersion <= localVersion) {
        ignored += 1;
        continue;
      }

      const files = filesByTrackId.get(entry.trackId);
      if (!files) {
        throw new Error(`Arquivos da faixa ${entry.trackId} ausentes após validação.`);
      }

      const revision = `${manifest.packageId.slice(0, 8)}_v${entry.trackVersion}`;
      await stores.media.saveAsset(entry.trackId, 'instrumental', files.instrumental, revision);
      if (files.guideVocal) {
        await stores.media.saveAsset(entry.trackId, 'vocals', files.guideVocal, revision);
      }
      if (files.cover) {
        await stores.media.saveAsset(entry.trackId, 'cover', files.cover, revision);
      }
      stagedRevisions.push({ trackId: entry.trackId, revision });

      if (local) {
        updated += 1;
        revisionsToCleanAfterCommit.push({
          trackId: entry.trackId,
          revision: local.mediaRevision,
        });
      } else {
        added += 1;
      }

      putTracks.push({
        trackId: entry.trackId,
        title: entry.title,
        artistDisplay: entry.artistDisplay,
        composerHandle: entry.composerHandle,
        genre: entry.genre,
        isOriginal: entry.isOriginal,
        durationMs: entry.durationMs,
        lufsIntegrated: entry.lufsIntegrated,
        catalogVersion: entry.trackVersion,
        trackVersion: entry.trackVersion,
        mediaRevision: revision,
        defaultPitchSemitones: 0,
        musicalKey: entry.musicalKey,
        language: entry.language,
        hasRealAudio: true,
        hasGuideVocal: Boolean(files.guideVocal),
        hasCover: Boolean(files.cover),
        source: 'spotke-package',
        origin: entry.origin,
        socialLinks: entry.socialLinks,
        lyrics: files.lyrics,
        cachedAt: nowIso,
      });
    }

    // Fase 3: Commit atômico do catálogo + configuração
    const nextHistory = [
      ...(currentConfig.importedPackages ?? []).slice(-19),
      {
        packageId: manifest.packageId,
        catalogVersion: manifest.catalogVersion,
        mode: manifest.mode,
        importedAt: nowIso,
        added,
        updated,
        removed,
        ignored,
      },
    ];

    const nextConfig: PlayerConfigState = {
      ...currentConfig,
      key: 'config',
      barName:
        manifest.targetBarName && manifest.targetBarId
          ? manifest.targetBarName
          : currentConfig.barName,
      targetBarId: manifest.targetBarId ?? currentConfig.targetBarId ?? null,
      importedCatalogVersion: Math.max(
        currentConfig.importedCatalogVersion ?? 0,
        manifest.catalogVersion,
      ),
      lastImportedPackageId: manifest.packageId,
      lastImportedAt: nowIso,
      licenseNotice:
        manifest.licenseNotice !== undefined
          ? manifest.licenseNotice
          : currentConfig.licenseNotice,
      importedPackages: nextHistory,
      pilotSeeded: true,
    };

    await stores.catalog.applyImportCommit({
      putTracks,
      deleteTrackIds,
      nextConfig,
    });
  } catch (err) {
    // Rollback do staging caso falhe na gravação de mídia ou no commit
    for (const staged of stagedRevisions) {
      try {
        await stores.media.deleteRevision(staged.trackId, staged.revision);
      } catch {
        // Melhor esforço no rollback de staging
      }
    }
    throw err;
  }

  // Fase 4: Limpeza pós-commit (nunca quebra a importação já consolidada)
  for (const oldRev of revisionsToCleanAfterCommit) {
    try {
      await stores.media.deleteRevision(oldRev.trackId, oldRev.revision);
    } catch {
      // Ignora falha transitória de limpeza
    }
  }
  for (const removedId of trackIdsToWipeMediaAfterCommit) {
    try {
      await stores.media.deleteAll(removedId);
    } catch {
      // Ignora falha transitória de limpeza
    }
  }

  const finalCatalog = await stores.catalog.getAllTracks();

  return {
    packageId: manifest.packageId,
    catalogVersion: manifest.catalogVersion,
    mode: manifest.mode,
    targetBarId: manifest.targetBarId ?? null,
    targetBarName: manifest.targetBarName ?? null,
    added,
    updated,
    removed,
    ignored,
    totalCatalogCount: finalCatalog.length,
    warnings,
    manifest,
  };
}

/**
 * Gera um pacote `.spotke` completo a partir da biblioteca local do player
 * para backup e restauração em outra máquina (100% offline).
 */
export async function exportLocalLibraryBackup(
  stores: PlayerPackageStores = createBrowserPackageStores(),
  options?: { createdBy?: string },
): Promise<PackageBackupResult> {
  const [tracks, config] = await Promise.all([
    stores.catalog.getAllTracks(),
    stores.catalog.getConfig(),
  ]);

  const packageTracks: CreateSpotkePackageTrackInput[] = [];
  for (const track of tracks) {
    const instBytes = await stores.media.loadAsset(
      track.trackId,
      'instrumental',
      track.mediaRevision,
    );
    if (!instBytes || instBytes.byteLength === 0) continue;

    const [vocalBytes, coverBytes] = await Promise.all([
      stores.media.loadAsset(track.trackId, 'vocals', track.mediaRevision),
      stores.media.loadAsset(track.trackId, 'cover', track.mediaRevision),
    ]);

    const fallbackOrigin: TrackOrigin = track.origin ?? {
      uploadedBy: options?.createdBy?.trim() || config?.barName || 'Backup Local do Bar',
      rightsSource: track.isOriginal ? 'artist_owner' : 'bar_repertoire',
      authorizedAt: track.cachedAt || new Date().toISOString(),
    };

    packageTracks.push({
      trackId: track.trackId,
      title: track.title,
      artistDisplay: track.artistDisplay,
      composerHandle: track.composerHandle,
      genre: track.genre,
      musicalKey: track.musicalKey ?? 'Original',
      durationMs: track.durationMs || track.lyrics.durationMs,
      trackVersion: Math.max(1, track.trackVersion ?? track.catalogVersion ?? 1),
      isOriginal: track.isOriginal,
      lufsIntegrated: track.lufsIntegrated ?? -14,
      language: track.language ?? track.lyrics.language ?? 'pt-BR',
      origin: fallbackOrigin,
      socialLinks: track.socialLinks ?? {},
      lyrics: track.lyrics,
      instrumentalBytes: instBytes,
      guideVocalBytes: vocalBytes && vocalBytes.byteLength > 0 ? vocalBytes : null,
      coverBytes: coverBytes && coverBytes.byteLength > 0 ? coverBytes : null,
    });
  }

  const catalogVersion = Math.max(
    1,
    config?.importedCatalogVersion ?? 0,
    ...packageTracks.map((t) => t.trackVersion),
  );

  const created = await createSpotkePackage({
    createdBy: options?.createdBy?.trim() || `Backup Local (${config?.barName ?? 'Player'})`,
    catalogVersion,
    mode: 'backup',
    targetBarId: config?.targetBarId ?? null,
    targetBarName: config?.barName ?? null,
    licenseNotice: config?.licenseNotice ?? null,
    tracks: packageTracks,
  });

  const slug = (config?.barSlug ?? 'bar')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return {
    bytes: created.bytes,
    filename: `spotke-backup-${slug || 'bar'}-v${catalogVersion}.spotke`,
    manifest: created.manifest,
    trackCount: packageTracks.length,
    sizeBytes: created.sizeBytes,
  };
}
