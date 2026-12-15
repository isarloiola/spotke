import { z } from 'zod';
import {
  PACKAGE_EXPORT_MODES,
  SPOTKE_PACKAGE_FORMAT_VERSION,
  TRACK_RIGHTS_SOURCES,
} from '../constants.js';

export const trackOriginSchema = z.object({
  uploadedBy: z.string().trim().min(2, 'Informe quem enviou a música').max(120),
  rightsSource: z.enum(TRACK_RIGHTS_SOURCES, {
    errorMap: () => ({
      message: 'Origem deve ser artist_owner (artista dono da obra) ou bar_repertoire (repertório do bar)',
    }),
  }),
  authorizedAt: z.string().datetime({ message: 'Data de autorização inválida' }),
  notes: z.string().trim().max(500).optional(),
});

export const packageFileDigestSchema = z.object({
  path: z.string().trim().min(1).max(300),
  sha256: z.string().regex(/^[a-f0-9]{64}$/, 'SHA-256 deve ter 64 dígitos hexadecimais'),
  sizeBytes: z.number().int().nonnegative(),
});

export const packageTrackSocialLinksSchema = z.object({
  instagram: z.string().trim().max(255).optional(),
  spotify: z.string().trim().max(255).optional(),
  tiktok: z.string().trim().max(255).optional(),
  youtube: z.string().trim().max(255).optional(),
});

export const spotkePackageActiveTrackSchema = z.object({
  trackId: z.string().uuid(),
  removed: z.literal(false).default(false),
  title: z.string().trim().min(1).max(160),
  artistDisplay: z.string().trim().min(1).max(160),
  composerHandle: z.string().trim().max(120).default(''),
  genre: z.string().trim().min(1).max(64),
  musicalKey: z.string().trim().min(1).max(40).default('Original'),
  durationMs: z.number().int().positive(),
  trackVersion: z.number().int().min(1),
  isOriginal: z.boolean().default(true),
  lufsIntegrated: z.number().default(-14),
  language: z.string().trim().min(2).max(16).default('pt-BR'),
  origin: trackOriginSchema,
  socialLinks: packageTrackSocialLinksSchema.default({}),
  files: z.object({
    instrumental: packageFileDigestSchema,
    guideVocal: packageFileDigestSchema.optional(),
    lyrics: packageFileDigestSchema,
    cover: packageFileDigestSchema.optional(),
  }),
});

export const spotkePackageTombstoneSchema = z.object({
  trackId: z.string().uuid(),
  removed: z.literal(true),
  trackVersion: z.number().int().min(1),
  removedAt: z.string().datetime(),
  reason: z.string().trim().max(240).optional(),
});

export const spotkePackageTrackEntrySchema = z.union([
  spotkePackageTombstoneSchema,
  spotkePackageActiveTrackSchema,
]);

export const packageLicenseNoticeSchema = z.object({
  expiresAt: z.string().datetime().optional(),
  barName: z.string().trim().max(120).optional(),
  message: z.string().trim().max(240).optional(),
});

export function isUnsafePackagePath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').trim();
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    return true;
  }
  const parts = normalized.split('/');
  return parts.some((p) => p === '' || p === '.' || p === '..');
}

export const spotkePackageManifestSchema = z
  .object({
    formatVersion: z.literal(SPOTKE_PACKAGE_FORMAT_VERSION),
    packageId: z.string().uuid(),
    createdAt: z.string().datetime(),
    createdBy: z.string().trim().min(1).max(120),
    catalogVersion: z.number().int().min(1),
    mode: z.enum(PACKAGE_EXPORT_MODES).default('full'),
    targetBarId: z.string().trim().min(1).max(120).nullable().optional(),
    targetBarName: z.string().trim().max(120).nullable().optional(),
    licenseNotice: packageLicenseNoticeSchema.nullable().optional(),
    tracks: z.array(spotkePackageTrackEntrySchema),
  })
  .superRefine((manifest, ctx) => {
    const seenTrackIds = new Set<string>();

    for (let i = 0; i < manifest.tracks.length; i++) {
      const entry = manifest.tracks[i];
      if (!entry) continue;

      if (seenTrackIds.has(entry.trackId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `trackId duplicado no manifest.json: ${entry.trackId}`,
          path: ['tracks', i, 'trackId'],
        });
      }
      seenTrackIds.add(entry.trackId);

      if (entry.removed) continue;

      const expectedPrefix = `tracks/${entry.trackId}/`;
      const checks: Array<[keyof typeof entry.files, string, typeof entry.files.instrumental | undefined]> = [
        ['instrumental', `${expectedPrefix}instrumental.m4a`, entry.files.instrumental],
        ['guideVocal', `${expectedPrefix}guide-vocal.m4a`, entry.files.guideVocal],
        ['lyrics', `${expectedPrefix}lyrics.json`, entry.files.lyrics],
        ['cover', `${expectedPrefix}cover.jpg`, entry.files.cover],
      ];

      for (const [field, expectedPath, digest] of checks) {
        if (!digest) continue;
        if (isUnsafePackagePath(digest.path) || digest.path !== expectedPath) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Caminho inválido em files.${String(field)}: esperado "${expectedPath}"`,
            path: ['tracks', i, 'files', field, 'path'],
          });
        }
      }
    }
  });

export type TrackOrigin = z.infer<typeof trackOriginSchema>;
export type PackageFileDigest = z.infer<typeof packageFileDigestSchema>;
export type PackageTrackSocialLinks = z.infer<typeof packageTrackSocialLinksSchema>;
export type SpotkePackageActiveTrack = z.infer<typeof spotkePackageActiveTrackSchema>;
export type SpotkePackageTombstone = z.infer<typeof spotkePackageTombstoneSchema>;
export type SpotkePackageTrackEntry = z.infer<typeof spotkePackageTrackEntrySchema>;
export type PackageLicenseNotice = z.infer<typeof packageLicenseNoticeSchema>;
export type SpotkePackageManifest = z.infer<typeof spotkePackageManifestSchema>;
