import { describe, expect, it } from 'vitest';
import {
  computeJitteredIntervalMs,
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  DEFAULT_HEARTBEAT_JITTER_MAX_MS,
  DEFAULT_SYNC_INTERVAL_MS,
  DEFAULT_SYNC_JITTER_MAX_MS,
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
});
