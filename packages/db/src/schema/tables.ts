import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  audioJobStatusEnum,
  audioJobTypeEnum,
  engagementPlatformEnum,
  fingerprintProviderEnum,
  ledgerEntryTypeEnum,
  packageExportModeEnum,
  payoutStatusEnum,
  queueItemStatusEnum,
  royaltyCycleStatusEnum,
  subscriptionStatusEnum,
  trackRightsSourceEnum,
  trackStatusEnum,
  userRoleEnum,
} from './enums.js';

export interface SocialLinksJson {
  instagram?: string;
  spotify?: string;
  tiktok?: string;
  youtube?: string;
}

/** 1. Perfis de usuários (compositores, donos de bar e administradores). */
export const profiles = pgTable(
  'profiles',
  {
    id: uuid('id').primaryKey(),
    role: userRoleEnum('role').notNull().default('composer'),
    displayName: text('display_name').notNull(),
    artistSlug: text('artist_slug'),
    documentHash: text('document_hash'),
    pixKeyEncrypted: text('pix_key_encrypted'),
    socialLinks: jsonb('social_links').$type<SocialLinksJson>().notNull().default({}),
    isFoundingComposer: boolean('is_founding_composer').notNull().default(false),
    ecadAffiliated: boolean('ecad_affiliated').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('profiles_artist_slug_uq').on(table.artistSlug)],
);

/** 2. Estabelecimentos assinantes do Spotkê. */
export const bars = pgTable(
  'bars',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    city: text('city'),
    state: text('state'),
    subscriptionStatus: subscriptionStatusEnum('subscription_status').notNull().default('trial'),
    asaasCustomerId: text('asaas_customer_id'),
    asaasSubscriptionId: text('asaas_subscription_id'),
    moderationMode: boolean('moderation_mode').notNull().default(false),
    maxActiveRequestsPerGuest: integer('max_active_requests_per_guest').notNull().default(2),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('bars_slug_uq').on(table.slug),
    index('bars_owner_id_idx').on(table.ownerId),
    check('bars_max_requests_check', sql`${table.maxActiveRequestsPerGuest} >= 1`),
  ],
);

/** 3. Dispositivos (TV Box / Mini PC) pareados com um bar. */
export const barDevices = pgTable(
  'bar_devices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    barId: uuid('bar_id')
      .notNull()
      .references(() => bars.id, { onDelete: 'cascade' }),
    pairingCode: text('pairing_code'),
    deviceTokenHash: text('device_token_hash').notNull(),
    name: text('name').notNull(),
    appVersion: text('app_version'),
    lastHeartbeatAt: timestamp('last_heartbeat_at', { withTimezone: true }),
    cachedTracksCount: integer('cached_tracks_count').notNull().default(0),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('bar_devices_token_hash_uq').on(table.deviceTokenHash),
    index('bar_devices_bar_id_idx').on(table.barId),
    index('bar_devices_pairing_code_idx').on(table.pairingCode),
  ],
);

/** 4. Banners promocionais exibidos na TV entre músicas. */
export const barPromotions = pgTable(
  'bar_promotions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    barId: uuid('bar_id')
      .notNull()
      .references(() => bars.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    imageKey: text('image_key').notNull(),
    displaySeconds: integer('display_seconds').notNull().default(10),
    scheduleRule: jsonb('schedule_rule').$type<Record<string, unknown>>().notNull().default({}),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('bar_promotions_bar_active_idx').on(table.barId, table.isActive),
    check('bar_promotions_display_seconds_check', sql`${table.displaySeconds} > 0`),
  ],
);

/** 5. Catálogo de músicas (stems, loudness normalizado e letra sincronizada). */
export const tracks = pgTable(
  'tracks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    title: text('title').notNull(),
    artistDisplay: text('artist_display').notNull(),
    genre: text('genre').notNull(),
    isOriginal: boolean('is_original').notNull().default(true),
    musicalKey: text('musical_key'),
    durationMs: integer('duration_ms'),
    lufsIntegrated: real('lufs_integrated'),
    truePeakDbtp: real('true_peak_dbtp'),
    status: trackStatusEnum('status').notNull().default('draft'),
    rawAudioKey: text('raw_audio_key'),
    instrumentalKey: text('instrumental_key'),
    vocalsKey: text('vocals_key'),
    lyricsKey: text('lyrics_key'),
    coverKey: text('cover_key'),
    verticalVideoKey: text('vertical_video_key'),
    originUploadedBy: text('origin_uploaded_by'),
    originRightsSource: trackRightsSourceEnum('origin_rights_source'),
    originAuthorizedAt: timestamp('origin_authorized_at', { withTimezone: true }),
    originNotes: text('origin_notes'),
    catalogVersion: integer('catalog_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('tracks_owner_id_idx').on(table.ownerId),
    index('tracks_status_catalog_idx').on(table.status, table.catalogVersion),
  ],
);

/** 6. Divisão de direitos entre coautores em basis points (SUM = 10000). */
export const trackSplits = pgTable(
  'track_splits',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    trackId: uuid('track_id')
      .notNull()
      .references(() => tracks.id, { onDelete: 'cascade' }),
    recipientProfileId: uuid('recipient_profile_id').references(() => profiles.id, {
      onDelete: 'restrict',
    }),
    invitedEmail: text('invited_email'),
    shareBps: integer('share_bps').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('track_splits_track_id_idx').on(table.trackId),
    index('track_splits_recipient_idx').on(table.recipientProfileId),
    check('track_splits_share_bps_check', sql`${table.shareBps} > 0 AND ${table.shareBps} <= 10000`),
  ],
);

/** 7. Registro jurídico imutável (append-only) de contratos assinados por faixa. */
export const trackContracts = pgTable(
  'track_contracts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    trackId: uuid('track_id')
      .notNull()
      .references(() => tracks.id, { onDelete: 'restrict' }),
    signerProfileId: uuid('signer_profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    contractVersion: text('contract_version').notNull(),
    contractSha256: text('contract_sha256').notNull(),
    ecadAssociationDeclared: boolean('ecad_association_declared').notNull(),
    oneStopConfirmed: boolean('one_stop_confirmed').notNull(),
    signedIp: text('signed_ip').notNull(),
    signedAt: timestamp('signed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('track_contracts_track_id_idx').on(table.trackId)],
);

/** 8. Fila e histórico de processamento no Worker Python GPU. */
export const audioJobs = pgTable(
  'audio_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    trackId: uuid('track_id')
      .notNull()
      .references(() => tracks.id, { onDelete: 'cascade' }),
    jobType: audioJobTypeEnum('job_type').notNull(),
    status: audioJobStatusEnum('status').notNull().default('queued'),
    fingerprintProvider: fingerprintProviderEnum('fingerprint_provider'),
    fingerprintMatch: jsonb('fingerprint_match').$type<Record<string, unknown>>(),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('audio_jobs_track_created_idx').on(table.trackId, table.createdAt)],
);

/** 9. Fila do karaokê em cada bar. */
export const queueItems = pgTable(
  'queue_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    barId: uuid('bar_id')
      .notNull()
      .references(() => bars.id, { onDelete: 'cascade' }),
    trackId: uuid('track_id')
      .notNull()
      .references(() => tracks.id, { onDelete: 'restrict' }),
    guestSessionId: text('guest_session_id').notNull(),
    singerName: text('singer_name').notNull(),
    tableLabel: text('table_label'),
    pitchSemitones: integer('pitch_semitones').notNull().default(0),
    status: queueItemStatusEnum('status').notNull().default('queued'),
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('queue_items_bar_status_pos_idx').on(table.barId, table.status, table.position),
    check(
      'queue_items_pitch_check',
      sql`${table.pitchSemitones} >= -4 AND ${table.pitchSemitones} <= 4`,
    ),
  ],
);

/**
 * 10. Execuções reportadas pelo Player do Bar (via Outbox offline).
 * Preparada para particionamento mensal por `started_at` via DDL complementar.
 */
export const playEvents = pgTable(
  'play_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    clientEventId: uuid('client_event_id').notNull(),
    barId: uuid('bar_id')
      .notNull()
      .references(() => bars.id, { onDelete: 'restrict' }),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => barDevices.id, { onDelete: 'restrict' }),
    trackId: uuid('track_id')
      .notNull()
      .references(() => tracks.id, { onDelete: 'restrict' }),
    queueItemId: uuid('queue_item_id').references(() => queueItems.id, {
      onDelete: 'set null',
    }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }).notNull(),
    playedMs: integer('played_ms').notNull(),
    isValidForRoyalty: boolean('is_valid_for_royalty').notNull().default(false),
    invalidationReason: text('invalidation_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('play_events_client_event_started_uq').on(table.clientEventId, table.startedAt),
    index('play_events_bar_track_started_idx').on(table.barId, table.trackId, table.startedAt),
    check('play_events_played_ms_check', sql`${table.playedMs} >= 0`),
  ],
);

/**
 * 11. Cliques de descoberta de compositores após músicas autorais na mesa.
 * Preparada para particionamento mensal por `created_at` via DDL complementar.
 */
export const composerEngagementEvents = pgTable(
  'composer_engagement_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    barId: uuid('bar_id')
      .notNull()
      .references(() => bars.id, { onDelete: 'cascade' }),
    trackId: uuid('track_id')
      .notNull()
      .references(() => tracks.id, { onDelete: 'cascade' }),
    targetPlatform: engagementPlatformEnum('target_platform').notNull(),
    guestSessionId: text('guest_session_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('composer_engagement_track_created_idx').on(table.trackId, table.createdAt)],
);

/** 12. Ciclos mensais globais de fechamento de royalties. */
export const royaltyCycles = pgTable(
  'royalty_cycles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    competenceMonth: text('competence_month').notNull(),
    status: royaltyCycleStatusEnum('status').notNull().default('open'),
    defaultPoolRateBps: integer('default_pool_rate_bps').notNull().default(3500),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('royalty_cycles_competence_month_uq').on(table.competenceMonth),
    check(
      'royalty_cycles_pool_rate_check',
      sql`${table.defaultPoolRateBps} >= 3000 AND ${table.defaultPoolRateBps} <= 4000`,
    ),
  ],
);

/** 13. Apuração isolada do pool de receita de cada bar no mês. */
export const royaltyBarPools = pgTable(
  'royalty_bar_pools',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    cycleId: uuid('cycle_id')
      .notNull()
      .references(() => royaltyCycles.id, { onDelete: 'restrict' }),
    barId: uuid('bar_id')
      .notNull()
      .references(() => bars.id, { onDelete: 'restrict' }),
    netRevenueCents: bigint('net_revenue_cents', { mode: 'bigint' }).notNull(),
    poolRateBps: integer('pool_rate_bps').notNull(),
    poolTotalCents: bigint('pool_total_cents', { mode: 'bigint' }).notNull(),
    validPlaysCount: integer('valid_plays_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('royalty_bar_pools_cycle_bar_uq').on(table.cycleId, table.barId),
    check('royalty_bar_pools_nonnegative_check', sql`${table.netRevenueCents} >= 0 AND ${table.poolTotalCents} >= 0`),
  ],
);

/** 14. Solicitações de saque via Pix dos compositores. */
export const payoutRequests = pgTable(
  'payout_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    amountCents: bigint('amount_cents', { mode: 'bigint' }).notNull(),
    status: payoutStatusEnum('status').notNull().default('requested'),
    asaasTransferId: text('asaas_transfer_id'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
  },
  (table) => [
    index('payout_requests_profile_status_idx').on(table.profileId, table.status),
    check('payout_requests_amount_positive_check', sql`${table.amountCents} > 0`),
  ],
);

/** 15. Extrato financeiro imutável (append-only) dos compositores. */
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'restrict' }),
    entryType: ledgerEntryTypeEnum('entry_type').notNull(),
    amountCents: bigint('amount_cents', { mode: 'bigint' }).notNull(),
    royaltyBarPoolId: uuid('royalty_bar_pool_id').references(() => royaltyBarPools.id, {
      onDelete: 'restrict',
    }),
    payoutRequestId: uuid('payout_request_id').references(() => payoutRequests.id, {
      onDelete: 'restrict',
    }),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('ledger_entries_profile_available_idx').on(table.profileId, table.availableAt),
    check('ledger_entries_nonzero_amount_check', sql`${table.amountCents} <> 0`),
  ],
);

/** 16. Tombstones de faixas removidas para propagação em pacotes delta .spotke. */
export const trackTombstones = pgTable('track_tombstones', {
  trackId: uuid('track_id').primaryKey(),
  trackVersion: integer('track_version').notNull().default(1),
  reason: text('reason'),
  removedAt: timestamp('removed_at', { withTimezone: true }).notNull().defaultNow(),
});

export interface CatalogExportTrackSummaryJson {
  trackId: string;
  trackVersion: number;
  title: string;
}

/** 17. Histórico de pacotes .spotke exportados (viabiliza delta e auditoria por bar). */
export const catalogExports = pgTable(
  'catalog_exports',
  {
    id: uuid('id').primaryKey(),
    targetBarId: uuid('target_bar_id').references(() => bars.id, { onDelete: 'set null' }),
    catalogVersion: integer('catalog_version').notNull(),
    mode: packageExportModeEnum('mode').notNull().default('full'),
    createdBy: text('created_by').notNull(),
    includedTracks: jsonb('included_tracks').$type<CatalogExportTrackSummaryJson[]>().notNull().default([]),
    tombstoneTrackIds: jsonb('tombstone_track_ids').$type<string[]>().notNull().default([]),
    trackCount: integer('track_count').notNull().default(0),
    tombstoneCount: integer('tombstone_count').notNull().default(0),
    fileSizeBytes: bigint('file_size_bytes', { mode: 'bigint' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('catalog_exports_bar_version_idx').on(table.targetBarId, table.catalogVersion),
    check('catalog_exports_size_nonnegative_check', sql`${table.fileSizeBytes} >= 0`),
  ],
);
