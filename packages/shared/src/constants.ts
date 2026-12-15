/** Escala de basis points: 10.000 bps = 100,00%. */
export const BPS_SCALE = 10_000;

/** Percentual padrão do pool de receita de cada bar destinado a royalties (35%). */
export const DEFAULT_POOL_RATE_BPS = 3_500;
export const MIN_POOL_RATE_BPS = 3_000;
export const MAX_POOL_RATE_BPS = 4_000;

/** Regras antifraude e elegibilidade de execução válida para royalties. */
export const ROYALTY_MIN_PLAY_MS = 60_000;
export const ROYALTY_MIN_DURATION_RATIO = 0.5;
export const ROYALTY_DAILY_TRACK_BAR_CAP = 3;

/** Carência antifraude para liberação de saldo (45 a 60 dias). */
export const DEFAULT_ROYALTY_HOLD_DAYS = 45;
export const MIN_ROYALTY_HOLD_DAYS = 45;
export const MAX_ROYALTY_HOLD_DAYS = 60;

/** Valor mínimo padrão de solicitação de saque via Pix (R$ 50,00). */
export const DEFAULT_MIN_PAYOUT_CENTS = 5_000n;

/** Padrão obrigatório de loudness e true peak para faixas normalizadas. */
export const TARGET_LOUDNESS_LUFS = -14;
export const TARGET_TRUE_PEAK_DBTP = -1.0;

/** Limites de ajuste de tom (pitch shifting) no Player do Bar. */
export const PITCH_MIN_SEMITONES = -4;
export const PITCH_MAX_SEMITONES = 4;

/** Limite padrão de pedidos ativos simultâneos na fila por sessão de mesa. */
export const DEFAULT_MAX_ACTIVE_REQUESTS_PER_GUEST = 2;

export const USER_ROLES = ['composer', 'bar_owner', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const SUBSCRIPTION_STATUSES = ['trial', 'active', 'past_due', 'canceled'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const TRACK_STATUSES = [
  'draft',
  'processing',
  'blocked_copyright',
  'ready_for_review',
  'published',
  'archived',
] as const;
export type TrackStatus = (typeof TRACK_STATUSES)[number];

export const AUDIO_JOB_TYPES = ['stem_and_align', 'vertical_video'] as const;
export type AudioJobType = (typeof AUDIO_JOB_TYPES)[number];

export const AUDIO_JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const;
export type AudioJobStatus = (typeof AUDIO_JOB_STATUSES)[number];

export const QUEUE_ITEM_STATUSES = [
  'pending_approval',
  'queued',
  'playing',
  'completed',
  'skipped',
  'canceled',
] as const;
export type QueueItemStatus = (typeof QUEUE_ITEM_STATUSES)[number];

export const ENGAGEMENT_PLATFORMS = ['instagram', 'spotify', 'tiktok'] as const;
export type EngagementPlatform = (typeof ENGAGEMENT_PLATFORMS)[number];

export const ROYALTY_CYCLE_STATUSES = ['open', 'calculating', 'closed'] as const;
export type RoyaltyCycleStatus = (typeof ROYALTY_CYCLE_STATUSES)[number];

export const LEDGER_ENTRY_TYPES = ['royalty_credit', 'adjustment', 'payout_debit'] as const;
export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPES)[number];

export const PAYOUT_STATUSES = ['requested', 'processing', 'paid', 'failed'] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export const FINGERPRINT_PROVIDERS = ['acrcloud', 'audd'] as const;
export type FingerprintProvider = (typeof FINGERPRINT_PROVIDERS)[number];

/** Fontes de origem/autorização válidas para exportação no pacote .spotke. */
export const TRACK_RIGHTS_SOURCES = ['artist_owner', 'bar_repertoire'] as const;
export type TrackRightsSource = (typeof TRACK_RIGHTS_SOURCES)[number];

/** Modos suportados na geração de pacotes .spotke. */
export const PACKAGE_EXPORT_MODES = ['full', 'delta', 'backup'] as const;
export type PackageExportMode = (typeof PACKAGE_EXPORT_MODES)[number];

/** Versão atual do manifesto do formato .spotke. */
export const SPOTKE_PACKAGE_FORMAT_VERSION = 1 as const;
