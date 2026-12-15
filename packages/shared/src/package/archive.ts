import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { SPOTKE_PACKAGE_FORMAT_VERSION, type PackageExportMode } from '../constants.js';

/** Limite máximo de arquivos internos para evitar ZIP bomb / exaustão de memória em TV Boxes. */
export const SPOTKE_MAX_ZIP_ENTRIES = 5_000;
/** Limite máximo de tamanho descomprimido total permitido por pacote `.spotke` (2 GiB). */
export const SPOTKE_MAX_UNCOMPRESSED_BYTES = 2 * 1024 * 1024 * 1024;
import { lyricsDocumentSchema, type LyricsDocument } from '../schemas/lyrics.js';
import {
  isUnsafePackagePath,
  spotkePackageManifestSchema,
  type PackageLicenseNotice,
  type PackageTrackSocialLinks,
  type SpotkePackageActiveTrack,
  type SpotkePackageManifest,
  type SpotkePackageTombstone,
  type TrackOrigin,
} from './manifest.js';
import { sha256Hex } from './sha256.js';
import { generateUuidV4 } from './uuid.js';

export type SpotkePackageErrorCode =
  | 'INVALID_ZIP'
  | 'MISSING_MANIFEST'
  | 'INVALID_MANIFEST'
  | 'UNSUPPORTED_FORMAT_VERSION'
  | 'MISSING_FILE'
  | 'CHECKSUM_MISMATCH'
  | 'INVALID_LYRICS'
  | 'PATH_TRAVERSAL'
  | 'EMPTY_PACKAGE';

export class SpotkePackageError extends Error {
  constructor(
    public readonly code: SpotkePackageErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SpotkePackageError';
  }
}

export interface CreateSpotkePackageTrackInput {
  trackId: string;
  title: string;
  artistDisplay: string;
  composerHandle?: string;
  genre: string;
  musicalKey?: string;
  durationMs: number;
  trackVersion: number;
  isOriginal?: boolean;
  lufsIntegrated?: number;
  language?: string;
  origin: TrackOrigin;
  socialLinks?: PackageTrackSocialLinks;
  lyrics: LyricsDocument;
  instrumentalBytes: Uint8Array;
  guideVocalBytes?: Uint8Array | null;
  coverBytes?: Uint8Array | null;
}

export interface CreateSpotkePackageInput {
  packageId?: string;
  createdAt?: string;
  createdBy: string;
  catalogVersion: number;
  mode?: PackageExportMode;
  targetBarId?: string | null;
  targetBarName?: string | null;
  licenseNotice?: PackageLicenseNotice | null;
  tracks: CreateSpotkePackageTrackInput[];
  tombstones?: Array<{
    trackId: string;
    trackVersion: number;
    removedAt?: string;
    reason?: string;
  }>;
}

export interface CreatedSpotkePackage {
  bytes: Uint8Array;
  manifest: SpotkePackageManifest;
  sizeBytes: number;
}

export interface ValidatedTrackFiles {
  instrumental: Uint8Array;
  guideVocal?: Uint8Array;
  cover?: Uint8Array;
  lyrics: LyricsDocument;
  lyricsBytes: Uint8Array;
}

export interface ValidatedSpotkePackage {
  manifest: SpotkePackageManifest;
  filesByTrackId: Map<string, ValidatedTrackFiles>;
}

/**
 * Gera um pacote `.spotke` (ZIP com `manifest.json`, stems `.m4a`, `lyrics.json` e `cover.jpg` opcional).
 * Áudios `.m4a` e imagens `.jpg` são empacotados sem recompressão (level 0); JSONs usam deflate level 6.
 */
export async function createSpotkePackage(
  input: CreateSpotkePackageInput,
): Promise<CreatedSpotkePackage> {
  const tombstones = input.tombstones ?? [];
  if (input.tracks.length === 0 && tombstones.length === 0) {
    throw new SpotkePackageError(
      'EMPTY_PACKAGE',
      'Não há nenhuma faixa nem remoção para incluir no pacote .spotke.',
    );
  }

  const zipEntries: Zippable = {};
  const manifestTracks: Array<SpotkePackageActiveTrack | SpotkePackageTombstone> = [];
  const createdAt = input.createdAt ?? new Date().toISOString();
  const packageId = input.packageId ?? generateUuidV4();

  for (const t of input.tracks) {
    if (!t.instrumentalBytes || t.instrumentalBytes.byteLength === 0) {
      throw new SpotkePackageError(
        'MISSING_FILE',
        `Faixa "${t.title}" (${t.trackId}) não possui arquivo instrumental.m4a válido.`,
      );
    }

    const parsedLyrics = lyricsDocumentSchema.safeParse(t.lyrics);
    if (!parsedLyrics.success) {
      throw new SpotkePackageError(
        'INVALID_LYRICS',
        `Letra sincronizada inválida na faixa "${t.title}": ${parsedLyrics.error.issues[0]?.message ?? 'erro de validação'}`,
      );
    }
    if (parsedLyrics.data.trackId !== t.trackId) {
      throw new SpotkePackageError(
        'INVALID_LYRICS',
        `O trackId dentro de lyrics.json da faixa "${t.title}" não confere com ${t.trackId}.`,
      );
    }

    const prefix = `tracks/${t.trackId}`;
    const instPath = `${prefix}/instrumental.m4a`;
    const lyricsPath = `${prefix}/lyrics.json`;
    const lyricsBytes = strToU8(JSON.stringify(parsedLyrics.data, null, 2));

    zipEntries[instPath] = [t.instrumentalBytes, { level: 0 }];
    zipEntries[lyricsPath] = [lyricsBytes, { level: 6 }];

    const [instSha, lyricsSha] = await Promise.all([
      sha256Hex(t.instrumentalBytes),
      sha256Hex(lyricsBytes),
    ]);

    const files: SpotkePackageActiveTrack['files'] = {
      instrumental: {
        path: instPath,
        sha256: instSha,
        sizeBytes: t.instrumentalBytes.byteLength,
      },
      lyrics: {
        path: lyricsPath,
        sha256: lyricsSha,
        sizeBytes: lyricsBytes.byteLength,
      },
    };

    if (t.guideVocalBytes && t.guideVocalBytes.byteLength > 0) {
      const vocalPath = `${prefix}/guide-vocal.m4a`;
      zipEntries[vocalPath] = [t.guideVocalBytes, { level: 0 }];
      files.guideVocal = {
        path: vocalPath,
        sha256: await sha256Hex(t.guideVocalBytes),
        sizeBytes: t.guideVocalBytes.byteLength,
      };
    }

    if (t.coverBytes && t.coverBytes.byteLength > 0) {
      const coverPath = `${prefix}/cover.jpg`;
      zipEntries[coverPath] = [t.coverBytes, { level: 0 }];
      files.cover = {
        path: coverPath,
        sha256: await sha256Hex(t.coverBytes),
        sizeBytes: t.coverBytes.byteLength,
      };
    }

    manifestTracks.push({
      trackId: t.trackId,
      removed: false,
      title: t.title,
      artistDisplay: t.artistDisplay,
      composerHandle: t.composerHandle ?? '',
      genre: t.genre,
      musicalKey: t.musicalKey?.trim() || 'Original',
      durationMs: t.durationMs,
      trackVersion: t.trackVersion,
      isOriginal: t.isOriginal ?? true,
      lufsIntegrated: t.lufsIntegrated ?? -14,
      language: t.language?.trim() || parsedLyrics.data.language || 'pt-BR',
      origin: t.origin,
      socialLinks: t.socialLinks ?? {},
      files,
    });
  }

  for (const tomb of tombstones) {
    manifestTracks.push({
      trackId: tomb.trackId,
      removed: true,
      trackVersion: tomb.trackVersion,
      removedAt: tomb.removedAt ?? createdAt,
      reason: tomb.reason,
    });
  }

  const rawManifest: SpotkePackageManifest = {
    formatVersion: SPOTKE_PACKAGE_FORMAT_VERSION,
    packageId,
    createdAt,
    createdBy: input.createdBy,
    catalogVersion: input.catalogVersion,
    mode: input.mode ?? 'full',
    targetBarId: input.targetBarId ?? null,
    targetBarName: input.targetBarName ?? null,
    licenseNotice: input.licenseNotice ?? null,
    tracks: manifestTracks,
  };

  const manifestParsed = spotkePackageManifestSchema.safeParse(rawManifest);
  if (!manifestParsed.success) {
    throw new SpotkePackageError(
      'INVALID_MANIFEST',
      `Erro ao montar manifest.json do pacote: ${manifestParsed.error.issues[0]?.message ?? 'dados inválidos'}`,
    );
  }

  zipEntries['manifest.json'] = [strToU8(JSON.stringify(manifestParsed.data, null, 2)), { level: 6 }];
  const bytes = zipSync(zipEntries);

  return {
    bytes,
    manifest: manifestParsed.data,
    sizeBytes: bytes.byteLength,
  };
}

/**
 * Descompacta e valida integralmente um pacote `.spotke` em memória (ZIP, formatVersion,
 * schema do manifesto, ausência de path traversal e SHA-256 de todos os arquivos).
 * Lança `SpotkePackageError` em PT-BR antes que qualquer alteração de catálogo aconteça.
 */
export async function parseAndValidateSpotkePackage(
  archiveBytes: Uint8Array,
  limits?: { maxEntries?: number; maxUncompressedBytes?: number },
): Promise<ValidatedSpotkePackage> {
  if (!archiveBytes || archiveBytes.byteLength < 22) {
    throw new SpotkePackageError(
      'INVALID_ZIP',
      'Arquivo .spotke inválido ou vazio. Selecione um pacote gerado pelo Spotkê.',
    );
  }

  const maxEntries = limits?.maxEntries ?? SPOTKE_MAX_ZIP_ENTRIES;
  const maxUncompressedBytes = limits?.maxUncompressedBytes ?? SPOTKE_MAX_UNCOMPRESSED_BYTES;
  let totalEntries = 0;
  let totalUncompressed = 0;
  let preflightError: SpotkePackageError | null = null;

  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(archiveBytes, {
      filter(file) {
        if (isUnsafePackagePath(file.name)) {
          preflightError = new SpotkePackageError(
            'PATH_TRAVERSAL',
            `Caminho de arquivo não permitido dentro do pacote: "${file.name}".`,
          );
          return false;
        }
        totalEntries += 1;
        if (totalEntries > maxEntries) {
          preflightError = new SpotkePackageError(
            'INVALID_ZIP',
            `Pacote .spotke excede o limite máximo de ${maxEntries} entradas.`,
          );
          return false;
        }
        const declaredSize = typeof file.originalSize === 'number' ? file.originalSize : 0;
        totalUncompressed += Math.max(0, declaredSize);
        if (totalUncompressed > maxUncompressedBytes) {
          preflightError = new SpotkePackageError(
            'INVALID_ZIP',
            'Pacote .spotke excede o limite seguro de tamanho descomprimido.',
          );
          return false;
        }
        return true;
      },
    });
  } catch {
    throw new SpotkePackageError(
      'INVALID_ZIP',
      'Pacote .spotke corrompido ou formato ZIP inválido. Nenhuma faixa foi alterada.',
    );
  }

  if (preflightError) {
    throw preflightError;
  }

  for (const entryPath of Object.keys(unzipped)) {
    if (isUnsafePackagePath(entryPath)) {
      throw new SpotkePackageError(
        'PATH_TRAVERSAL',
        `Caminho de arquivo não permitido dentro do pacote: "${entryPath}".`,
      );
    }
  }

  const manifestBytes = unzipped['manifest.json'];
  if (!manifestBytes) {
    throw new SpotkePackageError(
      'MISSING_MANIFEST',
      'Pacote inválido: arquivo manifest.json não encontrado na raiz do .spotke.',
    );
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(strFromU8(manifestBytes));
  } catch {
    throw new SpotkePackageError(
      'INVALID_MANIFEST',
      'O manifest.json do pacote está corrompido (JSON inválido).',
    );
  }

  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
    throw new SpotkePackageError(
      'INVALID_MANIFEST',
      'Estrutura do manifest.json inválida.',
    );
  }

  const rawVersion = (rawJson as Record<string, unknown>).formatVersion;
  if (rawVersion !== SPOTKE_PACKAGE_FORMAT_VERSION) {
    throw new SpotkePackageError(
      'UNSUPPORTED_FORMAT_VERSION',
      `Versão de pacote incompatível (formatVersion=${String(rawVersion)}). Este player suporta apenas pacotes versão ${SPOTKE_PACKAGE_FORMAT_VERSION}.`,
    );
  }

  const parsedManifest = spotkePackageManifestSchema.safeParse(rawJson);
  if (!parsedManifest.success) {
    const firstIssue = parsedManifest.error.issues[0];
    throw new SpotkePackageError(
      'INVALID_MANIFEST',
      `Manifesto do pacote inválido (${firstIssue?.path.join('.') || 'manifest'}): ${firstIssue?.message ?? 'estrutura incorreta'}.`,
    );
  }

  const manifest = parsedManifest.data;
  const filesByTrackId = new Map<string, ValidatedTrackFiles>();

  const verifyEntryFile = async (
    label: string,
    digest: { path: string; sha256: string; sizeBytes: number },
  ): Promise<Uint8Array> => {
    const bytes = unzipped[digest.path];
    if (!bytes) {
      throw new SpotkePackageError(
        'MISSING_FILE',
        `Pacote incompleto: arquivo obrigatório ausente (${digest.path} — ${label}).`,
      );
    }
    if (bytes.byteLength !== digest.sizeBytes) {
      throw new SpotkePackageError(
        'CHECKSUM_MISMATCH',
        `Pacote corrompido: tamanho do arquivo "${digest.path}" difere do manifesto (esperado ${digest.sizeBytes} bytes, encontrado ${bytes.byteLength}).`,
      );
    }
    const actualSha = await sha256Hex(bytes);
    if (actualSha !== digest.sha256) {
      throw new SpotkePackageError(
        'CHECKSUM_MISMATCH',
        `Integridade comprometida: o SHA-256 de "${digest.path}" não confere. Pacote recusado sem alterar o catálogo.`,
      );
    }
    return bytes;
  };

  for (const trackEntry of manifest.tracks) {
    if (trackEntry.removed) continue;

    const instrumental = await verifyEntryFile('instrumental', trackEntry.files.instrumental);
    const lyricsBytes = await verifyEntryFile('letra sincronizada', trackEntry.files.lyrics);
    const guideVocal = trackEntry.files.guideVocal
      ? await verifyEntryFile('guia vocal', trackEntry.files.guideVocal)
      : undefined;
    const cover = trackEntry.files.cover
      ? await verifyEntryFile('capa', trackEntry.files.cover)
      : undefined;

    let lyricsJson: unknown;
    try {
      lyricsJson = JSON.parse(strFromU8(lyricsBytes));
    } catch {
      throw new SpotkePackageError(
        'INVALID_LYRICS',
        `Arquivo lyrics.json corrompido na faixa "${trackEntry.title}".`,
      );
    }

    const parsedLyrics = lyricsDocumentSchema.safeParse(lyricsJson);
    if (!parsedLyrics.success || parsedLyrics.data.trackId !== trackEntry.trackId) {
      throw new SpotkePackageError(
        'INVALID_LYRICS',
        `Conteúdo de lyrics.json inválido na faixa "${trackEntry.title}".`,
      );
    }

    filesByTrackId.set(trackEntry.trackId, {
      instrumental,
      guideVocal,
      cover,
      lyrics: parsedLyrics.data,
      lyricsBytes,
    });
  }

  return {
    manifest,
    filesByTrackId,
  };
}
