import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { PackageExportMode, TrackOrigin } from '@spotke/shared';
import type { BarRecord } from './bar-service';
import type { ComposerTrackRecord } from './composer-service';
import { findRepoRoot } from './local-media-storage';

export interface TrackTombstoneRecord {
  trackId: string;
  trackVersion: number;
  removedAt: string;
  reason?: string;
}

export interface CatalogExportTrackSummary {
  trackId: string;
  trackVersion: number;
  title: string;
}

export interface CatalogExportRecord {
  packageId: string;
  targetBarId: string | null;
  targetBarName: string | null;
  catalogVersion: number;
  mode: PackageExportMode;
  createdBy: string;
  includedTracks: CatalogExportTrackSummary[];
  tombstoneTrackIds: string[];
  trackCount: number;
  tombstoneCount: number;
  fileSizeBytes: number;
  createdAt: string;
}

export interface PersistedStudioState {
  version: 1;
  nextCatalogVersion: number;
  tracks: ComposerTrackRecord[];
  tombstones: TrackTombstoneRecord[];
  exports: CatalogExportRecord[];
  customBars: BarRecord[];
}

export function getDefaultStudioStateFilePath(): string {
  const override = process.env.SPOTKE_STATE_FILE?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(findRepoRoot(), 'data', 'studio-state.json');
}

export function createEmptyStudioState(): PersistedStudioState {
  return {
    version: 1,
    nextCatalogVersion: 1,
    tracks: [],
    tombstones: [],
    exports: [],
    customBars: [],
  };
}

export function loadStudioStateFromFile(filePath: string): PersistedStudioState {
  if (!existsSync(filePath)) {
    return createEmptyStudioState();
  }

  try {
    const raw = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw) as Partial<PersistedStudioState>;
    if (!parsed || typeof parsed !== 'object') {
      return createEmptyStudioState();
    }

    return {
      version: 1,
      nextCatalogVersion:
        typeof parsed.nextCatalogVersion === 'number' && parsed.nextCatalogVersion >= 1
          ? Math.floor(parsed.nextCatalogVersion)
          : 1,
      tracks: Array.isArray(parsed.tracks)
        ? parsed.tracks.map((t) => ({
            ...t,
            artists: Array.isArray(t.artists) ? t.artists : undefined,
            origin: (t.origin ?? null) as TrackOrigin | null,
            coverKey: t.coverKey ?? null,
          }))
        : [],
      tombstones: Array.isArray(parsed.tombstones) ? parsed.tombstones : [],
      exports: Array.isArray(parsed.exports) ? parsed.exports : [],
      customBars: Array.isArray(parsed.customBars) ? parsed.customBars : [],
    };
  } catch {
    return createEmptyStudioState();
  }
}

export function saveStudioStateToFile(filePath: string, state: PersistedStudioState): void {
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpFile = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
  renameSync(tmpFile, filePath);
}
