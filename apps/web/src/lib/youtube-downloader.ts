import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { DomainError } from './bar-service';
import { buildChildEnv } from './local-gpu-runner';
import { findLocalGpuWorkerPaths, resolveMediaFilePath } from './local-media-storage';

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

export function isValidYouTubeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    return ALLOWED_YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  if (!isValidYouTubeUrl(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtu.be') {
      const slug = parsed.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
      return slug || null;
    }
    const v = parsed.searchParams.get('v')?.trim();
    if (v) return v;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && parts[1]) {
      return parts[1];
    }
    return null;
  } catch {
    return null;
  }
}

export interface YouTubePlaylistEntry {
  videoId: string;
  url: string;
  rawTitle: string;
  title: string;
  artistDisplay: string;
  durationSec: number | null;
  playlistTitle?: string;
  inferredGenre?: string;
  inferredLanguage?: string;
}

export interface YouTubePlaylistPreview {
  isPlaylist: boolean;
  isChannelPlaylists?: boolean;
  playlistTitle: string;
  totalFound: number;
  excludedPlaylists?: string[];
  excludedCounts?: {
    unavailable: number;
    duplicate: number;
    duration_out_of_range: number;
    non_music_title: number;
  };
  entries: YouTubePlaylistEntry[];
}

export function splitArtistsDisplay(rawArtist: string): string[] {
  const clean = rawArtist.trim();
  if (!clean) return [];
  const parts = clean
    .split(/\s+(?:feat\.?|ft\.?|x|&|\+)\s+|,\s*/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2 && p.toLowerCase() !== 'artista desconhecido');
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(part);
    }
  }
  return unique.length > 0 ? unique : [clean];
}

export interface YouTubeDownloadResult {
  rawAudioKey: string;
  title: string;
  artistDisplay: string;
  durationMs: number;
  fileSizeBytes: number;
  sourceUrl: string;
  videoId: string;
}

function resolveDownloaderScript(): {
  pythonExe: string;
  torchLibDir: string;
  scriptPath: string;
} {
  const worker = findLocalGpuWorkerPaths();
  if (!worker) {
    throw new DomainError(
      'Ambiente local Python/FFmpeg (local-1050ti) não configurado neste servidor.',
      503,
      'LOCAL_WORKER_UNAVAILABLE',
    );
  }

  const scriptPath = path.join(path.dirname(worker.scriptPath), 'download_youtube_audio.py');
  if (!existsSync(scriptPath)) {
    throw new DomainError(
      'Script download_youtube_audio.py não encontrado no worker local.',
      503,
      'YOUTUBE_SCRIPT_MISSING',
    );
  }

  return {
    pythonExe: worker.pythonExe,
    torchLibDir: worker.torchLibDir,
    scriptPath,
  };
}

function runDownloaderJson<T>(
  args: string[],
  timeoutMs: number,
  timeoutCode: string,
  timeoutMessage: string,
): Promise<T> {
  const { pythonExe, torchLibDir, scriptPath } = resolveDownloaderScript();

  return new Promise<T>((resolve, reject) => {
    const child = spawn(pythonExe, [scriptPath, ...args], {
      cwd: path.dirname(scriptPath),
      env: buildChildEnv(torchLibDir),
      windowsHide: true,
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    const timer = setTimeout(() => {
      try {
        if (process.platform === 'win32' && child.pid) {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
        } else {
          child.kill('SIGTERM');
        }
      } catch {
        // Ignora erro ao encerrar processo após timeout
      }
      reject(new DomainError(timeoutMessage, 504, timeoutCode));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(
        new DomainError(
          `Não foi possível iniciar o downloader do YouTube: ${err.message}`,
          500,
          'YOUTUBE_SPAWN_ERROR',
        ),
      );
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const msg =
          stderrBuf.trim().split('\n').filter(Boolean).pop() ??
          'Não foi possível baixar ou inspecionar este link do YouTube.';
        reject(new DomainError(msg, 422, 'YOUTUBE_DOWNLOAD_FAILED'));
        return;
      }

      try {
        const jsonLine = stdoutBuf
          .trim()
          .split('\n')
          .map((l) => l.trim())
          .reverse()
          .find((l) => l.startsWith('{'));
        if (!jsonLine) {
          throw new Error('Saída JSON vazia do downloader.');
        }
        resolve(JSON.parse(jsonLine) as T);
      } catch (err) {
        reject(
          new DomainError(
            `Falha ao ler resposta do downloader: ${err instanceof Error ? err.message : String(err)}`,
            500,
            'YOUTUBE_METADATA_ERROR',
          ),
        );
      }
    });
  });
}

export async function inspectYouTubeSource(
  youtubeUrl: string,
  maxItems = 100,
  filterNonMusic = true,
): Promise<YouTubePlaylistPreview> {
  const cleanUrl = youtubeUrl.trim();
  if (!isValidYouTubeUrl(cleanUrl)) {
    throw new DomainError(
      'Link inválido. Informe uma URL do YouTube (youtube.com, youtu.be ou music.youtube.com).',
      400,
      'INVALID_YOUTUBE_URL',
    );
  }

  const safeLimit = Math.max(1, Math.min(1000, Math.round(maxItems)));
  const args = [
    '--list-playlist',
    '--url',
    cleanUrl,
    '--max-items',
    String(safeLimit),
    filterNonMusic ? '--filter-music' : '--no-filter-music',
  ];
  return runDownloaderJson<YouTubePlaylistPreview>(
    args,
    180_000,
    'YOUTUBE_PLAYLIST_TIMEOUT',
    'Tempo limite atingido ao ler a playlist do YouTube (180s).',
  );
}

export async function downloadYouTubeAudioToLocalMedia(
  trackId: string,
  ownerId: string,
  youtubeUrl: string,
): Promise<YouTubeDownloadResult> {
  const cleanUrl = youtubeUrl.trim();
  if (!isValidYouTubeUrl(cleanUrl)) {
    throw new DomainError(
      'Link inválido. Informe uma URL do YouTube (youtube.com, youtu.be ou music.youtube.com).',
      400,
      'INVALID_YOUTUBE_URL',
    );
  }

  const rawAudioKey = `raw/${ownerId}/${trackId}/youtube.mp3`;
  const outputPath = resolveMediaFilePath(rawAudioKey);

  const parsed = await runDownloaderJson<Omit<YouTubeDownloadResult, 'rawAudioKey'>>(
    ['--url', cleanUrl, '--output', outputPath],
    180_000,
    'YOUTUBE_DOWNLOAD_TIMEOUT',
    'Tempo limite atingido ao baixar o áudio do YouTube (180s).',
  );

  return {
    ...parsed,
    rawAudioKey,
  };
}
