import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  LyricsDocument,
  PackageLicenseNotice,
  PackageTrackSocialLinks,
  PlayEventInput,
  TrackOrigin,
} from '@spotke/shared';

export interface CachedTrackRecord {
  trackId: string;
  title: string;
  artistDisplay: string;
  composerHandle: string;
  genre: string;
  isOriginal: boolean;
  durationMs: number;
  lufsIntegrated: number;
  catalogVersion?: number;
  trackVersion?: number;
  mediaRevision?: string;
  defaultPitchSemitones?: number;
  musicalKey?: string;
  language?: string;
  hasRealAudio?: boolean;
  hasGuideVocal?: boolean;
  hasCover?: boolean;
  source?: 'pilot' | 'server' | 'spotke-package';
  origin?: TrackOrigin;
  socialLinks?: PackageTrackSocialLinks;
  instrumentalUrl?: string;
  vocalsUrl?: string;
  lyrics: LyricsDocument;
  cachedAt: string;
}

export interface LocalQueueItem {
  id: string;
  trackId: string;
  singerName: string;
  tableLabel?: string;
  pitchSemitones: number;
  addedAt: string;
}

export interface PendingPlayEventRecord {
  clientEventId: string;
  payload: PlayEventInput;
  attempts: number;
  lastError?: string;
  createdAt: string;
}

export interface BarPromotionBanner {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  displaySeconds: number;
}

export interface ImportedPackageHistoryEntry {
  packageId: string;
  catalogVersion: number;
  mode: 'full' | 'delta' | 'backup';
  importedAt: string;
  added: number;
  updated: number;
  removed: number;
  ignored: number;
}

export interface PlayerConfigState {
  key: 'config';
  barName: string;
  barSlug: string;
  paired: boolean;
  pilotSeeded: boolean;
  pilotSeedVersion?: number;
  targetBarId?: string | null;
  importedCatalogVersion?: number;
  lastImportedPackageId?: string | null;
  lastImportedAt?: string | null;
  licenseNotice?: PackageLicenseNotice | null;
  importedPackages?: ImportedPackageHistoryEntry[];
}

export interface MediaBlobRecord {
  key: string;
  buffer: ArrayBuffer;
  updatedAt: string;
}

export interface SpotkePlayerDbSchema extends DBSchema {
  catalog: {
    key: string;
    value: CachedTrackRecord;
  };
  queue: {
    key: string;
    value: LocalQueueItem;
  };
  pending_play_events: {
    key: string;
    value: PendingPlayEventRecord;
  };
  promotions: {
    key: string;
    value: BarPromotionBanner;
  };
  player_state: {
    key: string;
    value: PlayerConfigState;
  };
  media_blobs: {
    key: string;
    value: MediaBlobRecord;
  };
}

const DB_NAME = 'spotke_player_v1';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<SpotkePlayerDbSchema>> | null = null;

export function getPlayerDb(): Promise<IDBPDatabase<SpotkePlayerDbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<SpotkePlayerDbSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('catalog')) {
          db.createObjectStore('catalog', { keyPath: 'trackId' });
        }
        if (!db.objectStoreNames.contains('queue')) {
          db.createObjectStore('queue', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('pending_play_events')) {
          db.createObjectStore('pending_play_events', { keyPath: 'clientEventId' });
        }
        if (!db.objectStoreNames.contains('promotions')) {
          db.createObjectStore('promotions', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('player_state')) {
          db.createObjectStore('player_state', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('media_blobs')) {
          db.createObjectStore('media_blobs', { keyPath: 'key' });
        }
      },
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}
