'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';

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
  value: string;
  onChange: (name: string) => void;
  onSelectArtist: (artist: ArtistSuggestion) => void;
  selectedPictureUrl?: string;
  inputId?: string;
  required?: boolean;
  placeholder?: string;
  compact?: boolean;
}

const SOURCE_LABELS: Record<ArtistSuggestion['source'], { text: string; cls: string }> = {
  local: { text: 'Base salva', cls: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' },
  'deezer+wikidata': { text: 'Deezer + Wikidata', cls: 'bg-sky-500/15 text-sky-300 border border-sky-500/30' },
  deezer: { text: 'Deezer', cls: 'bg-violet-500/15 text-violet-300 border border-violet-500/30' },
  wikidata: { text: 'Wikidata', cls: 'bg-amber-500/15 text-amber-300 border border-amber-500/30' },
};

export function ArtistPicker({
  value,
  onChange,
  onSelectArtist,
  selectedPictureUrl,
  inputId,
  required = false,
  placeholder = 'Ex.: Lil Peep, MORADA, Anitta ou seu nome artístico',
  compact = false,
}: ArtistPickerProps) {
  const generatedId = useId();
  const fieldId = inputId ?? `artist-combobox-${generatedId}`;
  const listboxId = `${fieldId}-listbox`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastOnlineQueryRef = useRef<string>('');
  const suppressAutoSearchRef = useRef<string | null>(null);

  const [results, setResults] = useState<ArtistSuggestion[]>([]);
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [loadingLocal, setLoadingLocal] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const abortPending = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  const fetchLocalArtists = useCallback(
    async (rawQuery: string, openOnFinish = false) => {
      const clean = rawQuery.trim();
      const seq = ++requestSeqRef.current;
      abortPending();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setLoadingLocal(true);

      try {
        const res = await fetch(`/api/v1/artists?q=${encodeURIComponent(clean)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok || seq !== requestSeqRef.current) return;
        const data = (await res.json()) as { artists?: ArtistSuggestion[] };
        if (seq !== requestSeqRef.current) return;
        const list = Array.isArray(data.artists) ? data.artists : [];
        setResults(list);
        if (openOnFinish) {
          setShowDropdown(true);
          setStatusNote(
            list.length > 0
              ? `${list.length} artista(s) salvo(s) na base do Spotkê.`
              : 'Nenhum artista salvo ainda — digite um nome para buscar online.',
          );
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      } finally {
        if (seq === requestSeqRef.current) {
          setLoadingLocal(false);
        }
      }
    },
    [abortPending],
  );

  const runOnlineSearch = useCallback(
    async (rawQuery: string) => {
      const clean = rawQuery.trim();
      if (clean.length < 2) {
        setStatusNote('Digite pelo menos 2 letras no nome do artista para procurar online.');
        await fetchLocalArtists('', true);
        return;
      }

      const seq = ++requestSeqRef.current;
      abortPending();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setSearchingOnline(true);
      setShowDropdown(true);
      setStatusNote(`Buscando "${clean}" na base salva, Deezer e Wikidata...`);

      try {
        const res = await fetch(
          `/api/v1/artists?q=${encodeURIComponent(clean)}&online=1`,
          {
            cache: 'no-store',
            signal: controller.signal,
          },
        );
        if (!res.ok || seq !== requestSeqRef.current) {
          if (seq === requestSeqRef.current) {
            setStatusNote('Não foi possível consultar a busca online agora.');
          }
          return;
        }

        const data = (await res.json()) as {
          artists?: ArtistSuggestion[];
          localCount?: number;
          onlineCount?: number;
        };
        if (seq !== requestSeqRef.current) return;

        const list = Array.isArray(data.artists) ? data.artists : [];
        lastOnlineQueryRef.current = clean;
        setResults(list);
        setShowDropdown(true);

        if (list.length === 0) {
          setStatusNote(
            `Nenhum perfil encontrado para "${clean}". Você pode continuar com esse nome manualmente.`,
          );
        } else {
          setStatusNote(
            `${list.length} sugestão(ões) encontrada(s) (${data.localCount ?? 0} salva(s) · ${data.onlineCount ?? 0} online).`,
          );
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (seq === requestSeqRef.current) {
          setStatusNote('Falha de conexão ao buscar artista online.');
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setSearchingOnline(false);
        }
      }
    },
    [abortPending, fetchLocalArtists],
  );

  // Busca leve local + debounce automático online sem sobrescrever resultados online recentes
  useEffect(() => {
    const clean = value.trim();

    if (suppressAutoSearchRef.current && suppressAutoSearchRef.current === clean) {
      return;
    }
    suppressAutoSearchRef.current = null;

    if (clean.length < 2) {
      lastOnlineQueryRef.current = '';
      setStatusNote(null);
      return;
    }

    if (lastOnlineQueryRef.current === clean) {
      return;
    }

    const localTimer = setTimeout(() => {
      if (lastOnlineQueryRef.current !== clean) {
        void fetchLocalArtists(clean, false);
      }
    }, 150);

    const onlineTimer = setTimeout(() => {
      if (lastOnlineQueryRef.current !== clean) {
        void runOnlineSearch(clean);
      }
    }, 450);

    return () => {
      clearTimeout(localTimer);
      clearTimeout(onlineTimer);
    };
  }, [value, fetchLocalArtists, runOnlineSearch]);

  // Cancela requisições ao desmontar
  useEffect(() => () => abortPending(), [abortPending]);

  // Fecha o dropdown ao clicar fora do combobox
  useEffect(() => {
    if (!showDropdown) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [showDropdown]);

  const handleSelect = (artist: ArtistSuggestion) => {
    suppressAutoSearchRef.current = artist.name.trim();
    lastOnlineQueryRef.current = artist.name.trim();
    abortPending();
    setSearchingOnline(false);
    setShowDropdown(false);
    setStatusNote(`Selecionado: ${artist.name}`);
    onSelectArtist(artist);
  };

  return (
    <div ref={containerRef} className="relative space-y-1.5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          {selectedPictureUrl ? (
            <img
              src={selectedPictureUrl}
              alt={value || 'Artista'}
              className="pointer-events-none absolute top-1/2 left-2.5 h-6 w-6 -translate-y-1/2 rounded-full object-cover ring-1 ring-zinc-700"
            />
          ) : (
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              fill="currentColor"
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-500"
            >
              <path
                fillRule="evenodd"
                d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z"
                clipRule="evenodd"
              />
            </svg>
          )}
          <input
            id={fieldId}
            type="text"
            role="combobox"
            aria-expanded={showDropdown}
            aria-controls={listboxId}
            aria-autocomplete="list"
            required={required}
            autoComplete="off"
            placeholder={placeholder}
            value={value}
            onFocus={() => {
              if (results.length > 0) setShowDropdown(true);
            }}
            onChange={(e) => {
              suppressAutoSearchRef.current = null;
              lastOnlineQueryRef.current = '';
              onChange(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setShowDropdown(false);
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                void runOnlineSearch(value);
              }
            }}
            className={`w-full rounded-xl border border-zinc-700 bg-zinc-950 py-2.5 pr-8 ${
              selectedPictureUrl ? 'pl-10' : 'pl-9'
            } text-sm text-white placeholder:text-zinc-500 focus:border-sky-400 focus:outline-none`}
          />
          {value.length > 0 && (
            <button
              type="button"
              aria-label="Limpar artista"
              onClick={() => {
                suppressAutoSearchRef.current = null;
                lastOnlineQueryRef.current = '';
                onChange('');
                setResults([]);
                setStatusNote(null);
                setShowDropdown(false);
              }}
              className="absolute top-1/2 right-2.5 flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-xs font-bold text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              ×
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={searchingOnline}
            onClick={() => void runOnlineSearch(value)}
            className="cursor-pointer rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 py-2.5 text-xs font-extrabold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
          >
            {searchingOnline ? 'Procurando...' : 'Procurar artista'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (showDropdown) {
                setShowDropdown(false);
              } else {
                void fetchLocalArtists(value, true);
              }
            }}
            className="cursor-pointer rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-xs font-bold text-zinc-300 transition hover:border-zinc-500 hover:text-white"
          >
            {showDropdown ? 'Fechar' : compact ? 'Salvos' : 'Artistas salvos'}
          </button>
        </div>
      </div>

      {statusNote && (
        <p className="text-[11px] text-zinc-400" aria-live="polite">
          {statusNote}
        </p>
      )}

      {showDropdown && (
        <div
          id={listboxId}
          role="listbox"
          className="z-20 max-h-64 overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-950 p-2 shadow-2xl"
        >
          {searchingOnline && results.length === 0 ? (
            <div className="flex items-center gap-2 px-3 py-4 text-xs text-sky-300">
              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-sky-400 border-t-transparent" />
              Buscando &ldquo;{value.trim()}&rdquo; no Deezer e Wikidata...
            </div>
          ) : loadingLocal && results.length === 0 ? (
            <div className="px-3 py-3 text-xs text-zinc-400">Consultando artistas salvos...</div>
          ) : results.length === 0 ? (
            <div className="px-3 py-3 text-xs text-zinc-400">
              {value.trim().length >= 2
                ? `Nenhum perfil encontrado para "${value.trim()}". Você pode manter esse nome manualmente.`
                : 'Nenhum artista salvo ainda. Digite o nome acima e clique em "Procurar artista".'}
            </div>
          ) : (
            <div className="grid gap-1.5 sm:grid-cols-2">
              {results.map((artist) => {
                const badge = SOURCE_LABELS[artist.source] ?? SOURCE_LABELS.local;
                return (
                  <button
                    key={`${artist.source}-${artist.id}`}
                    type="button"
                    role="option"
                    aria-selected={value.trim().toLowerCase() === artist.name.trim().toLowerCase()}
                    onClick={() => handleSelect(artist)}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-zinc-800 bg-zinc-900/70 p-2 text-left transition hover:border-sky-400/70 hover:bg-zinc-900"
                  >
                    {artist.pictureUrl ? (
                      <img
                        src={artist.pictureUrl}
                        alt={artist.name}
                        className="h-10 w-10 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-xs font-black text-zinc-300">
                        {artist.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <p className="truncate text-xs font-bold text-white">{artist.name}</p>
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold ${badge.cls}`}>
                          {badge.text}
                        </span>
                      </div>
                      <p className="truncate text-[11px] text-zinc-400">
                        {artist.instagramHandle ||
                          (artist.spotifyUrl ? 'Spotify vinculado' : 'Sem @Instagram cadastrado')}
                        {artist.genre ? ` · ${artist.genre}` : ''}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
