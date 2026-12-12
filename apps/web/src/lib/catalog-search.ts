import type {
  CatalogSearchItem,
  CatalogSearchParams,
  CatalogSearchProvider,
  CatalogSearchResult,
  LyricsDocument,
} from '@spotke/shared';

export interface SearchableTrack extends CatalogSearchItem {
  composerHandle: string;
  socialLinks: {
    instagram?: string;
    spotify?: string;
    tiktok?: string;
  };
  lyricsSnippet?: string;
  lyrics?: LyricsDocument;
}

/** Remove acentos e normaliza para minúsculas, espelhando `unaccent()` do PostgreSQL. */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

export class InMemoryCatalogSearchProvider implements CatalogSearchProvider {
  constructor(private readonly getTracks: () => readonly SearchableTrack[]) {}

  async search(params: CatalogSearchParams): Promise<CatalogSearchResult> {
    const normalizedQuery = params.query ? normalizeSearchText(params.query) : '';
    const tokens = normalizedQuery.split(/\s+/).filter(Boolean);

    const matched = this.getTracks().filter((track) => {
      if (params.onlyOriginals && !track.isOriginal) {
        return false;
      }
      if (
        params.genre &&
        normalizeSearchText(track.genre) !== normalizeSearchText(params.genre)
      ) {
        return false;
      }
      if (tokens.length === 0) {
        return true;
      }

      const haystack = normalizeSearchText(
        `${track.title} ${track.artistDisplay} ${track.genre} ${track.lyricsSnippet ?? ''}`,
      );
      return tokens.every((token) => haystack.includes(token));
    });

    const slice = matched.slice(params.offset, params.offset + params.limit);

    return {
      items: slice,
      totalEstimate: matched.length,
      provider: 'postgres_trgm',
    };
  }
}
