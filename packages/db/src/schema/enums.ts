import { pgEnum } from 'drizzle-orm/pg-core';
import {
  AUDIO_JOB_STATUSES,
  AUDIO_JOB_TYPES,
  ENGAGEMENT_PLATFORMS,
  FINGERPRINT_PROVIDERS,
  LEDGER_ENTRY_TYPES,
  PACKAGE_EXPORT_MODES,
  PAYOUT_STATUSES,
  QUEUE_ITEM_STATUSES,
  ROYALTY_CYCLE_STATUSES,
  SUBSCRIPTION_STATUSES,
  TRACK_RIGHTS_SOURCES,
  TRACK_STATUSES,
  USER_ROLES,
} from '@spotke/shared';

export const userRoleEnum = pgEnum('user_role', USER_ROLES);
export const subscriptionStatusEnum = pgEnum('subscription_status', SUBSCRIPTION_STATUSES);
export const trackStatusEnum = pgEnum('track_status', TRACK_STATUSES);
export const trackRightsSourceEnum = pgEnum('track_rights_source', TRACK_RIGHTS_SOURCES);
export const packageExportModeEnum = pgEnum('package_export_mode', PACKAGE_EXPORT_MODES);
export const audioJobTypeEnum = pgEnum('audio_job_type', AUDIO_JOB_TYPES);
export const audioJobStatusEnum = pgEnum('audio_job_status', AUDIO_JOB_STATUSES);
export const queueItemStatusEnum = pgEnum('queue_item_status', QUEUE_ITEM_STATUSES);
export const engagementPlatformEnum = pgEnum('engagement_platform', ENGAGEMENT_PLATFORMS);
export const royaltyCycleStatusEnum = pgEnum('royalty_cycle_status', ROYALTY_CYCLE_STATUSES);
export const ledgerEntryTypeEnum = pgEnum('ledger_entry_type', LEDGER_ENTRY_TYPES);
export const payoutStatusEnum = pgEnum('payout_status', PAYOUT_STATUSES);
export const fingerprintProviderEnum = pgEnum('fingerprint_provider', FINGERPRINT_PROVIDERS);
