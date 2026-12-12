-- DDL complementar para execução no PostgreSQL (Supabase) após a migration inicial do Drizzle.
-- 1. Extensões de busca tolerante a acentos e similaridade trigram
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- Wrapper imutável para indexação GIN de texto sem acento em `tracks`
CREATE OR REPLACE FUNCTION public.spotke_immutable_unaccent(input text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT public.unaccent('public.unaccent', input);
$$;

CREATE INDEX IF NOT EXISTS tracks_search_trgm_idx
ON public.tracks
USING GIN ((public.spotke_immutable_unaccent(title || ' ' || artist_display)) gin_trgm_ops);

-- 2. Referência de particionamento mensal (Fase 2 / Alto Volume) para `play_events`
-- e `composer_engagement_events`:
-- Em ambiente de produção de alto volume, provisionar as tabelas-mãe com:
--   PARTITION BY RANGE (started_at)  -- para play_events
--   PARTITION BY RANGE (created_at)  -- para composer_engagement_events
-- e criar partições mensais automatizadas (ex.: play_events_2026_12, play_events_2027_01).
