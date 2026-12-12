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
