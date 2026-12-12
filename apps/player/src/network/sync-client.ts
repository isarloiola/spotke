import type { PlayEventInput, PlayerHeartbeatInput } from '@spotke/shared';

export interface PlayerSyncConfig {
  apiBaseUrl: string;
  deviceToken: string;
}

export function getPlayerSyncConfigFromEnv(): PlayerSyncConfig | null {
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL as string | undefined;
  let deviceToken: string | null = null;
  try {
    deviceToken = localStorage.getItem('spotke_device_token');
  } catch {
    deviceToken = null;
  }

  if (!apiBaseUrl || !deviceToken) {
    return null;
  }

  return {
    apiBaseUrl: apiBaseUrl.replace(/\/+$/, ''),
    deviceToken,
  };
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

export async function fetchPublicCatalogManifest(apiBaseUrl: string, sinceVersion = 0) {
  const res = await fetch(
    `${apiBaseUrl.replace(/\/+$/, '')}/api/v1/catalog/manifest?since=${sinceVersion}`,
  );
  if (!res.ok) {
    throw new Error(`Falha ao buscar manifesto CDN (${res.status}).`);
  }
  return res.json();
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
