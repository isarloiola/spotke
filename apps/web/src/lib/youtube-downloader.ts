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

export interface YouTubeDownloadResult {
  rawAudioKey: string;
  title: string;
  artistDisplay: string;
  durationMs: number;
  fileSizeBytes: number;
  sourceUrl: string;
  videoId: string;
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

  const rawAudioKey = `raw/${ownerId}/${trackId}/youtube.mp3`;
  const outputPath = resolveMediaFilePath(rawAudioKey);

  return await new Promise<YouTubeDownloadResult>((resolve, reject) => {
    const child = spawn(
      worker.pythonExe,
      [scriptPath, '--url', cleanUrl, '--output', outputPath],
      {
        cwd: path.dirname(scriptPath),
        env: buildChildEnv(worker.torchLibDir),
        windowsHide: true,
      },
    );

    let stdoutBuf = '';
    let stderrBuf = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // Ignora erro ao encerrar processo após timeout
      }
      reject(
        new DomainError(
          'Tempo limite atingido ao baixar o áudio do YouTube (180s).',
          504,
          'YOUTUBE_DOWNLOAD_TIMEOUT',
        ),
      );
    }, 180_000);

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
          'Não foi possível baixar o áudio deste link do YouTube.';
        reject(new DomainError(msg, 422, 'YOUTUBE_DOWNLOAD_FAILED'));
        return;
      }

      try {
        const lastLine = stdoutBuf
          .trim()
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .pop();
        if (!lastLine) {
          throw new Error('Saída vazia do downloader.');
        }
        const parsed = JSON.parse(lastLine) as Omit<YouTubeDownloadResult, 'rawAudioKey'>;
        resolve({
          ...parsed,
          rawAudioKey,
        });
      } catch (err) {
        reject(
          new DomainError(
            `Falha ao ler metadados do download: ${err instanceof Error ? err.message : String(err)}`,
            500,
            'YOUTUBE_METADATA_ERROR',
          ),
        );
      }
    });
  });
}
