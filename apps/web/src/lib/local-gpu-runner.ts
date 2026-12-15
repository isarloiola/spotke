import { spawn, type ChildProcess } from 'node:child_process';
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

export interface TrackSyncLineStatus {
  lineIndex: number;
  status: 'verified' | 'repaired' | 'warning';
  confidence: number;
  reason?: string | null;
}

export interface RemovedUnsungLine {
  originalIndex: number;
  text: string;
  reason: string;
}

export interface UnmatchedAudioPhrase {
  startMs: number;
  endMs: number;
  heardText: string;
  suggestedLine?: string;
}

export interface TrackSyncReport {
  overallConfidence: number;
  totalInputLines: number;
  keptLines: number;
  verifiedLines: number;
  repairedLines: number;
  warningLines: number;
  passes: number;
  removedUnsungLines: RemovedUnsungLine[];
  unmatchedAudioPhrases: UnmatchedAudioPhrase[];
  lineStatuses: TrackSyncLineStatus[];
}

export interface LocalGpuAnalysisResult {
  trackId: string;
  durationMs: number;
  lufsIntegrated: number;
  truePeakDbtp: number;
  detectedMusicalKey: string;
  detectedBpm: number;
  waveformPeaks: number[];
  language?: string;
  alignmentMethod?: string | null;
  transcribedRawLyrics?: string | null;
  syncReport?: TrackSyncReport | null;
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
  alignOnly?: boolean;
  language?: string;
}

export interface LocalGpuJobCallbacks {
  onProgress: (progress: LocalGpuProcessingProgress) => void;
  onComplete: (analysis: LocalGpuAnalysisResult) => void;
  onError: (message: string) => void;
}

const globalForGpuQueue = globalThis as unknown as {
  __spotkeGpuQueueChain?: Promise<void>;
  __spotkeGpuCancelledTracks?: Set<string>;
  __spotkeGpuRunningProcesses?: Map<string, ChildProcess>;
};

function getCancelledTracks(): Set<string> {
  if (!globalForGpuQueue.__spotkeGpuCancelledTracks) {
    globalForGpuQueue.__spotkeGpuCancelledTracks = new Set<string>();
  }
  return globalForGpuQueue.__spotkeGpuCancelledTracks;
}

function getRunningProcesses(): Map<string, ChildProcess> {
  if (!globalForGpuQueue.__spotkeGpuRunningProcesses) {
    globalForGpuQueue.__spotkeGpuRunningProcesses = new Map<string, ChildProcess>();
  }
  return globalForGpuQueue.__spotkeGpuRunningProcesses;
}

export function cancelLocalGpuTrackJob(trackId: string): boolean {
  const cancelled = getCancelledTracks();
  cancelled.add(trackId);

  const running = getRunningProcesses();
  const child = running.get(trackId);
  if (!child) {
    return true;
  }

  running.delete(trackId);
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // Processo pode já ter encerrado
  }
  return true;
}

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

export function buildChildEnv(torchLibDir: string): NodeJS.ProcessEnv {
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
  const cancelled = getCancelledTracks();
  const running = getRunningProcesses();
  if (cancelled.has(req.trackId)) {
    cancelled.delete(req.trackId);
    return;
  }

  const inputPath = req.alignOnly
    ? resolveMediaFilePath(`tracks/${req.trackId}/vocals.m4a`)
    : resolveMediaFilePath(req.rawAudioKey);
  const outputDir = path.dirname(resolveMediaFilePath(`tracks/${req.trackId}/instrumental.m4a`));
  await mkdir(outputDir, { recursive: true });

  const lyricsFile = path.join(outputDir, 'raw_lyrics.txt');
  const statusFile = path.join(outputDir, 'status.json');
  const analysisFile = path.join(outputDir, 'analysis.json');

  await writeFile(lyricsFile, req.rawLyricsText, 'utf8');
  await writeFile(
    statusFile,
    JSON.stringify({
      stage: req.alignOnly ? 'aligning' : 'queued',
      percent: req.alignOnly ? 90 : 4,
      message: req.alignOnly
        ? 'Sincronizando letra e voz na GTX 1050 Ti (Whisper small)...'
        : 'Iniciando worker da GTX 1050 Ti...',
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

  if (req.language && req.language.trim()) {
    args.push('--language', req.language.trim());
  }

  if (req.alignOnly) {
    args.push('--align-only');
  } else if (req.providedInstrumentalKey) {
    const providedPath = resolveMediaFilePath(req.providedInstrumentalKey);
    if (existsSync(providedPath)) {
      args.push('--provided-instrumental', providedPath);
    }
  }

  let stderrTail = '';
  let lastProgressKey = '';

  const pollStatus = async () => {
    if (cancelled.has(req.trackId)) return;
    try {
      const raw = await readFile(statusFile, 'utf8');
      if (raw !== lastProgressKey) {
        lastProgressKey = raw;
        const parsed = JSON.parse(raw) as LocalGpuProcessingProgress;
        if (!cancelled.has(req.trackId)) {
          callbacks.onProgress(parsed);
        }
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
    running.set(req.trackId, child);

    const interval = setInterval(() => {
      void pollStatus();
    }, 800);

    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-3000);
    });

    child.on('error', (err) => {
      clearInterval(interval);
      running.delete(req.trackId);
      const wasCancelled = cancelled.delete(req.trackId);
      if (!wasCancelled) {
        callbacks.onError(`Falha ao iniciar Python GPU: ${err.message}`);
      }
      resolve();
    });

    child.on('close', (code) => {
      clearInterval(interval);
      running.delete(req.trackId);
      void (async () => {
        if (cancelled.has(req.trackId)) {
          cancelled.delete(req.trackId);
          resolve();
          return;
        }
        await pollStatus();
        if (cancelled.has(req.trackId)) {
          cancelled.delete(req.trackId);
          resolve();
          return;
        }
        if (code === 0) {
          try {
            const analysisRaw = await readFile(analysisFile, 'utf8');
            const analysis = JSON.parse(analysisRaw) as LocalGpuAnalysisResult;
            if (!cancelled.has(req.trackId)) {
              callbacks.onComplete(analysis);
            }
          } catch (err) {
            if (!cancelled.has(req.trackId)) {
              callbacks.onError(
                `Worker concluiu, mas analysis.json não pôde ser lido: ${
                  err instanceof Error ? err.message : String(err)
                }`,
              );
            }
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
          if (!cancelled.has(req.trackId)) {
            callbacks.onError(errMsg);
          }
        }
        cancelled.delete(req.trackId);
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
