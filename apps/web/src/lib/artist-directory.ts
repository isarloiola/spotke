import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeSearchText } from './catalog-search';
import { findRepoRoot } from './local-media-storage';

export interface ArtistProfileRecord {
  id: string;
  name: string;
  normalizedName: string;
  instagramHandle: string;
  spotifyUrl: string;
  tiktokUrl: string;
  genre: string;
  pictureUrl: string;
  isOriginal: boolean;
  source: 'local' | 'deezer' | 'wikidata' | 'deezer+wikidata';
  updatedAt: string;
}

export interface UpsertArtistInput {
  name: string;
  instagramHandle?: string | null;
  spotifyUrl?: string | null;
  tiktokUrl?: string | null;
  genre?: string | null;
  pictureUrl?: string | null;
  isOriginal?: boolean;
}

export function normalizeInstagramHandle(raw?: string | null): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return '';

  const urlMatch = /^https?:\/\/(?:www\.)?instagram\.com\/([^/?#]+)/i.exec(trimmed);
  if (urlMatch?.[1]) {
    const cleanSlug = urlMatch[1].replace(/^@+/, '').trim();
    return cleanSlug ? `@${cleanSlug}` : '';
  }

  const stripped = trimmed.replace(/^@+/, '').replace(/\s+/g, '');
  return stripped ? `@${stripped}` : '';
}

function normalizeOptionalUrl(raw?: string | null): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export class ArtistDirectoryService {
  private readonly artists = new Map<string, ArtistProfileRecord>();
  private readonly persistToDisk: boolean;
  private readonly storageFile: string;

  constructor(options?: { persistToDisk?: boolean }) {
    const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
    this.persistToDisk = options?.persistToDisk ?? !isTestEnv;
    this.storageFile = path.join(findRepoRoot(), 'data', 'artists.json');
    this.loadOrSeed();
  }

  private loadOrSeed(): void {
    if (this.persistToDisk && existsSync(this.storageFile)) {
      try {
        const raw = readFileSync(this.storageFile, 'utf8');
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item === 'object' && typeof (item as ArtistProfileRecord).name === 'string') {
              const rec = item as ArtistProfileRecord;
              const norm = normalizeSearchText(rec.name);
              if (norm) {
                this.artists.set(norm, {
                  ...rec,
                  normalizedName: norm,
                  instagramHandle: normalizeInstagramHandle(rec.instagramHandle),
                  source: 'local',
                });
              }
            }
          }
          if (this.artists.size > 0) return;
        }
      } catch {
        // Cai para seed padrão caso o arquivo esteja corrompido
      }
    }

    const nowIso = new Date().toISOString();
    const starterArtists: Array<Omit<ArtistProfileRecord, 'normalizedName' | 'updatedAt' | 'source'>> = [
      {
        id: 'artist-seed-joao',
        name: 'João da Viola',
        instagramHandle: '@joaodaviola',
        spotifyUrl: '',
        tiktokUrl: '',
        genre: 'Sertanejo / Modão',
        pictureUrl: '',
        isOriginal: true,
      },
      {
        id: 'artist-seed-marina',
        name: 'Marina Ribeiro',
        instagramHandle: '@marinaribeiro',
        spotifyUrl: '',
        tiktokUrl: '',
        genre: 'Pagode / Samba',
        pictureUrl: '',
        isOriginal: true,
      },
      {
        id: 'artist-seed-estrada',
        name: 'Banda Estrada Real',
        instagramHandle: '@bandaestradareal',
        spotifyUrl: '',
        tiktokUrl: '',
        genre: 'Pop Rock / MPB',
        pictureUrl: '',
        isOriginal: true,
      },
      {
        id: 'artist-seed-morada',
        name: 'MORADA',
        instagramHandle: '@moradaoficial',
        spotifyUrl: '',
        tiktokUrl: '',
        genre: 'Gospel / Worship',
        pictureUrl: '',
        isOriginal: false,
      },
    ];

    for (const entry of starterArtists) {
      const norm = normalizeSearchText(entry.name);
      this.artists.set(norm, {
        ...entry,
        normalizedName: norm,
        source: 'local',
        updatedAt: nowIso,
      });
    }
    this.saveToDisk();
  }

  private saveToDisk(): void {
    if (!this.persistToDisk) return;
    try {
      mkdirSync(path.dirname(this.storageFile), { recursive: true });
      const list = Array.from(this.artists.values()).sort((a, b) =>
        a.name.localeCompare(b.name, 'pt-BR'),
      );
      writeFileSync(this.storageFile, JSON.stringify(list, null, 2), 'utf8');
    } catch {
      // Ignora erro de escrita transitório em ambiente local
    }
  }

  searchLocal(query = '', limit = 8): ArtistProfileRecord[] {
    const tokens = normalizeSearchText(query).split(/\s+/).filter(Boolean);
    const all = Array.from(this.artists.values());
    const matched =
      tokens.length === 0
        ? all
        : all.filter((artist) => {
            const haystack = normalizeSearchText(
              `${artist.name} ${artist.instagramHandle} ${artist.genre}`,
            );
            return tokens.every((t) => haystack.includes(t));
          });

    return matched
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, Math.max(1, limit));
  }

  upsertArtist(input: UpsertArtistInput): ArtistProfileRecord {
    const cleanName = input.name.trim();
    const norm = normalizeSearchText(cleanName);
    if (!norm) {
      throw new Error('Nome do artista é obrigatório.');
    }

    const existing = this.artists.get(norm);
    const nowIso = new Date().toISOString();
    const nextInstagram =
      typeof input.instagramHandle === 'string'
        ? normalizeInstagramHandle(input.instagramHandle)
        : (existing?.instagramHandle ?? '');

    const record: ArtistProfileRecord = {
      id: existing?.id ?? randomUUID(),
      name: cleanName,
      normalizedName: norm,
      instagramHandle: nextInstagram,
      spotifyUrl:
        typeof input.spotifyUrl === 'string'
          ? normalizeOptionalUrl(input.spotifyUrl)
          : (existing?.spotifyUrl ?? ''),
      tiktokUrl:
        typeof input.tiktokUrl === 'string'
          ? normalizeOptionalUrl(input.tiktokUrl)
          : (existing?.tiktokUrl ?? ''),
      genre:
        typeof input.genre === 'string' && input.genre.trim()
          ? input.genre.trim()
          : (existing?.genre ?? ''),
      pictureUrl:
        typeof input.pictureUrl === 'string' && input.pictureUrl.trim()
          ? input.pictureUrl.trim()
          : (existing?.pictureUrl ?? ''),
      isOriginal:
        typeof input.isOriginal === 'boolean'
          ? input.isOriginal
          : (existing?.isOriginal ?? true),
      source: 'local',
      updatedAt: nowIso,
    };

    this.artists.set(norm, record);
    this.saveToDisk();
    return record;
  }

  private async fetchDeezerArtists(query: string, limit: number): Promise<ArtistProfileRecord[]> {
    try {
      const url = `https://api.deezer.com/search/artist?q=${encodeURIComponent(query)}&limit=${limit}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Spotke/0.1 (https://spotke.com.br)' },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) return [];
      const payload = (await res.json()) as {
        data?: Array<{
          id?: number | string;
          name?: string;
          picture_medium?: string;
          picture?: string;
        }>;
      };
      const nowIso = new Date().toISOString();
      const out: ArtistProfileRecord[] = [];
      for (const item of payload.data ?? []) {
        const name = item.name?.trim();
        if (!name) continue;
        const norm = normalizeSearchText(name);
        if (!norm) continue;
        out.push({
          id: `deezer-${String(item.id ?? norm)}`,
          name,
          normalizedName: norm,
          instagramHandle: '',
          spotifyUrl: '',
          tiktokUrl: '',
          genre: '',
          pictureUrl: item.picture_medium ?? item.picture ?? '',
          isOriginal: false,
          source: 'deezer',
          updatedAt: nowIso,
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  private async fetchWikidataArtists(query: string): Promise<ArtistProfileRecord[]> {
    try {
      const searchUrl = `https://www.wikidata.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        `${query} haswbstatement:P1902`,
      )}&format=json&srlimit=5`;
      const searchRes = await fetch(searchUrl, {
        headers: { 'User-Agent': 'Spotke/0.1 (https://spotke.com.br)' },
        signal: AbortSignal.timeout(4500),
      });
      if (!searchRes.ok) return [];
      const searchData = (await searchRes.json()) as {
        query?: { search?: Array<{ title?: string }> };
      };
      const qIds = (searchData.query?.search ?? [])
        .map((s) => s.title?.trim())
        .filter((id): id is string => Boolean(id && /^Q\d+$/.test(id)));

      if (qIds.length === 0) return [];

      const entUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${qIds.join(
        '|',
      )}&props=labels|descriptions|claims&languages=pt|en&format=json`;
      const entRes = await fetch(entUrl, {
        headers: { 'User-Agent': 'Spotke/0.1 (https://spotke.com.br)' },
        signal: AbortSignal.timeout(4500),
      });
      if (!entRes.ok) return [];

      const entData = (await entRes.json()) as {
        entities?: Record<
          string,
          {
            id?: string;
            labels?: Record<string, { value?: string }>;
            descriptions?: Record<string, { value?: string }>;
            claims?: Record<
              string,
              Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>
            >;
          }
        >;
      };

      const readClaimStr = (
        claims: Record<string, Array<{ mainsnak?: { datavalue?: { value?: unknown } } }>> | undefined,
        prop: string,
      ): string => {
        const val = claims?.[prop]?.[0]?.mainsnak?.datavalue?.value;
        return typeof val === 'string' ? val.trim() : '';
      };

      const nowIso = new Date().toISOString();
      const out: ArtistProfileRecord[] = [];

      for (const qId of qIds) {
        const entity = entData.entities?.[qId];
        if (!entity) continue;
        const name =
          entity.labels?.pt?.value?.trim() || entity.labels?.en?.value?.trim() || '';
        if (!name) continue;
        const norm = normalizeSearchText(name);
        if (!norm) continue;

        const igRaw = readClaimStr(entity.claims, 'P2003');
        const spotifyId = readClaimStr(entity.claims, 'P1902');
        const tiktokRaw = readClaimStr(entity.claims, 'P7085');

        out.push({
          id: `wikidata-${qId}`,
          name,
          normalizedName: norm,
          instagramHandle: igRaw ? normalizeInstagramHandle(igRaw) : '',
          spotifyUrl: spotifyId ? `https://open.spotify.com/artist/${spotifyId}` : '',
          tiktokUrl: tiktokRaw ? `https://tiktok.com/@${tiktokRaw.replace(/^@+/, '')}` : '',
          genre: '',
          pictureUrl: '',
          isOriginal: false,
          source: 'wikidata',
          updatedAt: nowIso,
        });
      }
      return out;
    } catch {
      return [];
    }
  }

  async searchOnline(query: string, limit = 6): Promise<ArtistProfileRecord[]> {
    const cleanQuery = query.trim();
    if (cleanQuery.length < 2) return [];

    const [deezerHits, wikiHits] = await Promise.all([
      this.fetchDeezerArtists(cleanQuery, limit),
      this.fetchWikidataArtists(cleanQuery),
    ]);

    const merged = new Map<string, ArtistProfileRecord>();

    for (const hit of wikiHits) {
      merged.set(hit.normalizedName, hit);
    }

    for (const dz of deezerHits) {
      const existing = merged.get(dz.normalizedName);
      if (existing) {
        merged.set(dz.normalizedName, {
          ...existing,
          name: dz.name || existing.name,
          pictureUrl: dz.pictureUrl || existing.pictureUrl,
          source: 'deezer+wikidata',
        });
      } else {
        merged.set(dz.normalizedName, dz);
      }
    }

    return Array.from(merged.values()).slice(0, Math.max(1, limit));
  }
}

const globalForArtists = globalThis as unknown as {
  __spotkeArtistDirectory?: ArtistDirectoryService;
};

export function getArtistDirectoryService(): ArtistDirectoryService {
  if (!globalForArtists.__spotkeArtistDirectory) {
    globalForArtists.__spotkeArtistDirectory = new ArtistDirectoryService();
  } else if (
    Object.getPrototypeOf(globalForArtists.__spotkeArtistDirectory) !==
    ArtistDirectoryService.prototype
  ) {
    Object.setPrototypeOf(
      globalForArtists.__spotkeArtistDirectory,
      ArtistDirectoryService.prototype,
    );
  }
  return globalForArtists.__spotkeArtistDirectory;
}
