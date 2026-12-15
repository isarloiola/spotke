import type { LyricsDocument, PlayEventInput, PlayerHeartbeatInput } from '@spotke/shared';

export interface PlayerSyncConfig {
  apiBaseUrl: string;
  deviceToken: string;
}

export interface RemoteQueueItem {
  id: string;
  trackId: string;
  trackTitle: string;
  artistDisplay: string;
  composerHandle: string;
  isOriginal: boolean;
  singerName: string;
  tableLabel?: string;
  pitchSemitones: number;
  status: string;
  position: number;
  createdAt: string;
}

export interface RemoteQueueSnapshot {
  bar: {
    id: string;
    slug: string;
    name: string;
    moderationMode: boolean;
  };
  nowPlaying: RemoteQueueItem | null;
  queued: RemoteQueueItem[];
  pendingApproval: RemoteQueueItem[];
}

export type RemoteReverbPreset = 'dry' | 'pub' | 'stage' | 'hall';

export interface RemoteBarAudioSettings {
  barId: string;
  barSlug: string;
  musicGain: number;
  vocalGuideGain: number;
  reverbWet: number;
  reverbPreset: RemoteReverbPreset;
  pitchSemitones: number;
  phoneMicEnabled?: boolean;
  phoneMicGain?: number;
  updatedAt: string;
}

export interface RemotePromotion {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  displaySeconds: number;
  isActive: boolean;
}

export interface RemoteCatalogManifest {
  latestCatalogVersion: number;
  recommendedSyncJitterMaxSec: number;
  tracks: Array<{
    trackId: string;
    title: string;
    artistDisplay: string;
    composerHandle?: string;
    genre: string;
    isOriginal: boolean;
    durationMs: number;
    catalogVersion: number;
    defaultPitchSemitones?: number;
    musicalKey?: string;
    hasRealAudio?: boolean;
    instrumentalUrl?: string;
    vocalsUrl?: string;
    lyrics?: LyricsDocument;
  }>;
}

const API_URL_STORAGE_KEY = 'spotke_api_base_url';
const DEVICE_TOKEN_STORAGE_KEY = 'spotke_device_token';

/**
 * Descobre a URL base do servidor `apps/web`:
 * 1) Override salvo em localStorage (`spotke_api_base_url`)
 * 2) Variável de build `VITE_API_BASE_URL`
 * 3) Auto-descoberta local/LAN: se o player está em `:5173` ou `:4173`, aponta para `:3000` no mesmo host.
 */
export function resolveApiBaseUrl(
  locationLike?: { protocol: string; hostname: string; port?: string } | null,
  envUrl?: string,
  storedUrl?: string | null,
): string | null {
  const fromStorage = storedUrl?.trim();
  if (fromStorage) return fromStorage.replace(/\/+$/, '');

  const fromEnv = envUrl?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, '');

  if (locationLike && locationLike.hostname) {
    if (locationLike.port === '5173' || locationLike.port === '4173') {
      return `${locationLike.protocol}//${locationLike.hostname}:3000`;
    }
  }

  return null;
}

export function getEffectiveApiBaseUrl(): string | null {
  let stored: string | null = null;
  try {
    stored = typeof localStorage !== 'undefined' ? localStorage.getItem(API_URL_STORAGE_KEY) : null;
  } catch {
    stored = null;
  }

  const envUrl = import.meta.env?.VITE_API_BASE_URL as string | undefined;
  const loc = typeof window !== 'undefined' ? window.location : null;
  return resolveApiBaseUrl(loc, envUrl, stored);
}

export function saveCustomApiBaseUrl(url: string): void {
  try {
    const clean = url.trim().replace(/\/+$/, '');
    if (clean) {
      localStorage.setItem(API_URL_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(API_URL_STORAGE_KEY);
    }
  } catch {
    // Ignora storage indisponível
  }
}

export function getSavedDeviceToken(): string | null {
  try {
    return typeof localStorage !== 'undefined'
      ? localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY)
      : null;
  } catch {
    return null;
  }
}

export function saveDeviceToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(DEVICE_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignora
  }
}

export function getPlayerSyncConfigFromEnv(): PlayerSyncConfig | null {
  const apiBaseUrl = getEffectiveApiBaseUrl();
  const deviceToken = getSavedDeviceToken();
  if (!apiBaseUrl || !deviceToken) {
    return null;
  }
  return { apiBaseUrl, deviceToken };
}

export async function startDevicePairing(apiBaseUrl: string) {
  const res = await fetch(`${apiBaseUrl.replace(/\/+$/, '')}/api/v1/player/pair/start`, {
    method: 'POST',
  });
  if (!res.ok) {
    throw new Error('Falha ao iniciar pareamento do player.');
  }
  return (await res.json()) as { pairingCode: string; expiresAt: string };
}

export async function claimDevicePairing(apiBaseUrl: string, pairingCode: string) {
  const res = await fetch(
    `${apiBaseUrl.replace(/\/+$/, '')}/api/v1/player/pair/start?code=${encodeURIComponent(pairingCode)}`,
    { cache: 'no-store' },
  );
  if (!res.ok) {
    throw new Error('Código de pareamento expirado ou inválido.');
  }
  return (await res.json()) as {
    paired: boolean;
    deviceId?: string;
    barId?: string;
    deviceToken?: string;
  };
}

export async function fetchBarQueue(
  apiBaseUrl: string,
  barSlug: string,
): Promise<RemoteQueueSnapshot> {
  const res = await fetch(`${apiBaseUrl.replace(/\/+$/, '')}/api/v1/bars/${encodeURIComponent(barSlug)}/queue`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Falha ao buscar fila (${res.status}).`);
  }
  return (await res.json()) as RemoteQueueSnapshot;
}

export async function fetchBarPromotions(
  apiBaseUrl: string,
  barSlug: string,
): Promise<{ moderationMode: boolean; promotions: RemotePromotion[] }> {
  const res = await fetch(
    `${apiBaseUrl.replace(/\/+$/, '')}/api/v1/bar/promotions?barSlug=${encodeURIComponent(barSlug)}`,
    { cache: 'no-store' },
  );
  if (!res.ok) {
    throw new Error(`Falha ao buscar promoções (${res.status}).`);
  }
  return (await res.json()) as { moderationMode: boolean; promotions: RemotePromotion[] };
}

export async function fetchBarAudioSettings(
  apiBaseUrl: string,
  barSlug: string,
): Promise<RemoteBarAudioSettings> {
  const res = await fetch(
    `${apiBaseUrl.replace(/\/+$/, '')}/api/v1/bar/audio?barSlug=${encodeURIComponent(barSlug)}`,
    { cache: 'no-store' },
  );
  if (!res.ok) {
    throw new Error(`Falha ao buscar configuração de áudio (${res.status}).`);
  }
  const data = (await res.json()) as { settings: RemoteBarAudioSettings };
  return data.settings;
}

export async function notifyQueueItemAction(
  apiBaseUrl: string,
  itemId: string,
  action: 'start_playing' | 'complete' | 'skip',
): Promise<void> {
  await fetch(`${apiBaseUrl.replace(/\/+$/, '')}/api/v1/bar/queue/${encodeURIComponent(itemId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  });
}

export async function syncPlayerManifest(config: PlayerSyncConfig, since = 0) {
  const res = await fetch(`${config.apiBaseUrl}/api/v1/player/sync?since=${since}`, {
    headers: {
      Authorization: `Bearer ${config.deviceToken}`,
    },
  });
  if (!res.ok) {
    throw new Error(`Falha ao sincronizar manifesto (${res.status}).`);
  }
  return res.json();
}

export async function sendPlayerHeartbeat(
  config: PlayerSyncConfig,
  payload: PlayerHeartbeatInput,
) {
  const res = await fetch(`${config.apiBaseUrl}/api/v1/player/heartbeat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.deviceToken}`,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`Falha ao enviar heartbeat (${res.status}).`);
  }
  return res.json();
}

export const DEFAULT_SYNC_INTERVAL_MS = 15 * 60 * 1000;
export const DEFAULT_SYNC_JITTER_MAX_MS = 180 * 1000;
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 60 * 1000;
export const DEFAULT_HEARTBEAT_JITTER_MAX_MS = 15 * 1000;

/**
 * Soma um atraso aleatório controlado (jitter) ao intervalo base para impedir
 * que milhares de TV Boxes sincronizem exatamente no mesmo segundo às 19h.
 */
export function computeJitteredIntervalMs(
  baseIntervalMs: number,
  maxJitterMs: number,
  randomFn: () => number = Math.random,
): number {
  const safeBase = Math.max(1_000, baseIntervalMs);
  const safeMaxJitter = Math.max(0, maxJitterMs);
  const r = Math.max(0, Math.min(0.999999, randomFn()));
  return Math.round(safeBase + r * safeMaxJitter);
}

export async function fetchPublicCatalogManifest(
  apiBaseUrl: string,
  sinceVersion = 0,
): Promise<RemoteCatalogManifest> {
  const res = await fetch(
    `${apiBaseUrl.replace(/\/+$/, '')}/api/v1/catalog/manifest?since=${sinceVersion}`,
    { cache: 'no-store' },
  );
  if (!res.ok) {
    throw new Error(`Falha ao buscar manifesto CDN (${res.status}).`);
  }
  return (await res.json()) as RemoteCatalogManifest;
}

export async function sendPlayEventsBatch(
  config: PlayerSyncConfig,
  events: PlayEventInput[],
): Promise<void> {
  const res = await fetch(`${config.apiBaseUrl}/api/v1/player/play-events/batch`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.deviceToken}`,
    },
    body: JSON.stringify({ events }),
  });

  if (!res.ok) {
    throw new Error(`Falha ao enviar lote de execuções (${res.status}).`);
  }
}
