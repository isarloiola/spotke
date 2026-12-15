import { z } from 'zod';
import {
  AUDIO_JOB_STATUSES,
  AUDIO_JOB_TYPES,
  BPS_SCALE,
  ENGAGEMENT_PLATFORMS,
  FINGERPRINT_PROVIDERS,
  PITCH_MAX_SEMITONES,
  PITCH_MIN_SEMITONES,
} from '../constants.js';
import { lyricsDocumentSchema } from './lyrics.js';
import { trackOriginSchema } from '../package/manifest.js';

export const createTrackInputSchema = z.object({
  title: z.string().trim().min(1, 'Título obrigatório').max(160),
  artistDisplay: z.string().trim().min(1, 'Nome do artista obrigatório').max(160),
  genre: z.string().trim().min(2, 'Gênero obrigatório').max(64),
  isOriginal: z.boolean().default(true),
  rawLyricsText: z.string().trim().min(10, 'Letra muito curta').max(30_000),
  uploadFilename: z.string().trim().min(1).max(255),
  uploadContentType: z.enum([
    'audio/wav',
    'audio/x-wav',
    'audio/flac',
    'audio/mpeg',
    'audio/mp4',
    'audio/aac',
    'audio/ogg',
  ]),
  uploadSizeBytes: z
    .number()
    .int()
    .positive()
    .max(150 * 1024 * 1024, 'Arquivo excede o limite de 150 MB'),
  hasSeparateInstrumental: z.boolean().default(false),
  providedInstrumentalFilename: z.string().trim().min(1).max(255).optional(),
  providedInstrumentalContentType: z
    .enum([
      'audio/wav',
      'audio/x-wav',
      'audio/flac',
      'audio/mpeg',
      'audio/mp4',
      'audio/aac',
      'audio/ogg',
    ])
    .optional(),
  defaultPitchSemitones: z
    .number()
    .int()
    .min(PITCH_MIN_SEMITONES)
    .max(PITCH_MAX_SEMITONES)
    .default(0),
  musicalKey: z.string().trim().max(24).optional(),
  origin: trackOriginSchema.optional(),
});

export const trackSplitInputSchema = z
  .object({
    recipientProfileId: z.string().uuid().optional(),
    invitedEmail: z.string().trim().email('E-mail inválido').optional(),
    shareBps: z
      .number()
      .int()
      .min(1, 'Participação mínima de 1 bps (0,01%)')
      .max(BPS_SCALE, 'Participação máxima de 10.000 bps (100%)'),
  })
  .refine((s) => Boolean(s.recipientProfileId || s.invitedEmail), {
    message: 'Informe recipientProfileId ou invitedEmail para o coautor',
  });

export const publishTrackInputSchema = z
  .object({
    contractVersion: z.string().trim().min(1).max(32),
    contractSha256: z.string().regex(/^[a-f0-9]{64}$/i, 'SHA-256 inválido'),
    ecadAssociationDeclared: z.boolean(),
    oneStopConfirmed: z.literal(true, {
      errorMap: () => ({
        message: 'É obrigatório confirmar titularidade/autorização da obra e do fonograma',
      }),
    }),
    splits: z.array(trackSplitInputSchema).min(1, 'Informe ao menos 1 titular nos splits'),
    origin: trackOriginSchema.optional(),
  })
  .superRefine((data, ctx) => {
    const totalBps = data.splits.reduce((acc, s) => acc + s.shareBps, 0);
    if (totalBps !== BPS_SCALE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `A soma dos splits deve ser exatamente ${BPS_SCALE} bps (atual: ${totalBps})`,
        path: ['splits'],
      });
    }

    const seenRecipients = new Set<string>();
    for (let i = 0; i < data.splits.length; i++) {
      const split = data.splits[i];
      if (!split) continue;
      const key = split.recipientProfileId
        ? `id:${split.recipientProfileId}`
        : `email:${split.invitedEmail?.toLowerCase()}`;
      if (seenRecipients.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Coautor duplicado nos splits',
          path: ['splits', i],
        });
      }
      seenRecipients.add(key);
    }
  });

export const updateLyricsInputSchema = z.object({
  lyrics: lyricsDocumentSchema,
  defaultPitchSemitones: z
    .number()
    .int()
    .min(PITCH_MIN_SEMITONES)
    .max(PITCH_MAX_SEMITONES)
    .optional(),
  musicalKey: z.string().trim().max(24).optional(),
  origin: trackOriginSchema.optional(),
});

export const authRegisterInputSchema = z.object({
  name: z.string().trim().min(2, 'Informe seu nome com ao menos 2 caracteres').max(60),
  email: z.string().trim().email('E-mail inválido').max(120),
  password: z.string().min(6, 'A senha deve ter ao menos 6 caracteres').max(72),
});

export const authLoginInputSchema = z.object({
  email: z.string().trim().email('E-mail inválido').max(120),
  password: z.string().min(1, 'Informe sua senha').max(72),
});

export const requestPayoutInputSchema = z.object({
  amountCents: z
    .number()
    .int()
    .positive('Valor de saque deve ser positivo')
    .max(100_000_000),
});

export const pairConfirmInputSchema = z.object({
  pairingCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{6}$/, 'Código de pareamento deve ter 6 caracteres alfanuméricos'),
  deviceName: z.string().trim().min(1).max(80).default('TV Principal'),
});

export const playerHeartbeatInputSchema = z.object({
  appVersion: z.string().trim().min(1).max(32),
  cachedTracksCount: z.number().int().nonnegative(),
  freeStorageMb: z.number().int().nonnegative().optional(),
  isOfflineQueueActive: z.boolean().default(false),
});

export const playEventInputSchema = z
  .object({
    clientEventId: z.string().uuid(),
    trackId: z.string().uuid(),
    queueItemId: z.string().uuid().nullable().optional(),
    startedAt: z.string().datetime(),
    endedAt: z.string().datetime(),
    playedMs: z.number().int().nonnegative(),
  })
  .refine((ev) => Date.parse(ev.endedAt) >= Date.parse(ev.startedAt), {
    message: 'endedAt deve ser maior ou igual a startedAt',
    path: ['endedAt'],
  });

export const playEventsBatchInputSchema = z.object({
  events: z.array(playEventInputSchema).min(1).max(200),
});

export const catalogSearchQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  genre: z.string().trim().max(64).optional(),
  onlyOriginals: z.coerce.boolean().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(20),
  offset: z.coerce.number().int().min(0).max(5000).default(0),
});

export const enqueueTrackInputSchema = z.object({
  trackId: z.string().uuid(),
  singerName: z.string().trim().min(1, 'Informe seu nome ou apelido').max(40),
  tableLabel: z.string().trim().max(24).optional(),
  pitchSemitones: z.number().int().min(PITCH_MIN_SEMITONES).max(PITCH_MAX_SEMITONES).default(0),
});

export const applauseInputSchema = z.object({
  queueItemId: z.string().uuid().optional(),
  count: z.number().int().min(1).max(20).default(1),
});

export const engagementClickInputSchema = z.object({
  barId: z.string().uuid(),
  trackId: z.string().uuid(),
  targetPlatform: z.enum(ENGAGEMENT_PLATFORMS),
});

export const audioPipelineWebhookSchema = z.object({
  jobId: z.string().uuid(),
  trackId: z.string().uuid(),
  jobType: z.enum(AUDIO_JOB_TYPES),
  status: z.enum(AUDIO_JOB_STATUSES),
  blockedCopyright: z.boolean().default(false),
  fingerprintProvider: z.enum(FINGERPRINT_PROVIDERS).optional(),
  fingerprintMatch: z.record(z.unknown()).optional(),
  durationMs: z.number().int().positive().optional(),
  lufsIntegrated: z.number().optional(),
  truePeakDbtp: z.number().optional(),
  instrumentalKey: z.string().min(1).optional(),
  vocalsKey: z.string().min(1).optional(),
  lyricsKey: z.string().min(1).optional(),
  verticalVideoKey: z.string().min(1).optional(),
  detectedMusicalKey: z.string().max(40).optional(),
  detectedBpm: z.number().int().positive().optional(),
  waveformPeaks: z.array(z.number()).optional(),
  hasRealAudio: z.boolean().optional(),
  errorMessage: z.string().max(2000).optional(),
});

export type CreateTrackInput = z.input<typeof createTrackInputSchema>;
export type TrackSplitInput = z.infer<typeof trackSplitInputSchema>;
export type PublishTrackInput = z.infer<typeof publishTrackInputSchema>;
export type UpdateLyricsInput = z.infer<typeof updateLyricsInputSchema>;
export type RequestPayoutInput = z.infer<typeof requestPayoutInputSchema>;
export type PairConfirmInput = z.infer<typeof pairConfirmInputSchema>;
export type PlayerHeartbeatInput = z.infer<typeof playerHeartbeatInputSchema>;
export type PlayEventInput = z.infer<typeof playEventInputSchema>;
export type PlayEventsBatchInput = z.infer<typeof playEventsBatchInputSchema>;
export type CatalogSearchQuery = z.infer<typeof catalogSearchQuerySchema>;
export type EnqueueTrackInput = z.infer<typeof enqueueTrackInputSchema>;
export type ApplauseInput = z.infer<typeof applauseInputSchema>;
export type EngagementClickInput = z.infer<typeof engagementClickInputSchema>;
export type AudioPipelineWebhookPayload = z.infer<typeof audioPipelineWebhookSchema>;
export type AuthRegisterInput = z.infer<typeof authRegisterInputSchema>;
export type AuthLoginInput = z.infer<typeof authLoginInputSchema>;
