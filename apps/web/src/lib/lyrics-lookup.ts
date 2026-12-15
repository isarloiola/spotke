import { normalizeSearchText } from './catalog-search';

export interface LyricsSearchQuery {
  title: string;
  artist?: string;
  durationMs?: number | null;
}

export interface LyricsSearchCandidate {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number | null;
  lyrics: string;
  source: 'lrclib' | 'lyrics.ovh';
}

export interface LyricsSearchResult {
  best: LyricsSearchCandidate | null;
  candidates: LyricsSearchCandidate[];
}

interface LrclibItem {
  id?: number | string;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

export function cleanLyricsText(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function stripLrcTimestamps(syncedLyrics: string): string {
  const cleaned = syncedLyrics
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^\s*(?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+\s*/g, '').trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && (arr[idx - 1] ?? '').length > 0))
    .join('\n');
  return cleanLyricsText(cleaned);
}

async function queryLrclib(url: string): Promise<LrclibItem[]> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Spotke/0.1 (https://spotke.com.br)' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    return Array.isArray(data) ? (data as LrclibItem[]) : [];
  } catch {
    return [];
  }
}

async function queryLyricsOvh(artist: string, title: string): Promise<string | null> {
  try {
    const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Spotke/0.1 (https://spotke.com.br)' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { lyrics?: unknown };
    if (typeof payload.lyrics !== 'string') return null;
    const cleaned = cleanLyricsText(payload.lyrics);
    return cleaned.length >= 20 ? cleaned : null;
  } catch {
    return null;
  }
}

export async function searchTrackLyrics(query: LyricsSearchQuery): Promise<LyricsSearchResult> {
  const cleanTitle = query.title.trim();
  const cleanArtist = (query.artist ?? '').trim();
  if (cleanTitle.length < 2) {
    return { best: null, candidates: [] };
  }

  const structuredParams = new URLSearchParams({ track_name: cleanTitle });
  if (cleanArtist) {
    structuredParams.set('artist_name', cleanArtist);
  }

  let items = await queryLrclib(`https://lrclib.net/api/search?${structuredParams.toString()}`);

  if (items.length === 0) {
    const broadTerm = cleanArtist ? `${cleanArtist} ${cleanTitle}` : cleanTitle;
    items = await queryLrclib(
      `https://lrclib.net/api/search?q=${encodeURIComponent(broadTerm)}`,
    );
  }

  const normTitle = normalizeSearchText(cleanTitle);
  const normArtist = normalizeSearchText(cleanArtist);
  const targetSec =
    typeof query.durationMs === 'number' && query.durationMs > 0
      ? Math.round(query.durationMs / 1000)
      : null;

  const scored: Array<{ score: number; candidate: LyricsSearchCandidate }> = [];
  const seenLyrics = new Set<string>();

  for (const item of items) {
    if (item.instrumental) continue;
    const hasPlain = typeof item.plainLyrics === 'string' && item.plainLyrics.trim().length > 0;
    const rawText = hasPlain
      ? cleanLyricsText(item.plainLyrics!)
      : typeof item.syncedLyrics === 'string'
        ? stripLrcTimestamps(item.syncedLyrics)
        : '';

    if (rawText.length < 20) continue;

    const dedupKey = normalizeSearchText(rawText).slice(0, 200);
    if (seenLyrics.has(dedupKey)) continue;
    seenLyrics.add(dedupKey);

    const itemTitle = item.trackName?.trim() || cleanTitle;
    const itemArtist = item.artistName?.trim() || cleanArtist || 'Desconhecido';
    const normItemTitle = normalizeSearchText(itemTitle);
    const normItemArtist = normalizeSearchText(itemArtist);
    const durationSec =
      typeof item.duration === 'number' && Number.isFinite(item.duration) && item.duration > 0
        ? Math.round(item.duration)
        : null;

    let score = hasPlain ? 50 : 0;
    if (normItemTitle === normTitle) {
      score += 1000;
    } else if (normItemTitle.includes(normTitle) || normTitle.includes(normItemTitle)) {
      score += 300;
    }

    if (normArtist) {
      if (normItemArtist === normArtist) {
        score += 1000;
      } else if (normItemArtist.includes(normArtist) || normArtist.includes(normItemArtist)) {
        score += 300;
      }
    }

    if (targetSec !== null && durationSec !== null) {
      const diff = Math.abs(durationSec - targetSec);
      if (diff <= 3) score += 500;
      else if (diff <= 10) score += 250;
      else if (diff <= 25) score += 100;
    }

    scored.push({
      score,
      candidate: {
        id: `lrclib-${String(item.id ?? scored.length + 1)}`,
        title: itemTitle,
        artist: itemArtist,
        album: item.albumName?.trim() || '',
        durationSec,
        lyrics: rawText,
        source: 'lrclib',
      },
    });
  }

  let candidates = scored
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.candidate)
    .slice(0, 5);

  if (candidates.length === 0 && cleanArtist) {
    const ovhLyrics = await queryLyricsOvh(cleanArtist, cleanTitle);
    if (ovhLyrics) {
      candidates = [
        {
          id: 'lyricsovh-1',
          title: cleanTitle,
          artist: cleanArtist,
          album: '',
          durationSec: null,
          lyrics: ovhLyrics,
          source: 'lyrics.ovh',
        },
      ];
    }
  }

  return {
    best: candidates[0] ?? null,
    candidates,
  };
}
