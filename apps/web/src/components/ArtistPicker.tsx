'use client';

import { useEffect, useState } from 'react';

export interface ArtistSuggestion {
  id: string;
  name: string;
  instagramHandle: string;
  spotifyUrl: string;
  tiktokUrl: string;
  genre: string;
  pictureUrl: string;
  isOriginal: boolean;
  source: 'local' | 'deezer' | 'wikidata' | 'deezer+wikidata';
}

export interface ArtistPickerProps {
  query: string;
  onSelectArtist: (artist: ArtistSuggestion) => void;
  compact?: boolean;
}

const SOURCE_LABELS: Record<ArtistSuggestion['source'], { text: string; cls: string }> = {
  local: { text: 'Base Spotkê', cls: 'bg-emerald-500/20 text-emerald-300' },
  'deezer+wikidata': { text: 'Deezer + Wikidata', cls: 'bg-sky-500/20 text-sky-300' },
  deezer: { text: 'Deezer', cls: 'bg-violet-500/20 text-violet-300' },
  wikidata: { text: 'Wikidata', cls: 'bg-amber-500/20 text-amber-300' },
};

export function ArtistPicker({ query, onSelectArtist, compact = false }: ArtistPickerProps) {
  const [results, setResults] = useState<ArtistSuggestion[]>([]);
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Busca automática leve na base local do Spotkê conforme digita
  useEffect(() => {
    const clean = query.trim();
    if (!showDropdown && clean.length < 2) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(`/api/v1/artists?q=${encodeURIComponent(clean)}`, {
            cache: 'no-store',
          });
          if (!res.ok || cancelled) return;
          const data = (await res.json()) as { artists?: ArtistSuggestion[] };
          if (!cancelled && Array.isArray(data.artists)) {
            setResults((prev) => {
              // Mantém resultados online já buscados se ainda forem do mesmo termo
              const onlineKeep = prev.filter((p) => p.source !== 'local');
              if (onlineKeep.length > 0 && searchingOnline) return prev;
              return data.artists ?? [];
            });
          }
        } catch {
          // Ignora falha transitória de rede
        }
      })();
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, showDropdown, searchingOnline]);

  const handleOnlineSearch = async () => {
    const clean = query.trim();
    if (clean.length < 2) {
      setStatusNote('Digite pelo menos 2 letras no nome do artista para buscar online.');
      return;
    }
    setStatusNote(null);
    setSearchingOnline(true);
    setShowDropdown(true);
    try {
      const res = await fetch(
        `/api/v1/artists?q=${encodeURIComponent(clean)}&online=1`,
        { cache: 'no-store' },
      );
      if (!res.ok) {
        setStatusNote('Não foi possível consultar a busca online agora.');
        return;
      }
      const data = (await res.json()) as {
        artists?: ArtistSuggestion[];
        localCount?: number;
        onlineCount?: number;
      };
      const list = data.artists ?? [];
      setResults(list);
      if (list.length === 0) {
        setStatusNote(`Nenhum artista encontrado para "${clean}". Você pode preencher manualmente.`);
      } else {
        setStatusNote(
          `${list.length} sugestão(ões) (${data.localCount ?? 0} da base salva · ${data.onlineCount ?? 0} online).`,
        );
      }
    } catch {
      setStatusNote('Falha de conexão ao buscar artista online.');
    } finally {
      setSearchingOnline(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-zinc-400">
          {compact
            ? 'Sugestões da base salva ou busca gratuita (Deezer + Wikidata)'
            : 'Preenchimento rápido: artistas salvos no Spotkê ou busca online gratuita'}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowDropdown((cur) => !cur)}
            className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-bold text-zinc-200 hover:border-zinc-500"
          >
            {showDropdown ? 'Ocultar base' : 'Ver artistas salvos'}
          </button>
          <button
            type="button"
            disabled={searchingOnline}
            onClick={() => void handleOnlineSearch()}
            className="cursor-pointer rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-300 transition hover:bg-sky-500/25 disabled:opacity-50"
          >
            {searchingOnline ? 'Buscando...' : 'Buscar online (Deezer + Wikidata)'}
          </button>
        </div>
      </div>

      {statusNote && <p className="text-[11px] text-zinc-400">{statusNote}</p>}

      {showDropdown && results.length > 0 && (
        <div className="grid max-h-52 gap-1.5 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950 p-2 sm:grid-cols-2">
          {results.map((artist) => {
            const badge = SOURCE_LABELS[artist.source] ?? SOURCE_LABELS.local;
            return (
              <button
                key={`${artist.source}-${artist.id}`}
                type="button"
                onClick={() => {
                  onSelectArtist(artist);
                  setShowDropdown(false);
                  setStatusNote(`Selecionado: ${artist.name}`);
                }}
                className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-zinc-800 bg-zinc-900/70 p-2 text-left transition hover:border-amber-500/60 hover:bg-zinc-900"
              >
                {artist.pictureUrl ? (
                  <img
                    src={artist.pictureUrl}
                    alt={artist.name}
                    className="h-9 w-9 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-xs font-black text-zinc-300">
                    {artist.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <p className="truncate text-xs font-bold text-white">{artist.name}</p>
                    <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold ${badge.cls}`}>
                      {badge.text}
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-zinc-400">
                    {artist.instagramHandle || (artist.spotifyUrl ? 'Spotify disponível' : 'Sem @Instagram ainda')}
                    {artist.genre ? ` · ${artist.genre}` : ''}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
