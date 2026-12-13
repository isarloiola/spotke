import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { LyricsDocument } from '@spotke/shared';
import {
  findLocalGpuWorkerPaths,
  resolveMediaFilePath,
  type LocalGpuWorkerPaths,
} from './local-media-storage';

export interface LocalGpuProcessingProgress {
  stage: string;
  percent: number;
  message: string;
  usedGpu?: boolean;
  error?: string | null;
}

export interface LocalGpuAnalysisResult {
  trackId: string;
  durationMs: number;
  lufsIntegrated: number;
  truePeakDbtp: number;
  detectedMusicalKey: string;
  detectedBpm: number;
  waveformPeaks: number[];
  alignmentMethod?: string | null;
  lyrics: LyricsDocument;
  usedGpu: boolean;
  segmentSize: number;
}

export interface LocalGpuJobRequest {
  jobId: string;
  trackId: string;
  rawAudioKey: string;
  rawLyricsText: string;
  providedInstrumentalKey?: string | null;
}

export interface LocalGpuJobCallbacks {
  onProgress: (progress: LocalGpuProcessingProgress) => void;
  onComplete: (analysis: LocalGpuAnalysisResult) => void;
  onError: (message: string) => void;
}

const globalForGpuQueue = globalThis as unknown as {
  __spotkeGpuQueueChain?: Promise<void>;
};

function findWingetFfmpegBinDirs(localAppData: string): string[] {
  const dirs: string[] = [];
  const packagesDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
  if (!existsSync(packagesDir)) return dirs;

  try {
    for (const pkg of readdirSync(packagesDir)) {
      if (!pkg.startsWith('Gyan.FFmpeg')) continue;
      const pkgPath = path.join(packagesDir, pkg);
      for (const sub of readdirSync(pkgPath)) {
        const binDir = path.join(pkgPath, sub, 'bin');
        if (existsSync(path.join(binDir, 'ffprobe.exe'))) {
          dirs.push(binDir);
        }
      }
    }
  } catch {
    // Ignora caso diretorio nao esteja acessivel
  }
  return dirs;
}

function buildChildEnv(torchLibDir: string): NodeJS.ProcessEnv {
  const nextEnv: Record<string, string> = {};
  let existingPath = '';

  for (const [k, v] of Object.entries(process.env)) {
    if (k.toLowerCase() === 'path') {
      if (v) existingPath = existingPath ? `${existingPath}${path.delimiter}${v}` : v;
    } else if (v !== undefined) {
      nextEnv[k] = v;
    }
  }

  const parts: string[] = [torchLibDir];
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    parts.push(...findWingetFfmpegBinDirs(localAppData));
    const wingetLinks = path.join(localAppData, 'Microsoft', 'WinGet', 'Links');
    if (existsSync(wingetLinks)) {
      parts.push(wingetLinks);
    }
  }
  if (existingPath) {
    parts.push(existingPath);
  }

  nextEnv.PYTHONIOENCODING = 'utf-8';
  nextEnv.PATH = parts.join(path.delimiter);
  return nextEnv as NodeJS.ProcessEnv;
}

async function runSingleGpuJob(
  worker: LocalGpuWorkerPaths,
  req: LocalGpuJobRequest,
  callbacks: LocalGpuJobCallbacks,
): Promise<void> {
  const inputPath = resolveMediaFilePath(req.rawAudioKey);
  const outputDir = path.dirname(resolveMediaFilePath(`tracks/${req.trackId}/instrumental.m4a`));
  await mkdir(outputDir, { recursive: true });

  const lyricsFile = path.join(outputDir, 'raw_lyrics.txt');
  const statusFile = path.join(outputDir, 'status.json');
  const analysisFile = path.join(outputDir, 'analysis.json');

  await writeFile(lyricsFile, req.rawLyricsText, 'utf8');
  await writeFile(
    statusFile,
    JSON.stringify({
      stage: 'queued',
      percent: 4,
      message: 'Iniciando worker da GTX 1050 Ti...',
      usedGpu: false,
      error: null,
    }),
    'utf8',
  );

  const args = [
    worker.scriptPath,
    '--input',
    inputPath,
    '--output-dir',
    outputDir,
    '--track-id',
    req.trackId,
    '--lyrics-file',
    lyricsFile,
    '--status-file',
    statusFile,
    '--models-dir',
    worker.modelsDir,
  ];

  if (req.providedInstrumentalKey) {
    const providedPath = resolveMediaFilePath(req.providedInstrumentalKey);
    if (existsSync(providedPath)) {
      args.push('--provided-instrumental', providedPath);
    }
  }

  let stderrTail = '';
  let lastProgressKey = '';

  const pollStatus = async () => {
    try {
      const raw = await readFile(statusFile, 'utf8');
      if (raw !== lastProgressKey) {
        lastProgressKey = raw;
        const parsed = JSON.parse(raw) as LocalGpuProcessingProgress;
        callbacks.onProgress(parsed);
      }
    } catch {
      // Ignora leituras concorrentes antes da criacao do arquivo
    }
  };

  await new Promise<void>((resolve) => {
    const child = spawn(worker.pythonExe, args, {
      cwd: path.dirname(worker.scriptPath),
      env: buildChildEnv(worker.torchLibDir),
      windowsHide: true,
    });

    const interval = setInterval(() => {
      void pollStatus();
    }, 800);

    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-3000);
    });

    child.on('error', (err) => {
      clearInterval(interval);
      callbacks.onError(`Falha ao iniciar Python GPU: ${err.message}`);
      resolve();
    });

    child.on('close', (code) => {
      clearInterval(interval);
      void (async () => {
        await pollStatus();
        if (code === 0) {
          try {
            const analysisRaw = await readFile(analysisFile, 'utf8');
            const analysis = JSON.parse(analysisRaw) as LocalGpuAnalysisResult;
            callbacks.onComplete(analysis);
          } catch (err) {
            callbacks.onError(
              `Worker concluiu, mas analysis.json não pôde ser lido: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
        } else {
          let errMsg = `Worker encerrou com código ${code ?? -1}.`;
          try {
            const rawStatus = await readFile(statusFile, 'utf8');
            const st = JSON.parse(rawStatus) as LocalGpuProcessingProgress;
            if (st.message) errMsg = st.message;
          } catch {
            if (stderrTail.trim()) {
              errMsg = stderrTail.trim().split('\n').slice(-2).join(' ');
            }
          }
          callbacks.onError(errMsg);
        }
        resolve();
      })();
    });
  });
}

export function enqueueLocalGpuTrackJob(
  req: LocalGpuJobRequest,
  callbacks: LocalGpuJobCallbacks,
): boolean {
  const worker = findLocalGpuWorkerPaths();
  if (!worker) {
    return false;
  }

  callbacks.onProgress({
    stage: 'queued',
    percent: 2,
    message: 'Na fila da GTX 1050 Ti (1 música por vez)...',
  });

  const previous = globalForGpuQueue.__spotkeGpuQueueChain ?? Promise.resolve();
  globalForGpuQueue.__spotkeGpuQueueChain = previous
    .catch(() => undefined)
    .then(() => runSingleGpuJob(worker, req, callbacks));

  return true;
}
