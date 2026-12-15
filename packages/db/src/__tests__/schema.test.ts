import { getTableName } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { SUPAVISOR_DEFAULT_OPTIONS } from '../client.js';
import {
  audioJobs,
  barDevices,
  barPromotions,
  bars,
  catalogExports,
  composerEngagementEvents,
  ledgerEntries,
  payoutRequests,
  playEvents,
  profiles,
  queueItems,
  royaltyBarPools,
  royaltyCycles,
  trackContracts,
  trackSplits,
  trackTombstones,
  tracks,
} from '../schema/tables.js';

describe('@spotke/db schema e configuração Supavisor', () => {
  it('expõe todas as 17 tabelas esperadas na arquitetura (incluindo .spotke exports/tombstones)', () => {
    const tableNames = [
      profiles,
      bars,
      barDevices,
      barPromotions,
      tracks,
      trackSplits,
      trackContracts,
      audioJobs,
      queueItems,
      playEvents,
      composerEngagementEvents,
      royaltyCycles,
      royaltyBarPools,
      ledgerEntries,
      payoutRequests,
      trackTombstones,
      catalogExports,
    ].map((t) => getTableName(t));

    expect(tableNames).toEqual([
      'profiles',
      'bars',
      'bar_devices',
      'bar_promotions',
      'tracks',
      'track_splits',
      'track_contracts',
      'audio_jobs',
      'queue_items',
      'play_events',
      'composer_engagement_events',
      'royalty_cycles',
      'royalty_bar_pools',
      'ledger_entries',
      'payout_requests',
      'track_tombstones',
      'catalog_exports',
    ]);
  });

  it('mantém prepare: false habilitado por padrão para Supavisor Transaction mode', () => {
    expect(SUPAVISOR_DEFAULT_OPTIONS.prepare).toBe(false);
  });
});
