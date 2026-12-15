#!/usr/bin/env node
/**
 * Executor autônomo em lote para importar playlists/perfis do YouTube no estúdio Spotkê
 * usando yt-dlp + busca de artista (Deezer/Wikidata) + busca de letra (LRCLIB/lyrics.ovh/Whisper)
 * + separação/sincronização local na GTX 1050 Ti, salvando cada faixa como `ready_for_review`.
 *
 * Uso:
 *   pnpm youtube:import -- --url https://www.youtube.com/@justhokage22b/playlists
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKER_DIR = path.join(ROOT, 'workers', 'audio-pipeline', 'local-1050ti');
const PYTHON_EXE = path.join(WORKER_DIR, '.venv', 'Scripts', 'python.exe');
const TORCH_LIB_DIR = path.join(WORKER_DIR, '.venv', 'Lib', 'site-packages', 'torch', 'lib');
const MODELS_DIR = path.join(WORKER_DIR, 'models');
const DOWNLOAD_SCRIPT = path.join(WORKER_DIR, 'download_youtube_audio.py');
const PROCESS_SCRIPT = path.join(WORKER_DIR, 'process_track_job.py');

const DATA_DIR = path.join(ROOT, 'data');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const STUDIO_STATE_FILE = path.join(DATA_DIR, 'studio-state.json');
const YOUTUBE_BATCHES_FILE = path.join(DATA_DIR, 'youtube-batches.json');
const ARTISTS_FILE = path.join(DATA_DIR, 'artists.json');
const OWNER_HANDLE = 'hokage22b';

function parseArgs(argv) {
  const args = {
    url: '',
    maxItems: 1000,
    skipExisting: true,
    limitRun: 0,
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--url' && argv[i + 1]) {
      args.url = argv[++i].trim();
    } else if (token === '--max-items' && argv[i + 1]) {
      args.maxItems = Math.max(1, Math.min(1000, Number(argv[++i]) || 1000));
    } else if (token === '--limit-run' && argv[i + 1]) {
      args.limitRun = Math.max(0, Number(argv[++i]) || 0);
    } else if (token === '--no-skip-existing') {
      args.skipExisting = false;
    } else if (token === '--skip-existing') {
      args.skipExisting = true;
    }
  }
  return args;
}

function findWingetFfmpegBinDirs(localAppData) {
  const dirs = [];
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
    // Ignora caso inacessivel
  }
  return dirs;
}

function buildChildEnv() {
  const env = {};
  let existingPath = '';
  for (const [k, v] of Object.entries(process.env)) {
    if (k.toLowerCase() === 'path') {
      if (v) existingPath = existingPath ? `${existingPath}${path.delimiter}${v}` : v;
    } else if (v !== undefined) {
      env[k] = v;
    }
  }
  const parts = [TORCH_LIB_DIR];
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    parts.push(...findWingetFfmpegBinDirs(localAppData));
    const wingetLinks = path.join(localAppData, 'Microsoft', 'WinGet', 'Links');
    if (existsSync(wingetLinks)) parts.push(wingetLinks);
  }
  if (existingPath) parts.push(existingPath);
  env.PYTHONIOENCODING = 'utf-8';
  env.PATH = parts.join(path.delimiter);
  return env;
}

function runPython(scriptArgs, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(PYTHON_EXE, scriptArgs, {
      cwd: WORKER_DIR,
      env: buildChildEnv(),
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        if (process.platform === 'win32' && child.pid) {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
        } else {
          child.kill('SIGTERM');
        }
      } catch {
        // ignora
      }
      reject(new Error(`Timeout após ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    child.stdout.on('data', (c) => {
      stdout += c.toString('utf8');
    });
    child.stderr.on('data', (c) => {
      stderr += c.toString('utf8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const lastErr = stderr.trim().split('\n').filter(Boolean).pop() ?? `Exit ${code}`;
        reject(new Error(lastErr));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

function normalizeSearchText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitArtistsDisplay(rawArtist) {
  const clean = String(rawArtist || '').trim();
  if (!clean) return [];
  const parts = clean
    .split(/\s+(?:feat\.?|ft\.?|x|&|\+)\s+|,\s*/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2 && p.toLowerCase() !== 'artista desconhecido');
  const seen = new Set();
  const unique = [];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(part);
    }
  }
  return unique.length > 0 ? unique : [clean];
}

function extractVideoId(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl).trim());
    if (parsed.hostname.toLowerCase() === 'youtu.be') {
      return parsed.pathname.replace(/^\/+/, '').split('/')[0] || null;
    }
    return parsed.searchParams.get('v')?.trim() || null;
  } catch {
    return null;
  }
}

function atomicWriteJson(filePath, data) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  renameSync(tmp, filePath);
}

function readStudioState() {
  if (!existsSync(STUDIO_STATE_FILE)) {
    return {
      version: 1,
      nextCatalogVersion: 1,
      tracks: [],
      tombstones: [],
      exports: [],
      customBars: [],
    };
  }
  try {
    const parsed = JSON.parse(readFileSync(STUDIO_STATE_FILE, 'utf8'));
    return {
      version: 1,
      nextCatalogVersion: Number(parsed.nextCatalogVersion) || 1,
      tracks: Array.isArray(parsed.tracks) ? parsed.tracks : [],
      tombstones: Array.isArray(parsed.tombstones) ? parsed.tombstones : [],
      exports: Array.isArray(parsed.exports) ? parsed.exports : [],
      customBars: Array.isArray(parsed.customBars) ? parsed.customBars : [],
    };
  } catch {
    return {
      version: 1,
      nextCatalogVersion: 1,
      tracks: [],
      tombstones: [],
      exports: [],
      customBars: [],
    };
  }
}

function findExistingTrack(entry, tracks) {
  const entryVid = entry.videoId || extractVideoId(entry.url) || '';
  const cleanUrl = entry.url.trim().replace(/\/+$/, '');
  const normTitle = normalizeSearchText(entry.title);
  const normArtist = normalizeSearchText(entry.artistDisplay);

  for (const t of tracks) {
    if (t.sourceUrl) {
      const cleanSrc = String(t.sourceUrl).trim().replace(/\/+$/, '');
      if (cleanSrc === cleanUrl) return t;
      if (entryVid && extractVideoId(cleanSrc) === entryVid) return t;
    }
    if (normTitle.length >= 2 && normArtist.length >= 2) {
      if (
        normalizeSearchText(t.title) === normTitle &&
        normalizeSearchText(t.artistDisplay) === normArtist
      ) {
        return t;
      }
    }
  }
  return null;
}

function readArtistsFile() {
  if (!existsSync(ARTISTS_FILE)) return [];
  try {
    const parsed = JSON.parse(readFileSync(ARTISTS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function upsertArtistFile(profile) {
  try {
    const list = readArtistsFile();
    const norm = normalizeSearchText(profile.name);
    if (!norm) return;
    const idx = list.findIndex((a) => a.normalizedName === norm);
    const record = {
      id: idx >= 0 && list[idx].id ? list[idx].id : randomUUID(),
      name: profile.name,
      normalizedName: norm,
      instagramHandle: profile.instagramHandle || '',
      spotifyUrl: profile.spotifyUrl || '',
      tiktokUrl: profile.tiktokUrl || '',
      genre: profile.genre || '',
      pictureUrl: profile.pictureUrl || '',
      isOriginal: false,
      source: profile.source || 'deezer',
      updatedAt: new Date().toISOString(),
    };
    if (idx >= 0) list[idx] = { ...list[idx], ...record };
    else list.push(record);
    atomicWriteJson(ARTISTS_FILE, list);
  } catch {
    // nao bloqueia lote
  }
}

const artistOnlineCache = new Map();

async function lookupArtistOnline(name) {
  const clean = String(name || '').trim();
  const norm = normalizeSearchText(clean);
  if (norm.length < 2 || clean.toLowerCase() === 'artista desconhecido') return null;
  if (artistOnlineCache.has(norm)) return artistOnlineCache.get(norm);

  const localList = readArtistsFile();
  const exactLocal = localList.find((a) => a.normalizedName === norm);
  if (exactLocal) {
    artistOnlineCache.set(norm, exactLocal);
    return exactLocal;
  }

  let best = null;
  try {
    const [dzRes, wkRes] = await Promise.allSettled([
      fetch(`https://api.deezer.com/search/artist?q=${encodeURIComponent(clean)}&limit=5`, {
        signal: AbortSignal.timeout(5000),
      }),
      fetch(
        `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(clean)}&language=en&limit=4&format=json`,
        {
          headers: { 'User-Agent': 'Spotke/0.1 (https://spotke.com.br)' },
          signal: AbortSignal.timeout(5000),
        },
      ),
    ]);

    if (dzRes.status === 'fulfilled' && dzRes.value.ok) {
      const dzJson = await dzRes.value.json();
      const dzList = Array.isArray(dzJson?.data) ? dzJson.data : [];
      const exactDz =
        dzList.find((d) => normalizeSearchText(d.name) === norm) || dzList[0];
      if (exactDz?.name) {
        best = {
          name: String(exactDz.name).trim(),
          instagramHandle: '',
          spotifyUrl: '',
          tiktokUrl: '',
          pictureUrl: String(exactDz.picture_medium || exactDz.picture || ''),
          source: 'deezer',
        };
      }
    }

    if (wkRes.status === 'fulfilled' && wkRes.value.ok) {
      const wkJson = await wkRes.value.json();
      const ids = (Array.isArray(wkJson?.search) ? wkJson.search : [])
        .map((s) => s?.id)
        .filter((id) => typeof id === 'string');
      if (ids.length > 0) {
        const entRes = await fetch(
          `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(ids.join('|'))}&props=claims|labels&languages=pt|en&format=json`,
          {
            headers: { 'User-Agent': 'Spotke/0.1 (https://spotke.com.br)' },
            signal: AbortSignal.timeout(5000),
          },
        );
        if (entRes.ok) {
          const entJson = await entRes.json();
          const entities = entJson?.entities || {};
          for (const id of ids) {
            const ent = entities[id];
            const label = ent?.labels?.pt?.value || ent?.labels?.en?.value || '';
            if (normalizeSearchText(label) !== norm && !best) continue;
            const claims = ent?.claims || {};
            const ig = claims?.P2003?.[0]?.mainsnak?.datavalue?.value;
            const sp = claims?.P1902?.[0]?.mainsnak?.datavalue?.value;
            const tk = claims?.P7085?.[0]?.mainsnak?.datavalue?.value;
            if (ig || sp || tk) {
              best = {
                name: best?.name || label || clean,
                instagramHandle: ig ? `@${String(ig).replace(/^@+/, '')}` : '',
                spotifyUrl: sp ? `https://open.spotify.com/artist/${sp}` : '',
                tiktokUrl: tk ? `https://tiktok.com/@${String(tk).replace(/^@+/, '')}` : '',
                pictureUrl: best?.pictureUrl || '',
                source: best ? 'deezer+wikidata' : 'wikidata',
              };
              break;
            }
          }
        }
      }
    }
  } catch {
    // Segue sem enriquecimento online
  }

  if (best) upsertArtistFile(best);
  artistOnlineCache.set(norm, best);
  return best;
}

function stripLrcTimestamps(syncedLyrics) {
  return String(syncedLyrics || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^\s*(?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+\s*/g, '').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

async function lookupLyricsOnline(title, artistDisplay, durationMs) {
  const cleanTitle = String(title || '').trim();
  const primaryArtist = splitArtistsDisplay(artistDisplay)[0] || String(artistDisplay || '').trim();
  if (cleanTitle.length < 2) return { lyrics: '', source: 'whisper-auto' };

  try {
    const params = new URLSearchParams({ track_name: cleanTitle });
    if (primaryArtist) params.set('artist_name', primaryArtist);
    let res = await fetch(`https://lrclib.net/api/search?${params.toString()}`, {
      headers: { 'User-Agent': 'Spotke/0.1 (https://spotke.com.br)' },
      signal: AbortSignal.timeout(6000),
    });
    let items = res.ok ? await res.json() : [];
    if (!Array.isArray(items) || items.length === 0) {
      const q = primaryArtist ? `${primaryArtist} ${cleanTitle}` : cleanTitle;
      res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {
        headers: { 'User-Agent': 'Spotke/0.1 (https://spotke.com.br)' },
        signal: AbortSignal.timeout(6000),
      });
      items = res.ok ? await res.json() : [];
    }

    if (Array.isArray(items)) {
      const normTitle = normalizeSearchText(cleanTitle);
      const normArtist = normalizeSearchText(primaryArtist);
      const targetSec = durationMs > 0 ? Math.round(durationMs / 1000) : null;
      let bestItem = null;
      let bestScore = -1;

      for (const it of items) {
        if (!it || it.instrumental) continue;
        const text =
          typeof it.plainLyrics === 'string' && it.plainLyrics.trim().length >= 20
            ? it.plainLyrics.trim()
            : typeof it.syncedLyrics === 'string'
              ? stripLrcTimestamps(it.syncedLyrics)
              : '';
        if (text.length < 20) continue;

        let score = 0;
        const tNorm = normalizeSearchText(it.trackName || '');
        const aNorm = normalizeSearchText(it.artistName || '');
        if (tNorm === normTitle) score += 100;
        else if (tNorm.includes(normTitle) || normTitle.includes(tNorm)) score += 40;
        if (normArtist && (aNorm === normArtist || aNorm.includes(normArtist))) score += 60;
        if (targetSec && typeof it.duration === 'number') {
          const diff = Math.abs(it.duration - targetSec);
          if (diff <= 6) score += 30;
          else if (diff > 35) score -= 40;
        }
        if (score > bestScore) {
          bestScore = score;
          bestItem = text;
        }
      }

      if (bestItem && bestScore >= 40) {
        return { lyrics: bestItem, source: 'lrclib' };
      }
    }
  } catch {
    // Tenta lyrics.ovh
  }

  if (primaryArtist) {
    try {
      const ovhUrl = `https://api.lyrics.ovh/v1/${encodeURIComponent(primaryArtist)}/${encodeURIComponent(cleanTitle)}`;
      const res = await fetch(ovhUrl, { signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const json = await res.json();
        const text = typeof json?.lyrics === 'string' ? json.lyrics.trim() : '';
        if (text.length >= 20) {
          return { lyrics: text, source: 'lyrics.ovh' };
        }
      }
    } catch {
      // Fallback para Whisper
    }
  }

  return { lyrics: '', source: 'whisper-auto' };
}

function parseLastJsonLine(stdoutText) {
  const jsonLine = String(stdoutText || '')
    .split('\n')
    .map((l) => l.trim())
    .reverse()
    .find((l) => l.startsWith('{'));
  if (!jsonLine) {
    throw new Error('Saída JSON vazia do downloader Python.');
  }
  return JSON.parse(jsonLine);
}

function saveBatchesFile(batch) {
  let batches = [];
  if (existsSync(YOUTUBE_BATCHES_FILE)) {
    try {
      const parsed = JSON.parse(readFileSync(YOUTUBE_BATCHES_FILE, 'utf8'));
      if (Array.isArray(parsed.batches)) {
        batches = parsed.batches.filter((b) => b.id !== batch.id);
      }
    } catch {
      batches = [];
    }
  }
  batches.unshift(batch);
  atomicWriteJson(YOUTUBE_BATCHES_FILE, { version: 1, batches: batches.slice(0, 20) });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.url) {
    console.error('Uso: pnpm youtube:import -- --url <URL_YOUTUBE>');
    process.exit(1);
  }
  if (!existsSync(PYTHON_EXE)) {
    console.error(`Python venv nao encontrado em ${PYTHON_EXE}`);
    process.exit(1);
  }

  console.log(`[youtube:import] Lendo playlists/faixas de: ${args.url}`);
  const rawPreview = await runPython(
    [
      DOWNLOAD_SCRIPT,
      '--list-playlist',
      '--filter-music',
      '--url',
      args.url,
      '--max-items',
      String(args.maxItems),
    ],
    240_000,
  );
  const preview = parseLastJsonLine(rawPreview);
  const entries =
    args.limitRun > 0 ? preview.entries.slice(0, args.limitRun) : preview.entries;

  console.log(
    `[youtube:import] Encontradas ${preview.totalFound} musicas validas` +
      (preview.excludedPlaylists?.length
        ? ` | Playlists ignoradas: ${preview.excludedPlaylists.join(', ')}`
        : '') +
      (preview.excludedCounts
        ? ` | Filtrados: unavailable=${preview.excludedCounts.unavailable}, dup=${preview.excludedCounts.duplicate}, dur=${preview.excludedCounts.duration_out_of_range}, non_music=${preview.excludedCounts.non_music_title}`
        : ''),
  );

  const nowIso = new Date().toISOString();
  const batch = {
    id: randomUUID(),
    sourceUrl: args.url,
    isPlaylist: Boolean(preview.isPlaylist),
    playlistTitle: preview.playlistTitle || 'Playlists YouTube',
    genre: 'Repertório',
    language: 'auto',
    skipExisting: args.skipExisting,
    autoProcess: true,
    status: 'running',
    cancelRequested: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    finishedAt: null,
    items: entries.map((e, idx) => ({
      index: idx + 1,
      videoId: e.videoId || '',
      url: e.url,
      title: e.title,
      artistDisplay: e.artistDisplay,
      durationSec: e.durationSec ?? null,
      playlistTitle: e.playlistTitle || '',
      genre: e.inferredGenre || 'Repertório',
      language: e.inferredLanguage || 'auto',
      status: 'pending',
      trackId: null,
      artistSource: 'none',
      lyricsSource: 'none',
      message: 'Aguardando na fila autônoma...',
      error: null,
      updatedAt: nowIso,
    })),
  };
  saveBatchesFile(batch);

  let doneCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const item of batch.items) {
    const tag = `[${item.index}/${batch.items.length}]`;
    const stateCheck = readStudioState();
    const existing = args.skipExisting ? findExistingTrack(item, stateCheck.tracks) : null;
    if (existing) {
      item.status = 'skipped';
      item.trackId = existing.id;
      item.message = 'Já existe no estúdio (pulada).';
      item.updatedAt = new Date().toISOString();
      skippedCount++;
      batch.updatedAt = item.updatedAt;
      saveBatchesFile(batch);
      console.log(`${tag} SKIP: ${item.artistDisplay} - ${item.title}`);
      continue;
    }

    const trackId = randomUUID();
    const rawAudioKey = `raw/${OWNER_HANDLE}/${trackId}/youtube.mp3`;
    const rawOutputPath = path.join(MEDIA_DIR, 'raw', OWNER_HANDLE, trackId, 'youtube.mp3');
    const trackOutDir = path.join(MEDIA_DIR, 'tracks', trackId);
    const startedAtMs = Date.now();

    try {
      item.trackId = trackId;
      item.status = 'downloading';
      item.message = 'Baixando MP3 do YouTube...';
      item.updatedAt = new Date().toISOString();
      saveBatchesFile(batch);

      const dlOut = await runPython(
        [DOWNLOAD_SCRIPT, '--url', item.url, '--output', rawOutputPath],
        240_000,
      );
      const dl = parseLastJsonLine(dlOut);
      item.title = dl.title || item.title;
      item.artistDisplay = dl.artistDisplay || item.artistDisplay;
      if (dl.durationMs > 0) item.durationSec = Math.round(dl.durationMs / 1000);

      // Enriquecer artista(s)
      item.status = 'enriching_artist';
      item.message = 'Buscando artista e redes (Deezer + Wikidata)...';
      item.updatedAt = new Date().toISOString();
      saveBatchesFile(batch);

      const splitNames = splitArtistsDisplay(item.artistDisplay);
      const credits = [];
      let primaryHandle = '';
      let primarySpotify = '';
      let primaryTiktok = '';
      let artistSource = 'none';

      for (const artistName of splitNames) {
        const hit = await lookupArtistOnline(artistName);
        if (hit) {
          if (artistSource === 'none') artistSource = hit.source || 'deezer';
          if (!primaryHandle && hit.instagramHandle) primaryHandle = hit.instagramHandle;
          if (!primarySpotify && hit.spotifyUrl) primarySpotify = hit.spotifyUrl;
          if (!primaryTiktok && hit.tiktokUrl) primaryTiktok = hit.tiktokUrl;
          credits.push({
            name: hit.name || artistName,
            instagramHandle: hit.instagramHandle || undefined,
            spotifyUrl: hit.spotifyUrl || undefined,
            tiktokUrl: hit.tiktokUrl || undefined,
            pictureUrl: hit.pictureUrl || undefined,
          });
        } else {
          credits.push({ name: artistName });
        }
      }
      item.artistSource = artistSource;

      // Buscar letra online (fallback Whisper se vazio)
      item.status = 'fetching_lyrics';
      item.message = 'Buscando letra sincronizável (LRCLIB / lyrics.ovh)...';
      item.updatedAt = new Date().toISOString();
      saveBatchesFile(batch);

      const lyricsFound = await lookupLyricsOnline(
        item.title,
        item.artistDisplay,
        dl.durationMs || 0,
      );
      item.lyricsSource = lyricsFound.source;

      // Processar na GTX 1050 Ti
      item.status = 'processing_gpu';
      item.message =
        lyricsFound.source === 'whisper-auto'
          ? 'Sem letra prévia — separando na GTX 1050 Ti e transcrevendo com Whisper...'
          : `Separando na GTX 1050 Ti e alinhando letra (${lyricsFound.source})...`;
      item.updatedAt = new Date().toISOString();
      saveBatchesFile(batch);

      mkdirSync(trackOutDir, { recursive: true });
      const lyricsFile = path.join(trackOutDir, 'raw_lyrics.txt');
      const statusFile = path.join(trackOutDir, 'status.json');
      const analysisFile = path.join(trackOutDir, 'analysis.json');
      writeFileSync(lyricsFile, lyricsFound.lyrics || '', 'utf8');

      await runPython(
        [
          PROCESS_SCRIPT,
          '--input',
          rawOutputPath,
          '--output-dir',
          trackOutDir,
          '--track-id',
          trackId,
          '--lyrics-file',
          lyricsFile,
          '--status-file',
          statusFile,
          '--models-dir',
          MODELS_DIR,
          '--language',
          item.language || 'auto',
        ],
        35 * 60_000,
      );

      const analysis = JSON.parse(readFileSync(analysisFile, 'utf8'));
      const savedNow = new Date().toISOString();
      const rawLyricsFinal =
        lyricsFound.lyrics && lyricsFound.lyrics.trim().length >= 10
          ? lyricsFound.lyrics.trim()
          : String(analysis.transcribedRawLyrics || '').trim();

      const socialLinks = {};
      if (primaryHandle) {
        socialLinks.instagram = `https://instagram.com/${primaryHandle.replace(/^@/, '')}`;
      }
      if (primarySpotify) socialLinks.spotify = primarySpotify;
      if (primaryTiktok) socialLinks.tiktok = primaryTiktok;

      const trackRecord = {
        id: trackId,
        ownerId: OWNER_HANDLE,
        title: item.title,
        artistDisplay: item.artistDisplay,
        artists: credits.length > 0 ? credits : [{ name: item.artistDisplay }],
        composerHandle: primaryHandle,
        genre: item.genre || 'Repertório',
        language: analysis.language || item.language || 'auto',
        sourceUrl: dl.sourceUrl || item.url,
        isOriginal: false,
        socialLinks: Object.keys(socialLinks).length > 0 ? socialLinks : undefined,
        defaultPitchSemitones: 0,
        musicalKey: analysis.detectedMusicalKey || 'Original',
        detectedMusicalKey: analysis.detectedMusicalKey || null,
        detectedBpm: analysis.detectedBpm || null,
        waveformPeaks: analysis.waveformPeaks || null,
        alignmentMethod: analysis.alignmentMethod || null,
        syncReport: analysis.syncReport || null,
        hasRealAudio: true,
        rawLyricsText: rawLyricsFinal,
        hasSeparateInstrumental: false,
        providedInstrumentalKey: null,
        processingProgress: {
          stage: 'completed',
          percent: 100,
          message:
            analysis.alignmentMethod === 'whisper-auto-transcribe'
              ? 'Letra transcrita e sincronizada automaticamente por IA (Whisper)!'
              : 'Separação na GTX 1050 Ti e sincronização concluídas!',
          usedGpu: Boolean(analysis.usedGpu),
        },
        status: 'ready_for_review',
        durationMs: analysis.durationMs,
        lufsIntegrated: analysis.lufsIntegrated,
        truePeakDbtp: analysis.truePeakDbtp,
        rawAudioKey,
        instrumentalKey: `tracks/${trackId}/instrumental.m4a`,
        vocalsKey: `tracks/${trackId}/vocals.m4a`,
        lyricsKey: `tracks/${trackId}/lyrics.json`,
        coverKey: null,
        verticalVideoKey: null,
        verticalVideoStatus: 'idle',
        origin: {
          rightsSource: 'bar_repertoire',
          uploadedBy: OWNER_HANDLE,
          authorizedAt: savedNow,
          notes: item.playlistTitle
            ? `Importado da playlist "${item.playlistTitle}" (YouTube) para revisão`
            : 'Importado em lote via YouTube para revisão no estúdio',
        },
        lyrics: analysis.lyrics,
        splits: [],
        contract: null,
        jobs: [
          {
            id: randomUUID(),
            trackId,
            jobType: 'stem_and_align',
            status: 'succeeded',
            createdAt: new Date(startedAtMs).toISOString(),
            finishedAt: savedNow,
          },
        ],
        catalogVersion: 1,
        createdAt: savedNow,
        updatedAt: savedNow,
      };

      // Read-modify-write atômico para preservar edições feitas em /compositor
      const freshState = readStudioState();
      freshState.tracks.push(trackRecord);
      freshState.tombstones = freshState.tombstones.filter((t) => t.trackId !== trackId);
      atomicWriteJson(STUDIO_STATE_FILE, freshState);

      doneCount++;
      item.status = 'done';
      item.message = `Pronta para revisar (${lyricsFound.source}; artista: ${artistSource}).`;
      item.updatedAt = savedNow;
      batch.updatedAt = savedNow;
      saveBatchesFile(batch);

      const elapsedSec = Math.round((Date.now() - startedAtMs) / 1000);
      console.log(
        `${tag} OK: ${item.artistDisplay} - ${item.title} | artista: ${artistSource} | letra: ${lyricsFound.source} | GPU: ${Boolean(analysis.usedGpu)} | ${elapsedSec}s`,
      );
    } catch (err) {
      failedCount++;
      const msg = err instanceof Error ? err.message : String(err);
      if (!existsSync(path.join(trackOutDir, 'instrumental.m4a'))) {
        try {
          rmSync(path.dirname(rawOutputPath), { recursive: true, force: true });
          rmSync(trackOutDir, { recursive: true, force: true });
        } catch {
          // ignora limpeza
        }
      }
      item.trackId = null;
      item.status = 'failed';
      item.error = msg;
      item.message = msg;
      item.updatedAt = new Date().toISOString();
      batch.updatedAt = item.updatedAt;
      saveBatchesFile(batch);
      console.error(`${tag} FAIL: ${item.artistDisplay} - ${item.title} -> ${msg}`);
    }
  }

  batch.status = 'completed';
  batch.finishedAt = new Date().toISOString();
  batch.updatedAt = batch.finishedAt;
  saveBatchesFile(batch);
  console.log(
    `[youtube:import] Lote finalizado! Prontas=${doneCount} | Puladas=${skippedCount} | Falhas=${failedCount}`,
  );
}

main().catch((err) => {
  console.error('[youtube:import] Erro fatal:', err);
  process.exit(1);
});
