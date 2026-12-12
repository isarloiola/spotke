'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

interface PublicUserView {
  id: string;
  name: string;
  email: string;
}

interface CatalogItem {
  trackId: string;
  title: string;
  artistDisplay: string;
  composerHandle: string;
  genre: string;
  isOriginal: boolean;
  durationMs: number;
  socialLinks: {
    instagram?: string;
    spotify?: string;
    tiktok?: string;
  };
}

interface QueueItemView {
  id: string;
  trackId: string;
  trackTitle: string;
  artistDisplay: string;
  composerHandle: string;
  isOriginal: boolean;
  socialLinks: {
    instagram?: string;
    spotify?: string;
    tiktok?: string;
  };
  singerName: string;
  tableLabel?: string;
  status: string;
  position: number;
}

interface QueueSnapshot {
  bar: {
    id: string;
    slug: string;
    name: string;
    moderationMode: boolean;
    maxActiveRequestsPerGuest: number;
  };
  nowPlaying: QueueItemView | null;
  queued: QueueItemView[];
  pendingApproval: QueueItemView[];
  lastCompleted: QueueItemView | null;
  myActiveRequestsCount: number;
}

export interface MesaClientProps {
  barSlug: string;
  initialTable?: string;
}

function formatDuration(ms: number): string {
  const sec = Math.floor(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function MesaClient({ barSlug, initialTable = '' }: MesaClientProps) {
  const [user, setUser] = useState<PublicUserView | null>(null);
  const [singerName, setSingerName] = useState('');
  const [tableLabel, setTableLabel] = useState(initialTable);

  const [activeTab, setActiveTab] = useState<'songs' | 'queue'>('songs');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyOriginals, setOnlyOriginals] = useState(false);

  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [queue, setQueue] = useState<QueueSnapshot | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [applausePulse, setApplausePulse] = useState(0);
  const [engagedPlatform, setEngagedPlatform] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  // Modal/Sheet de Login / Cadastro
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Sheet rápido quando convidado sem nome toca em "Cantar"
  const [pendingTrack, setPendingTrack] = useState<CatalogItem | null>(null);

  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchCatalog = useCallback(
    async (q: string, originals: boolean) => {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (originals) params.set('onlyOriginals', 'true');
      const res = await fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/catalog?${params}`);
      if (res.ok) {
        const data = (await res.json()) as { items: CatalogItem[] };
        setCatalog(data.items);
      }
    },
    [barSlug],
  );

  const fetchQueue = useCallback(async () => {
    const res = await fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/queue`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const data = (await res.json()) as QueueSnapshot;
      setQueue(data);
    }
  }, [barSlug]);

  const fetchMe = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/auth/me', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { user: PublicUserView | null };
        setUser(data.user);
        if (data.user) {
          setSingerName(data.user.name);
        }
      }
    } catch {
      // Mantém uso como convidado se falhar
    }
  }, []);

  useEffect(() => {
    try {
      const savedName = localStorage.getItem('spotke_guest_name');
      if (savedName) setSingerName(savedName);
    } catch {
      // Ignora restrição de storage
    }
    void fetchMe();
    void fetchQueue();
    void fetchCatalog('', false);
  }, [fetchMe, fetchCatalog, fetchQueue]);

  // Busca com debounce suave
  useEffect(() => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    searchTimerRef.current = setTimeout(() => {
      void fetchCatalog(searchQuery, onlyOriginals);
    }, 180);
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, [searchQuery, onlyOriginals, fetchCatalog]);

  // Atualizações em tempo real via SSE
  useEffect(() => {
    const es = new EventSource(`/api/v1/bars/${encodeURIComponent(barSlug)}/stream`);
    es.addEventListener('queue.updated', () => {
      void fetchQueue();
    });
    es.addEventListener('catalog.updated', () => {
      void fetchCatalog(searchQuery, onlyOriginals);
    });
    es.addEventListener('applause.burst', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as { count?: number };
        setApplausePulse((prev) => prev + (payload.count ?? 1));
      } catch {
        // Ignora
      }
    });
    return () => {
      es.close();
    };
  }, [barSlug, fetchQueue, fetchCatalog, searchQuery, onlyOriginals]);

  const submitTrackRequest = async (track: CatalogItem, explicitName?: string) => {
    const effectiveName = (explicitName ?? (user?.name || singerName)).trim();
    if (!effectiveName) {
      setPendingTrack(track);
      return;
    }

    try {
      localStorage.setItem('spotke_guest_name', effectiveName);
    } catch {
      // Ignora
    }

    setSubmittingId(track.trackId);
    setFeedback(null);

    try {
      const res = await fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackId: track.trackId,
          singerName: effectiveName,
          tableLabel: tableLabel.trim() || undefined,
        }),
      });

      const body = (await res.json()) as {
        item?: QueueItemView;
        error?: { message?: string };
      };

      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: body.error?.message ?? 'Não foi possível pedir esta música.',
        });
      } else {
        setPendingTrack(null);
        setFeedback({
          type: 'ok',
          text:
            body.item?.status === 'playing'
              ? `"${track.title}" já vai começar na TV!`
              : body.item?.status === 'pending_approval'
                ? `"${track.title}" enviada para liberação do bar!`
                : `"${track.title}" adicionada na fila!`,
        });
        await fetchQueue();
      }
    } catch {
      setFeedback({ type: 'err', text: 'Falha de conexão com o bar. Tente novamente.' });
    } finally {
      setSubmittingId(null);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSubmitting(true);

    try {
      const endpoint = authMode === 'register' ? '/api/v1/auth/register' : '/api/v1/auth/login';
      const payload =
        authMode === 'register'
          ? { name: authName.trim(), email: authEmail.trim(), password: authPassword }
          : { email: authEmail.trim(), password: authPassword };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as {
        user?: PublicUserView;
        error?: { message?: string };
      };

      if (!res.ok || !data.user) {
        setAuthError(data.error?.message ?? 'Não foi possível autenticar.');
        return;
      }

      setUser(data.user);
      setSingerName(data.user.name);
      setAuthModalOpen(false);
      setAuthPassword('');
      await fetchQueue();

      if (pendingTrack) {
        const chosen = pendingTrack;
        setPendingTrack(null);
        await submitTrackRequest(chosen, data.user.name);
      }
    } catch {
      setAuthError('Erro de conexão ao autenticar.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/api/v1/auth/logout', { method: 'POST' });
    setUser(null);
    await fetchQueue();
  };

  const handleApplause = async () => {
    try {
      await fetch(`/api/v1/bars/${encodeURIComponent(barSlug)}/applause`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queueItemId: queue?.nowPlaying?.id,
          count: 1,
        }),
      });
      setApplausePulse((c) => c + 1);
    } catch {
      // Silencioso para não travar interação
    }
  };

  const handleSocialClick = async (
    trackId: string,
    platform: 'instagram' | 'spotify' | 'tiktok',
    url?: string,
  ) => {
    if (!queue) return;
    setEngagedPlatform(platform);
    try {
      await fetch('/api/v1/engagement/click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          barId: queue.bar.id,
          trackId,
          targetPlatform: platform,
        }),
      });
    } catch {
      // Não bloqueia abertura do perfil
    }
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const featuredComposerItem =
    (queue?.nowPlaying?.isOriginal ? queue.nowPlaying : null) ??
    (queue?.lastCompleted?.isOriginal ? queue.lastCompleted : null);

  const totalQueueCount = (queue?.queued.length ?? 0) + (queue?.nowPlaying ? 1 : 0);

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col gap-4 px-4 py-5 pb-20">
      {/* Cabeçalho simples com conta */}
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold tracking-widest text-amber-400 uppercase">
            Spotkê Karaokê
          </p>
          <h1 className="truncate text-xl font-black text-white">
            {queue?.bar.name ?? 'Carregando bar...'}
          </h1>
        </div>

        {user ? (
          <div className="flex shrink-0 items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 py-1 pr-2.5 pl-1.5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-amber-500 text-xs font-black text-zinc-950">
              {user.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="max-w-24 truncate text-xs font-bold text-white">{user.name}</span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="cursor-pointer rounded-full px-2 py-0.5 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-white"
            >
              Sair
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setAuthError(null);
              setAuthModalOpen(true);
            }}
            className="shrink-0 cursor-pointer rounded-full border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-extrabold text-amber-300 transition hover:bg-amber-500/25"
          >
            Entrar / Criar conta
          </button>
        )}
      </header>

      {/* Card No Palco Agora */}
      <section className="rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-500/15 via-zinc-900 to-zinc-950 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-widest text-amber-300 uppercase">
              <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
              No palco agora
            </span>
            {queue?.nowPlaying ? (
              <>
                <p className="mt-0.5 truncate text-base font-extrabold text-white">
                  {queue.nowPlaying.trackTitle}
                </p>
                <p className="text-xs text-zinc-300">
                  Cantando: <strong>{queue.nowPlaying.singerName}</strong>
                  {queue.nowPlaying.tableLabel ? ` · ${queue.nowPlaying.tableLabel}` : ''}
                </p>
              </>
            ) : (
              <p className="mt-0.5 text-sm text-zinc-200">
                Palco livre! Escolha uma música — ela começa sozinha na TV.
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleApplause()}
            className="shrink-0 cursor-pointer rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-black text-zinc-950 shadow transition active:scale-95"
          >
            👏 {applausePulse > 0 ? applausePulse : 'Aplaudir'}
          </button>
        </div>
      </section>

      {/* Card pós-música autoral */}
      {featuredComposerItem && (
        <section className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
          <p className="text-[11px] font-bold tracking-wider text-emerald-300 uppercase">
            Siga o compositor autoral
          </p>
          <p className="mt-0.5 text-xs text-zinc-200">
            <strong>{featuredComposerItem.trackTitle}</strong> ·{' '}
            {featuredComposerItem.artistDisplay} ({featuredComposerItem.composerHandle})
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {featuredComposerItem.socialLinks.instagram && (
              <button
                type="button"
                onClick={() =>
                  void handleSocialClick(
                    featuredComposerItem.trackId,
                    'instagram',
                    featuredComposerItem.socialLinks.instagram,
                  )
                }
                className="cursor-pointer rounded-lg border border-emerald-400/40 bg-zinc-950/70 px-3 py-1.5 text-xs font-bold text-emerald-200"
              >
                Instagram
              </button>
            )}
            {featuredComposerItem.socialLinks.spotify && (
              <button
                type="button"
                onClick={() =>
                  void handleSocialClick(
                    featuredComposerItem.trackId,
                    'spotify',
                    featuredComposerItem.socialLinks.spotify,
                  )
                }
                className="cursor-pointer rounded-lg border border-emerald-400/40 bg-zinc-950/70 px-3 py-1.5 text-xs font-bold text-emerald-200"
              >
                Spotify
              </button>
            )}
            {featuredComposerItem.socialLinks.tiktok && (
              <button
                type="button"
                onClick={() =>
                  void handleSocialClick(
                    featuredComposerItem.trackId,
                    'tiktok',
                    featuredComposerItem.socialLinks.tiktok,
                  )
                }
                className="cursor-pointer rounded-lg border border-emerald-400/40 bg-zinc-950/70 px-3 py-1.5 text-xs font-bold text-emerald-200"
              >
                TikTok
              </button>
            )}
          </div>
          {engagedPlatform && (
            <p className="mt-2 text-[11px] text-emerald-300">
              Obrigado por apoiar o artista no {engagedPlatform}!
            </p>
          )}
        </section>
      )}

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-semibold ${
            feedback.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Navegação simples em 2 abas */}
      <div className="grid grid-cols-2 gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-1">
        <button
          type="button"
          onClick={() => setActiveTab('songs')}
          className={`cursor-pointer rounded-xl py-2.5 text-xs font-extrabold transition ${
            activeTab === 'songs'
              ? 'bg-amber-500 text-zinc-950'
              : 'text-zinc-300 hover:text-white'
          }`}
        >
          Músicas
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('queue')}
          className={`cursor-pointer rounded-xl py-2.5 text-xs font-extrabold transition ${
            activeTab === 'queue'
              ? 'bg-amber-500 text-zinc-950'
              : 'text-zinc-300 hover:text-white'
          }`}
        >
          Fila ({totalQueueCount})
        </button>
      </div>

      {activeTab === 'songs' ? (
        <section className="space-y-3">
          {/* Busca e filtro */}
          <div className="flex gap-2">
            <input
              type="search"
              placeholder="Buscar música ou artista..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2.5 text-sm text-white placeholder:text-zinc-500"
            />
            <button
              type="button"
              onClick={() => setOnlyOriginals((v) => !v)}
              className={`cursor-pointer rounded-xl border px-3 py-2 text-xs font-bold transition ${
                onlyOriginals
                  ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300'
              }`}
            >
              Autorais
            </button>
          </div>

          {/* Lista limpa de músicas */}
          <div className="space-y-2">
            {catalog.length === 0 ? (
              <p className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 text-center text-sm text-zinc-400">
                Nenhuma música encontrada.
              </p>
            ) : (
              catalog.map((track) => (
                <div
                  key={track.trackId}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-zinc-800/90 bg-zinc-900/70 p-3.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-extrabold text-white">{track.title}</p>
                      {track.isOriginal && (
                        <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 uppercase">
                          Autoral
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-zinc-400">
                      {track.artistDisplay} · {formatDuration(track.durationMs)}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={submittingId === track.trackId}
                    onClick={() => void submitTrackRequest(track)}
                    className="shrink-0 cursor-pointer rounded-xl bg-amber-500 px-4 py-2 text-xs font-black text-zinc-950 transition hover:bg-amber-400 active:scale-95 disabled:opacity-50"
                  >
                    {submittingId === track.trackId ? '...' : 'Cantar'}
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      ) : (
        <section className="space-y-3 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Seus pedidos ativos</span>
            <span className="font-bold text-white">
              {queue?.myActiveRequestsCount ?? 0}/{queue?.bar.maxActiveRequestsPerGuest ?? 2}
            </span>
          </div>

          {!queue || (!queue.nowPlaying && queue.queued.length === 0) ? (
            <p className="py-6 text-center text-sm text-zinc-500">
              Fila vazia no momento. Escolha uma música na aba ao lado!
            </p>
          ) : (
            <ol className="space-y-2">
              {queue.nowPlaying && (
                <li className="flex items-center justify-between rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs">
                  <div className="min-w-0">
                    <span className="mr-2 font-black text-amber-400 uppercase">Agora</span>
                    <span className="font-bold text-white">{queue.nowPlaying.trackTitle}</span>
                    <span className="text-zinc-300"> — {queue.nowPlaying.singerName}</span>
                  </div>
                </li>
              )}
              {queue.queued.map((item, idx) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between rounded-xl border border-zinc-800/80 bg-zinc-950/70 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <span className="mr-2 font-black text-amber-400">#{idx + 1}</span>
                    <span className="font-bold text-white">{item.trackTitle}</span>
                    <span className="text-zinc-400"> — {item.singerName}</span>
                  </div>
                  {item.tableLabel && (
                    <span className="shrink-0 text-zinc-500">{item.tableLabel}</span>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {/* Mini sheet rápido caso convidado sem nome toque em Cantar */}
      {pendingTrack && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 p-4 backdrop-blur-xs sm:items-center">
          <div className="w-full max-w-md space-y-4 rounded-3xl border border-zinc-800 bg-zinc-950 p-5 shadow-2xl">
            <div>
              <p className="text-[11px] font-bold text-amber-400 uppercase">Quem vai cantar?</p>
              <h2 className="mt-0.5 text-lg font-black text-white">{pendingTrack.title}</h2>
              <p className="text-xs text-zinc-400">{pendingTrack.artistDisplay}</p>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                autoFocus
                placeholder="Seu nome *"
                value={singerName}
                onChange={(e) => setSingerName(e.target.value)}
                className="col-span-2 rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500"
              />
              <input
                type="text"
                placeholder="Mesa"
                value={tableLabel}
                onChange={(e) => setTableLabel(e.target.value)}
                className="rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-sm text-white placeholder:text-zinc-500"
              />
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={!singerName.trim() || submittingId === pendingTrack.trackId}
                onClick={() => void submitTrackRequest(pendingTrack, singerName)}
                className="w-full cursor-pointer rounded-xl bg-amber-500 py-3 text-sm font-black text-zinc-950 disabled:opacity-40"
              >
                Confirmar e Cantar Agora
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setAuthModalOpen(true);
                }}
                className="w-full cursor-pointer rounded-xl border border-zinc-800 bg-zinc-900 py-2.5 text-xs font-bold text-amber-300"
              >
                Prefiro entrar ou criar minha conta
              </button>
              <button
                type="button"
                onClick={() => setPendingTrack(null)}
                className="w-full cursor-pointer py-2 text-xs text-zinc-400"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Login / Criar Conta */}
      {authModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-4 backdrop-blur-xs sm:items-center">
          <div className="w-full max-w-md space-y-4 rounded-3xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-black text-white">
                {authMode === 'login' ? 'Entrar na sua conta' : 'Criar conta Spotkê'}
              </h2>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="cursor-pointer rounded-lg px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-900 hover:text-white"
              >
                Fechar
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-xl border border-zinc-800 bg-zinc-900 p-1">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setAuthError(null);
                }}
                className={`cursor-pointer rounded-lg py-2 text-xs font-extrabold ${
                  authMode === 'login' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-300'
                }`}
              >
                Entrar
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setAuthError(null);
                }}
                className={`cursor-pointer rounded-lg py-2 text-xs font-extrabold ${
                  authMode === 'register' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-300'
                }`}
              >
                Criar conta
              </button>
            </div>

            {authError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-medium text-rose-200">
                {authError}
              </div>
            )}

            <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-3">
              {authMode === 'register' && (
                <input
                  type="text"
                  required
                  placeholder="Seu nome *"
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500"
                />
              )}
              <input
                type="email"
                required
                placeholder="Seu e-mail *"
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500"
              />
              <input
                type="password"
                required
                minLength={authMode === 'register' ? 6 : 1}
                placeholder={authMode === 'register' ? 'Senha (mín. 6 caracteres) *' : 'Sua senha *'}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500"
              />

              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full cursor-pointer rounded-xl bg-amber-500 py-3 text-sm font-black text-zinc-950 transition hover:bg-amber-400 disabled:opacity-50"
              >
                {authSubmitting
                  ? 'Aguarde...'
                  : authMode === 'register'
                    ? 'Criar conta e continuar'
                    : 'Entrar'}
              </button>
            </form>

            {authMode === 'login' && (
              <p className="text-center text-[11px] text-zinc-500">
                Conta demo: <code className="text-zinc-300">demo@spotke.com.br</code> · senha{' '}
                <code className="text-zinc-300">123456</code>
              </p>
            )}

            <button
              type="button"
              onClick={() => setAuthModalOpen(false)}
              className="w-full cursor-pointer py-1 text-center text-xs text-zinc-400 hover:text-zinc-200"
            >
              Continuar sem conta
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
