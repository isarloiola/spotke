import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DomainError } from './bar-service';

export interface LocalGpuWorkerPaths {
  repoRoot: string;
  pythonExe: string;
  scriptPath: string;
  torchLibDir: string;
  modelsDir: string;
}

let cachedRepoRoot: string | null = null;

export function findRepoRoot(): string {
  if (cachedRepoRoot) return cachedRepoRoot;
  let current = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(path.join(current, 'pnpm-workspace.yaml'))) {
      cachedRepoRoot = current;
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  cachedRepoRoot = process.cwd();
  return cachedRepoRoot;
}

export function getLocalMediaRoot(): string {
  const override = process.env.SPOTKE_MEDIA_DIR?.trim();
  if (override) {
    return path.resolve(override);
  }
  return path.join(findRepoRoot(), 'data', 'media');
}

export function sanitizeObjectKey(rawKey: string): string {
  const normalized = rawKey.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!normalized) {
    throw new DomainError('Chave de mídia vazia.', 400, 'INVALID_MEDIA_KEY');
  }

  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new DomainError('Chave de mídia inválida.', 400, 'INVALID_MEDIA_KEY');
  }

  for (const seg of segments) {
    if (seg === '.' || seg === '..' || !/^[a-zA-Z0-9._-]+$/.test(seg)) {
      throw new DomainError(
        `Segmento inválido na chave de mídia: "${seg}".`,
        400,
        'INVALID_MEDIA_KEY',
      );
    }
  }

  return segments.join('/');
}

export function resolveMediaFilePath(objectKey: string, mediaRootOverride?: string): string {
  const safeKey = sanitizeObjectKey(objectKey);
  const root = path.resolve(mediaRootOverride ?? getLocalMediaRoot());
  const fullPath = path.resolve(root, safeKey);
  if (!fullPath.startsWith(root + path.sep) && fullPath !== root) {
    throw new DomainError('Caminho fora do diretório de mídia.', 400, 'INVALID_MEDIA_KEY');
  }
  return fullPath;
}

export async function saveLocalMediaFile(
  objectKey: string,
  bytes: Uint8Array,
  mediaRootOverride?: string,
): Promise<{ objectKey: string; filePath: string; sizeBytes: number }> {
  const safeKey = sanitizeObjectKey(objectKey);
  const filePath = resolveMediaFilePath(safeKey, mediaRootOverride);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, bytes);
  return {
    objectKey: safeKey,
    filePath,
    sizeBytes: bytes.byteLength,
  };
}

export async function readLocalMediaFile(
  objectKey: string,
  mediaRootOverride?: string,
): Promise<Uint8Array | null> {
  try {
    const filePath = resolveMediaFilePath(objectKey, mediaRootOverride);
    const buf = await readFile(filePath);
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

export async function getLocalMediaSize(
  objectKey: string,
  mediaRootOverride?: string,
): Promise<number | null> {
  try {
    const filePath = resolveMediaFilePath(objectKey, mediaRootOverride);
    const info = await stat(filePath);
    return info.isFile() ? info.size : null;
  } catch {
    return null;
  }
}

export async function hasLocalMediaFile(
  objectKey: string,
  mediaRootOverride?: string,
): Promise<boolean> {
  const size = await getLocalMediaSize(objectKey, mediaRootOverride);
  return size !== null && size > 0;
}

export async function deleteLocalTrackMedia(
  trackId: string,
  objectKeys: Array<string | null | undefined> = [],
  mediaRootOverride?: string,
): Promise<void> {
  try {
    const trackDir = resolveMediaFilePath(`tracks/${trackId}`, mediaRootOverride);
    await rm(trackDir, { recursive: true, force: true });
  } catch {
    // Ignora ausência ou bloqueio transitório ao remover pasta processada
  }

  for (const key of objectKeys) {
    if (!key || !key.trim()) continue;
    try {
      const safeKey = sanitizeObjectKey(key);
      const filePath = resolveMediaFilePath(safeKey, mediaRootOverride);
      await rm(filePath, { force: true });

      const parts = safeKey.split('/');
      if (parts[0] === 'raw' && parts.length >= 3 && parts[2] === trackId) {
        const rawTrackDir = resolveMediaFilePath(parts.slice(0, 3).join('/'), mediaRootOverride);
        await rm(rawTrackDir, { recursive: true, force: true });
      }
    } catch {
      // Ignora arquivos ausentes ou bloqueios transitórios no Windows
    }
  }
}

export function findLocalGpuWorkerPaths(): LocalGpuWorkerPaths | null {
  const repoRoot = findRepoRoot();
  const kitDir = path.join(repoRoot, 'workers', 'audio-pipeline', 'local-1050ti');
  const scriptPath = path.join(kitDir, 'process_track_job.py');

  const winPython = path.join(kitDir, '.venv', 'Scripts', 'python.exe');
  const unixPython = path.join(kitDir, '.venv', 'bin', 'python');
  const pythonExe = existsSync(winPython)
    ? winPython
    : existsSync(unixPython)
      ? unixPython
      : null;

  if (!pythonExe || !existsSync(scriptPath)) {
    return null;
  }

  return {
    repoRoot,
    pythonExe,
    scriptPath,
    torchLibDir: path.join(kitDir, '.venv', 'Lib', 'site-packages', 'torch', 'lib'),
    modelsDir: path.join(kitDir, 'models'),
  };
}
