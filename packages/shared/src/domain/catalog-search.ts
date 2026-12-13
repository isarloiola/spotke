export interface CatalogSearchParams {
  barId: string;
  query?: string;
  genre?: string;
  onlyOriginals?: boolean;
  limit: number;
  offset: number;
}

export interface CatalogSearchItem {
  trackId: string;
  title: string;
  artistDisplay: string;
  genre: string;
  isOriginal: boolean;
  durationMs: number;
  catalogVersion: number;
  defaultPitchSemitones?: number;
  musicalKey?: string;
  detectedMusicalKey?: string;
  detectedBpm?: number;
  hasRealAudio?: boolean;
  instrumentalUrl?: string;
  vocalsUrl?: string;
}

export interface CatalogSearchResult {
  items: CatalogSearchItem[];
  totalEstimate: number;
  provider: 'postgres_trgm' | 'typesense' | 'meilisearch';
}

/**
 * Contrato desacoplado de busca no catálogo para permitir iniciar com PostgreSQL
 * (`pg_trgm` + `unaccent`) na Fase 1 e plugar Typesense/Meilisearch na Fase 2.
 */
export interface CatalogSearchProvider {
  search(params: CatalogSearchParams): Promise<CatalogSearchResult>;
}
