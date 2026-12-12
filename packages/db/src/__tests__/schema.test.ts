import { getTableName } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { SUPAVISOR_DEFAULT_OPTIONS } from '../client.js';
import {
  audioJobs,
  barDevices,
  barPromotions,
  bars,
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
  tracks,
} from '../schema/tables.js';

describe('@spotke/db schema e configuração Supavisor', () => {
  it('expõe todas as 15 tabelas esperadas na arquitetura', () => {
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
    ]);
  });

  it('mantém prepare: false habilitado por padrão para Supavisor Transaction mode', () => {
    expect(SUPAVISOR_DEFAULT_OPTIONS.prepare).toBe(false);
  });
});
