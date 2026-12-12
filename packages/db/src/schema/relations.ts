import { relations } from 'drizzle-orm';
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
} from './tables.js';

export const profilesRelations = relations(profiles, ({ many }) => ({
  bars: many(bars),
  tracks: many(tracks),
  trackSplits: many(trackSplits),
  trackContracts: many(trackContracts),
  ledgerEntries: many(ledgerEntries),
  payoutRequests: many(payoutRequests),
}));

export const barsRelations = relations(bars, ({ one, many }) => ({
  owner: one(profiles, { fields: [bars.ownerId], references: [profiles.id] }),
  devices: many(barDevices),
  promotions: many(barPromotions),
  queueItems: many(queueItems),
  playEvents: many(playEvents),
  royaltyBarPools: many(royaltyBarPools),
}));

export const tracksRelations = relations(tracks, ({ one, many }) => ({
  owner: one(profiles, { fields: [tracks.ownerId], references: [profiles.id] }),
  splits: many(trackSplits),
  contracts: many(trackContracts),
  audioJobs: many(audioJobs),
  queueItems: many(queueItems),
  playEvents: many(playEvents),
  engagementEvents: many(composerEngagementEvents),
}));

export const royaltyCyclesRelations = relations(royaltyCycles, ({ many }) => ({
  barPools: many(royaltyBarPools),
}));

export const royaltyBarPoolsRelations = relations(royaltyBarPools, ({ one, many }) => ({
  cycle: one(royaltyCycles, { fields: [royaltyBarPools.cycleId], references: [royaltyCycles.id] }),
  bar: one(bars, { fields: [royaltyBarPools.barId], references: [bars.id] }),
  ledgerEntries: many(ledgerEntries),
}));

export const payoutRequestsRelations = relations(payoutRequests, ({ one, many }) => ({
  profile: one(profiles, { fields: [payoutRequests.profileId], references: [profiles.id] }),
  ledgerEntries: many(ledgerEntries),
}));
