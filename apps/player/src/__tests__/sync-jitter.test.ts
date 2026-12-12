import { describe, expect, it } from 'vitest';
import {
  computeJitteredIntervalMs,
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  DEFAULT_HEARTBEAT_JITTER_MAX_MS,
  DEFAULT_SYNC_INTERVAL_MS,
  DEFAULT_SYNC_JITTER_MAX_MS,
  resolveApiBaseUrl,
} from '../network/sync-client.js';

describe('Sincronização com Jitter anti-Thundering Herd', () => {
  it('calcula intervalos determinísticos dentro da faixa [base, base + maxJitter)', () => {
    expect(
      computeJitteredIntervalMs(DEFAULT_SYNC_INTERVAL_MS, DEFAULT_SYNC_JITTER_MAX_MS, () => 0),
    ).toBe(900_000);

    expect(
      computeJitteredIntervalMs(DEFAULT_SYNC_INTERVAL_MS, DEFAULT_SYNC_JITTER_MAX_MS, () => 0.5),
    ).toBe(990_000);

    const hb = computeJitteredIntervalMs(
      DEFAULT_HEARTBEAT_INTERVAL_MS,
      DEFAULT_HEARTBEAT_JITTER_MAX_MS,
      () => 0.99,
    );
    expect(hb).toBeGreaterThanOrEqual(60_000);
    expect(hb).toBeLessThanOrEqual(75_000);
  });

  it('resolve automaticamente a URL do servidor :3000 em localhost e rede local LAN', () => {
    expect(
      resolveApiBaseUrl({ protocol: 'http:', hostname: 'localhost', port: '5173' }),
    ).toBe('http://localhost:3000');

    expect(
      resolveApiBaseUrl({ protocol: 'http:', hostname: '192.168.1.42', port: '5173' }),
    ).toBe('http://192.168.1.42:3000');

    expect(
      resolveApiBaseUrl(
        { protocol: 'https:', hostname: 'player.spotke.com.br', port: '' },
        'https://app.spotke.com.br/',
      ),
    ).toBe('https://app.spotke.com.br');

    expect(
      resolveApiBaseUrl(
        { protocol: 'http:', hostname: 'localhost', port: '5173' },
        'https://app.spotke.com.br',
        'http://10.0.0.5:3000/',
      ),
    ).toBe('http://10.0.0.5:3000');
  });
});
